package com.atguigu.java.ai.langchain4j.tracking.api;

import com.atguigu.java.ai.langchain4j.food.FoodBasisUnit;
import com.atguigu.java.ai.langchain4j.food.FoodDetails;
import com.atguigu.java.ai.langchain4j.food.FoodService;
import com.atguigu.java.ai.langchain4j.profile.ActivityLevel;
import com.atguigu.java.ai.langchain4j.profile.CalculationSex;
import com.atguigu.java.ai.langchain4j.profile.ProfileService;
import com.atguigu.java.ai.langchain4j.profile.SaveProfileCommand;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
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

import java.math.BigDecimal;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class MealApiTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired FoodService foodService;
    @Autowired ProfileService profiles;
    @Autowired Clock clock;
    @Autowired JdbcTemplate sql;
    @MockBean(name = "chatModel") ChatLanguageModel chatModel;

    @Test
    void snapshotsAndExactTotalsSurviveDirectoryChangesAndLastDeleteRestoresNone() throws Exception {
        var owner = register();
        var food = food("Original", FoodBasisUnit.G, "100", null);
        var drink = food("Drink", FoodBasisUnit.ML, "50", BigDecimal.ONE);
        String meals = mealsPath();
        String create = meal(item(food, "62.5", "G") + "," + item(drink, "200", "ML"));
        var firstResult = mvc.perform(owner.write(post(meals)).header("Idempotency-Key", "first")
                        .content(create)).andExpect(status().isCreated()).andExpect(header().string("ETag", "\"1\""))
                .andExpect(jsonPath("$.meal.items[0].snapshot.brand").value("Test brand"))
                .andExpect(jsonPath("$.meal.items[0].snapshot.calculationVersion").value(1))
                .andExpect(jsonPath("$.meal.items[0].contribution.energyKcal").value(62.5))
                .andExpect(jsonPath("$.meal.items[0].snapshot.caloriesKcal").value(100))
                .andExpect(jsonPath("$.meal.subtotal.fiberG").isEmpty()).andReturn();
        JsonNode first = body(firstResult);
        String id = first.path("mealId").asText();
        String firstItem = first.at("/meal/items/0/id").asText();
        String second = body(mvc.perform(owner.write(post(meals)).header("Idempotency-Key", "second")
                        .content(meal(item(drink, "20", "ML")))).andExpect(status().isCreated()).andReturn())
                .path("mealId").asText();
        mvc.perform(get(meals).cookie(owner.access())).andExpect(jsonPath("$.nutritionSource").value("MEALS"))
                .andExpect(jsonPath("$.meals.length()").value(2)).andExpect(jsonPath("$.nutrition.energyKcal").value(173));
        foodService.update(UUID.fromString(food), details("Renamed", FoodBasisUnit.ML, "1000", BigDecimal.ONE));
        foodService.setActive(UUID.fromString(food), false);
        mvc.perform(get(meals).cookie(owner.access())).andExpect(jsonPath("$.meals[0].items[0].snapshot.name").value("Original"));
        mvc.perform(owner.write(put(meals + "/" + id)).header("If-Match", "\"1\"")
                        .content(meal("{\"itemId\":\"" + firstItem + "\",\"amount\":80,\"unit\":\"G\"}")))
                .andExpect(status().isOk()).andExpect(header().string("ETag", "\"2\""))
                .andExpect(jsonPath("$.items[0].snapshot.name").value("Original"))
                .andExpect(jsonPath("$.items[0].snapshot.basisUnit").value("G"))
                .andExpect(jsonPath("$.subtotal.energyKcal").value(80));
        mvc.perform(owner.write(put(meals + "/" + id)).header("If-Match", "\"1\"").content(create))
                .andExpect(status().isPreconditionFailed());
        mvc.perform(owner.write(put(meals + "/" + id)).header("If-Match", "\"2\"")
                        .content(meal("{" + "\"itemId\":\"" + firstItem + "\"," + item(drink, "150", "ML").substring(1))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].id").value(firstItem))
                .andExpect(jsonPath("$.items[0].snapshot.name").value("Drink"));
        mvc.perform(owner.write(delete(meals + "/" + second)).header("If-Match", "\"1\""))
                .andExpect(status().isNoContent());
        mvc.perform(get(meals).cookie(owner.access())).andExpect(jsonPath("$.nutrition.energyKcal").value(75));
        mvc.perform(get(meals.replace("/meals", "")).cookie(owner.access()))
                .andExpect(jsonPath("$.nutrition.energyKcal").value(75))
                .andExpect(jsonPath("$.nutrition.entrySource").doesNotExist());
        mvc.perform(owner.write(delete(meals + "/" + id)).header("If-Match", "\"3\""))
                .andExpect(status().isNoContent());
        mvc.perform(get(meals).cookie(owner.access())).andExpect(jsonPath("$.nutritionSource").value("NONE"))
                .andExpect(jsonPath("$.nutrition").isEmpty()).andExpect(jsonPath("$.meals.length()").value(0));
        mvc.perform(owner.write(post(meals)).header("Idempotency-Key", "first").content(create))
                .andExpect(status().isOk()).andExpect(jsonPath("$.mealId").value(id))
                .andExpect(jsonPath("$.replayed").value(true)).andExpect(jsonPath("$.meal").isEmpty());
    }

    @Test
    void manualAndMealsCannotOverwriteEachOtherAndFailedWritesDoNotLeaveRows() throws Exception {
        var owner = register();
        String food = food("Energy", FoodBasisUnit.G, "2000", BigDecimal.ONE);
        String manual = "/api/v1/tracking/nutrition";
        LocalDate date = today();
        String previousMeals = mealsPath(date.minusDays(1));
        mvc.perform(owner.write(post(manual)).header("Idempotency-Key", "manual").content(manual(date.minusDays(1))))
                .andExpect(status().isCreated());
        mvc.perform(owner.write(post(previousMeals)).header("Idempotency-Key", "conflict").content(meal(item(food, "1", "G"))))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error.code").value("MEAL_NUTRITION_SOURCE_CONFLICT"));
        mvc.perform(get(previousMeals).cookie(owner.access())).andExpect(jsonPath("$.nutritionSource").value("MANUAL"))
                .andExpect(jsonPath("$.nutrition.energyKcal").value(42)).andExpect(jsonPath("$.meals.length()").value(0));
        mvc.perform(owner.write(post(mealsPath())).header("Idempotency-Key", "same").content(meal(item(food, "1", "ML"))))
                .andExpect(status().isBadRequest());
        mvc.perform(owner.write(post(mealsPath())).header("Idempotency-Key", "same").content(meal(item(food, "500.001", "G"))))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error.code").value("MEAL_LIMIT_EXCEEDED"));
        mvc.perform(get(mealsPath()).cookie(owner.access())).andExpect(jsonPath("$.nutritionSource").value("NONE"));
        assertThat(sql.queryForObject("SELECT COUNT(*) FROM meal WHERE user_id = ?", Integer.class, owner.id())).isZero();
        assertThat(sql.queryForObject("SELECT COUNT(*) FROM meal_create_request WHERE user_id = ?", Integer.class, owner.id())).isZero();
        String valid = meal(item(food, "1", "G"));
        String mealId = body(mvc.perform(owner.write(post(mealsPath())).header("Idempotency-Key", "same").content(valid))
                .andExpect(status().isCreated()).andReturn()).path("mealId").asText();
        mvc.perform(owner.write(post(mealsPath())).header("Idempotency-Key", "same").content(valid))
                .andExpect(status().isOk()).andExpect(jsonPath("$.mealId").value(mealId));
        mvc.perform(owner.write(post(mealsPath())).header("Idempotency-Key", "same").content(meal(item(food, "2", "G"))))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error.code").value("TRACKING_IDEMPOTENCY_CONFLICT"));
        mvc.perform(owner.write(post(manual)).header("Idempotency-Key", "today-manual").content(manual(date)))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error.code").value("TRACKING_DATE_CONFLICT"));
    }

    @Test
    void authenticatesCookieWritesWithRealCsrfAndKeepsBearerOnlyClientsWorking() throws Exception {
        var owner = register();
        var other = register();
        String food = food("Owned", FoodBasisUnit.G, "80", BigDecimal.ONE);
        String input = meal(item(food, "100", "G"));
        String path = mealsPath();
        mvc.perform(get(path)).andExpect(status().isUnauthorized());
        mvc.perform(post(path)).andExpect(status().isUnauthorized());
        mvc.perform(post(path).cookie(owner.access()).contentType(APPLICATION_JSON).content(input))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.error.code").value("INVALID_CSRF_TOKEN"));
        mvc.perform(post(path).cookie(owner.access(), owner.csrf().cookie()).header(owner.csrf().header(), "wrong")
                        .contentType(APPLICATION_JSON).content(input)).andExpect(status().isForbidden());
        String id = body(mvc.perform(post(path).header("Authorization", "Bearer " + owner.access().getValue())
                        .header("Idempotency-Key", "bearer").contentType(APPLICATION_JSON).content(input))
                .andExpect(status().isCreated()).andReturn()).path("mealId").asText();
        String record = path + "/" + id;
        mvc.perform(put(record).cookie(owner.access())).andExpect(status().isForbidden());
        mvc.perform(delete(record).cookie(owner.access()).header("Authorization", "Bearer " + owner.access().getValue()))
                .andExpect(status().isForbidden());
        mvc.perform(get(path).cookie(other.access())).andExpect(jsonPath("$.meals.length()").value(0));
        mvc.perform(other.write(put(record)).header("If-Match", "\"1\"").content(input)).andExpect(status().isNotFound());
        mvc.perform(other.write(delete(record)).header("If-Match", "\"1\"")).andExpect(status().isNotFound());
        mvc.perform(owner.write(delete(record))).andExpect(status().isPreconditionRequired());
        mvc.perform(get("/api/v1/account/data-export").cookie(owner.access()))
                .andExpect(jsonPath("$.meals[0].items[0].snapshot.name").value("Owned"))
                .andExpect(jsonPath("$.nutritionLogs[0].energyKcal").value(80));
        mvc.perform(owner.write(delete("/api/v1/account")).content("{\"confirmation\":\"DELETE_MY_ACCOUNT\"}"))
                .andExpect(status().isNoContent());
        assertThat(sql.queryForObject("SELECT COUNT(*) FROM meal_item WHERE food_id = ?", Integer.class, food)).isZero();
        assertThat(sql.queryForObject("SELECT COUNT(*) FROM meal_create_request WHERE user_id = ?", Integer.class, owner.id())).isZero();
        assertThat(foodService.getActive(UUID.fromString(food)).name()).isEqualTo("Owned");
    }

    @Test
    void corsAllowsVersionHeaderOnlyForMealRoutesAndInputsRejectOrdinalEnums() throws Exception {
        String record = mealsPath() + "/" + UUID.randomUUID();
        mvc.perform(options(record).header("Origin", "http://localhost:5173")
                        .header("Access-Control-Request-Method", "PUT")
                        .header("Access-Control-Request-Headers", "If-Match,X-XSRF-TOKEN"))
                .andExpect(status().isOk()).andExpect(header().string("Access-Control-Allow-Headers", containsString("If-Match")))
                .andExpect(header().string("Access-Control-Expose-Headers", containsString("ETag")));
        mvc.perform(options("/api/v1/tracking/nutrition").header("Origin", "http://localhost:5173")
                        .header("Access-Control-Request-Method", "POST")
                        .header("Access-Control-Request-Headers", "If-Match"))
                .andExpect(status().isForbidden());
        var owner = register();
        String food = food("Food", FoodBasisUnit.G, "100", null);
        mvc.perform(owner.write(post(mealsPath())).header("Idempotency-Key", "enum")
                        .content(meal(item(food, "1", "G")).replace("\"G\"", "0")))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"));
    }

    private Session register() throws Exception {
        var csrfResult = mvc.perform(get("/api/v1/auth/csrf")).andExpect(status().isOk()).andReturn();
        var csrf = new Csrf(csrfResult.getResponse().getCookie("XSRF-TOKEN"), body(csrfResult).path("headerName").asText(),
                body(csrfResult).path("token").asText());
        var response = mvc.perform(post("/api/v1/auth/register").cookie(csrf.cookie()).header(csrf.header(), csrf.token())
                        .contentType(APPLICATION_JSON).content(json.createObjectNode().put("email", UUID.randomUUID() + "@example.test")
                                .put("password", "correct horse battery staple").toString()))
                .andExpect(status().isCreated()).andReturn();
        String id = body(response).at("/user/id").asText();
        profiles.save(id, new SaveProfileCommand(LocalDate.of(1990, 1, 1), CalculationSex.FEMALE,
                170, 70, 65, ActivityLevel.MODERATE, "UTC"));
        return new Session(id, response.getResponse().getCookie("HBTI_ACCESS"), csrf);
    }

    private LocalDate today() { return LocalDate.now(clock.withZone(ZoneOffset.UTC)); }
    private String mealsPath() { return mealsPath(today()); }
    private String mealsPath(LocalDate date) { return "/api/v1/tracking/days/" + date + "/meals"; }
    private JsonNode body(MvcResult result) throws Exception { return json.readTree(result.getResponse().getContentAsByteArray()); }
    private String food(String name, FoodBasisUnit unit, String kcal, BigDecimal fiber) {
        return foodService.create(details(name, unit, kcal, fiber)).id();
    }
    private FoodDetails details(String name, FoodBasisUnit unit, String kcal, BigDecimal fiber) {
        return new FoodDetails(name, "Test brand", null, unit, new BigDecimal(kcal), BigDecimal.ONE,
                BigDecimal.ONE, BigDecimal.ONE, fiber, null, null, null);
    }
    private String item(String id, String amount, String unit) {
        return "{\"foodId\":\"" + id + "\",\"amount\":" + amount + ",\"unit\":\"" + unit + "\",\"caloriesKcal\":999}";
    }
    private String meal(String items) { return "{\"mealType\":\"SNACK\",\"localTime\":\"14:00\",\"items\":[" + items + "]}"; }
    private String manual(LocalDate date) {
        return "{\"localDate\":\"" + date + "\",\"energyKcal\":42,\"proteinG\":1,\"carbohydrateG\":2,\"fatG\":3}";
    }
    private record Csrf(Cookie cookie, String header, String token) { }
    private record Session(String id, Cookie access, Csrf csrf) {
        MockHttpServletRequestBuilder write(MockHttpServletRequestBuilder request) {
            return request.cookie(access, csrf.cookie()).header(csrf.header(), csrf.token()).contentType(APPLICATION_JSON);
        }
    }
}
