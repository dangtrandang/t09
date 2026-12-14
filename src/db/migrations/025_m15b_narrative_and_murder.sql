-- M15B: Narration Cache index & async morning weather tracking
CREATE INDEX IF NOT EXISTS idx_narration_cache_world_scope ON narration_cache(world_id, scope);
ALTER TABLE worlds ADD COLUMN last_weather_ingest_day_key TEXT;
