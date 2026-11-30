package com.atguigu.java.ai.langchain4j.food.api;

import com.atguigu.java.ai.langchain4j.food.Food;
import com.atguigu.java.ai.langchain4j.food.FoodBasisUnit;

import java.math.BigDecimal;
import java.time.Instant;

public record FoodResponse(
        String id, String name, String brand, String category,
        int basisQuantity, FoodBasisUnit basisUnit,
        BigDecimal caloriesKcal, BigDecimal proteinG, BigDecimal carbohydrateG, BigDecimal fatG,
        BigDecimal fiberG, BigDecimal sodiumMg, String source, String notes,
        boolean active, Instant createdAt, Instant updatedAt
) {
    static FoodResponse from(Food food) {
        return new FoodResponse(food.id(), food.name(), food.brand(), food.category(),
                food.basisQuantity(), food.basisUnit(), food.caloriesKcal(), food.proteinG(), food.carbohydrateG(),
                food.fatG(), food.fiberG(), food.sodiumMg(), food.source(), food.notes(), food.active(),
                food.createdAt(), food.updatedAt());
    }
}
