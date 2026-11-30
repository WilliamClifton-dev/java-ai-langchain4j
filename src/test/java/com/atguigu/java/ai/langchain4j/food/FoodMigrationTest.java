package com.atguigu.java.ai.langchain4j.food;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.sql.SQLException;
import java.sql.Types;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class FoodMigrationTest {
    private static final String INSERT_USER = """
            INSERT INTO user_account (id, normalized_email, password_hash, status, created_at, updated_at)
            VALUES (?, ?, 'not-a-real-hash', 'ACTIVE', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            """;
    private static final String INSERT_FOOD = """
            INSERT INTO food (id, name, basis_quantity, basis_unit, calories_kcal,
                protein_g, carbohydrate_g, fat_g, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, 1, 2, 3, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            """;

    @Test
    void upgradesV17WithoutGrantingPrivilegesOrCouplingFoodToAccounts() throws Exception {
        String mysqlUrl = System.getenv("FOOD_MIGRATION_TEST_URL");
        DriverManagerDataSource dataSource = mysqlUrl == null
                ? new DriverManagerDataSource("jdbc:h2:mem:food_migration_" + UUID.randomUUID()
                        + ";MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1", "sa", "")
                : new DriverManagerDataSource(mysqlUrl, System.getenv("FOOD_MIGRATION_TEST_USER"),
                        System.getenv("FOOD_MIGRATION_TEST_PASSWORD"));
        if (mysqlUrl != null) {
            // Refuse to apply test migrations to a populated MySQL schema.
            try (var connection = dataSource.getConnection();
                 var tables = connection.getMetaData().getTables(connection.getCatalog(), null, "%", new String[]{"TABLE"})) {
                assertThat(connection.getCatalog()).isNotBlank();
                assertThat(tables.next()).as("Use a disposable empty MySQL database").isFalse();
            }
        }

        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        Flyway.configure().dataSource(dataSource).target("17").load().migrate();
        String oldUser = UUID.randomUUID().toString();
        jdbc.update(INSERT_USER, oldUser, "before-food@example.test");
        Flyway current = Flyway.configure().dataSource(dataSource).target("19").load();
        assertThat(current.migrate().migrationsExecuted).isEqualTo(2);
        current.validate();

        String newUser = UUID.randomUUID().toString();
        jdbc.update(INSERT_USER, newUser, "after-food@example.test");
        assertThat(jdbc.queryForList("SELECT is_admin FROM user_account", Boolean.class)).containsExactly(false, false);
        assertThatThrownBy(() -> jdbc.update("UPDATE user_account SET is_admin = NULL WHERE id = ?", oldUser))
                .isInstanceOf(DataIntegrityViolationException.class);

        try (var connection = dataSource.getConnection()) {
            var metadata = connection.getMetaData();
            String catalog = connection.getCatalog();
            String schema = connection.getSchema();
            // Connector/J addresses the database as a catalog, while H2 also exposes a schema.
            List<String> columns = new ArrayList<>();
            try (var rows = metadata.getColumns(catalog, schema, "food", "%")) {
                while (rows.next()) {
                    String column = rows.getString("COLUMN_NAME");
                    columns.add(column);
                    if (column.endsWith("_kcal") || column.endsWith("_g") || column.endsWith("_mg")) {
                        assertThat(rows.getInt("DATA_TYPE")).isIn(Types.DECIMAL, Types.NUMERIC);
                        assertThat(rows.getInt("DECIMAL_DIGITS")).isEqualTo(3);
                    }
                }
            }
            assertThat(columns).containsExactlyInAnyOrder("id", "name", "brand", "category", "basis_quantity",
                    "basis_unit", "calories_kcal", "protein_g", "carbohydrate_g", "fat_g", "fiber_g", "sodium_mg",
                    "source", "notes", "is_active", "created_at", "updated_at");
            List<String> byName = new ArrayList<>();
            List<String> byActive = new ArrayList<>();
            try (var indexes = metadata.getIndexInfo(catalog, schema, "food", false, false)) {
                while (indexes.next()) {
                    if ("idx_food_name_id".equals(indexes.getString("INDEX_NAME"))) {
                        byName.add(indexes.getString("COLUMN_NAME"));
                    }
                    if ("idx_food_active_name_id".equals(indexes.getString("INDEX_NAME"))) {
                        byActive.add(indexes.getString("COLUMN_NAME"));
                    }
                }
            }
            assertThat(byName).containsExactly("name", "id");
            assertThat(byActive).containsExactly("is_active", "name", "id");
            try (var foreignKeys = metadata.getImportedKeys(catalog, schema, "food")) {
                assertThat(foreignKeys.next()).isFalse();
            }
        }

        String food = UUID.randomUUID().toString();
        assertInvalid(jdbc, "Test", 1, "G", 5, "ck_food_basis");
        assertInvalid(jdbc, "Test", 100, "KG", 5, "ck_food_basis");
        assertInvalid(jdbc, "Test", 100, "mL", 5, "ck_food_basis");
        assertInvalid(jdbc, "Test", 100, "G", -1, "ck_food_nutrition");
        assertInvalid(jdbc, "  ", 100, "G", 5, "ck_food_name");
        jdbc.update(INSERT_FOOD, food, "Example", 100, "ML", 5);
        assertThat(jdbc.queryForObject("SELECT is_active FROM food WHERE id = ?", Boolean.class, food)).isTrue();
        jdbc.update("DELETE FROM user_account WHERE id = ?", oldUser);
        assertThat(jdbc.queryForObject("SELECT name FROM food WHERE id = ?", String.class, food)).isEqualTo("Example");
    }

    private static void assertInvalid(JdbcTemplate jdbc, String name, int quantity, String unit, int calories,
                                      String constraint) {
        assertThatThrownBy(() -> jdbc.update(INSERT_FOOD, UUID.randomUUID().toString(), name, quantity, unit, calories))
                .rootCause().isInstanceOf(SQLException.class)
                .satisfies(error -> assertThat(error.getMessage().toLowerCase(Locale.ROOT)).contains(constraint));
    }
}
