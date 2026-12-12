-- M13.11: Timed shortwave RSS missions + transparent supply & resource ledger
ALTER TABLE world_news_signals ADD COLUMN active_choice_id TEXT;
ALTER TABLE world_news_signals ADD COLUMN started_at_utc_ms INTEGER;
ALTER TABLE world_news_signals ADD COLUMN resolves_at_utc_ms INTEGER;
ALTER TABLE world_news_signals ADD COLUMN duration_sim_ms INTEGER;
ALTER TABLE world_news_signals ADD COLUMN pending_cost_json TEXT;

CREATE INDEX IF NOT EXISTS idx_world_news_signals_resolves
  ON world_news_signals(world_id, status, resolves_at_utc_ms);

CREATE TABLE IF NOT EXISTS supply_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  sim_timestamp_utc_ms INTEGER NOT NULL,
  source_type TEXT NOT NULL CHECK(source_type IN ('RSS_SIGNAL','EXPEDITION','CRAFT','NPC_TRADE','STATION','VAULT')),
  source_id TEXT NOT NULL DEFAULT '',
  source_title TEXT NOT NULL,
  spent_json TEXT NOT NULL DEFAULT '[]',
  gained_json TEXT NOT NULL DEFAULT '[]',
  note TEXT NOT NULL DEFAULT '',
  created_at_utc_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_supply_ledger_world_ts
  ON supply_ledger(world_id, sim_timestamp_utc_ms DESC, id DESC);
