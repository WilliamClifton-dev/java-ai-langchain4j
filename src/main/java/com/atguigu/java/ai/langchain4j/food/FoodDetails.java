package com.atguigu.java.ai.langchain4j.food;

import java.math.BigDecimal;

public record FoodDetails(
        String name, String brand, String category, FoodBasisUnit basisUnit,
        BigDecimal caloriesKcal, BigDecimal proteinG, BigDecimal carbohydrateG, BigDecimal fatG,
        BigDecimal fiberG, BigDecimal sodiumMg, String source, String notes
) { }
