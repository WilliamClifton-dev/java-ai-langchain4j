package com.atguigu.java.ai.langchain4j.tracking.api;

import com.atguigu.java.ai.langchain4j.tracking.MealDetails;
import com.atguigu.java.ai.langchain4j.tracking.MealException;
import com.atguigu.java.ai.langchain4j.tracking.MealService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import jakarta.validation.Valid;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.time.LocalDate;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/tracking/days/{date}/meals")
public class MealController {
    private final MealService service;

    public MealController(MealService service) { this.service = service; }

    @GetMapping
    public MealDetails.Day meals(@AuthenticationPrincipal Jwt jwt, @PathVariable LocalDate date) {
        return service.day(jwt.getSubject(), date);
    }

    @PostMapping
    @Operation(summary = "Record a meal using server-side food snapshots")
    @ApiResponse(responseCode = "201", description = "Meal created")
    @ApiResponse(responseCode = "200", description = "Idempotent replay")
    public ResponseEntity<MealDetails.Created> create(@AuthenticationPrincipal Jwt jwt, @PathVariable LocalDate date,
            @Parameter(required = true) @RequestHeader(value = "Idempotency-Key", required = false) String key, @Valid @RequestBody MealRequest request) {
        var created = service.create(jwt.getSubject(), date, key, request.command());
        var response = ResponseEntity.status(created.replayed() ? HttpStatus.OK : HttpStatus.CREATED);
        if (created.meal() != null) response.eTag(tag(created.meal().version()));
        return response.body(created);
    }

    @PutMapping("/{mealId}")
    public ResponseEntity<MealDetails> update(@AuthenticationPrincipal Jwt jwt, @PathVariable LocalDate date,
            @PathVariable UUID mealId, @RequestHeader(value = HttpHeaders.IF_MATCH, required = false) String match,
            @Valid @RequestBody MealRequest request) {
        var meal = service.update(jwt.getSubject(), date, mealId, version(match), request.command());
        return ResponseEntity.ok().eTag(tag(meal.version())).body(meal);
    }

    @DeleteMapping("/{mealId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@AuthenticationPrincipal Jwt jwt, @PathVariable LocalDate date, @PathVariable UUID mealId,
            @RequestHeader(value = HttpHeaders.IF_MATCH, required = false) String match) {
        service.delete(jwt.getSubject(), date, mealId, version(match));
    }

    private static long version(String match) {
        if (match == null) throw new MealException(MealException.Reason.VERSION_REQUIRED, "If-Match is required");
        if (match.matches("\"[1-9][0-9]{0,18}\"")) {
            try { return Long.parseLong(match.substring(1, match.length() - 1)); }
            catch (NumberFormatException ignored) { /* Report overflow as an invalid version. */ }
        }
        throw new MealException(MealException.Reason.INVALID, "If-Match must contain one quoted meal version");
    }

    private static String tag(long version) { return "\"" + version + "\""; }
}
