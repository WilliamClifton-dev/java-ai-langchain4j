package com.atguigu.java.ai.langchain4j.tracking.api;

import com.atguigu.java.ai.langchain4j.common.api.ApiErrorResponse;
import com.atguigu.java.ai.langchain4j.tracking.MealException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

import java.util.Map;

@RestControllerAdvice(assignableTypes = MealController.class)
public class MealExceptionHandler {
    @ExceptionHandler(MethodArgumentTypeMismatchException.class)
    ResponseEntity<ApiErrorResponse> invalidPath() {
        return mealError(new MealException(MealException.Reason.INVALID, "Invalid meal date or ID"));
    }

    @ExceptionHandler(MealException.class)
    ResponseEntity<ApiErrorResponse> mealError(MealException exception) {
        Error error = switch (exception.reason()) {
            case INVALID -> new Error(HttpStatus.BAD_REQUEST, "INVALID_MEAL_REQUEST");
            case NOT_FOUND -> new Error(HttpStatus.NOT_FOUND, "MEAL_NOT_FOUND");
            case FOOD_UNAVAILABLE -> new Error(HttpStatus.CONFLICT, "MEAL_FOOD_UNAVAILABLE");
            case SOURCE_CONFLICT -> new Error(HttpStatus.CONFLICT, "MEAL_NUTRITION_SOURCE_CONFLICT");
            case VERSION_REQUIRED -> new Error(HttpStatus.PRECONDITION_REQUIRED, "MEAL_VERSION_REQUIRED");
            case VERSION_CONFLICT -> new Error(HttpStatus.PRECONDITION_FAILED, "MEAL_VERSION_CONFLICT");
            case LIMIT_EXCEEDED -> new Error(HttpStatus.BAD_REQUEST, "MEAL_LIMIT_EXCEEDED");
        };
        return ResponseEntity.status(error.status()).body(new ApiErrorResponse(
                new ApiErrorResponse.ApiError(error.code(), exception.getMessage(), Map.of())));
    }

    private record Error(HttpStatus status, String code) { }
}
