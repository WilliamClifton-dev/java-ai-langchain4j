package com.atguigu.java.ai.langchain4j.food.api;

import com.atguigu.java.ai.langchain4j.food.FoodPage;

import java.util.List;

public record FoodPageResponse(List<FoodResponse> items, int page, int pageSize, long totalItems) {
    static FoodPageResponse from(FoodPage result) {
        return new FoodPageResponse(result.items().stream().map(FoodResponse::from).toList(),
                result.page(), result.pageSize(), result.totalItems());
    }
}
