CREATE TABLE wechat_identity (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    app_id VARCHAR(64) NOT NULL,
    open_id_hash CHAR(64) NOT NULL,
    user_id VARCHAR(36) NOT NULL,
    created_at TIMESTAMP(6) NOT NULL,
    CONSTRAINT uk_wechat_identity_open UNIQUE (app_id, open_id_hash),
    CONSTRAINT uk_wechat_identity_account UNIQUE (user_id, app_id),
    CONSTRAINT fk_wechat_identity_account FOREIGN KEY (user_id) REFERENCES user_account (id) ON DELETE CASCADE
);

CREATE TABLE wechat_session (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    user_id VARCHAR(36) NOT NULL,
    refresh_hash CHAR(64) NOT NULL,
    created_at TIMESTAMP(6) NOT NULL,
    expires_at TIMESTAMP(6) NOT NULL,
    last_refreshed_at TIMESTAMP(6),
    revoked_at TIMESTAMP(6),
    CONSTRAINT uk_wechat_session_refresh UNIQUE (refresh_hash),
    CONSTRAINT fk_wechat_session_account FOREIGN KEY (user_id) REFERENCES user_account (id) ON DELETE CASCADE
);

CREATE INDEX idx_wechat_session_account ON wechat_session (user_id);
CREATE INDEX idx_wechat_session_expiry ON wechat_session (expires_at);
