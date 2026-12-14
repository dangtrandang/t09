-- M17.1: Timed Detention (detained_until_day) & Age/Gender-Matched Resident Portraits Backfill
ALTER TABLE residents ADD COLUMN detained_until_day INTEGER;

-- Backfill existing residents' portrait_key to strictly match age & gender
UPDATE residents SET portrait_key = 'child_infant' WHERE age <= 5 OR life_stage = 'INFANT';
UPDATE residents SET portrait_key = 'child_older' WHERE (age BETWEEN 6 AND 14) OR life_stage = 'CHILD';
UPDATE residents SET portrait_key = 'elder_male' WHERE (age >= 60 OR life_stage = 'ELDER') AND gender = 'male';
UPDATE residents SET portrait_key = 'elder_female' WHERE (age >= 60 OR life_stage = 'ELDER') AND gender = 'female';
