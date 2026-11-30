package com.atguigu.java.ai.langchain4j.identity;

import com.atguigu.java.ai.langchain4j.identity.wechat.WechatAuthMapper;
import com.atguigu.java.ai.langchain4j.identity.wechat.WechatSessionService;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.OAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2TokenValidatorResult;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtValidators;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.jwt.NimbusJwtEncoder;

import com.nimbusds.jose.jwk.source.ImmutableSecret;

import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.Clock;

@Configuration
@EnableConfigurationProperties(AuthProperties.class)
public class AuthTokenConfig {

    @Bean
    SecureRandom secureRandom() {
        return new SecureRandom();
    }

    @Bean
    SecretKey jwtSecretKey(AuthProperties properties) {
        return new SecretKeySpec(
                properties.signingKey().getBytes(StandardCharsets.UTF_8),
                "HmacSHA256"
        );
    }

    @Bean
    JwtEncoder jwtEncoder(SecretKey secretKey) {
        return new NimbusJwtEncoder(new ImmutableSecret<>(secretKey));
    }

    @Bean
    JwtDecoder jwtDecoder(SecretKey secretKey, AuthProperties properties,
                          UserAccountMapper userAccountMapper, WechatAuthMapper wechat, Clock clock) {
        NimbusJwtDecoder decoder = NimbusJwtDecoder.withSecretKey(secretKey)
                .macAlgorithm(MacAlgorithm.HS256)
                .build();
        OAuth2TokenValidator<Jwt> accessTokenValidator = jwt ->
                "access".equals(jwt.getClaimAsString("tokenType"))
                        ? OAuth2TokenValidatorResult.success()
                        : OAuth2TokenValidatorResult.failure(new OAuth2Error(
                                "invalid_token", "JWT is not an access token", null
                        ));
        decoder.setJwtValidator(new DelegatingOAuth2TokenValidator<>(
                JwtValidators.createDefaultWithIssuer(properties.issuer()),
                accessTokenValidator,
                new AccountStatusTokenValidator(userAccountMapper),
                jwt -> validateWechatSession(jwt, wechat, clock)
        ));
        return decoder;
    }

    private static OAuth2TokenValidatorResult validateWechatSession(Jwt jwt, WechatAuthMapper mapper,
                                                                     Clock clock) {
        if (!WechatSessionService.CLIENT.equals(jwt.getClaimAsString(WechatSessionService.CLIENT_CLAIM))) {
            return OAuth2TokenValidatorResult.success();
        }
        String sid = jwt.getClaimAsString(WechatSessionService.SESSION_CLAIM);
        try {
            var now = clock.instant();
            if (sid != null && jwt.getSubject() != null && jwt.getExpiresAt() != null
                    && jwt.getExpiresAt().isAfter(now) && mapper.isActiveSession(sid, jwt.getSubject(), now)) {
                return OAuth2TokenValidatorResult.success();
            }
        } catch (RuntimeException ignored) {
            // Do not accept an unverified session when the store is unavailable.
        }
        return OAuth2TokenValidatorResult.failure(new OAuth2Error("invalid_token", "WeChat session is not active", null));
    }
}
