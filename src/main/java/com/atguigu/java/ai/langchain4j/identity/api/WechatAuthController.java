package com.atguigu.java.ai.langchain4j.identity.api;

import com.atguigu.java.ai.langchain4j.common.api.ApiErrorResponse;
import com.atguigu.java.ai.langchain4j.common.audit.AuditEvent;
import com.atguigu.java.ai.langchain4j.common.audit.AuditEventService;
import com.atguigu.java.ai.langchain4j.common.audit.AuditEventType;
import com.atguigu.java.ai.langchain4j.identity.AccountStatus;
import com.atguigu.java.ai.langchain4j.identity.InvalidCredentialsException;
import com.atguigu.java.ai.langchain4j.identity.InvalidRefreshTokenException;
import com.atguigu.java.ai.langchain4j.identity.TooManyLoginAttemptsException;
import com.atguigu.java.ai.langchain4j.identity.wechat.WechatAuthException;
import com.atguigu.java.ai.langchain4j.identity.wechat.WechatIdentityService;
import com.atguigu.java.ai.langchain4j.identity.wechat.WechatSessionService;
import io.swagger.v3.oas.annotations.security.SecurityRequirements;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;
import java.util.Map;
import java.util.function.Supplier;

@RestController
@RequestMapping("/api/v1/auth/wechat")
public class WechatAuthController {
    private final WechatIdentityService identities;
    private final WechatSessionService sessions;
    private final AuditEventService audit;

    public WechatAuthController(WechatIdentityService identities, WechatSessionService sessions, AuditEventService audit) {
        this.identities = identities;
        this.sessions = sessions;
        this.audit = audit;
    }

    @SecurityRequirements
    @PostMapping("/login")
    public WechatSessionService.Tokens login(@Valid @RequestBody WechatLoginRequest body, HttpServletRequest request) {
        return attempt("wechat-login", request, () -> identities.login(body.code(), request.getRemoteAddr()));
    }

    @SecurityRequirements
    @PostMapping("/bind")
    public WechatSessionService.Tokens bind(@Valid @RequestBody WechatBindRequest body, HttpServletRequest request) {
        return attempt("wechat-bind", request, () -> identities.bind(body.code(), body.email(), body.password(), request.getRemoteAddr()));
    }

    @SecurityRequirements
    @PostMapping("/refresh")
    public WechatSessionService.Tokens refresh(@Valid @RequestBody WechatRefreshRequest body, HttpServletRequest request) {
        return attempt("wechat-refresh", request, () -> sessions.refresh(body.refreshToken()));
    }

    @PostMapping("/logout")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void logout(@AuthenticationPrincipal Jwt jwt, HttpServletRequest request) {
        sessions.logout(jwt.getSubject(), jwt.getClaimAsString(WechatSessionService.SESSION_CLAIM));
        record("wechat-logout", request, jwt.getSubject(), true, "OK");
    }

    @GetMapping("/me")
    public WechatCurrentSession me(@AuthenticationPrincipal Jwt jwt) {
        return new WechatCurrentSession(jwt.getSubject(), AccountStatus.ACTIVE,
                !sessions.profileComplete(jwt.getSubject()),
                jwt.getClaimAsString(WechatSessionService.SESSION_CLAIM), jwt.getExpiresAt());
    }

    @ExceptionHandler(WechatAuthException.class)
    ResponseEntity<ApiErrorResponse> wechatError(WechatAuthException exception) {
        return ResponseEntity.status(exception.reason().status()).body(new ApiErrorResponse(
                new ApiErrorResponse.ApiError(exception.reason().code(), exception.getMessage(), Map.of())));
    }

    private WechatSessionService.Tokens attempt(String action, HttpServletRequest request,
                                                 Supplier<WechatSessionService.Tokens> work) {
        try {
            var result = work.get();
            record(action, request, result.userId(), true, "OK");
            return result;
        } catch (WechatAuthException exception) {
            record(action, request, null, false, exception.reason().code());
            throw exception;
        } catch (InvalidCredentialsException | InvalidRefreshTokenException | TooManyLoginAttemptsException exception) {
            record(action, request, null, false, exception.getClass().getSimpleName());
            throw exception;
        }
    }

    private void record(String action, HttpServletRequest request, String userId, boolean success, String reason) {
        audit.record(AuditEvent.create(AuditEventType.WECHAT_AUTH, userId, request.getRemoteAddr(), success,
                Map.of("action", action, "reasonCode", reason)));
    }

    public record WechatLoginRequest(@NotBlank @Size(max = 256) String code) {
        @Override public String toString() { return "WechatLoginRequest[redacted]"; }
    }

    public record WechatBindRequest(@NotBlank @Size(max = 256) String code,
                                    @NotBlank @Email @Size(max = 254) String email,
                                    @NotBlank @Size(min = 12, max = 128) String password) {
        public WechatBindRequest {
            if (email != null) email = email.trim();
        }
        @Override public String toString() { return "WechatBindRequest[redacted]"; }
    }

    public record WechatRefreshRequest(@NotBlank @Size(max = 128) String refreshToken) {
        @Override public String toString() { return "WechatRefreshRequest[redacted]"; }
    }

    public record WechatCurrentSession(String userId, AccountStatus accountStatus,
                                       boolean profileInitializationRequired, String sessionId, Instant accessExpiresAt) { }
}
