ALTER TABLE world_news_signals ADD COLUMN acknowledged_at_utc_ms INTEGER;
CREATE INDEX IF NOT EXISTS idx_world_news_signals_world_ack
  ON world_news_signals(world_id, status, acknowledged_at_utc_ms, resolved_at_utc_ms DESC);
