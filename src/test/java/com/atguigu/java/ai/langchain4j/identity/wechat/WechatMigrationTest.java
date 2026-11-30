package com.atguigu.java.ai.langchain4j.identity.wechat;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.UUID;

import static org.assertj.core.api.Assertions.*;

class WechatMigrationTest {
    @Test
    void installsFreshH2Schema() { install(h2()); }

    @Test
    void upgradesV21OnH2WithoutChangingExistingAccounts() { upgrade(h2()); }

    @Test
    @EnabledIfEnvironmentVariable(named = "WECHAT_MYSQL_FRESH_URL", matches = ".+")
    void installsFreshMysql8Schema() { install(mysql("WECHAT_MYSQL_FRESH_URL")); }

    @Test
    @EnabledIfEnvironmentVariable(named = "WECHAT_MYSQL_UPGRADE_URL", matches = ".+")
    void upgradesV21OnMysql8WithoutChangingExistingAccounts() { upgrade(mysql("WECHAT_MYSQL_UPGRADE_URL")); }

    private static void install(Flyway flyway) {
        assertThat(flyway.info().current()).isNull();
        flyway.migrate();
        var db = db(flyway);
        account(db, "owner1");
        verify(flyway, db);
    }

    private static void upgrade(Flyway flyway) {
        assertThat(flyway.info().current()).isNull();
        Flyway.configure().dataSource(flyway.getConfiguration().getDataSource()).target("21").load().migrate();
        var db = db(flyway);
        account(db, "owner1");
        var before = db.queryForMap("SELECT * FROM user_account WHERE id='owner1'");
        assertThat(flyway.migrate().migrationsExecuted).isOne();
        assertThat(db.queryForMap("SELECT * FROM user_account WHERE id='owner1'")).isEqualTo(before);
        verify(flyway, db);
    }

    private static void verify(Flyway flyway, JdbcTemplate db) {
        flyway.validate();
        assertThat(flyway.info().current().getVersion().getVersion()).isEqualTo("22");
        assertThat(db.queryForObject("SELECT COUNT(*) FROM wechat_identity", Integer.class)).isZero();
        assertThat(db.queryForObject("SELECT COUNT(*) FROM wechat_session", Integer.class)).isZero();
        account(db, "owner2");
        var bind = "INSERT INTO wechat_identity (id, app_id, open_id_hash, user_id, created_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)";
        db.update(bind, "one", "appid", "a".repeat(64), "owner1");
        assertThatThrownBy(() -> db.update(bind, "two", "appid", "a".repeat(64), "owner2")).isInstanceOf(DuplicateKeyException.class);
        assertThatThrownBy(() -> db.update(bind, "two", "appid", "b".repeat(64), "owner1")).isInstanceOf(DuplicateKeyException.class);
        assertThatThrownBy(() -> db.update(bind, "two", "appid", "b".repeat(64), "missing")).isInstanceOf(DataIntegrityViolationException.class);
        var session = "INSERT INTO wechat_session (id,user_id,refresh_hash,created_at,expires_at) VALUES (?,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)";
        db.update(session, "session1", "owner1", "c".repeat(64));
        assertThatThrownBy(() -> db.update(session, "session2", "owner2", "c".repeat(64))).isInstanceOf(DuplicateKeyException.class);
        db.update("DELETE FROM user_account WHERE id='owner1'");
        assertThat(db.queryForObject("SELECT COUNT(*) FROM wechat_identity", Integer.class)).isZero();
        assertThat(db.queryForObject("SELECT COUNT(*) FROM wechat_session", Integer.class)).isZero();
    }

    private static void account(JdbcTemplate db, String id) {
        db.update("INSERT INTO user_account (id, normalized_email, password_hash, status, created_at, updated_at)"
                        + " VALUES (?, ?, 'test', 'ACTIVE', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)", id, id + "@example.test");
    }

    private static Flyway h2() {
        return Flyway.configure().dataSource("jdbc:h2:mem:wechat_migration_" + UUID.randomUUID()
                + ";MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1", "sa", "").load();
    }

    private static Flyway mysql(String key) {
        var flyway = Flyway.configure().dataSource(System.getenv(key), System.getenv("WECHAT_MYSQL_USER"),
                System.getenv("WECHAT_MYSQL_PASSWORD")).load();
        assertThat(db(flyway).queryForObject("SELECT VERSION()", String.class)).startsWith("8.0.");
        return flyway;
    }

    private static JdbcTemplate db(Flyway flyway) { return new JdbcTemplate(flyway.getConfiguration().getDataSource()); }
}
