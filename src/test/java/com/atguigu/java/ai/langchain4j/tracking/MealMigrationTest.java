package com.atguigu.java.ai.langchain4j.tracking;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.util.UUID;

import static org.assertj.core.api.Assertions.*;

class MealMigrationTest {
    @Test
    void upgradesV19WithManualHistoryInH2() {
        verifyUpgrade(Flyway.configure().target("21").dataSource("jdbc:h2:mem:meal_migration_" + UUID.randomUUID()
                + ";MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1", "sa", "").load());
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "MEAL_MYSQL_FRESH_URL", matches = ".+")
    void installsFreshMysql8Schema() {
        var flyway = mysql("MEAL_MYSQL_FRESH_URL");
        var db = jdbc(flyway);
        verifyMysql8(db);
        assertThat(flyway.info().current()).isNull();
        assertThat(flyway.migrate().migrationsExecuted).isEqualTo(21);
        verifySchema(flyway);
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "MEAL_MYSQL_UPGRADE_URL", matches = ".+")
    void upgradesV19WithManualHistoryInMysql8() {
        var flyway = mysql("MEAL_MYSQL_UPGRADE_URL");
        verifyMysql8(jdbc(flyway));
        verifyUpgrade(flyway);
    }

    private static void verifyUpgrade(Flyway flyway) {
        assertThat(flyway.info().current()).isNull();
        Flyway.configure().dataSource(flyway.getConfiguration().getDataSource()).target("19").load().migrate();
        var db = jdbc(flyway);
        db.update("INSERT INTO user_account (id, normalized_email, password_hash, status, created_at, updated_at) "
                + "VALUES ('owner', 'meal-migration@example.test', 'hash', 'ACTIVE', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)");
        db.update("""
                INSERT INTO nutrition_log (id, user_id, local_date, idempotency_key_hash, payload_hash,
                    energy_kcal, protein_g, carbohydrate_g, fat_g, created_at)
                VALUES ('legacy', 'owner', '2026-01-01', ?, ?, 321, 10.2, 20, 30, CURRENT_TIMESTAMP)
                """, "a".repeat(64), "b".repeat(64));
        assertThat(flyway.migrate().migrationsExecuted).isEqualTo(2);
        verifySchema(flyway);
        assertThat(db.queryForMap("SELECT entry_source, energy_kcal, payload_hash, idempotency_key_hash "
                + "FROM nutrition_log WHERE id = 'legacy'"))
                .containsEntry("entry_source", "MANUAL").containsEntry("energy_kcal", 321)
                .containsEntry("payload_hash", "b".repeat(64)).containsEntry("idempotency_key_hash", "a".repeat(64));
        String projection = """
                INSERT INTO nutrition_log (id, user_id, local_date, entry_source, energy_kcal,
                    protein_g, carbohydrate_g, fat_g, created_at)
                VALUES (?, 'owner', ?, ?, 0, 0, 0, 0, CURRENT_TIMESTAMP)
                """;
        assertThat(db.update(projection, "first", java.sql.Date.valueOf("2026-01-02"), "MEALS")).isEqualTo(1);
        assertThat(db.update(projection, "second", java.sql.Date.valueOf("2026-01-03"), "MEALS")).isEqualTo(1);
        assertThatThrownBy(() -> db.update(projection, "duplicate", java.sql.Date.valueOf("2026-01-01"), "MEALS"))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThatThrownBy(() -> db.update(projection, "broken", java.sql.Date.valueOf("2026-01-04"), "MANUAL"))
                .isInstanceOf(org.springframework.dao.DataAccessException.class)
                .satisfies(error -> assertThat(error.getMessage().toLowerCase(java.util.Locale.ROOT)).contains("ck_nutrition_log_source"));
    }

    private static void verifySchema(Flyway flyway) {
        flyway.validate();
        assertThat(flyway.info().current().getVersion().getVersion()).isEqualTo("21");
        var db = jdbc(flyway);
        for (String table : new String[]{"meal", "meal_item", "meal_create_request"}) {
            assertThat(db.queryForObject("SELECT COUNT(*) FROM " + table, Integer.class)).isZero();
        }
    }

    private static void verifyMysql8(JdbcTemplate db) {
        assertThat(db.queryForObject("SELECT VERSION()", String.class)).startsWith("8.0.");
    }

    private static Flyway mysql(String env) {
        return Flyway.configure().target("21").dataSource(new DriverManagerDataSource(System.getenv(env),
                System.getenv("MEAL_MYSQL_USER"), System.getenv("MEAL_MYSQL_PASSWORD"))).load();
    }

    private static JdbcTemplate jdbc(Flyway flyway) { return new JdbcTemplate(flyway.getConfiguration().getDataSource()); }
}
