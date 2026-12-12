CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at_utc_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  created_at_utc_ms INTEGER NOT NULL,
  updated_at_utc_ms INTEGER NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS push_dispatched_keys (
  event_key TEXT PRIMARY KEY,
  world_id TEXT NOT NULL,
  dispatched_at_utc_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_push_dispatched_world
  ON push_dispatched_keys(world_id, dispatched_at_utc_ms);
