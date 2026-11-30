package com.atguigu.java.ai.langchain4j.tracking.api;

import com.atguigu.java.ai.langchain4j.food.FoodBasisUnit;
import com.atguigu.java.ai.langchain4j.tracking.Meal;
import com.atguigu.java.ai.langchain4j.tracking.MealCommand;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

import java.math.BigDecimal;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;

public record MealRequest(
        @NotNull @Pattern(regexp = "BREAKFAST|LUNCH|DINNER|SNACK|OTHER")
        @Schema(allowableValues = {"BREAKFAST", "LUNCH", "DINNER", "SNACK", "OTHER"}) String mealType, LocalTime localTime,
                          @NotNull @Size(min = 1, max = MealCommand.MAX_ITEMS) List<@NotNull @Valid MealItemInput> items) {
    public record MealItemInput(UUID itemId, UUID foodId,
                                @NotNull @DecimalMin("0.001") @DecimalMax("5000") @Digits(integer = 4, fraction = 3) BigDecimal amount,
                                @NotNull @Pattern(regexp = "G|ML") @Schema(allowableValues = {"G", "ML"}) String unit) { }

    MealCommand command() {
        return new MealCommand(Meal.Type.valueOf(mealType), localTime, items.stream().map(i ->
                new MealCommand.Item(i.itemId(), i.foodId(), i.amount(), FoodBasisUnit.valueOf(i.unit()))).toList());
    }
}
