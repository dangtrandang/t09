CREATE TABLE IF NOT EXISTS crime_cases (
  id TEXT PRIMARY KEY,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  crime_type TEXT NOT NULL CHECK(crime_type IN ('THEFT','SABOTAGE','BRAWL','ESPIONAGE','BETRAYAL','MURDER')),
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN','CLOSED_CORRECT','CLOSED_WRONGFUL','CLOSED_DISMISSED')),
  case_facts_json TEXT NOT NULL,
  interviewed_witnesses_json TEXT NOT NULL DEFAULT '[]',
  revealed_evidence_ids_json TEXT NOT NULL DEFAULT '[]',
  verdict_json TEXT,
  created_at_utc_ms INTEGER NOT NULL,
  resolved_at_utc_ms INTEGER
);

CREATE INDEX IF NOT EXISTS idx_crime_cases_world_status ON crime_cases(world_id, status);
