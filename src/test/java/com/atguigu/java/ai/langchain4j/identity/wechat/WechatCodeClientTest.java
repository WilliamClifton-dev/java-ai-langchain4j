package com.atguigu.java.ai.langchain4j.identity.wechat;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicReference;

import static com.atguigu.java.ai.langchain4j.identity.wechat.WechatAuthException.Reason.*;
import static org.assertj.core.api.Assertions.*;

class WechatCodeClientTest {
    private HttpServer server;
    private URI endpoint;
    private final AtomicReference<String> observedQuery = new AtomicReference<>();

    @BeforeEach
    void startServer() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        endpoint = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/exchange");
    }

    @AfterEach
    void stop() { server.stop(0); }

    @Test
    void exchangesAtServerWithEncodedProviderFieldsWithoutRequiringUnionId() {
        serve(200, "{\"openid\":\"valid_OPEN-ID1\",\"session_key\":\"unused\"}", false);
        assertThat(client(Duration.ofSeconds(3)).exchange("test+&code")).isEqualTo("valid_OPEN-ID1");
        assertThat(observedQuery.get()).isEqualTo("appid=wx-fixture&secret=mock%2Bsecret&js_code=test%2B%26code&grant_type=authorization_code");
    }

    @ParameterizedTest
    @CsvSource({"40029, INVALID_CODE", "40163, INVALID_CODE", "40226, BLOCKED", "45011, RATE_LIMIT", "-1, UPSTREAM"})
    void mapsProviderErrorsWithoutReturningRawContents(int error, WechatAuthException.Reason reason) {
        serve(200, "{\"errcode\":" + error + ",\"errmsg\":\"mock-secret-must-not-leak\"}", false);
        rejects(client(Duration.ofSeconds(3)), reason);
    }

    @Test
    void rejectsSuccessfulHttpWithMalformedOrMissingIdentity() {
        serve(200, "{\"openid\":\" \"}", false);
        rejects(client(Duration.ofSeconds(3)), UPSTREAM);
    }

    @Test
    void rejectsMalformedJsonWithoutRetainingSensitiveCause() {
        serve(200, "{ mock-secret-must-not-leak", false);
        rejects(client(Duration.ofSeconds(3)), UPSTREAM);
    }

    @Test
    void rejectsAnErrorHttpStatus() {
        serve(502, "{\"openid\":\"must_not_accept\"}", false);
        rejects(client(Duration.ofSeconds(3)), UPSTREAM);
    }

    @Test
    void timesOutWithoutDisclosingRequestUri() {
        serve(200, "{\"openid\":\"slow\"}", true);
        rejects(client(Duration.ofMillis(250)), TIMEOUT);
    }

    @Test
    void boundsTheResponseBeforeReadingUntrustedJson() {
        serve(200, "{\"openid\":\"" + "x".repeat(8192) + "\"}", false);
        rejects(client(Duration.ofSeconds(3)), UPSTREAM);
    }

    @Test
    void timesOutWhenTheServerSendsHeadersButStallsItsBody() {
        server.createContext("/exchange", exchange -> {
            try (exchange) {
                exchange.sendResponseHeaders(200, 100);
                exchange.getResponseBody().write('{');
                exchange.getResponseBody().flush();
                try { Thread.sleep(1500); }
                catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
            }
        });
        server.start();
        rejects(client(Duration.ofMillis(250)), TIMEOUT);
    }

    @Test
    void returnsUnavailableWhenBothSecretsAreMissing() {
        rejects(new WechatCodeClient(new ObjectMapper(), "", "", endpoint, Duration.ofSeconds(3)), DISABLED);
    }

    private void serve(int status, String body, boolean slow) {
        server.createContext("/exchange", exchange -> {
            try (exchange) {
                observedQuery.set(exchange.getRequestURI().getRawQuery());
                if (slow) {
                    try { Thread.sleep(1500); }
                    catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
                }
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(status, bytes.length);
                exchange.getResponseBody().write(bytes);
            }
        });
        server.start();
    }

    private WechatCodeClient client(Duration timeout) {
        return new WechatCodeClient(new ObjectMapper(), "wx-fixture", "mock+secret", endpoint, timeout);
    }

    private static void rejects(WechatCodeClient client, WechatAuthException.Reason reason) {
        assertThatThrownBy(() -> client.exchange("raw-code-secret"))
                .isInstanceOfSatisfying(WechatAuthException.class, e -> {
                    assertThat(e.reason()).isEqualTo(reason);
                    assertThat(e).hasNoCause();
                    assertThat(e.getMessage()).doesNotContain("raw-code-secret", "mock-secret-must-not-leak", "mock+secret");
                });
    }
}
