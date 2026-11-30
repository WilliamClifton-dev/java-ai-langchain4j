package com.atguigu.java.ai.langchain4j.identity.security;

import com.atguigu.java.ai.langchain4j.identity.UserAccountMapper;
import com.atguigu.java.ai.langchain4j.identity.wechat.WechatSessionService;
import jakarta.servlet.Filter;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.http.HttpMethod;
import org.springframework.security.authentication.AuthenticationCredentialsNotFoundException;
import org.springframework.security.authorization.AuthorizationDecision;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.oauth2.server.resource.web.authentication.BearerTokenAuthenticationFilter;
import org.springframework.security.web.csrf.CookieCsrfTokenRepository;
import org.springframework.security.web.csrf.CsrfException;
import org.springframework.security.web.csrf.CsrfFilter;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.security.web.util.matcher.RequestMatcher;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

import java.util.ArrayList;
import java.util.List;

@Configuration
@EnableConfigurationProperties(CorsProperties.class)
public class SecurityConfig {
    private static final String MEALS = "/api/v1/tracking/days/{date}/meals";
    private static final String MEAL = MEALS + "/{mealId}";

    @Bean
    CookieBearerTokenResolver bearerTokenResolver() {
        return new CookieBearerTokenResolver();
    }

    @Bean
    CorsConfigurationSource corsConfigurationSource(CorsProperties properties) {
        CorsConfiguration config = new CorsConfiguration();
        config.setAllowedOrigins(properties.allowedOrigins());
        config.setAllowedMethods(List.of("GET", "POST", "PUT", "DELETE", "OPTIONS"));
        config.setAllowedHeaders(List.of(
                "Accept", "Authorization", "Content-Type", "Idempotency-Key",
                "Last-Event-ID", "X-Request-ID", "X-XSRF-TOKEN"));
        config.setExposedHeaders(List.of("X-Request-ID"));
        config.setAllowCredentials(true);
        config.setMaxAge(properties.maxAge().toSeconds());

        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        // Permit optimistic concurrency headers only on the new routes.
        var mealConfig = new CorsConfiguration(config);
        var mealHeaders = new ArrayList<>(config.getAllowedHeaders());
        mealHeaders.add("If-Match");
        mealConfig.setAllowedHeaders(mealHeaders);
        mealConfig.setExposedHeaders(List.of("X-Request-ID", "ETag"));
        source.registerCorsConfiguration(MEALS, mealConfig);
        source.registerCorsConfiguration(MEAL, mealConfig);
        source.registerCorsConfiguration("/api/**", config);
        return source;
    }

    @Bean
    SecurityFilterChain securityFilterChain(
            HttpSecurity http,
            CookieBearerTokenResolver bearerTokenResolver,
            SecurityErrorWriter securityErrorWriter,
            UserAccountMapper accounts,
            WechatSessionService wechatSessions,
            CorsConfigurationSource corsConfigurationSource
    ) throws Exception {
        CookieCsrfTokenRepository csrfRepository = CookieCsrfTokenRepository.withHttpOnlyFalse();
        var adminRoutes = PathPatternRequestMatcher.withDefaults().matcher("/api/v1/admin/**");
        var mealCollection = PathPatternRequestMatcher.withDefaults().matcher(HttpMethod.POST,
                MEALS);
        var mealUpdate = PathPatternRequestMatcher.withDefaults().matcher(HttpMethod.PUT,
                MEAL);
        var mealDelete = PathPatternRequestMatcher.withDefaults().matcher(HttpMethod.DELETE,
                MEAL);
        RequestMatcher mealWrites = request -> mealCollection.matches(request)
                || mealUpdate.matches(request) || mealDelete.matches(request);
        http
                .cors(cors -> cors.configurationSource(corsConfigurationSource))
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .csrf(csrf -> csrf.csrfTokenRepository(csrfRepository)
                        .ignoringRequestMatchers(request -> WechatChannelFilter.PUBLIC_ENTRY.matches(request)
                                && !WechatChannelFilter.hasWebAuthCookie(request)))
                .headers(headers -> headers
                        .contentSecurityPolicy(csp -> csp
                                .policyDirectives("default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'"))
                        .frameOptions(frame -> frame.deny())
                        .contentTypeOptions(contentType -> {})  // X-Content-Type-Options: nosniff
                        .httpStrictTransportSecurity(hsts -> hsts
                                .maxAgeInSeconds(31536000)  // 1 year
                                .includeSubDomains(true))
                )
                .authorizeHttpRequests(authorize -> authorize
                        .requestMatchers(WechatChannelFilter.PUBLIC_ENTRY).permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/v1/auth/csrf").permitAll()
                        .requestMatchers(HttpMethod.POST,
                                "/api/v1/auth/register",
                                "/api/v1/auth/login",
                                "/api/v1/auth/refresh",
                                "/api/v1/auth/logout"
                        ).permitAll()
                        .requestMatchers(
                                "/actuator/health/liveness",
                                "/actuator/health/readiness", "/error", "/doc.html",
                                "/webjars/**", "/swagger-resources/**", "/v3/api-docs/**"
                        ).permitAll()
                        .requestMatchers(adminRoutes).access((authentication, context) ->
                                new AuthorizationDecision(authentication.get().getPrincipal() instanceof Jwt jwt
                                        && accounts.isActiveAdmin(jwt.getSubject())))
                        .anyRequest().authenticated()
                )
                .exceptionHandling(exceptions -> exceptions
                        .authenticationEntryPoint(securityErrorWriter)
                        .accessDeniedHandler((request, response, exception) -> {
                            // CSRF runs before bearer authentication. Preserve 401 for anonymous protected writes.
                            if (exception instanceof CsrfException
                                    && (adminRoutes.matches(request) || mealWrites.matches(request))) {
                                try {
                                    if (bearerTokenResolver.resolve(request) == null) {
                                        securityErrorWriter.commence(request, response,
                                                new AuthenticationCredentialsNotFoundException("Authentication is required"));
                                        return;
                                    }
                                } catch (OAuth2AuthenticationException invalidCredentials) {
                                    securityErrorWriter.commence(request, response, invalidCredentials);
                                    return;
                                }
                            }
                            securityErrorWriter.handle(request, response, exception);
                        })
                )
                .addFilterAfter(cookieWriteCsrfFilter(request -> adminRoutes.matches(request)
                        || mealWrites.matches(request) && CookieBearerTokenResolver.hasAccessCookie(request),
                        csrfRepository, securityErrorWriter), BearerTokenAuthenticationFilter.class)
                .addFilterAfter(new WechatChannelFilter(wechatSessions, securityErrorWriter), BearerTokenAuthenticationFilter.class)
                .oauth2ResourceServer(resourceServer -> resourceServer
                        .bearerTokenResolver(bearerTokenResolver)
                        .jwt(jwt -> { })
                        .authenticationEntryPoint(securityErrorWriter)
                );
        return http.build();
    }

    private static Filter cookieWriteCsrfFilter(RequestMatcher protectedWrites, CookieCsrfTokenRepository repository,
                                          SecurityErrorWriter errors) {
        // Resource Server exempts bearer requests from its default CSRF filter, including cookie JWTs.
        // Require the same CSRF cookie/header pair after bearer authentication, before session bookkeeping.
        CsrfFilter csrf = new CsrfFilter(repository);
        csrf.setBeanName("cookieWriteCsrfFilter");
        csrf.setAccessDeniedHandler(errors);
        return (request, response, chain) -> {
            HttpServletRequest http = (HttpServletRequest) request;
            if (protectedWrites.matches(http) && CsrfFilter.DEFAULT_CSRF_MATCHER.matches(http)) {
                csrf.doFilter(request, response, chain);
            } else {
                chain.doFilter(request, response);
            }
        };
    }
}
