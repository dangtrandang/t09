-- M15A: True Scarcity (remove Floor 10), Unrest / 24h Ultimatum / Coup FALLEN,
-- Survival Day Anchor, Commander Identity & 3-Group Commander Perception

ALTER TABLE worlds ADD COLUMN started_at_utc_ms INTEGER NOT NULL DEFAULT 0;
ALTER TABLE worlds ADD COLUMN unrest INTEGER NOT NULL DEFAULT 0;
ALTER TABLE worlds ADD COLUMN station_status TEXT NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE worlds ADD COLUMN fallen_at_utc_ms INTEGER;
ALTER TABLE worlds ADD COLUMN fallen_summary_json TEXT;
ALTER TABLE worlds ADD COLUMN commander_name TEXT NOT NULL DEFAULT 'Chỉ huy Trạm 09';
ALTER TABLE worlds ADD COLUMN commander_portrait_key TEXT NOT NULL DEFAULT 'command_desk';
ALTER TABLE worlds ADD COLUMN dynasty_number INTEGER NOT NULL DEFAULT 1;

-- Backfill started_at_utc_ms for existing worlds from earliest ledger event after last WORLD_RESET or clock anchor
UPDATE worlds
SET started_at_utc_ms = COALESCE(
  (SELECT MIN(el.occurred_at_utc_ms)
   FROM event_ledger el
   WHERE el.world_id = worlds.id
     AND el.seq > COALESCE((SELECT MAX(r.seq) FROM event_ledger r WHERE r.world_id = worlds.id AND r.event_type = 'WORLD_RESET'), 0)),
  NULLIF(clock_anchor_sim_utc_ms, 0),
  NULLIF(last_advanced_at_utc_ms, 0),
  0
)
WHERE started_at_utc_ms = 0;

CREATE TABLE IF NOT EXISTS unrest_ultimatums (
  id TEXT PRIMARY KEY,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  demands_json TEXT NOT NULL DEFAULT '{}',
  unrest_at_trigger INTEGER NOT NULL DEFAULT 70,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','RESOLVED','EXPIRED_COUP')),
  chosen_option_id TEXT,
  outcome_json TEXT,
  created_at_utc_ms INTEGER NOT NULL,
  deadline_utc_ms INTEGER NOT NULL,
  resolved_at_utc_ms INTEGER
);

CREATE INDEX IF NOT EXISTS idx_unrest_ultimatums_world_status ON unrest_ultimatums(world_id, status);

CREATE TABLE IF NOT EXISTS commander_perceptions (
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  group_id TEXT NOT NULL CHECK(group_id IN ('RESIDENTS','SCAVENGERS','EXTERNAL')),
  trust INTEGER NOT NULL DEFAULT 55 CHECK(trust BETWEEN 0 AND 100),
  fear INTEGER NOT NULL DEFAULT 15 CHECK(fear BETWEEN 0 AND 100),
  fairness INTEGER NOT NULL DEFAULT 55 CHECK(fairness BETWEEN 0 AND 100),
  pragmatism INTEGER NOT NULL DEFAULT 50 CHECK(pragmatism BETWEEN 0 AND 100),
  archetype_label TEXT NOT NULL DEFAULT 'Người Giữ Nhịp Mới',
  memories_json TEXT NOT NULL DEFAULT '[]',
  rumors_json TEXT NOT NULL DEFAULT '[]',
  updated_at_utc_ms INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (world_id, group_id)
);
