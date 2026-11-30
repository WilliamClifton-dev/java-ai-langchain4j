package com.atguigu.java.ai.langchain4j.tracking;

import org.junit.jupiter.api.Test;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import static org.assertj.core.api.Assertions.*;
import static com.atguigu.java.ai.langchain4j.food.FoodBasisUnit.G;

class MealNutritionCalculatorTest {
    @Test
    void sumsBeforeRoundingAndKeepsOptionalNutrientsUnknown() {
        var first = item("0.250", null);
        var second = item("0.250", BigDecimal.ONE);
        var totals = MealNutritionCalculator.total(List.of(first, second));
        assertThat(totals.energyKcal()).isEqualByComparingTo("0.500");
        assertThat(totals.proteinG()).isEqualByComparingTo("0.050");
        assertThat(totals.fiberG()).isNull();
        assertThat(totals.sodiumMg()).isEqualByComparingTo("0");
        var projection = MealNutritionCalculator.project(totals, "id", LocalDate.of(2026, 11, 20), Instant.EPOCH);
        assertThat(projection.energyKcal()).isEqualTo(1);
        assertThat(projection.proteinG()).isEqualByComparingTo("0.1");
    }

    @Test
    void rejectsExactTotalsBeyondLegacyLimitsEvenIfTheyWouldRoundDown() {
        var total = new MealNutritionCalculator.Totals(new BigDecimal("10000.001"),
                BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO, null, null);
        assertThatThrownBy(() -> MealNutritionCalculator.project(total, "id", LocalDate.now(), Instant.EPOCH))
                .isInstanceOf(MealException.class);
    }

    private MealItem item(String energy, BigDecimal fiber) {
        return new MealItem("item", "meal", 0, "food", "name", null, 100, G,
                new BigDecimal(energy), new BigDecimal("0.025"), BigDecimal.ZERO, BigDecimal.ZERO,
                fiber, BigDecimal.ZERO, new BigDecimal("100"), G, 1);
    }
}
