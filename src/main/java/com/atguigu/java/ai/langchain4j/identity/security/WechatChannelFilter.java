package com.atguigu.java.ai.langchain4j.identity.security;

import com.atguigu.java.ai.langchain4j.identity.wechat.WechatSessionService;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpMethod;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authentication.AuthenticationCredentialsNotFoundException;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.security.web.util.matcher.OrRequestMatcher;
import org.springframework.security.web.util.matcher.RequestMatcher;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.Arrays;

final class WechatChannelFilter extends OncePerRequestFilter {
    private static final String PREFIX = "/api/v1/auth/wechat";
    private static final PathPatternRequestMatcher.Builder PATH = PathPatternRequestMatcher.withDefaults();
    static final RequestMatcher PUBLIC_ENTRY = new OrRequestMatcher(PATH.matcher(HttpMethod.POST, PREFIX + "/login"),
            PATH.matcher(HttpMethod.POST, PREFIX + "/bind"), PATH.matcher(HttpMethod.POST, PREFIX + "/refresh"));
    private static final RequestMatcher WECHAT = PATH.matcher(PREFIX + "/**");
    private static final RequestMatcher AUTH = PATH.matcher("/api/v1/auth/**");
    private static final RequestMatcher API = PATH.matcher("/api/v1/**");
    private static final RequestMatcher ADMIN = PATH.matcher("/api/v1/admin/**");
    private static final RequestMatcher NEEDS_PROFILE = new OrRequestMatcher(PATH.matcher("/api/v1/tracking/**"),
            PATH.matcher("/api/v1/plans/**"), PATH.matcher("/api/v1/coach/messages/**"));
    private final WechatSessionService sessions;
    private final SecurityErrorWriter errors;

    WechatChannelFilter(WechatSessionService sessions, SecurityErrorWriter errors) {
        this.sessions = sessions;
        this.errors = errors;
    }

    static boolean hasWebAuthCookie(HttpServletRequest request) {
        return request.getCookies() != null && Arrays.stream(request.getCookies()).anyMatch(cookie ->
                "HBTI_ACCESS".equals(cookie.getName()) || "HBTI_REFRESH".equals(cookie.getName()));
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        var auth = SecurityContextHolder.getContext().getAuthentication();
        Jwt jwt = auth != null && auth.getPrincipal() instanceof Jwt token ? token : null;
        boolean mini = jwt != null && WechatSessionService.CLIENT.equals(jwt.getClaimAsString(WechatSessionService.CLIENT_CLAIM));
        boolean wechatRoute = WECHAT.matches(request);
        boolean authCookie = (mini || wechatRoute) && hasWebAuthCookie(request);
        boolean wrongEntryCredential = wechatRoute && (PUBLIC_ENTRY.matches(request) ? jwt != null : !mini);
        boolean outsideMiniScope = mini && (!API.matches(request) || AUTH.matches(request) && !wechatRoute);
        if (authCookie || wrongEntryCredential || outsideMiniScope || mini && request.getHeader("Authorization") == null) {
            errors.commence(request, response, new AuthenticationCredentialsNotFoundException("Wrong authentication channel"));
            return;
        }
        if (mini && ADMIN.matches(request)) {
            errors.handle(request, response, new AccessDeniedException("Wrong authentication channel"));
            return;
        }
        if (mini && NEEDS_PROFILE.matches(request) && !sessions.profileComplete(jwt.getSubject())) {
            errors.profileRequired(response);
            return;
        }
        chain.doFilter(request, response);
    }
}
