package com.atguigu.java.ai.langchain4j.tracking;

public class MealException extends RuntimeException {
    public enum Reason { INVALID, NOT_FOUND, FOOD_UNAVAILABLE, SOURCE_CONFLICT, VERSION_REQUIRED, VERSION_CONFLICT, LIMIT_EXCEEDED }

    private final Reason reason;

    public MealException(Reason reason, String message) {
        super(message);
        this.reason = reason;
    }

    public Reason reason() { return reason; }
}
