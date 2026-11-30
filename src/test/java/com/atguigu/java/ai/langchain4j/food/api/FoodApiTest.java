package com.atguigu.java.ai.langchain4j.food.api;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.langchain4j.model.chat.ChatLanguageModel;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.util.List;
import java.util.Locale;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class FoodApiTest {
    private static final String FOODS = "/api/v1/foods";
    private static final String ADMIN_FOODS = "/api/v1/admin/foods";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @MockBean(name = "chatModel") ChatLanguageModel chatModel;

    @Test
    void anonymousRequestsAreRejectedWithOrWithoutCsrf() throws Exception {
        Csrf csrf = csrf();
        mvc.perform(get(FOODS)).andExpect(status().isUnauthorized());
        mvc.perform(get(FOODS + "/" + UUID.randomUUID())).andExpect(status().isUnauthorized());
        mvc.perform(get(ADMIN_FOODS)).andExpect(status().isUnauthorized());
        mvc.perform(post(ADMIN_FOODS)).andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error.code").value("UNAUTHENTICATED"));
        mvc.perform(csrf.apply(post(ADMIN_FOODS))).andExpect(status().isUnauthorized());
        mvc.perform(put(ADMIN_FOODS + "/" + UUID.randomUUID() + "/status")).andExpect(status().isUnauthorized());
    }

    @Test
    void ordinaryAccountCannotGrantItselfAccessOrCallAnyManagementEndpoint() throws Exception {
        Session ordinary = register();
        assertThat(jdbc.queryForObject("SELECT is_admin FROM user_account WHERE id = ?", Boolean.class, ordinary.id()))
                .isFalse();
        mvc.perform(get(ADMIN_FOODS).cookie(ordinary.access())).andExpect(status().isForbidden());
        String id = UUID.randomUUID().toString();
        for (var request : List.of(post(ADMIN_FOODS), put(ADMIN_FOODS + "/" + id), put(ADMIN_FOODS + "/" + id + "/status"))) {
            ObjectNode body = payload("Forbidden").put("userId", UUID.randomUUID().toString()).put("isAdmin", true);
            mvc.perform(write(request, ordinary, body)).andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.error.code").value("FORBIDDEN"));
        }
    }

    @Test
    void administratorCanMaintainSharedFoodAndEveryOperationIsAudited() throws Exception {
        Session admin = register();
        Session reader = register();
        setAdmin(admin, true); // The already-issued access cookie is deliberately reused.
        String name = "Lifecycle-" + UUID.randomUUID();
        String id = create(admin, payload(name));
        mvc.perform(get(FOODS + "/" + id).cookie(reader.access())).andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value(name)).andExpect(jsonPath("$.basisQuantity").value(100))
                .andExpect(jsonPath("$.basisUnit").value("G"));

        mvc.perform(write(put(ADMIN_FOODS + "/" + id), admin,
                        payload(name + " updated").put("basisUnit", "ML").put("brand", "Example").put("sodiumMg", 1.125)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.basisUnit").value("ML"))
                .andExpect(jsonPath("$.brand").value("Example")).andExpect(jsonPath("$.sodiumMg").value(1.125));

        mvc.perform(write(put(ADMIN_FOODS + "/" + id + "/status"), admin, json.createObjectNode().put("active", false)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.active").value(false));
        mvc.perform(get(FOODS + "/" + id).cookie(reader.access())).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error.code").value("FOOD_NOT_FOUND"));
        mvc.perform(get(FOODS).cookie(reader.access()).param("keyword", name).param("active", "true"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.totalItems").value(0));
        mvc.perform(get(ADMIN_FOODS).cookie(admin.access()).param("keyword", name).param("active", "false"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].id").value(id))
                .andExpect(jsonPath("$.items[0].active").value(false));
        mvc.perform(get(ADMIN_FOODS).cookie(admin.access()).param("keyword", name))
                .andExpect(status().isOk()).andExpect(jsonPath("$.totalItems").value(1));

        mvc.perform(write(put(ADMIN_FOODS + "/" + id), admin, payload(name)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.active").value(false));
        mvc.perform(write(put(ADMIN_FOODS + "/" + id + "/status"), admin, json.createObjectNode().put("active", true)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.active").value(true));
        mvc.perform(get(FOODS + "/" + id).cookie(reader.access())).andExpect(status().isOk());

        List<String> events = jdbc.query("""
                SELECT event_type, details FROM audit_event
                WHERE user_id = ? AND event_type LIKE 'FOOD%' AND success = TRUE ORDER BY id
                """, (row, index) -> {
            assertThat(row.getString("details")).contains("\"foodId\":\"" + id + "\"");
            return row.getString("event_type");
        }, admin.id());
        assertThat(events).containsExactly("FOOD_CREATED", "FOOD_UPDATED", "FOOD_DISABLED", "FOOD_UPDATED", "FOOD_ENABLED");

        mvc.perform(write(put(ADMIN_FOODS + "/" + UUID.randomUUID()), admin, payload(name)))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.error.code").value("FOOD_NOT_FOUND"));
    }

    @Test
    void revocationAppliesToExistingAccessCookieAndMissingCsrfStillBlocksAdministrator() throws Exception {
        Session admin = register();
        setAdmin(admin, true);
        String id = create(admin, payload("Revoke-" + UUID.randomUUID()));
        mvc.perform(post(ADMIN_FOODS).cookie(admin.access()).contentType(APPLICATION_JSON).content(payload("No CSRF").toString()))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.error.code").value("INVALID_CSRF_TOKEN"));
        setAdmin(admin, false);
        mvc.perform(get(ADMIN_FOODS).cookie(admin.access())).andExpect(status().isForbidden());
        mvc.perform(write(put(ADMIN_FOODS + "/" + id + "/status"), admin, json.createObjectNode().put("active", false)))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.error.code").value("FORBIDDEN"));
        mvc.perform(get(FOODS + "/" + id).cookie(admin.access())).andExpect(status().isOk());
    }

    @Test
    void searchesNameLiterallyAndPaginatesWithIdAsTieBreaker() throws Exception {
        Session admin = register();
        setAdmin(admin, true);
        String prefix = "FoodSearch-" + UUID.randomUUID();
        String first = create(admin, payload(prefix + " A_100%"));
        String second = create(admin, payload(prefix + " A_100%"));
        String third = create(admin, payload(prefix + " B"));
        create(admin, payload(prefix + " AX100Z"));
        String chinese = create(admin, payload(prefix + " \u71D5\u9EA6"));
        mvc.perform(get(FOODS).cookie(admin.access()).param("keyword", prefix + " \u71D5"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].id").value(chinese));
        List<String> tied = List.of(first, second).stream().sorted().toList();

        for (int i = 0; i < tied.size(); i++) {
            mvc.perform(get(FOODS).cookie(admin.access()).param("keyword", prefix.toUpperCase(Locale.ROOT) + " a_100%")
                            .param("page", String.valueOf(i)).param("pageSize", "1"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.page").value(i))
                    .andExpect(jsonPath("$.pageSize").value(1)).andExpect(jsonPath("$.totalItems").value(2))
                    .andExpect(jsonPath("$.items[0].id").value(tied.get(i)));
        }
        mvc.perform(get(FOODS).cookie(admin.access()).param("keyword", prefix + " B"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].id").value(third));
        mvc.perform(get(FOODS).cookie(admin.access()).param("keyword", prefix + " A_100%")
                        .param("page", "2").param("pageSize", "1"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty())
                .andExpect(jsonPath("$.totalItems").value(2));
    }

    @Test
    void rejectsInvalidQueryParametersAndFoodDataWithConsistentErrors() throws Exception {
        Session admin = register();
        setAdmin(admin, true);
        for (var parameter : List.of(new String[]{"page", "-1"}, new String[]{"page", "NaN"},
                new String[]{"pageSize", "101"}, new String[]{"keyword", "A".repeat(161)}, new String[]{"active", "false"})) {
            mvc.perform(get(FOODS).cookie(admin.access()).param(parameter[0], parameter[1]))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error.code").value("INVALID_REQUEST"));
        }
        mvc.perform(get(ADMIN_FOODS).cookie(admin.access()).param("active", "maybe")).andExpect(status().isBadRequest());
        mvc.perform(get(FOODS + "/1-1-1-1-1").cookie(admin.access())).andExpect(status().isBadRequest());
        for (ObjectNode body : List.of(payload("   "), payload("Bad unit").put("basisUnit", "KG"),
                payload("Wrong quantity").put("basisQuantity", 100.5), payload("Negative").put("proteinG", -1),
                payload("Out of range").put("sodiumMg", 100001), payload("Precision").put("fatG", 0.0001),
                payload("Missing field").putNull("caloriesKcal"))) {
            mvc.perform(write(post(ADMIN_FOODS), admin, body)).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"));
        }
        String id = create(admin, payload("Validate-" + UUID.randomUUID()));
        mvc.perform(write(put(ADMIN_FOODS + "/" + id), admin, payload("Bad edit").put("caloriesKcal", -0.1)))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").exists());
        mvc.perform(write(put(ADMIN_FOODS + "/" + id + "/status"), admin, json.createObjectNode()))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").exists());
    }

    private String create(Session admin, ObjectNode body) throws Exception {
        MvcResult result = mvc.perform(write(post(ADMIN_FOODS), admin, body)).andExpect(status().isCreated())
                .andExpect(header().exists("Location")).andExpect(jsonPath("$.active").value(true)).andReturn();
        String id = response(result).path("id").asText();
        assertThat(result.getResponse().getHeader("Location")).isEqualTo(FOODS + "/" + id);
        return id;
    }

    private Session register() throws Exception {
        Csrf token = csrf();
        ObjectNode body = json.createObjectNode().put("email", "food-" + UUID.randomUUID() + "@example.test")
                .put("password", "correct horse battery staple").put("isAdmin", true);
        MvcResult result = mvc.perform(token.apply(post("/api/v1/auth/register")).contentType(APPLICATION_JSON)
                        .content(body.toString())).andExpect(status().isCreated()).andReturn();
        Cookie access = result.getResponse().getCookie("HBTI_ACCESS");
        assertThat(access).isNotNull();
        return new Session(response(result).path("user").path("id").asText(), access, token);
    }

    private Csrf csrf() throws Exception {
        MvcResult result = mvc.perform(get("/api/v1/auth/csrf")).andExpect(status().isOk()).andReturn();
        JsonNode body = response(result);
        Cookie cookie = result.getResponse().getCookie("XSRF-TOKEN");
        assertThat(cookie).isNotNull();
        return new Csrf(cookie, body.path("headerName").asText(), body.path("token").asText());
    }

    private void setAdmin(Session session, boolean admin) {
        assertThat(jdbc.update("UPDATE user_account SET is_admin = ? WHERE id = ?", admin, session.id())).isEqualTo(1);
    }

    private JsonNode response(MvcResult result) throws Exception {
        return json.readTree(result.getResponse().getContentAsByteArray());
    }

    private MockHttpServletRequestBuilder write(MockHttpServletRequestBuilder request, Session session, ObjectNode body) {
        // MockMvc cookie(...) replaces its previous cookie list.
        return request.cookie(session.access(), session.csrf().cookie()).header(session.csrf().header(), session.csrf().token())
                .contentType(APPLICATION_JSON).content(body.toString());
    }

    private ObjectNode payload(String name) {
        return json.createObjectNode().put("name", name).put("basisQuantity", 100).put("basisUnit", "G")
                .put("caloriesKcal", 120.25).put("proteinG", 3.25).put("carbohydrateG", 25).put("fatG", 1.25);
    }

    private record Session(String id, Cookie access, Csrf csrf) { }
    private record Csrf(Cookie cookie, String header, String token) {
        MockHttpServletRequestBuilder apply(MockHttpServletRequestBuilder request) {
            return request.cookie(cookie).header(header, token);
        }
    }
}
