package com.atguigu.java.ai.langchain4j.tracking;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;

public record Meal(String id, LocalDate localDate, Type mealType, LocalTime localTime,
                   long version, Instant createdAt, Instant updatedAt) {
    public enum Type { BREAKFAST, LUNCH, DINNER, SNACK, OTHER }
}
