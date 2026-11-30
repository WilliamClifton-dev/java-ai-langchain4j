package com.atguigu.java.ai.langchain4j.tracking;

import io.swagger.v3.oas.annotations.media.Schema;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

public final class MealNutritionCalculator {
    private static final BigDecimal MAX_ENERGY = BigDecimal.valueOf(10000);
    private static final BigDecimal MAX_MACRO = BigDecimal.valueOf(1000);
    private static final Totals ZERO = new Totals(BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO,
            BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO);

    private MealNutritionCalculator() { }

    @Schema(name = "MealNutritionTotals")
    public record Totals(BigDecimal energyKcal, BigDecimal proteinG, BigDecimal carbohydrateG,
                         BigDecimal fatG, BigDecimal fiberG, BigDecimal sodiumMg) {
        Totals plus(Totals other) {
            return new Totals(energyKcal.add(other.energyKcal), proteinG.add(other.proteinG),
                    carbohydrateG.add(other.carbohydrateG), fatG.add(other.fatG),
                    addKnown(fiberG, other.fiberG), addKnown(sodiumMg, other.sodiumMg));
        }
    }

    static Totals contribution(MealItem item) {
        if (item.calculationVersion() != 1) throw new IllegalStateException("Unknown meal calculation version");
        BigDecimal ratio = item.amount().divide(BigDecimal.valueOf(item.basisQuantity()));
        return new Totals(item.caloriesKcal().multiply(ratio), item.proteinG().multiply(ratio),
                item.carbohydrateG().multiply(ratio), item.fatG().multiply(ratio),
                multiplyKnown(item.fiberG(), ratio), multiplyKnown(item.sodiumMg(), ratio));
    }

    static Totals total(List<MealItem> items) {
        return items.stream().map(MealNutritionCalculator::contribution).reduce(ZERO, Totals::plus);
    }

    static NutritionLog project(Totals total, String id, LocalDate date, Instant createdAt) {
        if (total.energyKcal.compareTo(MAX_ENERGY) > 0 || total.proteinG.compareTo(MAX_MACRO) > 0
                || total.carbohydrateG.compareTo(MAX_MACRO) > 0 || total.fatG.compareTo(MAX_MACRO) > 0) {
            throw new MealException(MealException.Reason.LIMIT_EXCEEDED, "Daily nutrition exceeds the supported range");
        }
        return new NutritionLog(id, date, total.energyKcal.setScale(0, RoundingMode.HALF_UP).intValueExact(),
                macro(total.proteinG), macro(total.carbohydrateG), macro(total.fatG), createdAt);
    }

    private static BigDecimal macro(BigDecimal value) { return value.setScale(1, RoundingMode.HALF_UP); }
    private static BigDecimal multiplyKnown(BigDecimal value, BigDecimal ratio) {
        return value == null ? null : value.multiply(ratio);
    }
    private static BigDecimal addKnown(BigDecimal a, BigDecimal b) {
        return a == null || b == null ? null : a.add(b);
    }
}
