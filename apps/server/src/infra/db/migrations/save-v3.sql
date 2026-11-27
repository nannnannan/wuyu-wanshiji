ALTER TABLE nodes ADD COLUMN day_in_season INTEGER CHECK (day_in_season IS NULL OR day_in_season BETWEEN 1 AND 90);
ALTER TABLE nodes ADD COLUMN shichen INTEGER CHECK (shichen IS NULL OR shichen BETWEEN 0 AND 11);
