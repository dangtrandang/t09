CREATE TABLE return_reports (
  id TEXT PRIMARY KEY,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  expedition_id TEXT NOT NULL UNIQUE REFERENCES expeditions(id) ON DELETE CASCADE,
  created_at_utc_ms INTEGER NOT NULL,
  acknowledged_at_utc_ms INTEGER,
  report_json TEXT NOT NULL
);
CREATE INDEX idx_return_reports_world_created ON return_reports(world_id, created_at_utc_ms DESC);
