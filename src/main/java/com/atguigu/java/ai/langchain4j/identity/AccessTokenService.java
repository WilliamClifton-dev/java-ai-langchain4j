package com.atguigu.java.ai.langchain4j.identity;

import com.atguigu.java.ai.langchain4j.identity.wechat.WechatSessionService;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Objects;
import java.util.UUID;

@Service
public class AccessTokenService {

    private final JwtEncoder jwtEncoder;
    private final AuthProperties authProperties;
    private final Clock clock;

    public AccessTokenService(JwtEncoder jwtEncoder, AuthProperties authProperties, Clock clock) {
        this.jwtEncoder = jwtEncoder;
        this.authProperties = authProperties;
        this.clock = clock;
    }

    public IssuedAccessToken issue(String userId) {
        return issue(userId, null, null);
    }

    public IssuedAccessToken issueWechat(String userId, String sessionId, Instant sessionExpiry) {
        return issue(userId, Objects.requireNonNull(sessionId), Objects.requireNonNull(sessionExpiry));
    }

    private IssuedAccessToken issue(String userId, String wechatSessionId, Instant sessionExpiry) {
        Instant issuedAt = clock.instant();
        Instant expiresAt = issuedAt.plus(authProperties.accessTokenTtl());
        if (sessionExpiry != null) {
            if (sessionExpiry.isBefore(expiresAt)) expiresAt = sessionExpiry;
            if (!expiresAt.truncatedTo(ChronoUnit.SECONDS).isAfter(issuedAt)) throw new InvalidRefreshTokenException();
        }
        var claims = JwtClaimsSet.builder()
                .issuer(authProperties.issuer())
                .subject(userId)
                .issuedAt(issuedAt)
                .expiresAt(expiresAt)
                .id(UUID.randomUUID().toString())
                .claim("tokenType", "access");
        if (wechatSessionId != null) {
            claims.claim(WechatSessionService.CLIENT_CLAIM, WechatSessionService.CLIENT)
                    .claim(WechatSessionService.SESSION_CLAIM, wechatSessionId);
        }
        JwsHeader header = JwsHeader.with(MacAlgorithm.HS256).build();
        String value = jwtEncoder.encode(JwtEncoderParameters.from(header, claims.build())).getTokenValue();
        return new IssuedAccessToken(value, expiresAt);
    }
}
