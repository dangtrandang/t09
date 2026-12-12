ALTER TABLE worlds ADD COLUMN weather_lat REAL NOT NULL DEFAULT 21.0285;
ALTER TABLE worlds ADD COLUMN weather_lon REAL NOT NULL DEFAULT 105.8542;
ALTER TABLE worlds ADD COLUMN weather_location TEXT NOT NULL DEFAULT 'Thành phố Cảng (VN)';

ALTER TABLE decoded_tapes ADD COLUMN title TEXT NOT NULL DEFAULT '';
ALTER TABLE decoded_tapes ADD COLUMN chapter INTEGER NOT NULL DEFAULT 0;
ALTER TABLE decoded_tapes ADD COLUMN zone_hint TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS world_news_signals (
  id TEXT PRIMARY KEY,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  day_key TEXT NOT NULL,
  source TEXT NOT NULL,
  headline_title TEXT NOT NULL,
  headline_link TEXT NOT NULL DEFAULT '',
  radio_headline TEXT NOT NULL,
  radio_body TEXT NOT NULL,
  encounter_title TEXT NOT NULL,
  encounter_body TEXT NOT NULL,
  choices_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','RESOLVED','EXPIRED')),
  resolved_choice_id TEXT,
  outcome_json TEXT,
  created_at_utc_ms INTEGER NOT NULL,
  resolved_at_utc_ms INTEGER
);
CREATE INDEX IF NOT EXISTS idx_world_news_signals_world_status
  ON world_news_signals(world_id, status, created_at_utc_ms DESC);
