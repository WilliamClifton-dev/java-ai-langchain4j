package com.atguigu.java.ai.langchain4j.identity.wechat;

import com.atguigu.java.ai.langchain4j.identity.AccountStatus;
import com.atguigu.java.ai.langchain4j.identity.AuthenticationService;
import com.atguigu.java.ai.langchain4j.identity.InvalidCredentialsException;
import com.atguigu.java.ai.langchain4j.identity.LoginAttemptGuard;
import com.atguigu.java.ai.langchain4j.identity.UserAccount;
import com.atguigu.java.ai.langchain4j.identity.UserAccountMapper;
import com.atguigu.java.ai.langchain4j.infrastructure.redis.EphemeralStateStore;
import com.atguigu.java.ai.langchain4j.infrastructure.redis.EphemeralStateUnavailableException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.Duration;
import java.util.UUID;

import static com.atguigu.java.ai.langchain4j.identity.wechat.WechatAuthException.Reason.*;
import static com.atguigu.java.ai.langchain4j.identity.wechat.WechatSessionService.hash;

@Service
public class WechatIdentityService {
    private static final Duration CODE_MARKER_TTL = Duration.ofMinutes(5);
    private final WechatCodeClient client;
    private final WechatAuthMapper mapper;
    private final UserAccountMapper accounts;
    private final AuthenticationService webAuthentication;
    private final LoginAttemptGuard passwordAttempts;
    private final WechatSessionService sessions;
    private final EphemeralStateStore state;
    private final TransactionTemplate transaction;
    private final Clock clock;
    private final String disabledPasswordHash;
    private final int requestsPerMinute;

    public WechatIdentityService(WechatCodeClient client, WechatAuthMapper mapper, UserAccountMapper accounts,
                                 AuthenticationService webAuthentication, LoginAttemptGuard passwordAttempts,
                                 WechatSessionService sessions, EphemeralStateStore state,
                                 PlatformTransactionManager transactions, PasswordEncoder passwords, Clock clock,
                                 @Value("${hbti.wechat.requests-per-minute:30}") int requestsPerMinute) {
        if (requestsPerMinute < 1) throw new IllegalArgumentException("WeChat request limit must be positive");
        this.client = client;
        this.mapper = mapper;
        this.accounts = accounts;
        this.webAuthentication = webAuthentication;
        this.passwordAttempts = passwordAttempts;
        this.sessions = sessions;
        this.state = state;
        this.transaction = new TransactionTemplate(transactions);
        this.transaction.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        this.clock = clock;
        this.requestsPerMinute = requestsPerMinute;
        // The underlying random password is discarded and the account's synthetic key is not a login email.
        this.disabledPasswordHash = passwords.encode(sessions.freshSecret());
    }

    public WechatSessionService.Tokens login(String code, String address) {
        var appId = admit(address);
        var identity = exchange(appId, code);
        try {
            return transaction.execute(status -> {
                var userId = mapper.findUser(appId, identity);
                if (userId == null) {
                    userId = UUID.randomUUID().toString();
                    var now = clock.instant();
                    accounts.insert(new UserAccount(userId, "wechat:" + userId, disabledPasswordHash,
                            AccountStatus.ACTIVE, now, now));
                    mapper.bind(UUID.randomUUID().toString(), appId, identity, userId, now);
                } else {
                    requireActive(userId);
                }
                return sessions.issue(userId);
            });
        } catch (DuplicateKeyException collision) {
            // Must query on a fresh transaction/snapshot, after rolling back any losing account row.
            return transaction.execute(status -> {
                var winner = mapper.findUser(appId, identity);
                if (winner == null) throw collision;
                requireActive(winner);
                return sessions.issue(winner);
            });
        }
    }

    public WechatSessionService.Tokens bind(String code, String email, String password, String address) {
        var appId = admit(address);
        var key = LoginAttemptGuard.key(address, email);
        passwordAttempts.assertAllowed(key);
        String userId;
        try {
            userId = webAuthentication.verifyCredentials(email, password).id();
            passwordAttempts.recordSuccess(key);
        } catch (InvalidCredentialsException rejected) {
            passwordAttempts.recordFailure(key);
            throw rejected;
        }
        var identity = exchange(appId, code);
        try {
            return transaction.execute(status -> {
                requireActive(userId);
                if (mapper.findUser(appId, identity) != null) throw new WechatAuthException(ALREADY_BOUND);
                mapper.bind(UUID.randomUUID().toString(), appId, identity, userId, clock.instant());
                return sessions.issue(userId);
            });
        } catch (DuplicateKeyException ignored) {
            throw new WechatAuthException(ALREADY_BOUND);
        }
    }

    private void requireActive(String userId) {
        if (!"ACTIVE".equals(mapper.lockAccountStatus(userId))) throw new WechatAuthException(ACCOUNT_INACTIVE);
    }

    private String admit(String address) {
        var appId = client.configuredAppId();
        try {
            if (state.incrementWithTtl("rate:wechat:" + hash(appId + ":" + address), Duration.ofMinutes(1))
                    > requestsPerMinute) throw new WechatAuthException(RATE_LIMIT);
        } catch (EphemeralStateUnavailableException ignored) {
            throw new WechatAuthException(DISABLED);
        }
        return appId;
    }

    private String exchange(String appId, String code) {
        try {
            if (!state.putIfAbsent("wechat:code:" + hash(appId + ":" + code), "used", CODE_MARKER_TTL)) {
                throw new WechatAuthException(REPLAY);
            }
        } catch (EphemeralStateUnavailableException ignored) {
            throw new WechatAuthException(DISABLED);
        }
        return hash(client.exchange(code));
    }
}
