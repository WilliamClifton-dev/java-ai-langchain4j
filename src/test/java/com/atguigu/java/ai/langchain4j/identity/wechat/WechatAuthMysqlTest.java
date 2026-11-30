package com.atguigu.java.ai.langchain4j.identity.wechat;

import com.atguigu.java.ai.langchain4j.infrastructure.redis.EphemeralStateStore;
import com.atguigu.java.ai.langchain4j.infrastructure.redis.RedisEphemeralStateStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import static org.assertj.core.api.Assertions.assertThat;

@EnabledIfEnvironmentVariable(named = "WECHAT_MYSQL_TEST_URL", matches = ".+")
@EnabledIfEnvironmentVariable(named = "WECHAT_REDIS_TEST_URL", matches = ".+")
@Import(WechatAuthMysqlTest.RedisState.class)
class WechatAuthMysqlTest extends WechatAuthApiTest {
    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> System.getenv("WECHAT_MYSQL_TEST_URL"));
        registry.add("spring.datasource.username", () -> System.getenv("WECHAT_MYSQL_USER"));
        registry.add("spring.datasource.password", () -> System.getenv("WECHAT_MYSQL_PASSWORD"));
        registry.add("spring.datasource.driver-class-name", () -> "com.mysql.cj.jdbc.Driver");
        registry.add("spring.datasource.hikari.transaction-isolation", () -> "TRANSACTION_REPEATABLE_READ");
        registry.add("spring.data.redis.url", () -> System.getenv("WECHAT_REDIS_TEST_URL"));
    }

    @BeforeEach
    void verifyMySql() {
        assertThat(db.queryForObject("SELECT VERSION()", String.class)).startsWith("8.0.");
    }

    @TestConfiguration
    static class RedisState {
        @Bean @Primary EphemeralStateStore realRedis(StringRedisTemplate redis) {
            return new RedisEphemeralStateStore(redis);
        }
    }
}
