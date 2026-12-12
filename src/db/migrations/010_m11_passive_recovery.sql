ALTER TABLE scavengers ADD COLUMN last_recovery_at_utc_ms INTEGER NOT NULL DEFAULT 0;
ALTER TABLE scavengers ADD COLUMN recovery_hp_rem REAL NOT NULL DEFAULT 0;
ALTER TABLE scavengers ADD COLUMN recovery_stamina_rem REAL NOT NULL DEFAULT 0;
ALTER TABLE scavengers ADD COLUMN recovery_morale_rem REAL NOT NULL DEFAULT 0;
ALTER TABLE scavengers ADD COLUMN recovery_rad_rem REAL NOT NULL DEFAULT 0;

UPDATE scavengers SET last_recovery_at_utc_ms = updated_at_utc_ms WHERE last_recovery_at_utc_ms = 0;

UPDATE base_resources
SET defense_max = 40 + COALESCE(
  (
    SELECT CASE level
      WHEN 1 THEN 15
      WHEN 2 THEN 30
      WHEN 3 THEN 45
      WHEN 4 THEN 60
      ELSE 15
    END
    FROM buildings
    WHERE buildings.world_id = base_resources.world_id
      AND buildings.building_id = 'solar_grid'
    LIMIT 1
  ),
  15
);
