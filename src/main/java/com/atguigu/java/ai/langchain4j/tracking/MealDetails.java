package com.atguigu.java.ai.langchain4j.tracking;

import com.atguigu.java.ai.langchain4j.food.FoodBasisUnit;
import io.swagger.v3.oas.annotations.media.Schema;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;

public record MealDetails(String id, LocalDate localDate, Meal.Type mealType, LocalTime localTime,
                          long version, Instant createdAt, Instant updatedAt, List<Item> items,
                          MealNutritionCalculator.Totals subtotal) {
    @Schema(name = "MealFoodSnapshot")
    public record Snapshot(String name, String brand, int basisQuantity, FoodBasisUnit basisUnit,
                           BigDecimal caloriesKcal, BigDecimal proteinG, BigDecimal carbohydrateG,
                           BigDecimal fatG, BigDecimal fiberG, BigDecimal sodiumMg, int calculationVersion) { }

    @Schema(name = "MealItemDetail")
    public record Item(String id, String foodId, BigDecimal amount, FoodBasisUnit unit, Snapshot snapshot,
                       MealNutritionCalculator.Totals contribution) { }

    @Schema(name = "MealDay")
    public record Day(LocalDate localDate, NutritionSource nutritionSource, List<MealDetails> meals,
                      NutritionLog nutrition, MealNutritionCalculator.Totals mealTotals) { }

    @Schema(name = "MealCreated")
    public record Created(String mealId, MealDetails meal, boolean replayed) { }

    static MealDetails from(Meal meal, List<MealItem> items) {
        return new MealDetails(meal.id(), meal.localDate(), meal.mealType(), meal.localTime(), meal.version(),
                meal.createdAt(), meal.updatedAt(), items.stream().map(item -> new Item(item.id(), item.foodId(),
                        item.amount(), item.unit(), new Snapshot(item.foodName(), item.foodBrand(), item.basisQuantity(),
                        item.basisUnit(), item.caloriesKcal(), item.proteinG(), item.carbohydrateG(), item.fatG(),
                        item.fiberG(), item.sodiumMg(), item.calculationVersion()),
                        MealNutritionCalculator.contribution(item))).toList(), MealNutritionCalculator.total(items));
    }
}
