package com.atguigu.java.ai.langchain4j.food.api;

import jakarta.validation.constraints.NotNull;

public record FoodStatusRequest(@NotNull Boolean active) { }
