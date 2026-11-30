package com.atguigu.java.ai.langchain4j.identity.wechat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Flow;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import static com.atguigu.java.ai.langchain4j.identity.wechat.WechatAuthException.Reason.*;

@Component
public class WechatCodeClient {
    private static final int MAX_RESPONSE_BYTES = 8192;
    private static final URI ENDPOINT = URI.create("https://api.weixin.qq.com/sns/jscode2session");
    private final HttpClient http;
    private final ObjectMapper json;
    private final URI endpoint;
    private final Duration timeout;
    private final String appId;
    private final String secret;

    @Autowired
    public WechatCodeClient(ObjectMapper json, @Value("${hbti.wechat.app-id:}") String appId,
                            @Value("${hbti.wechat.app-secret:}") String secret) {
        this(json, appId, secret, ENDPOINT, Duration.ofSeconds(4));
    }

    // Only tests override the destination; production always uses the fixed HTTPS endpoint.
    WechatCodeClient(ObjectMapper json, String appId, String secret, URI endpoint, Duration timeout) {
        if (appId.length() > 64 || appId.isBlank() != secret.isBlank()) {
            throw new IllegalArgumentException("WeChat application configuration is incomplete or invalid");
        }
        this.json = json;
        this.appId = appId;
        this.secret = secret;
        this.endpoint = endpoint;
        this.timeout = timeout;
        this.http = HttpClient.newBuilder().connectTimeout(timeout).followRedirects(HttpClient.Redirect.NEVER).build();
    }

    String configuredAppId() {
        if (appId.isBlank()) throw new WechatAuthException(DISABLED);
        return appId;
    }

    public String exchange(String code) {
        var target = URI.create(endpoint + "?appid=" + encode(configuredAppId()) + "&secret=" + encode(secret)
                + "&js_code=" + encode(code) + "&grant_type=authorization_code");
        var request = HttpRequest.newBuilder(target).timeout(timeout).GET().build();
        var exchange = http.sendAsync(request, info -> new BoundedResponse());
        try {
            // Bound the whole exchange, including a stalled response body, not just connection and headers.
            var response = exchange.get(timeout.toMillis(), TimeUnit.MILLISECONDS);
            if (response.statusCode() != 200) throw new WechatAuthException(UPSTREAM);
            JsonNode result = json.readTree(response.body());
            if (result == null || !result.isObject()) throw new WechatAuthException(UPSTREAM);
            var error = result.path("errcode");
            if (!error.isMissingNode()) {
                if (!error.isIntegralNumber() || !error.canConvertToInt()) throw new WechatAuthException(UPSTREAM);
                switch (error.asInt()) {
                    case 0 -> { }
                    case 40029, 40163 -> throw new WechatAuthException(INVALID_CODE);
                    case 40226 -> throw new WechatAuthException(BLOCKED);
                    case 45011 -> throw new WechatAuthException(RATE_LIMIT);
                    default -> throw new WechatAuthException(UPSTREAM);
                }
            }
            var id = result.path("openid");
            if (!id.isTextual() || !id.textValue().matches("[A-Za-z0-9_-]{1,128}")) {
                throw new WechatAuthException(UPSTREAM);
            }
            return id.textValue();
        } catch (TimeoutException ignored) {
            exchange.cancel(true);
            throw new WechatAuthException(TIMEOUT);
        } catch (InterruptedException ignored) {
            exchange.cancel(true);
            Thread.currentThread().interrupt();
            throw new WechatAuthException(UPSTREAM);
        } catch (ExecutionException failure) {
            throw new WechatAuthException(failure.getCause() instanceof HttpTimeoutException ? TIMEOUT : UPSTREAM);
        } catch (IOException ignored) {
            // Client and parser exceptions can contain the URI or response content. Do not retain a cause.
            throw new WechatAuthException(UPSTREAM);
        }
    }

    private static String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }
    private static final class BoundedResponse implements HttpResponse.BodySubscriber<byte[]> {
        private final HttpResponse.BodySubscriber<byte[]> delegate = HttpResponse.BodySubscribers.ofByteArray();
        private Flow.Subscription subscription;
        private long seen;

        @Override public CompletionStage<byte[]> getBody() { return delegate.getBody(); }
        @Override public void onSubscribe(Flow.Subscription subscription) {
            this.subscription = subscription;
            delegate.onSubscribe(subscription);
        }
        @Override public void onNext(List<ByteBuffer> buffers) {
            for (var buffer : buffers) {
                seen += buffer.remaining();
                if (seen > MAX_RESPONSE_BYTES) {
                    subscription.cancel();
                    delegate.onError(new IOException("WeChat response exceeds the allowed size"));
                    return;
                }
            }
            delegate.onNext(buffers);
        }
        @Override public void onError(Throwable failure) { delegate.onError(failure); }
        @Override public void onComplete() { delegate.onComplete(); }
    }
}
