CREATE TABLE IF NOT EXISTS internal_conflicts (
  id TEXT PRIMARY KEY,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK(category IN ('RESOURCE','INTEREST','RELATIONSHIP','IDEOLOGY','POWER')),
  template_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  cause_summary TEXT NOT NULL,
  external_link_type TEXT,
  involved_resident_ids_json TEXT NOT NULL DEFAULT '[]',
  options_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','RESOLVED')),
  severity INTEGER NOT NULL DEFAULT 1 CHECK(severity BETWEEN 1 AND 3),
  created_at_utc_ms INTEGER NOT NULL,
  resolved_at_utc_ms INTEGER,
  chosen_option_id TEXT,
  outcome_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_internal_conflicts_world_status ON internal_conflicts(world_id, status);
