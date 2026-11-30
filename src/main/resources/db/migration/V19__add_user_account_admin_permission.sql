ALTER TABLE user_account ADD COLUMN is_admin BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE user_account ADD CONSTRAINT ck_user_account_is_admin
    CHECK (is_admin IN (FALSE, TRUE));
