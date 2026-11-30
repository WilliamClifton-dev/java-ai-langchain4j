package com.atguigu.java.ai.langchain4j.food.api;

import com.atguigu.java.ai.langchain4j.food.FoodService;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

@RestController
@RequestMapping("/api/v1/foods")
public class FoodController {
    static final String FOOD_ID_PATTERN = "[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}";
    private final FoodService foods;

    public FoodController(FoodService foods) {
        this.foods = foods;
    }

    @GetMapping
    public FoodPageResponse list(
            @RequestParam(required = false) @Size(max = 160) String keyword,
            @RequestParam(defaultValue = "0") @Min(0) @Max(1_000_000) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int pageSize,
            @RequestParam(required = false) @Pattern(regexp = "true") String active
    ) {
        return FoodPageResponse.from(foods.list(keyword, true, page, pageSize));
    }

    @GetMapping("/{id}")
    public FoodResponse detail(@PathVariable @Pattern(regexp = FOOD_ID_PATTERN) String id) {
        return FoodResponse.from(foods.getActive(UUID.fromString(id)));
    }
}
