package com.atguigu.java.ai.langchain4j.tracking;

import com.atguigu.java.ai.langchain4j.food.FoodBasisUnit;
import java.math.BigDecimal;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;

public record MealCommand(Meal.Type mealType, LocalTime localTime, List<Item> items) {
    public static final int MAX_ITEMS = 50;

    public record Item(UUID itemId, UUID foodId, BigDecimal amount, FoodBasisUnit unit) { }
}
