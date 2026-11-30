package com.atguigu.java.ai.langchain4j.food.api;

import com.atguigu.java.ai.langchain4j.food.FoodBasisUnit;
import com.atguigu.java.ai.langchain4j.food.FoodDetails;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

import java.math.BigDecimal;

public record FoodRequest(
        @NotBlank @Size(max = 160) String name,
        @Size(max = 120) String brand,
        @Size(max = 80) String category,
        @NotNull @DecimalMin("100") @DecimalMax("100") BigDecimal basisQuantity,
        @NotNull @Pattern(regexp = "G|ML") String basisUnit,
        @NotNull @DecimalMin("0") @DecimalMax("2000") @Digits(integer = 4, fraction = 3) BigDecimal caloriesKcal,
        @NotNull @DecimalMin("0") @DecimalMax("200") @Digits(integer = 3, fraction = 3) BigDecimal proteinG,
        @NotNull @DecimalMin("0") @DecimalMax("200") @Digits(integer = 3, fraction = 3) BigDecimal carbohydrateG,
        @NotNull @DecimalMin("0") @DecimalMax("200") @Digits(integer = 3, fraction = 3) BigDecimal fatG,
        @DecimalMin("0") @DecimalMax("200") @Digits(integer = 3, fraction = 3) BigDecimal fiberG,
        @DecimalMin("0") @DecimalMax("100000") @Digits(integer = 6, fraction = 3) BigDecimal sodiumMg,
        @Size(max = 255) String source,
        @Size(max = 1000) String notes
) {
    FoodDetails toDetails() {
        return new FoodDetails(name.strip(), optionalText(brand), optionalText(category), FoodBasisUnit.valueOf(basisUnit),
                caloriesKcal, proteinG, carbohydrateG, fatG, fiberG, sodiumMg, optionalText(source), optionalText(notes));
    }

    private static String optionalText(String value) {
        return value == null || value.isBlank() ? null : value.strip();
    }
}
