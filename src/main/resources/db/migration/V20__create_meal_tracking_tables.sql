CREATE TABLE meal (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    user_id VARCHAR(36) NOT NULL,
    local_date DATE NOT NULL,
    meal_type VARCHAR(9) NOT NULL,
    local_time TIME,
    version BIGINT NOT NULL,
    created_at TIMESTAMP(6) NOT NULL,
    updated_at TIMESTAMP(6) NOT NULL,
    CONSTRAINT fk_meal_user FOREIGN KEY (user_id) REFERENCES user_account (id) ON DELETE CASCADE,
    CONSTRAINT ck_meal_type CHECK (meal_type IN ('BREAKFAST', 'LUNCH', 'DINNER', 'SNACK', 'OTHER')),
    CONSTRAINT ck_meal_version CHECK (version >= 1)
);
CREATE INDEX idx_meal_user_date ON meal (user_id, local_date, local_time, created_at, id);

CREATE TABLE meal_item (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    meal_id VARCHAR(36) NOT NULL,
    item_position SMALLINT NOT NULL,
    food_id VARCHAR(36) NOT NULL,
    food_name VARCHAR(160) NOT NULL,
    food_brand VARCHAR(120),
    basis_quantity SMALLINT NOT NULL,
    basis_unit VARCHAR(2) NOT NULL,
    calories_kcal DECIMAL(7,3) NOT NULL,
    protein_g DECIMAL(6,3) NOT NULL,
    carbohydrate_g DECIMAL(6,3) NOT NULL,
    fat_g DECIMAL(6,3) NOT NULL,
    fiber_g DECIMAL(6,3),
    sodium_mg DECIMAL(9,3),
    amount DECIMAL(7,3) NOT NULL,
    unit VARCHAR(2) NOT NULL,
    calculation_version SMALLINT NOT NULL,
    CONSTRAINT uk_meal_item_position UNIQUE (meal_id, item_position),
    CONSTRAINT fk_meal_item_meal FOREIGN KEY (meal_id) REFERENCES meal (id) ON DELETE CASCADE,
    CONSTRAINT fk_meal_item_food FOREIGN KEY (food_id) REFERENCES food (id) ON DELETE RESTRICT,
    CONSTRAINT ck_meal_item_measures CHECK (
        item_position BETWEEN 0 AND 49 AND amount > 0 AND amount <= 5000
        AND basis_quantity = 100 AND unit = basis_unit AND calculation_version >= 1
        AND ASCII(basis_unit) = ASCII(unit)
        AND ((CHAR_LENGTH(basis_unit) = 1 AND ASCII(basis_unit) = ASCII('G'))
          OR (CHAR_LENGTH(basis_unit) = 2 AND ASCII(basis_unit) = ASCII('M')
            AND ASCII(SUBSTRING(basis_unit, 2, 1)) = ASCII('L')))
        AND (CHAR_LENGTH(unit) = 1 OR ASCII(SUBSTRING(unit, 2, 1)) = ASCII('L'))
        AND CHAR_LENGTH(unit) = CHAR_LENGTH(basis_unit)
    ),
    CONSTRAINT ck_meal_item_nutrients CHECK (
        calories_kcal BETWEEN 0 AND 2000 AND protein_g BETWEEN 0 AND 200
        AND carbohydrate_g BETWEEN 0 AND 200 AND fat_g BETWEEN 0 AND 200
        AND (fiber_g IS NULL OR fiber_g BETWEEN 0 AND 200)
        AND (sodium_mg IS NULL OR sodium_mg BETWEEN 0 AND 100000)
    )
);

-- Deliberately no meal foreign key: a deleted meal's replay receipt must survive.
CREATE TABLE meal_create_request (
    user_id VARCHAR(36) NOT NULL,
    key_hash CHAR(64) NOT NULL,
    payload_hash CHAR(64) NOT NULL,
    meal_id VARCHAR(36) NOT NULL,
    created_at TIMESTAMP(6) NOT NULL,
    PRIMARY KEY (user_id, key_hash),
    CONSTRAINT fk_meal_create_user FOREIGN KEY (user_id) REFERENCES user_account (id) ON DELETE CASCADE
);
