package com.atguigu.java.ai.langchain4j.food;

import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

@Mapper
public interface FoodMapper {

    String COLUMNS = """
            id, name, brand, category, basis_quantity, basis_unit, calories_kcal,
            protein_g, carbohydrate_g, fat_g, fiber_g, sodium_mg, source, notes,
            is_active AS active, created_at, updated_at
            """;
    String FILTERS = """
            <where>
              <if test="active != null">AND is_active = #{active}</if>
              <if test="namePattern != null">AND LOWER(name) LIKE #{namePattern} ESCAPE '!'</if>
            </where>
            """;

    @Select("<script>SELECT " + COLUMNS + "FROM food " + FILTERS + """
            ORDER BY name, id
            LIMIT #{limit} OFFSET #{offset}
            </script>
            """)
    List<Food> list(@Param("namePattern") String namePattern, @Param("active") Boolean active,
                    @Param("limit") int limit, @Param("offset") int offset);

    @Select("<script>SELECT COUNT(*) FROM food " + FILTERS + "</script>")
    long count(@Param("namePattern") String namePattern, @Param("active") Boolean active);

    @Select("SELECT " + COLUMNS + "FROM food WHERE id = #{id} AND is_active = TRUE")
    Optional<Food> findActive(String id);

    @Select("SELECT " + COLUMNS + "FROM food WHERE id = #{id} AND is_active = TRUE FOR UPDATE")
    Optional<Food> lockActive(String id);

    @Select("SELECT " + COLUMNS + "FROM food WHERE id = #{id}")
    Optional<Food> findById(String id);

    @Insert("""
            INSERT INTO food (
                id, name, brand, category, basis_unit, calories_kcal, protein_g,
                carbohydrate_g, fat_g, fiber_g, sodium_mg, source, notes, created_at, updated_at
            ) VALUES (
                #{id}, #{details.name}, #{details.brand}, #{details.category}, #{details.basisUnit},
                #{details.caloriesKcal}, #{details.proteinG}, #{details.carbohydrateG},
                #{details.fatG}, #{details.fiberG}, #{details.sodiumMg}, #{details.source},
                #{details.notes}, #{now}, #{now}
            )
            """)
    void insert(@Param("id") String id, @Param("details") FoodDetails details, @Param("now") Instant now);

    @Update("""
            UPDATE food SET name = #{details.name}, brand = #{details.brand}, category = #{details.category},
                basis_unit = #{details.basisUnit}, calories_kcal = #{details.caloriesKcal},
                protein_g = #{details.proteinG}, carbohydrate_g = #{details.carbohydrateG}, fat_g = #{details.fatG},
                fiber_g = #{details.fiberG}, sodium_mg = #{details.sodiumMg}, source = #{details.source},
                notes = #{details.notes}, updated_at = #{now}
            WHERE id = #{id}
            """)
    void update(@Param("id") String id, @Param("details") FoodDetails details, @Param("now") Instant now);

    @Update("UPDATE food SET is_active = #{active}, updated_at = #{now} WHERE id = #{id}")
    void setActive(@Param("id") String id, @Param("active") boolean active, @Param("now") Instant now);
}
