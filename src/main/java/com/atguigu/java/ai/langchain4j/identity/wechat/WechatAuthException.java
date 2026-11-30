package com.atguigu.java.ai.langchain4j.identity.wechat;

import org.springframework.http.HttpStatus;

public final class WechatAuthException extends RuntimeException {
    private final Reason reason;

    public WechatAuthException(Reason reason) {
        super(reason.message);
        this.reason = reason;
    }

    public Reason reason() { return reason; }

    public enum Reason {
        DISABLED(HttpStatus.SERVICE_UNAVAILABLE, "WECHAT_AUTH_UNAVAILABLE", "WeChat login is unavailable"),
        INVALID_CODE(HttpStatus.UNAUTHORIZED, "WECHAT_CODE_INVALID", "WeChat code is invalid or expired; obtain a new code"),
        REPLAY(HttpStatus.UNAUTHORIZED, "WECHAT_CODE_REPLAYED", "Obtain a new WeChat login code"),
        UPSTREAM(HttpStatus.BAD_GATEWAY, "WECHAT_UPSTREAM_ERROR", "WeChat could not verify the login"),
        TIMEOUT(HttpStatus.GATEWAY_TIMEOUT, "WECHAT_UPSTREAM_TIMEOUT", "WeChat verification timed out; obtain a new code"),
        BLOCKED(HttpStatus.FORBIDDEN, "WECHAT_LOGIN_BLOCKED", "WeChat refused the login"),
        RATE_LIMIT(HttpStatus.TOO_MANY_REQUESTS, "WECHAT_LOGIN_RATE_LIMITED", "Too many WeChat login requests"),
        ALREADY_BOUND(HttpStatus.CONFLICT, "WECHAT_ALREADY_BOUND", "This WeChat identity or account is already bound"),
        ACCOUNT_INACTIVE(HttpStatus.FORBIDDEN, "WECHAT_ACCOUNT_INACTIVE", "This account cannot sign in");

        private final HttpStatus status;
        private final String code;
        private final String message;

        Reason(HttpStatus status, String code, String message) {
            this.status = status;
            this.code = code;
            this.message = message;
        }

        public HttpStatus status() { return status; }
        public String code() { return code; }
    }
}
