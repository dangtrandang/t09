CREATE TABLE IF NOT EXISTS station_jobs (
  id TEXT PRIMARY KEY,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  job_type TEXT NOT NULL CHECK (job_type IN ('UPGRADE','CRAFT')),
  target_id TEXT NOT NULL,
  target_level INTEGER,
  quantity INTEGER,
  started_at_utc_ms INTEGER NOT NULL,
  finishes_at_utc_ms INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('IN_PROGRESS','COMPLETED')) DEFAULT 'IN_PROGRESS',
  meta_json TEXT NOT NULL DEFAULT '{}',
  completed_at_utc_ms INTEGER,
  CHECK (finishes_at_utc_ms >= started_at_utc_ms)
);
CREATE INDEX IF NOT EXISTS idx_station_jobs_due ON station_jobs(world_id, status, finishes_at_utc_ms);
CREATE UNIQUE INDEX IF NOT EXISTS idx_station_jobs_one_active_per_type ON station_jobs(world_id, job_type) WHERE status = 'IN_PROGRESS';
