package com.atguigu.java.ai.langchain4j.tracking;

import com.atguigu.java.ai.langchain4j.coach.streaming.CoachMetrics;
import com.atguigu.java.ai.langchain4j.coach.tool.CoachToolContext;
import com.atguigu.java.ai.langchain4j.coach.tool.CoachTools;
import com.atguigu.java.ai.langchain4j.food.FoodBasisUnit;
import com.atguigu.java.ai.langchain4j.food.FoodDetails;
import com.atguigu.java.ai.langchain4j.food.FoodService;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import org.mybatis.spring.boot.test.autoconfigure.MybatisTest;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.context.annotation.Import;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

@MybatisTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Import({MealService.class, FoodService.class})
class MealDownstreamTest extends WeeklyReviewIntegrationTestSupport {
    @Autowired MealService meals;
    @Autowired FoodService foods;
    @Autowired Clock clock;

    @Test
    void weeklyReviewKeepsHistoricalVersionsAndUsesOneNutritionFactPerDay() {
        String user = activeUser("meal-review");
        LocalDate date = today();
        UUID food = food();
        var first = meals.create(user, date, "first", meal(food, "100"));
        meals.create(user, date, "second", meal(food, "200"));
        var initial = reviews.generate(user, date).review();
        assertThat(initial.nutritionLoggedDays()).isEqualTo(1);
        var item = UUID.fromString(first.meal().items().get(0).id());
        var id = UUID.fromString(first.mealId());
        meals.update(user, date, id, 1, new MealCommand(Meal.Type.LUNCH, null,
                List.of(new MealCommand.Item(item, null, new BigDecimal("100"), FoodBasisUnit.G))));
        assertThat(reviews.generate(user, date).replayed()).isTrue();
        meals.update(user, date, id, 2, new MealCommand(Meal.Type.LUNCH, null,
                List.of(new MealCommand.Item(item, null, new BigDecimal("130"), FoodBasisUnit.G))));
        assertThat(reviews.generate(user, date).review().versionNo()).isEqualTo(initial.versionNo() + 1);
        assertThat(reviews.get(user, initial.id())).contains(initial);
    }

    @Test
    void unchangedCoachToolReadsMealProjectionAndCannotOverwriteIt() {
        String user = activeUser("meal-coach");
        LocalDate date = today();
        var context = new CoachToolContext();
        var registry = new SimpleMeterRegistry();
        var coach = new CoachTools(context, null, tracking, reviews, new CoachMetrics(registry));
        meals.create(user, date, "first", meal(food(), "100"));
        var read = context.callAs(user, "conversation", () -> coach.getDailySummary(date.toString()));
        assertThat(read.success()).isTrue();
        assertThat(((DailySummary) read.data()).nutrition().orElseThrow().energyKcal()).isEqualTo(500);
        var blocked = context.callAs(user, "conversation", () -> coach.recordNutrition(date.toString(), 800, 1.0, 2.0, 3.0));
        assertThat(blocked.code()).isEqualTo("TOOL_WRITE_FAILED");
        assertThat(meals.day(user, date).nutrition().energyKcal()).isEqualTo(500);
    }

    @Test
    void unchangedCoachToolCanStillWriteManualOnAnEmptyDate() {
        String user = activeUser("meal-coach-manual");
        LocalDate date = today().minusDays(1);
        var context = new CoachToolContext();
        var registry = new SimpleMeterRegistry();
        var coach = new CoachTools(context, null, tracking, reviews, new CoachMetrics(registry));
        var written = context.callAs(user, "conversation", () -> coach.recordNutrition(date.toString(), 800, 1.0, 2.0, 3.0));
        assertThat(written.success()).isTrue();
        assertThat(meals.day(user, date).nutritionSource()).isEqualTo(NutritionSource.MANUAL);
    }

    private LocalDate today() { return LocalDate.now(clock.withZone(ZoneId.of("Asia/Hong_Kong"))); }
    private UUID food() {
        return UUID.fromString(foods.create(new FoodDetails("Test meal food", null, null, FoodBasisUnit.G,
                new BigDecimal("500"), BigDecimal.ONE, BigDecimal.ONE, BigDecimal.ONE,
                null, null, null, null)).id());
    }
    private MealCommand meal(UUID food, String amount) {
        return new MealCommand(Meal.Type.SNACK, null, List.of(new MealCommand.Item(null, food,
                new BigDecimal(amount), FoodBasisUnit.G)));
    }
}
