package com.atguigu.java.ai.langchain4j.identity.wechat;

import com.atguigu.java.ai.langchain4j.identity.AccessTokenService;
import com.atguigu.java.ai.langchain4j.identity.AuthProperties;
import com.atguigu.java.ai.langchain4j.identity.InvalidRefreshTokenException;
import com.atguigu.java.ai.langchain4j.profile.ProfileService;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.UUID;

@Service
public class WechatSessionService {
    public static final String CLIENT = "wechat-miniprogram";
    public static final String CLIENT_CLAIM = "client";
    public static final String SESSION_CLAIM = "sid";
    private final WechatAuthMapper mapper;
    private final ProfileService profiles;
    private final AccessTokenService accessTokens;
    private final AuthProperties properties;
    private final SecureRandom random;
    private final Clock clock;

    public WechatSessionService(WechatAuthMapper mapper, ProfileService profiles, AccessTokenService accessTokens,
                                AuthProperties properties, SecureRandom random, Clock clock) {
        this.mapper = mapper;
        this.profiles = profiles;
        this.accessTokens = accessTokens;
        this.properties = properties;
        this.random = random;
        this.clock = clock;
    }

    // Called inside the transaction that creates or resolves the account's identity.
    Tokens issue(String userId) {
        var now = clock.instant();
        var id = UUID.randomUUID().toString();
        var refresh = freshSecret();
        var expiry = now.plus(properties.refreshTokenTtl());
        mapper.createSession(id, userId, hash(refresh), now, expiry);
        return response(id, userId, refresh, expiry);
    }

    @Transactional
    public Tokens refresh(String raw) {
        if (raw == null || !raw.matches("[A-Za-z0-9_-]{43}")) throw new InvalidRefreshTokenException();
        var previous = hash(raw);
        var session = mapper.findByRefresh(previous);
        if (session == null || !"ACTIVE".equals(mapper.lockAccountStatus(session.userId()))) {
            throw new InvalidRefreshTokenException();
        }
        var next = freshSecret();
        var now = clock.instant();
        if (mapper.rotate(session.id(), session.userId(), previous, hash(next), now) != 1) {
            throw new InvalidRefreshTokenException();
        }
        return response(session.id(), session.userId(), next, session.expiresAt());
    }

    @Transactional
    public void logout(String userId, String sessionId) {
        mapper.revoke(sessionId, userId, clock.instant());
    }

    public boolean profileComplete(String userId) {
        return profiles.find(userId).isPresent();
    }

    String freshSecret() {
        byte[] nonce = new byte[32];
        random.nextBytes(nonce);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(nonce);
    }

    static String hash(String input) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(input.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    private Tokens response(String id, String userId, String refresh, Instant expiry) {
        var access = accessTokens.issueWechat(userId, id, expiry);
        return new Tokens(userId, id, access.value(), refresh, access.expiresAt(), expiry, !profileComplete(userId));
    }

    public record Tokens(String userId, String sessionId, String accessToken, String refreshToken,
                         Instant accessExpiresAt, Instant refreshExpiresAt, boolean profileInitializationRequired) {
        @Override public String toString() { return "WechatTokens[redacted]"; }
    }
}
