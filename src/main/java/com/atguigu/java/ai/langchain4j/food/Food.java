package com.atguigu.java.ai.langchain4j.food;

import java.math.BigDecimal;
import java.time.Instant;

public record Food(
        String id, String name, String brand, String category,
        int basisQuantity, FoodBasisUnit basisUnit,
        BigDecimal caloriesKcal, BigDecimal proteinG, BigDecimal carbohydrateG, BigDecimal fatG,
        BigDecimal fiberG, BigDecimal sodiumMg, String source, String notes,
        boolean active, Instant createdAt, Instant updatedAt
) { }
