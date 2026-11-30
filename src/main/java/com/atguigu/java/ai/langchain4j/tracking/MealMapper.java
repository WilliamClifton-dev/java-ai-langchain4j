package com.atguigu.java.ai.langchain4j.tracking;

import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;

@Mapper
interface MealMapper {
    String MEAL = "m.id, m.local_date, m.meal_type, m.local_time, m.version, m.created_at, m.updated_at ";
    String ITEM = """
            i.id, i.meal_id, i.item_position, i.food_id, i.food_name, i.food_brand, i.basis_quantity,
            i.basis_unit, i.calories_kcal, i.protein_g, i.carbohydrate_g, i.fat_g, i.fiber_g,
            i.sodium_mg, i.amount, i.unit, i.calculation_version
            """;
    String DAY = "m.user_id = #{userId} AND m.local_date = #{date}";
    String ITEM_JOIN = " FROM meal_item i JOIN meal m ON m.id = i.meal_id WHERE ";

    @Select("SELECT " + MEAL + " FROM meal m WHERE " + DAY + " AND m.id = #{id}")
    Optional<Meal> owned(@Param("userId") String userId, @Param("date") LocalDate date, @Param("id") String id);

    @Select("SELECT " + MEAL + " FROM meal m WHERE " + DAY + " ORDER BY m.local_time IS NULL, m.local_time, m.created_at, m.id")
    List<Meal> byDay(@Param("userId") String userId, @Param("date") LocalDate date);

    @Select("SELECT COUNT(*) FROM meal m WHERE " + DAY)
    int countDay(@Param("userId") String userId, @Param("date") LocalDate date);

    @Select("SELECT " + ITEM + ITEM_JOIN + DAY + " ORDER BY i.meal_id, i.item_position")
    List<MealItem> dayItems(@Param("userId") String userId, @Param("date") LocalDate date);

    @Select("SELECT " + ITEM + ITEM_JOIN + DAY + " AND m.id = #{id} ORDER BY i.item_position")
    List<MealItem> ownedItems(@Param("userId") String userId, @Param("date") LocalDate date, @Param("id") String id);

    @Select("SELECT " + MEAL + " FROM meal m WHERE m.user_id = #{userId} ORDER BY m.local_date, m.created_at, m.id LIMIT 1001")
    List<Meal> exportMeals(String userId);

    @Select("SELECT " + ITEM + ITEM_JOIN + "m.user_id = #{userId} ORDER BY i.meal_id, i.item_position LIMIT 10001")
    List<MealItem> exportItems(String userId);

    @Insert("""
            INSERT INTO meal (id, user_id, local_date, meal_type, local_time, version, created_at, updated_at)
            VALUES (#{meal.id}, #{userId}, #{meal.localDate}, #{meal.mealType}, #{meal.localTime},
                    #{meal.version}, #{meal.createdAt}, #{meal.updatedAt})
            """)
    void insert(@Param("userId") String userId, @Param("meal") Meal meal);

    @Update("""
            UPDATE meal SET meal_type = #{meal.mealType}, local_time = #{meal.localTime},
                            version = #{meal.version}, updated_at = #{meal.updatedAt}
            WHERE user_id = #{userId} AND local_date = #{meal.localDate} AND id = #{meal.id}
              AND version = #{previousVersion}
            """)
    int update(@Param("userId") String userId, @Param("meal") Meal meal, @Param("previousVersion") long previousVersion);

    @Delete("DELETE FROM meal WHERE user_id = #{userId} AND local_date = #{date} AND id = #{id} AND version = #{version}")
    int delete(@Param("userId") String userId, @Param("date") LocalDate date, @Param("id") String id,
               @Param("version") long version);

    @Delete("DELETE FROM meal_item WHERE meal_id = #{mealId}")
    void clearItems(String mealId);

    @Insert("""
            <script>
            INSERT INTO meal_item (id, meal_id, item_position, food_id, food_name, food_brand,
                basis_quantity, basis_unit, calories_kcal, protein_g, carbohydrate_g, fat_g,
                fiber_g, sodium_mg, amount, unit, calculation_version)
            VALUES <foreach collection="items" item="i" separator=",">
              (#{i.id}, #{i.mealId}, #{i.position}, #{i.foodId}, #{i.foodName}, #{i.foodBrand},
               #{i.basisQuantity}, #{i.basisUnit}, #{i.caloriesKcal}, #{i.proteinG}, #{i.carbohydrateG},
               #{i.fatG}, #{i.fiberG}, #{i.sodiumMg}, #{i.amount}, #{i.unit}, #{i.calculationVersion})
            </foreach>
            </script>
            """)
    void insertItems(@Param("items") List<MealItem> items);

    @Select("SELECT meal_id, payload_hash FROM meal_create_request WHERE user_id = #{userId} AND key_hash = #{keyHash}")
    Optional<CreateReceipt> receipt(@Param("userId") String userId, @Param("keyHash") String keyHash);

    @Insert("""
            INSERT INTO meal_create_request (user_id, key_hash, payload_hash, meal_id, created_at)
            VALUES (#{userId}, #{keyHash}, #{payloadHash}, #{mealId}, #{now})
            """)
    void recordReceipt(@Param("userId") String userId, @Param("keyHash") String keyHash,
                       @Param("payloadHash") String payloadHash, @Param("mealId") String mealId,
                       @Param("now") Instant now);

    record CreateReceipt(String mealId, String payloadHash) { }
}
