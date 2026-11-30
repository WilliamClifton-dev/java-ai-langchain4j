package com.atguigu.java.ai.langchain4j.food;

import java.util.List;

public record FoodPage(List<Food> items, int page, int pageSize, long totalItems) {
    public FoodPage {
        items = List.copyOf(items);
    }
}
