ALTER TABLE worlds ADD COLUMN clock_anchor_real_utc_ms INTEGER NOT NULL DEFAULT 0;
ALTER TABLE worlds ADD COLUMN clock_anchor_sim_utc_ms INTEGER NOT NULL DEFAULT 0;
