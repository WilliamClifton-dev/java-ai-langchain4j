package com.atguigu.java.ai.langchain4j.identity.wechat;

import com.atguigu.java.ai.langchain4j.identity.AccessTokenService;
import com.atguigu.java.ai.langchain4j.identity.AuthProperties;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.langchain4j.model.chat.ChatLanguageModel;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class WechatAuthApiTest {
    static final String AUTH = "/api/v1/auth/wechat";
    static final String WEB = "/api/v1/auth";
    static final String PROFILE = "/api/v1/profile";
    static final String TRACK = "/api/v1/tracking";
    static final String PASS = "a-valid-test-password";
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate db;
    @Autowired AccessTokenService accessTokens;
    @Autowired JwtEncoder encoder;
    @Autowired AuthProperties authProperties;
    @MockBean(name = "chatModel") ChatLanguageModel chatModel;
    @MockBean WechatCodeClient wechat;
    private String address;

    @BeforeEach
    void setUp() {
        address = UUID.randomUUID().toString();
        when(wechat.configuredAppId()).thenReturn("wx-mock-task08");
    }

    @Test
    void requiresOnlyAValidCodeShapeBeforeContactingWechat() throws Exception {
        perform(post(AUTH + "/login"), Map.of("openid", "untrusted", "userId", "not-an-owner"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"));
        perform(post(AUTH + "/bind"), Map.of("code", code(), "userId", UUID.randomUUID(), "phone", "123"))
                .andExpect(status().isBadRequest());
        verify(wechat, never()).exchange(anyString());
    }

    @Test
    void createsWithoutProfileAndEnablesCoreApisAfterOwnedProfileSave() throws Exception {
        var identity = code();
        var firstCode = mappedCode(identity);
        var created = login(firstCode).andExpect(header().doesNotExist("Set-Cookie"))
                .andExpect(header().string("Cache-Control", org.hamcrest.Matchers.containsString("no-store")))
                .andExpect(jsonPath("$.openid").doesNotExist()).andReturn();
        var t = tokens(json.readTree(created.getResponse().getContentAsByteArray()));
        assertThat(t.initialize()).isTrue();
        var other = loginTokens(mappedCode(code()));
        assertThat(db.queryForObject("SELECT COUNT(*) FROM user_profile WHERE user_id=?", Integer.class, t.userId())).isZero();
        mvc.perform(get(AUTH + "/me").header("Authorization", t.bearer()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.profileInitializationRequired").value(true))
                .andExpect(jsonPath("$.accountStatus").value("ACTIVE")).andExpect(jsonPath("$.refreshToken").doesNotExist());
        mvc.perform(get(TRACK + "/days/" + today()).header("Authorization", t.bearer()))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error.code").value("PROFILE_REQUIRED"));
        perform(put(PROFILE).header("Authorization", t.bearer()), Map.of("userId", other.userId()))
                .andExpect(status().isBadRequest());
        saveProfile(t.bearer(), other.userId());
        assertThat(db.queryForObject("SELECT COUNT(*) FROM user_profile WHERE user_id=?", Integer.class, other.userId())).isZero();
        mvc.perform(get(AUTH + "/me").header("Authorization", t.bearer())).andExpect(status().isOk())
                .andExpect(jsonPath("$.profileInitializationRequired").value(false));
        mvc.perform(get(TRACK + "/days/" + today()).header("Authorization", t.bearer())).andExpect(status().isOk());
        perform(post(TRACK + "/training").header("Authorization", t.bearer()).header("Idempotency-Key", code()),
                Map.of("localDate", today(), "trainingType", "STRENGTH", "durationMinutes", 22, "intensity", "LOW"))
                .andExpect(status().isCreated());
        var again = loginTokens(mappedCode(identity));
        assertThat(again.userId()).isEqualTo(t.userId());
        assertThat(again.initialize()).isFalse();
        assertThat(again.sessionId()).isNotEqualTo(t.sessionId());
        error(perform(post(AUTH + "/login"), Map.of("code", firstCode)), 401, "WECHAT_CODE_REPLAYED");
        verify(wechat).exchange(firstCode);
    }

    @Test
    void bindsExistingWebAccountWithoutChangingItsProfileOrHistory() throws Exception {
        var web = registerWeb();
        var header = "Bearer " + web.access().getValue();
        saveProfile(header, "ignored");
        perform(post(TRACK + "/training").header("Authorization", header).header("Idempotency-Key", code()),
                Map.of("localDate", today(), "trainingType", "CARDIO", "durationMinutes", 31, "intensity", "LOW"))
                .andExpect(status().isCreated());
        var identity = code();
        var t = tokens(body(bind(mappedCode(identity), web.email(), PASS).andExpect(status().isOk())
                .andExpect(header().doesNotExist("Set-Cookie"))));
        assertThat(t.userId()).isEqualTo(web.userId());
        assertThat(t.initialize()).isFalse();
        mvc.perform(get(TRACK + "/days/" + today()).header("Authorization", t.bearer()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.trainingMinutes").value(31));
        assertThat(loginTokens(mappedCode(identity)).userId()).isEqualTo(web.userId());
        error(bind(mappedCode(identity), web.email(), PASS), 409, "WECHAT_ALREADY_BOUND");
        error(bind(mappedCode(code()), web.email(), PASS), 409, "WECHAT_ALREADY_BOUND");
        error(bind(mappedCode(identity), registerWeb().email(), PASS), 409, "WECHAT_ALREADY_BOUND");
    }

    @Test
    void rejectsWrongNonexistentAndLockedWebCredentials() throws Exception {
        var web = registerWeb();
        var key = mappedCode(code());
        error(bind(key, web.email(), "wrong-valid-length"), 401, "INVALID_CREDENTIALS");
        error(bind(key, UUID.randomUUID()+"@example.test", PASS), 401, "INVALID_CREDENTIALS");
        db.update("UPDATE user_account SET status='LOCKED' WHERE id=?", web.userId());
        error(bind(key, web.email(), PASS), 401, "INVALID_CREDENTIALS");
        verify(wechat, never()).exchange(key);
    }

    @Test
    void rotatesAndRevokesOnlyTheCurrentWechatSessionAndKeepsWebSession() throws Exception {
        var web = registerWeb();
        var identity = code();
        var t = tokens(body(bind(mappedCode(identity), web.email(), PASS).andExpect(status().isOk())));
        var t2 = tokens(body(refresh(t.refresh()).andExpect(status().isOk())));
        assertThat(t2.refresh()).isNotEqualTo(t.refresh());
        assertThat(t2.sessionId()).isEqualTo(t.sessionId());
        assertThat(db.queryForObject("SELECT refresh_hash FROM wechat_session WHERE id=?", String.class, t2.sessionId()))
                .hasSize(64).isNotEqualTo(t2.refresh());
        error(refresh(t.refresh()), 401, "INVALID_REFRESH_TOKEN");
        error(refresh(web.refresh().getValue()), 401, "INVALID_REFRESH_TOKEN");
        var parallelSession = loginTokens(mappedCode(identity));
        mvc.perform(post(AUTH + "/logout").header("Authorization", t2.bearer())).andExpect(status().isNoContent());
        mvc.perform(get(AUTH + "/me").header("Authorization", t.bearer())).andExpect(status().isUnauthorized());
        error(refresh(t2.refresh()), 401, "INVALID_REFRESH_TOKEN");
        mvc.perform(get(AUTH + "/me").header("Authorization", parallelSession.bearer())).andExpect(status().isOk());
        mvc.perform(get(WEB + "/session").cookie(web.access())).andExpect(status().isOk());
        var webRotated = mvc.perform(post(WEB+"/refresh").with(csrf()).cookie(web.refresh())).andExpect(status().isOk()).andReturn();
        mvc.perform(post(WEB+"/logout").with(csrf()).cookie(webRotated.getResponse().getCookie("HBTI_REFRESH")))
                .andExpect(status().isNoContent());
        mvc.perform(get(AUTH + "/me").header("Authorization", parallelSession.bearer())).andExpect(status().isOk());
    }

    @Test
    void rejectsExpiredAndDisabledSessionsAndCrossUserSubject() throws Exception {
        var identity = code();
        var t = loginTokens(mappedCode(identity));
        var other = loginTokens(mappedCode(code()));
        String wrongOwner = accessTokens.issueWechat(other.userId(), t.sessionId(), Instant.now().plusSeconds(300)).value();
        mvc.perform(get(AUTH + "/me").header("Authorization", "Bearer " + wrongOwner)).andExpect(status().isUnauthorized());
        var past = Instant.now().minusSeconds(5);
        var expired = encoder.encode(JwtEncoderParameters.from(
                JwsHeader.with(MacAlgorithm.HS256).build(),
                JwtClaimsSet.builder().subject(t.userId()).issuer(authProperties.issuer())
                        .issuedAt(past.minusSeconds(30)).expiresAt(past).claim("tokenType", "access")
                        .claim("client", WechatSessionService.CLIENT).claim("sid", t.sessionId()).build())).getTokenValue();
        mvc.perform(get(AUTH + "/me").header("Authorization", "Bearer " + expired)).andExpect(status().isUnauthorized());
        db.update("UPDATE wechat_session SET expires_at=? WHERE id=?", java.sql.Timestamp.from(Instant.now().minusSeconds(1)), t.sessionId());
        error(refresh(t.refresh()), 401, "INVALID_REFRESH_TOKEN");
        mvc.perform(get(AUTH + "/me").header("Authorization", t.bearer())).andExpect(status().isUnauthorized());
        db.update("UPDATE user_account SET status='LOCKED' WHERE id=?", other.userId());
        error(refresh(other.refresh()), 401, "INVALID_REFRESH_TOKEN");
        mvc.perform(get(AUTH + "/me").header("Authorization", other.bearer())).andExpect(status().isUnauthorized());
        var locked = loginTokens(mappedCode(identity));
        db.update("UPDATE user_account SET status='LOCKED' WHERE id=?", locked.userId());
        error(perform(post(AUTH + "/login"), Map.of("code", mappedCode(identity))), 403, "WECHAT_ACCOUNT_INACTIVE");
    }

    @Test
    void separatesBearerFromCookiesAndKeepsCurrentCookieCsrfMatrix() throws Exception {
        var web = registerWeb();
        var code = mappedCode(code());
        var t = loginTokens(code);
        mvc.perform(get(AUTH+"/me").cookie(web.access())).andExpect(status().isUnauthorized());
        mvc.perform(get(AUTH+"/me").header("Authorization", "Bearer " + web.access().getValue())).andExpect(status().isUnauthorized());
        mvc.perform(get(AUTH+"/me").cookie(new Cookie("HBTI_ACCESS", t.access()))).andExpect(status().isUnauthorized());
        mvc.perform(get(PROFILE).header("Authorization", t.bearer()).cookie(web.refresh())).andExpect(status().isUnauthorized());
        mvc.perform(get(WEB+"/session").header("Authorization", t.bearer())).andExpect(status().isUnauthorized());
        mvc.perform(get(PROFILE).header("Authorization", "Bearer invalid").cookie(web.access())).andExpect(status().isUnauthorized());
        mvc.perform(post(AUTH+"/login").header("Authorization", "Bearer invalid").contentType(APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("code", code)))).andExpect(status().isUnauthorized());
        mvc.perform(post(AUTH+"/refresh").cookie(web.refresh()).contentType(APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("refreshToken", t.refresh())))).andExpect(status().isForbidden());
        mvc.perform(post(WEB+"/refresh").cookie(web.refresh())).andExpect(status().isForbidden());
        mvc.perform(post(WEB+"/logout").cookie(web.refresh())).andExpect(status().isForbidden());
        mvc.perform(get("/api/v1/admin/foods").header("Authorization", t.bearer())).andExpect(status().isForbidden());
        mvc.perform(get("/api/v1/admin/foods").cookie(web.access())).andExpect(status().isForbidden());
        db.update("UPDATE user_account SET is_admin=TRUE WHERE id=?", web.userId());
        mvc.perform(get("/api/v1/admin/foods").cookie(web.access())).andExpect(status().isOk());
        mvc.perform(post("/api/v1/admin/foods").cookie(web.access()).contentType(APPLICATION_JSON).content("{}"))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.error.code").value("INVALID_CSRF_TOKEN"));
        mvc.perform(post(TRACK+"/days/"+today()+"/meals").cookie(web.access()).contentType(APPLICATION_JSON).content("{}"))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.error.code").value("INVALID_CSRF_TOKEN"));
        // Freeze actual legacy behavior for this task; not a claim that these cookie-only writes ought to skip CSRF.
        mvc.perform(put(PROFILE).cookie(web.access()).contentType(APPLICATION_JSON).content("{}"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void concurrentFirstLoginsRollBackTheLosingAccountAndResolveTheWinner() throws Exception {
        var identity = code();
        var barrier = new CyclicBarrier(2);
        var first = concurrentCode(identity, barrier);
        var second = concurrentCode(identity, barrier);
        var executor = Executors.newFixedThreadPool(2);
        try {
            var a = executor.submit(() -> loginTokens(first));
            var b = executor.submit(() -> loginTokens(second));
            var left = a.get(25, TimeUnit.SECONDS);
            var right = b.get(25, TimeUnit.SECONDS);
            assertThat(left.userId()).isEqualTo(right.userId());
            assertThat(left.sessionId()).isNotEqualTo(right.sessionId());
            assertThat(db.queryForObject("SELECT COUNT(*) FROM wechat_identity WHERE user_id=?", Integer.class, left.userId())).isOne();
            assertThat(db.queryForObject("""
                    SELECT COUNT(*) FROM user_account ua WHERE ua.normalized_email LIKE 'wechat:%'
                    AND NOT EXISTS (SELECT 1 FROM wechat_identity wi WHERE wi.user_id=ua.id)
                    """, Integer.class)).isZero();
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    void concurrentBindingToDifferentWebAccountsHasExactlyOneWinner() throws Exception {
        var one = registerWeb();
        var two = registerWeb();
        var identity = code();
        var barrier = new CyclicBarrier(2);
        var first = concurrentCode(identity, barrier);
        var second = concurrentCode(identity, barrier);
        var executor = Executors.newFixedThreadPool(2);
        try {
            var a = executor.submit(() -> bind(first, one.email(), PASS).andReturn().getResponse().getStatus());
            var b = executor.submit(() -> bind(second, two.email(), PASS).andReturn().getResponse().getStatus());
            assertThat(List.of(a.get(25, TimeUnit.SECONDS), b.get(25, TimeUnit.SECONDS))).containsExactlyInAnyOrder(200, 409);
            assertThat(db.queryForObject("SELECT COUNT(*) FROM wechat_identity WHERE user_id IN (?,?)", Integer.class,
                    one.userId(), two.userId())).isOne();
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    void concurrentRefreshConsumesTokenExactlyOnce() throws Exception {
        var t = loginTokens(mappedCode(code()));
        var barrier = new CyclicBarrier(2);
        var executor = Executors.newFixedThreadPool(2);
        try {
            var a = executor.submit(() -> { barrier.await(); return refresh(t.refresh()).andReturn().getResponse(); });
            var b = executor.submit(() -> { barrier.await(); return refresh(t.refresh()).andReturn().getResponse(); });
            var one = a.get(25, TimeUnit.SECONDS);
            var two = b.get(25, TimeUnit.SECONDS);
            assertThat(List.of(one.getStatus(), two.getStatus())).containsExactlyInAnyOrder(200, 401);
            var winner = tokens(json.readTree((one.getStatus() == 200 ? one : two).getContentAsByteArray()));
            assertThat(winner.sessionId()).isEqualTo(t.sessionId());
            refresh(winner.refresh()).andExpect(status().isOk());
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    void usesFoodAndMealContractsWithBearerAndEnforcesOwnershipAndVersions() throws Exception {
        var t = loginTokens(mappedCode(code()));
        var other = loginTokens(mappedCode(code()));
        saveProfile(t.bearer(), other.userId());
        saveProfile(other.bearer(), t.userId());
        var food = code();
        db.update("""
                INSERT INTO food(id, name, basis_unit, calories_kcal, protein_g, carbohydrate_g, fat_g, created_at, updated_at)
                VALUES (?, 'Wechat test oats', 'G', 350, 15, 55, 7, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                """, food);
        mvc.perform(get("/api/v1/foods/"+food).header("Authorization", t.bearer())).andExpect(status().isOk());
        var meals = TRACK+"/days/"+today()+"/meals";
        var payload = Map.of("mealType", "BREAKFAST", "items", List.of(Map.of("foodId",food,"amount",50,"unit","G")));
        var key = code();
        var created = body(perform(post(meals).header("Authorization", t.bearer()).header("Idempotency-Key", key), payload)
                .andExpect(status().isCreated()).andExpect(header().string("ETag", "\"1\"")));
        perform(post(meals).header("Authorization", t.bearer()).header("Idempotency-Key", key), payload)
                .andExpect(status().isOk()).andExpect(jsonPath("$.replayed").value(true));
        var id = created.path("mealId").asText();
        mvc.perform(delete(meals+"/"+id).header("Authorization", other.bearer()).header("If-Match","\"1\""))
                .andExpect(status().isNotFound());
        var edit = Map.of("mealType", "BREAKFAST", "items", List.of(Map.of(
                "itemId", created.at("/meal/items/0/id").asText(), "amount",75,"unit","G")));
        perform(put(meals+"/"+id).header("Authorization", t.bearer()).header("If-Match","\"1\""), edit)
                .andExpect(status().isOk()).andExpect(header().string("ETag", "\"2\""));
        mvc.perform(delete(meals+"/"+id).header("Authorization", t.bearer()).header("If-Match","\"1\""))
                .andExpect(status().isPreconditionFailed());
        mvc.perform(delete(meals+"/"+id).header("Authorization", t.bearer()).header("If-Match","\"2\""))
                .andExpect(status().isNoContent());
        mvc.perform(get(meals).header("Authorization", t.bearer())).andExpect(status().isOk())
                .andExpect(jsonPath("$.nutritionSource").value("NONE"));
    }

    @Test
    void deletionCascadesWechatIdentityAndSessionsAndExportNeverExposesSecrets() throws Exception {
        var t = loginTokens(mappedCode(code()));
        mvc.perform(get("/api/v1/account/data-export").header("Authorization", t.bearer())).andExpect(status().isOk())
                .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString(t.refresh()))));
        perform(delete("/api/v1/account").header("Authorization", t.bearer()), Map.of("confirmation", "DELETE_MY_ACCOUNT"))
                .andExpect(status().isNoContent());
        assertThat(db.queryForObject("SELECT COUNT(*) FROM wechat_identity WHERE user_id=?", Integer.class, t.userId())).isZero();
        assertThat(db.queryForObject("SELECT COUNT(*) FROM wechat_session WHERE id=?", Integer.class, t.sessionId())).isZero();
        error(refresh(t.refresh()), 401, "INVALID_REFRESH_TOKEN");
    }

    @Test
    void boundsExchangeRequestsBeforeCallingUpstream() throws Exception {
        var identity = code();
        for (int i = 0; i < 30; i++) login(mappedCode(identity));
        error(perform(post(AUTH+"/login"), Map.of("code", mappedCode(code()))), 429, "WECHAT_LOGIN_RATE_LIMITED");
        verify(wechat, times(30)).exchange(anyString());
    }

    private ResultActions perform(MockHttpServletRequestBuilder req, Map<String, ?> body) throws Exception {
        return mvc.perform(req.with(request -> { request.setRemoteAddr(address); return request; })
                .contentType(APPLICATION_JSON).content(json.writeValueAsString(body)));
    }
    private ResultActions login(String code) throws Exception {
        return perform(post(AUTH+"/login"), Map.of("code",code)).andExpect(status().isOk());
    }
    private Tokens loginTokens(String code) throws Exception { return tokens(body(login(code))); }
    private ResultActions bind(String code, String email, String password) throws Exception {
        return perform(post(AUTH+"/bind"), Map.of("code",code,"email",email,"password",password));
    }
    private ResultActions refresh(String token) throws Exception {
        return perform(post(AUTH+"/refresh"), Map.of("refreshToken", token));
    }
    private void saveProfile(String bearer, String other) throws Exception {
        perform(put(PROFILE).header("Authorization", bearer), Map.of("dateOfBirth","1992-04-20", "calculationSex","MALE",
                "heightCm",178,"currentWeightKg",82,"targetWeightKg",74,"activityLevel","LIGHT","timeZone","UTC","userId",other))
                .andExpect(status().isOk());
    }
    private WebSession registerWeb() throws Exception {
        var email = code()+"@example.test";
        var result = perform(post(WEB+"/register").with(csrf()), Map.of("email",email,"password",PASS))
                .andExpect(status().isCreated()).andReturn().getResponse();
        return new WebSession(email, json.readTree(result.getContentAsByteArray()).path("user").path("id").asText(),
                result.getCookie("HBTI_ACCESS"), result.getCookie("HBTI_REFRESH"));
    }
    private JsonNode body(ResultActions result) throws Exception {
        return json.readTree(result.andReturn().getResponse().getContentAsByteArray());
    }
    private static void error(ResultActions actions, int statusCode, String code) throws Exception {
        actions.andExpect(status().is(statusCode)).andExpect(jsonPath("$.error.code").value(code));
    }
    private static Tokens tokens(JsonNode node) {
        return new Tokens(node.path("userId").asText(), node.path("sessionId").asText(), node.path("accessToken").asText(),
                node.path("refreshToken").asText(), node.path("profileInitializationRequired").asBoolean());
    }
    private static String code() { return UUID.randomUUID().toString(); }
    private static String today() { return LocalDate.now(ZoneOffset.UTC).toString(); }
    private String mappedCode(String identity) {
        var code = code(); when(wechat.exchange(code)).thenReturn(identity); return code;
    }
    private String concurrentCode(String identity, CyclicBarrier barrier) {
        var code = code(); when(wechat.exchange(code)).thenAnswer(invocation -> {
            barrier.await(12, TimeUnit.SECONDS); return identity;
        }); return code;
    }
    private record WebSession(String email, String userId, Cookie access, Cookie refresh) { }
    private record Tokens(String userId, String sessionId, String access, String refresh, boolean initialize) {
        String bearer() { return "Bearer " + access; }
    }
}
