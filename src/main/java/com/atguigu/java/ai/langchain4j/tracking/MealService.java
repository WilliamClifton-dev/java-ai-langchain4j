package com.atguigu.java.ai.langchain4j.tracking;

import com.atguigu.java.ai.langchain4j.food.Food;
import com.atguigu.java.ai.langchain4j.food.FoodService;
import com.atguigu.java.ai.langchain4j.identity.DataExportTooLargeException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.stream.Collectors;

import static com.atguigu.java.ai.langchain4j.tracking.MealException.Reason.*;

@Service
public class MealService {
    private static final int MAX_MEALS_PER_DAY = 50;
    private static final BigDecimal MAX_AMOUNT = BigDecimal.valueOf(5000);
    private final MealMapper meals;
    private final DailyTrackingMapper tracking;
    private final DailyTrackingService daily;
    private final FoodService foods;
    private final Clock clock;

    public MealService(MealMapper meals, DailyTrackingMapper tracking, DailyTrackingService daily,
                       FoodService foods, Clock clock) {
        this.meals = meals;
        this.tracking = tracking;
        this.daily = daily;
        this.foods = foods;
        this.clock = clock;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public MealDetails.Day day(String userId, LocalDate date) {
        daily.validateDate(userId, date);
        var summary = tracking.nutritionByDate(userId, date);
        var items = meals.dayItems(userId, date);
        var details = details(meals.byDay(userId, date), items);
        var source = summary.map(NutritionRow::entrySource).orElse(NutritionSource.NONE);
        return new MealDetails.Day(date, source, details, summary.map(NutritionRow::domain).orElse(null),
                source == NutritionSource.MEALS ? MealNutritionCalculator.total(items) : null);
    }

    @Transactional
    public MealDetails.Created create(String userId, LocalDate date, String key, MealCommand command) {
        validate(command);
        if (command.items().stream().anyMatch(i -> i.itemId() != null)) {
            throw new MealException(INVALID, "A new meal cannot reference an existing item");
        }
        String keyHash = DailyTrackingService.keyHash(key);
        String payloadHash = hash(date, command);
        var current = beginWrite(userId, date);
        var receipt = meals.receipt(userId, keyHash);
        if (receipt.isPresent()) {
            var existing = receipt.get();
            if (!existing.payloadHash().equals(payloadHash)) throw new TrackingIdempotencyConflictException();
            var record = meals.owned(userId, date, existing.mealId()).map(meal ->
                    MealDetails.from(meal, meals.ownedItems(userId, date, meal.id()))).orElse(null);
            return new MealDetails.Created(existing.mealId(), record, true);
        }
        rejectManual(current);
        if (meals.countDay(userId, date) >= MAX_MEALS_PER_DAY) {
            throw new MealException(LIMIT_EXCEEDED, "A day may contain at most 50 meals");
        }
        Instant now = now();
        var meal = new Meal(newId(), date, command.mealType(), command.localTime(), 1, now, now);
        var items = buildItems(meal.id(), command, List.of());
        meals.insert(userId, meal);
        meals.insertItems(items);
        recompute(userId, date, current);
        meals.recordReceipt(userId, keyHash, payloadHash, meal.id(), now);
        return new MealDetails.Created(meal.id(), MealDetails.from(meal, items), false);
    }

    @Transactional
    public MealDetails update(String userId, LocalDate date, UUID id, long expected, MealCommand command) {
        validate(command);
        var current = beginWrite(userId, date);
        Meal meal = owned(userId, date, id, expected);
        rejectManual(current);
        var items = buildItems(meal.id(), command, meals.ownedItems(userId, date, meal.id()));
        var edited = new Meal(meal.id(), date, command.mealType(), command.localTime(),
                meal.version() + 1, meal.createdAt(), now());
        checkUpdated(meals.update(userId, edited, expected));
        meals.clearItems(meal.id());
        meals.insertItems(items);
        recompute(userId, date, current);
        return MealDetails.from(edited, items);
    }

    @Transactional
    public void delete(String userId, LocalDate date, UUID id, long expected) {
        var current = beginWrite(userId, date);
        Meal meal = owned(userId, date, id, expected);
        rejectManual(current);
        checkUpdated(meals.delete(userId, date, meal.id(), expected));
        recompute(userId, date, current);
    }

    // Joins the account export transaction so its legacy totals and meal details agree.
    @Transactional(readOnly = true)
    public List<MealDetails> export(String userId) {
        var records = meals.exportMeals(userId);
        if (records.size() > 1000) throw new DataExportTooLargeException();
        var items = meals.exportItems(userId);
        if (items.size() > 10000) throw new DataExportTooLargeException();
        return details(records, items);
    }

    private Optional<NutritionRow> beginWrite(String userId, LocalDate date) {
        daily.lockActiveAccount(userId);
        daily.validateDate(userId, date);
        return tracking.nutritionByDate(userId, date);
    }

    private void rejectManual(Optional<NutritionRow> current) {
        if (current.filter(row -> row.entrySource() == NutritionSource.MANUAL).isPresent()) {
            throw new MealException(SOURCE_CONFLICT, "A manual nutrition summary already exists for this date");
        }
    }

    private Meal owned(String userId, LocalDate date, UUID mealId, long expected) {
        var meal = meals.owned(userId, date, mealId.toString())
                .orElseThrow(() -> new MealException(NOT_FOUND, "Meal was not found"));
        checkUpdated(meal.version() == expected ? 1 : 0);
        return meal;
    }

    private void checkUpdated(int affected) {
        if (affected != 1) throw new MealException(VERSION_CONFLICT, "Meal has changed; reload before retrying");
    }

    private List<MealItem> buildItems(String mealId, MealCommand command, List<MealItem> existing) {
        var existingById = existing.stream().collect(Collectors.toMap(MealItem::id, item -> item));
        Set<UUID> idsToLock = new TreeSet<>();
        Set<UUID> seen = new HashSet<>();
        for (var item : command.items()) {
            var prior = item.itemId() == null ? null : existingById.get(item.itemId().toString());
            if (item.itemId() != null && (prior == null || !seen.add(item.itemId()))) {
                throw new MealException(INVALID, "Item ID is not unique or does not belong to this meal");
            }
            if (prior == null && item.foodId() == null) throw new MealException(INVALID, "Food ID is required");
            if (needsSnapshot(item, prior)) idsToLock.add(item.foodId());
        }
        Map<UUID, Food> snapshots = new HashMap<>();
        for (UUID id : idsToLock) {
            snapshots.put(id, foods.lockActiveForSnapshot(id)
                    .orElseThrow(() -> new MealException(FOOD_UNAVAILABLE, "Food is not available for recording")));
        }
        List<MealItem> result = new ArrayList<>();
        for (var item : command.items()) {
            var prior = item.itemId() == null ? null : existingById.get(item.itemId().toString());
            BigDecimal amount = item.amount().setScale(3);
            var row = needsSnapshot(item, prior)
                    ? MealItem.snapshot(prior == null ? newId() : prior.id(), mealId, result.size(),
                            snapshots.get(item.foodId()), amount, item.unit())
                    : prior.withPortion(result.size(), amount, item.unit());
            if (row.basisUnit() != row.unit()) {
                throw new MealException(INVALID, "Portion unit must match the food's basis unit");
            }
            result.add(row);
        }
        return result;
    }

    private boolean needsSnapshot(MealCommand.Item item, MealItem prior) {
        return prior == null || item.foodId() != null && !prior.foodId().equals(item.foodId().toString());
    }

    private void recompute(String userId, LocalDate date, Optional<NutritionRow> current) {
        var items = meals.dayItems(userId, date);
        if (items.isEmpty()) {
            tracking.deleteMealProjection(userId, date);
            return;
        }
        var prior = current.orElse(null);
        var record = MealNutritionCalculator.project(MealNutritionCalculator.total(items),
                prior == null ? newId() : prior.id(), date, prior == null ? now() : prior.createdAt());
        if (prior == null) tracking.insertMealProjection(userId, record);
        else tracking.updateMealProjection(userId, record);
    }

    private static List<MealDetails> details(List<Meal> records, List<MealItem> items) {
        var grouped = items.stream().collect(Collectors.groupingBy(MealItem::mealId));
        return records.stream().map(meal -> MealDetails.from(meal, grouped.getOrDefault(meal.id(), List.of()))).toList();
    }

    private static void validate(MealCommand command) {
        if (command == null || command.mealType() == null || command.items() == null
                || command.items().isEmpty() || command.items().size() > MealCommand.MAX_ITEMS
                || command.localTime() != null && command.localTime().getNano() != 0) {
            throw new MealException(INVALID, "Invalid meal type, local time or item count");
        }
        for (var item : command.items()) {
            if (item == null || item.unit() == null || item.amount() == null || item.amount().signum() <= 0
                    || item.amount().compareTo(MAX_AMOUNT) > 0 || item.amount().stripTrailingZeros().scale() > 3) {
                throw new MealException(INVALID, "Invalid portion amount or unit");
            }
        }
    }

    private static String hash(LocalDate date, MealCommand command) {
        var canonical = new StringBuilder().append(date).append('|').append(command.mealType())
                .append('|').append(command.localTime());
        command.items().forEach(i -> canonical.append('|').append(i.foodId()).append(':')
                .append(i.amount().setScale(3).toPlainString()).append(':').append(i.unit()));
        return DailyTrackingService.sha256(canonical.toString());
    }

    private static String newId() { return UUID.randomUUID().toString(); }
    private Instant now() { return clock.instant().truncatedTo(ChronoUnit.MICROS); }
}
