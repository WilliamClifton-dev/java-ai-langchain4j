package com.atguigu.java.ai.langchain4j.food.api;

import com.atguigu.java.ai.langchain4j.common.audit.AuditEvent;
import com.atguigu.java.ai.langchain4j.common.audit.AuditEventService;
import com.atguigu.java.ai.langchain4j.common.audit.AuditEventType;
import com.atguigu.java.ai.langchain4j.food.Food;
import com.atguigu.java.ai.langchain4j.food.FoodService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.net.URI;
import java.util.Map;
import java.util.UUID;

import static com.atguigu.java.ai.langchain4j.food.api.FoodController.FOOD_ID_PATTERN;

@RestController
@RequestMapping("/api/v1/admin/foods")
public class AdminFoodController {
    private final FoodService foods;

    private final AuditEventService auditEvents;

    public AdminFoodController(FoodService foods, AuditEventService auditEvents) {
        this.foods = foods;
        this.auditEvents = auditEvents;
    }

    @GetMapping
    public FoodPageResponse list(
            @RequestParam(required = false) @Size(max = 160) String keyword,
            @RequestParam(defaultValue = "0") @Min(0) @Max(1_000_000) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int pageSize,
            @RequestParam(required = false) @Pattern(regexp = "true|false") String active
    ) {
        return FoodPageResponse.from(foods.list(keyword, active == null ? null : Boolean.valueOf(active), page, pageSize));
    }

    @PostMapping
    public ResponseEntity<FoodResponse> create(@AuthenticationPrincipal Jwt actor, HttpServletRequest http,
                                                @Valid @RequestBody FoodRequest request) {
        Food food = foods.create(request.toDetails());
        audit(AuditEventType.FOOD_CREATED, actor, http, food);
        return ResponseEntity.created(URI.create("/api/v1/foods/" + food.id())).body(FoodResponse.from(food));
    }

    @PutMapping("/{id}")
    public FoodResponse update(@AuthenticationPrincipal Jwt actor, HttpServletRequest http,
                               @PathVariable @Pattern(regexp = FOOD_ID_PATTERN) String id,
                               @Valid @RequestBody FoodRequest request) {
        Food food = foods.update(UUID.fromString(id), request.toDetails());
        audit(AuditEventType.FOOD_UPDATED, actor, http, food);
        return FoodResponse.from(food);
    }

    @PutMapping("/{id}/status")
    public FoodResponse status(@AuthenticationPrincipal Jwt actor, HttpServletRequest http,
                               @PathVariable @Pattern(regexp = FOOD_ID_PATTERN) String id,
                               @Valid @RequestBody FoodStatusRequest request) {
        Food food = foods.setActive(UUID.fromString(id), request.active());
        audit(food.active() ? AuditEventType.FOOD_ENABLED : AuditEventType.FOOD_DISABLED, actor, http, food);
        return FoodResponse.from(food);
    }

    private void audit(AuditEventType type, Jwt actor, HttpServletRequest http, Food food) {
        auditEvents.record(AuditEvent.create(type, actor.getSubject(), http.getRemoteAddr(),
                true, Map.of("foodId", food.id())));
    }
}
