package com.atguigu.java.ai.langchain4j.tracking;

import com.atguigu.java.ai.langchain4j.food.Food;
import com.atguigu.java.ai.langchain4j.food.FoodBasisUnit;

import java.math.BigDecimal;

record MealItem(String id, String mealId, int position, String foodId, String foodName, String foodBrand,
                int basisQuantity, FoodBasisUnit basisUnit, BigDecimal caloriesKcal, BigDecimal proteinG,
                BigDecimal carbohydrateG, BigDecimal fatG, BigDecimal fiberG, BigDecimal sodiumMg,
                BigDecimal amount, FoodBasisUnit unit, int calculationVersion) {
    static MealItem snapshot(String id, String mealId, int position, Food food, BigDecimal amount, FoodBasisUnit unit) {
        return new MealItem(id, mealId, position, food.id(), food.name(), food.brand(), food.basisQuantity(),
                food.basisUnit(), food.caloriesKcal(), food.proteinG(), food.carbohydrateG(), food.fatG(),
                food.fiberG(), food.sodiumMg(), amount, unit, 1);
    }

    MealItem withPortion(int position, BigDecimal amount, FoodBasisUnit unit) {
        return new MealItem(id, mealId, position, foodId, foodName, foodBrand, basisQuantity, basisUnit,
                caloriesKcal, proteinG, carbohydrateG, fatG, fiberG, sodiumMg, amount, unit, calculationVersion);
    }
}
