package com.atguigu.java.ai.langchain4j.tracking;

import com.atguigu.java.ai.langchain4j.food.FoodBasisUnit;
import com.atguigu.java.ai.langchain4j.food.FoodDetails;
import com.atguigu.java.ai.langchain4j.food.FoodService;
import com.atguigu.java.ai.langchain4j.identity.AccountDeletionService;
import com.atguigu.java.ai.langchain4j.identity.AccountRegistrationService;
import com.atguigu.java.ai.langchain4j.identity.RegisterAccountCommand;
import com.atguigu.java.ai.langchain4j.profile.ActivityLevel;
import com.atguigu.java.ai.langchain4j.profile.CalculationSex;
import com.atguigu.java.ai.langchain4j.profile.ProfileService;
import com.atguigu.java.ai.langchain4j.profile.SaveProfileCommand;
import dev.langchain4j.model.chat.ChatLanguageModel;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest
@ActiveProfiles("test")
@EnabledIfEnvironmentVariable(named = "MEAL_MYSQL_TEST_URL", matches = ".+")
class MealMysqlConcurrencyTest {
    @DynamicPropertySource
    static void database(DynamicPropertyRegistry properties) {
        properties.add("spring.datasource.url", () -> System.getenv("MEAL_MYSQL_TEST_URL"));
        properties.add("spring.datasource.username", () -> System.getenv("MEAL_MYSQL_USER"));
        properties.add("spring.datasource.password", () -> System.getenv("MEAL_MYSQL_PASSWORD"));
        properties.add("spring.datasource.driver-class-name", () -> "com.mysql.cj.jdbc.Driver");
        properties.add("spring.datasource.hikari.transaction-isolation", () -> "TRANSACTION_REPEATABLE_READ");
    }

    @Autowired MealService meals;
    @Autowired DailyTrackingService daily;
    @Autowired FoodService foods;
    @Autowired ProfileService profiles;
    @Autowired AccountRegistrationService registration;
    @Autowired AccountDeletionService deletion;
    @Autowired PlatformTransactionManager transactions;
    @Autowired JdbcTemplate sql;
    @Autowired Clock clock;
    @MockBean(name = "chatModel") ChatLanguageModel chatModel;

    @BeforeEach
    void verifyDatabase() {
        assertThat(sql.queryForObject("SELECT VERSION()", String.class)).startsWith("8.0.");
        assertThat(sql.queryForObject("SELECT @@transaction_isolation", String.class)).isEqualTo("REPEATABLE-READ");
    }

    @Test
    void firstMealCommitsAndConcurrentLegacyWriteFindsConflict() throws Exception {
        String user = user();
        UUID food = food();
        var result = race("user_account", () -> meals.create(user, today(), "first", meal(food, "100")),
                () -> manual(user));
        assertThat(result.first()).isInstanceOf(MealDetails.Created.class);
        assertThat(result.second()).isInstanceOf(TrackingDateConflictException.class);
        assertThat(meals.day(user, today()).nutritionSource()).isEqualTo(NutritionSource.MEALS);
        assertThat(meals.day(user, today()).meals()).hasSize(1);
    }

    @Test
    void manualCommitsAndConcurrentFirstMealLeavesNoPartialData() throws Exception {
        String user = user();
        UUID food = food();
        var result = race("user_account", () -> manual(user),
                () -> meals.create(user, today(), "first", meal(food, "100")));
        assertThat(result.first()).isInstanceOf(TrackingWrite.class);
        assertReason(result.second(), MealException.Reason.SOURCE_CONFLICT);
        assertThat(meals.day(user, today()).nutritionSource()).isEqualTo(NutritionSource.MANUAL);
        assertThat(meals.day(user, today()).meals()).isEmpty();
        assertThat(count("meal_create_request", "user_id", user)).isZero();
    }

    @Test
    void concurrentMealCreatesDoNotLoseSummaryUpdates() throws Exception {
        String user = user();
        UUID food = food();
        var result = race("user_account", () -> meals.create(user, today(), "first", meal(food, "100")),
                () -> meals.create(user, today(), "second", meal(food, "150")));
        assertThat(result.first()).isInstanceOf(MealDetails.Created.class);
        assertThat(result.second()).isInstanceOf(MealDetails.Created.class);
        var day = meals.day(user, today());
        assertThat(day.meals()).hasSize(2);
        assertThat(day.nutrition().energyKcal()).isEqualTo(250);
        // Multiple MEALS projections for one user must not conflict on the old unique key.
        meals.create(user, today().minusDays(1), "another-day", meal(food, "25"));
    }

    @Test
    void concurrentEditsWithSameOldVersionCanOnlyCommitOne() throws Exception {
        String user = user();
        UUID food = food();
        var created = meals.create(user, today(), "first", meal(food, "100"));
        var id = UUID.fromString(created.mealId());
        var item = UUID.fromString(created.meal().items().get(0).id());
        var result = race("user_account", () -> meals.update(user, today(), id, 1, portion(item, "25")),
                () -> meals.update(user, today(), id, 1, portion(item, "300")));
        assertThat(result.first()).isInstanceOf(MealDetails.class);
        assertReason(result.second(), MealException.Reason.VERSION_CONFLICT);
        assertThat(meals.day(user, today()).nutrition().energyKcal()).isEqualTo(25);
    }

    @Test
    void readsCommittedDirectoryEditBeforeTakingSnapshot() throws Exception {
        String user = user();
        UUID food = food();
        var result = race("food", () -> foods.update(food, foodDetails("New", "150")),
                () -> meals.create(user, today(), "first", meal(food, "100")));
        assertThat(result.second()).isInstanceOf(MealDetails.Created.class);
        assertThat(meals.day(user, today()).meals().get(0).items().get(0).snapshot().name()).isEqualTo("New");
        assertThat(meals.day(user, today()).nutrition().energyKcal()).isEqualTo(150);
    }

    @Test
    void refusesFoodThatWasDisabledBeforeSnapshotAndPreservesAlreadyCommittedSnapshot() throws Exception {
        String user = user();
        UUID disabled = food();
        UUID recorded = food();
        var before = race("food", () -> foods.setActive(disabled, false),
                () -> meals.create(user, today(), "disabled", meal(disabled, "100")));
        assertReason(before.second(), MealException.Reason.FOOD_UNAVAILABLE);
        assertThat(meals.day(user, today()).nutritionSource()).isEqualTo(NutritionSource.NONE);
        var after = race("food", () -> meals.create(user, today(), "recorded", meal(recorded, "100")),
                () -> foods.setActive(recorded, false));
        assertThat(after.second()).isInstanceOf(com.atguigu.java.ai.langchain4j.food.Food.class);
        assertThat(meals.day(user, today()).meals().get(0).items().get(0).snapshot().name()).isEqualTo("Original");
    }

    @Test
    void accountDeletionRacesMealWritesInBothOrdersWithoutOrphans() throws Exception {
        String first = user();
        UUID food = food();
        var writeFirst = race("user_account", () -> meals.create(first, today(), "first", meal(food, "100")),
                () -> delete(first));
        assertThat(writeFirst.first()).isInstanceOf(MealDetails.Created.class);
        assertThat(writeFirst.second()).isEqualTo("deleted");
        assertClean(first, food);
        String second = user();
        var deleteFirst = race("user_account", () -> delete(second),
                () -> meals.create(second, today(), "first", meal(food, "100")));
        assertThat(deleteFirst.second()).isInstanceOf(InvalidTrackingRequestException.class);
        assertClean(second, food);
    }

    // Hold the first service's real transaction open until the second connection is observed waiting in InnoDB.
    private RaceResult race(String table, Supplier<?> first, Supplier<?> second) throws Exception {
        var hold = new CountDownLatch(1);
        var staged = new CountDownLatch(1);
        var pool = Executors.newFixedThreadPool(2);
        try {
            var left = pool.submit(() -> new TransactionTemplate(transactions).execute(status -> {
                Object result = first.get();
                staged.countDown();
                await(hold);
                return result;
            }));
            assertThat(staged.await(10, TimeUnit.SECONDS)).as("first transaction reached its commit gate").isTrue();
            var right = pool.submit(() -> {
                try { return second.get(); } catch (RuntimeException e) { return e; }
            });
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(8);
            boolean waiting = false;
            while (!right.isDone() && System.nanoTime() < deadline) {
                waiting = sql.queryForObject("""
                        SELECT COUNT(*) FROM performance_schema.data_lock_waits w
                        JOIN performance_schema.data_locks l ON l.ENGINE_LOCK_ID = w.REQUESTING_ENGINE_LOCK_ID
                        WHERE l.OBJECT_SCHEMA = DATABASE() AND l.OBJECT_NAME = ?
                        """, Integer.class, table) > 0;
                if (waiting) break;
                Thread.sleep(20);
            }
            assertThat(waiting).as("second transaction waited on MySQL %s row lock", table).isTrue();
            hold.countDown();
            return new RaceResult(left.get(10, TimeUnit.SECONDS), right.get(10, TimeUnit.SECONDS));
        } finally {
            hold.countDown();
            pool.shutdownNow();
            pool.awaitTermination(10, TimeUnit.SECONDS);
        }
    }

    private void assertClean(String user, UUID food) {
        assertThat(count("meal", "user_id", user)).isZero();
        assertThat(count("meal_create_request", "user_id", user)).isZero();
        assertThat(count("nutrition_log", "user_id", user)).isZero();
        assertThat(count("meal_item", "food_id", food.toString())).isZero();
        assertThat(foods.getActive(food)).isNotNull();
    }

    private Integer count(String table, String column, String value) {
        return sql.queryForObject("SELECT COUNT(*) FROM " + table + " WHERE " + column + " = ?", Integer.class, value);
    }
    private void assertReason(Object failure, MealException.Reason reason) {
        assertThat(failure).isInstanceOfSatisfying(MealException.class, e -> assertThat(e.reason()).isEqualTo(reason));
    }
    private void await(CountDownLatch latch) {
        try {
            if (!latch.await(20, TimeUnit.SECONDS)) throw new AssertionError("Commit gate was not released");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }
    private String delete(String user) { deletion.delete(user, AccountDeletionService.CONFIRMATION); return "deleted"; }
    private TrackingWrite<NutritionLog> manual(String user) {
        return daily.recordNutrition(user, "manual", new NutritionCommand(today(), 500,
                BigDecimal.ONE, BigDecimal.ONE, BigDecimal.ONE));
    }
    private MealCommand meal(UUID food, String amount) {
        return new MealCommand(Meal.Type.SNACK, null, List.of(new MealCommand.Item(null, food,
                new BigDecimal(amount), FoodBasisUnit.G)));
    }
    private MealCommand portion(UUID item, String amount) {
        return new MealCommand(Meal.Type.SNACK, null, List.of(new MealCommand.Item(item, null,
                new BigDecimal(amount), FoodBasisUnit.G)));
    }
    private UUID food() { return UUID.fromString(foods.create(foodDetails("Original", "100")).id()); }
    private FoodDetails foodDetails(String name, String calories) {
        return new FoodDetails(name, null, null, FoodBasisUnit.G, new BigDecimal(calories),
                BigDecimal.ONE, BigDecimal.ONE, BigDecimal.ONE, null, null, null, null);
    }
    private String user() {
        String id = registration.register(new RegisterAccountCommand(UUID.randomUUID() + "@example.test",
                "correct horse battery staple")).id();
        profiles.save(id, new SaveProfileCommand(LocalDate.of(1990, 1, 1), CalculationSex.FEMALE,
                170, 70, 60, ActivityLevel.MODERATE, "UTC"));
        return id;
    }
    private LocalDate today() { return LocalDate.now(clock.withZone(ZoneOffset.UTC)); }
    private record RaceResult(Object first, Object second) { }
}
