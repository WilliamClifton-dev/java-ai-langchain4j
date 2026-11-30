package com.atguigu.java.ai.langchain4j.food;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;

@Service
public class FoodService {
    private final FoodMapper foods;
    private final Clock clock;

    public FoodService(FoodMapper foods, Clock clock) {
        this.foods = foods;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public FoodPage list(String keyword, Boolean active, int page, int pageSize) {
        String pattern = namePattern(keyword);
        return new FoodPage(foods.list(pattern, active, pageSize, Math.multiplyExact(page, pageSize)),
                page, pageSize, foods.count(pattern, active));
    }

    public Food getActive(UUID id) {
        return foods.findActive(id.toString()).orElseThrow(FoodNotFoundException::new);
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public Optional<Food> lockActiveForSnapshot(UUID id) {
        return foods.lockActive(id.toString());
    }

    @Transactional
    public Food create(FoodDetails details) {
        String id = UUID.randomUUID().toString();
        foods.insert(id, details, clock.instant());
        return getById(id);
    }

    @Transactional
    public Food update(UUID id, FoodDetails details) {
        foods.update(id.toString(), details, clock.instant());
        return getById(id.toString());
    }

    @Transactional
    public Food setActive(UUID id, boolean active) {
        foods.setActive(id.toString(), active, clock.instant());
        return getById(id.toString());
    }

    private Food getById(String id) {
        return foods.findById(id).orElseThrow(FoodNotFoundException::new);
    }

    private static String namePattern(String keyword) {
        if (keyword == null || keyword.isBlank()) {
            return null;
        }
        String literal = keyword.strip().toLowerCase(Locale.ROOT)
                .replace("!", "!!").replace("%", "!%").replace("_", "!_");
        return "%" + literal + "%";
    }
}
