CREATE TABLE food (
    id VARCHAR(36) NOT NULL,
    name VARCHAR(160) NOT NULL,
    brand VARCHAR(120),
    category VARCHAR(80),
    basis_quantity SMALLINT NOT NULL DEFAULT 100,
    basis_unit VARCHAR(2) NOT NULL,
    calories_kcal DECIMAL(7, 3) NOT NULL,
    protein_g DECIMAL(6, 3) NOT NULL,
    carbohydrate_g DECIMAL(6, 3) NOT NULL,
    fat_g DECIMAL(6, 3) NOT NULL,
    fiber_g DECIMAL(6, 3),
    sodium_mg DECIMAL(9, 3),
    source VARCHAR(255),
    notes VARCHAR(1000),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP(6) NOT NULL,
    updated_at TIMESTAMP(6) NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT ck_food_name CHECK (CHAR_LENGTH(TRIM(name)) > 0),
    -- Compare ASCII codes so a case-insensitive MySQL collation cannot admit lowercase units.
    CONSTRAINT ck_food_basis CHECK (basis_quantity = 100 AND (
        (CHAR_LENGTH(basis_unit) = 1 AND ASCII(basis_unit) = ASCII('G'))
        OR (CHAR_LENGTH(basis_unit) = 2 AND ASCII(basis_unit) = ASCII('M')
            AND ASCII(SUBSTRING(basis_unit, 2, 1)) = ASCII('L'))
    )),
    CONSTRAINT ck_food_nutrition CHECK (
        calories_kcal BETWEEN 0 AND 2000
        AND protein_g BETWEEN 0 AND 200
        AND carbohydrate_g BETWEEN 0 AND 200
        AND fat_g BETWEEN 0 AND 200
        AND (fiber_g IS NULL OR fiber_g BETWEEN 0 AND 200)
        AND (sodium_mg IS NULL OR sodium_mg BETWEEN 0 AND 100000)
    ),
    CONSTRAINT ck_food_active CHECK (is_active IN (FALSE, TRUE))
);

CREATE INDEX idx_food_name_id ON food (name, id);
CREATE INDEX idx_food_active_name_id ON food (is_active, name, id);
