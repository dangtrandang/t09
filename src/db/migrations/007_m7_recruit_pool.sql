CREATE TABLE IF NOT EXISTS recruit_pool_state (
  world_id TEXT PRIMARY KEY REFERENCES worlds(id) ON DELETE CASCADE,
  cycle_index INTEGER NOT NULL,
  next_refresh_at_utc_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS recruit_pool_candidates (
  id TEXT PRIMARY KEY,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  cycle_index INTEGER NOT NULL,
  name TEXT NOT NULL,
  background_id TEXT NOT NULL,
  traits_json TEXT NOT NULL,
  stats_json TEXT NOT NULL,
  intro TEXT NOT NULL,
  cost_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'AVAILABLE' CHECK(status IN ('AVAILABLE','RECRUITED')),
  created_at_utc_ms INTEGER NOT NULL,
  UNIQUE(world_id, cycle_index, name)
);
CREATE INDEX IF NOT EXISTS idx_recruit_pool_candidates_world_cycle
  ON recruit_pool_candidates(world_id, cycle_index, status);
