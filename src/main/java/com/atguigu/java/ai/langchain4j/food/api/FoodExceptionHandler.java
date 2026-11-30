package com.atguigu.java.ai.langchain4j.food.api;

import com.atguigu.java.ai.langchain4j.common.api.ApiErrorResponse;
import com.atguigu.java.ai.langchain4j.food.FoodNotFoundException;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.HandlerMethodValidationException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

import java.util.Map;

@RestControllerAdvice(assignableTypes = {FoodController.class, AdminFoodController.class})
public class FoodExceptionHandler {
    @ExceptionHandler({HandlerMethodValidationException.class, MethodArgumentTypeMismatchException.class})
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    public ApiErrorResponse invalidParameter() {
        return new ApiErrorResponse(new ApiErrorResponse.ApiError("INVALID_REQUEST", "Food request parameters are invalid", Map.of()));
    }

    @ExceptionHandler(FoodNotFoundException.class)
    @ResponseStatus(HttpStatus.NOT_FOUND)
    public ApiErrorResponse notFound() {
        return new ApiErrorResponse(new ApiErrorResponse.ApiError("FOOD_NOT_FOUND", "Food was not found", Map.of()));
    }
}
