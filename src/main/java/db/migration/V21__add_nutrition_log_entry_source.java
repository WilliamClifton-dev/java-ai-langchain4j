package db.migration;

import org.flywaydb.core.api.FlywayException;
import org.flywaydb.core.api.migration.BaseJavaMigration;
import org.flywaydb.core.api.migration.Context;

import java.sql.SQLException;
import java.util.Locale;

public class V21__add_nutrition_log_entry_source extends BaseJavaMigration {
    private static final String CHECK_SOURCE = """
            ADD CONSTRAINT ck_nutrition_log_source CHECK (
                (entry_source = 'MANUAL' AND idempotency_key_hash IS NOT NULL AND payload_hash IS NOT NULL)
                OR (entry_source = 'MEALS' AND idempotency_key_hash IS NULL AND payload_hash IS NULL)
            )
            """;

    @Override
    public void migrate(Context context) throws SQLException {
        var connection = context.getConnection();
        String database = connection.getMetaData().getDatabaseProductName().toLowerCase(Locale.ROOT);
        try (var statement = connection.createStatement()) {
            if (database.contains("mysql")) {
                // Keep the MySQL DDL in one statement; ALTER TABLE implicitly commits.
                statement.execute("""
                        ALTER TABLE nutrition_log
                            ADD COLUMN entry_source VARCHAR(6) NOT NULL DEFAULT 'MANUAL',
                            MODIFY COLUMN idempotency_key_hash CHAR(64) NULL,
                            MODIFY COLUMN payload_hash CHAR(64) NULL,
                        """ + CHECK_SOURCE);
            } else if (database.equals("h2")) {
                statement.execute("ALTER TABLE nutrition_log ADD COLUMN entry_source VARCHAR(6) NOT NULL DEFAULT 'MANUAL'");
                statement.execute("ALTER TABLE nutrition_log ALTER COLUMN idempotency_key_hash DROP NOT NULL");
                statement.execute("ALTER TABLE nutrition_log ALTER COLUMN payload_hash DROP NOT NULL");
                statement.execute("ALTER TABLE nutrition_log " + CHECK_SOURCE);
            } else {
                throw new FlywayException("Unsupported nutrition source migration database: " + database);
            }
        }
    }
}
