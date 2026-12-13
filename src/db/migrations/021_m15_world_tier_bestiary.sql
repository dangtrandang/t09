-- M15: Command Core World Tiers (Lv 1-10), Bestiary Fog-of-War Discoveries & 3-Leg Expedition Events

CREATE TABLE buildings_m15 (
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  building_id TEXT NOT NULL,
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 10),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','PAUSED_HIBERNATION')),
  condition TEXT NOT NULL DEFAULT 'INTACT' CHECK(condition IN ('INTACT','DAMAGED','CONTAMINATED')),
  PRIMARY KEY(world_id, building_id)
);

INSERT INTO buildings_m15(world_id, building_id, level, status, condition)
SELECT world_id, building_id, level, status, condition FROM buildings;

DROP TABLE buildings;
ALTER TABLE buildings_m15 RENAME TO buildings;

INSERT OR IGNORE INTO buildings(world_id, building_id, level, status, condition)
SELECT id, 'command_core', 1, 'ACTIVE', 'INTACT' FROM worlds;

CREATE TABLE IF NOT EXISTS bestiary_discoveries (
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  species_id TEXT NOT NULL,
  threat_system TEXT NOT NULL,
  first_seen_utc_ms INTEGER NOT NULL,
  encounters_count INTEGER NOT NULL DEFAULT 1,
  defeats_count INTEGER NOT NULL DEFAULT 0,
  highest_rank_seen TEXT NOT NULL DEFAULT 'COMMON',
  last_zone_id TEXT,
  PRIMARY KEY(world_id, species_id)
);

ALTER TABLE expeditions ADD COLUMN leg_events_json TEXT NOT NULL DEFAULT '[]';
