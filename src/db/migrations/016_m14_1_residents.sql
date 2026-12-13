CREATE TABLE IF NOT EXISTS residents (
  id TEXT PRIMARY KEY,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  age INTEGER NOT NULL CHECK(age BETWEEN 16 AND 85),
  origin TEXT NOT NULL,
  personality TEXT NOT NULL CHECK(personality IN ('STEADY','COMPASSIONATE','PRAGMATIC','STERN','ANXIOUS','IDEALIST')),
  job_role TEXT NOT NULL DEFAULT 'RESTING' CHECK(job_role IN ('MAINTENANCE','MEDICAL','LOGISTICS','FARM_WATER','GUARD','RESTING')),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','INJURED','DETAINED','EXILED','MISSING','DEAD')),
  trust INTEGER NOT NULL DEFAULT 60 CHECK(trust BETWEEN 0 AND 100),
  loyalty INTEGER NOT NULL DEFAULT 60 CHECK(loyalty BETWEEN 0 AND 100),
  goals_json TEXT NOT NULL DEFAULT '[]',
  needs_json TEXT NOT NULL DEFAULT '{"rest":80,"safety":75,"supply":80}',
  skills_json TEXT NOT NULL DEFAULT '{}',
  memories_json TEXT NOT NULL DEFAULT '[]',
  secrets_json TEXT NOT NULL DEFAULT '[]',
  portrait_key TEXT NOT NULL DEFAULT '',
  joined_at_utc_ms INTEGER NOT NULL,
  updated_at_utc_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS resident_relationships (
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  resident_a_id TEXT NOT NULL REFERENCES residents(id) ON DELETE CASCADE,
  resident_b_id TEXT NOT NULL REFERENCES residents(id) ON DELETE CASCADE,
  affinity INTEGER NOT NULL DEFAULT 0 CHECK(affinity BETWEEN -100 AND 100),
  relation_label TEXT NOT NULL DEFAULT 'NEUTRAL' CHECK(relation_label IN ('ALLY','MENTOR','NEUTRAL','TENSE','RIVAL')),
  updated_at_utc_ms INTEGER NOT NULL,
  PRIMARY KEY (world_id, resident_a_id, resident_b_id)
);

CREATE TABLE IF NOT EXISTS wanderer_arrivals (
  id TEXT PRIMARY KEY,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  template_id TEXT NOT NULL,
  name TEXT NOT NULL,
  age INTEGER NOT NULL CHECK(age BETWEEN 16 AND 85),
  origin TEXT NOT NULL,
  personality TEXT NOT NULL CHECK(personality IN ('STEADY','COMPASSIONATE','PRAGMATIC','STERN','ANXIOUS','IDEALIST')),
  suggested_role TEXT NOT NULL CHECK(suggested_role IN ('MAINTENANCE','MEDICAL','LOGISTICS','FARM_WATER','GUARD','RESTING')),
  skills_json TEXT NOT NULL DEFAULT '{}',
  goals_json TEXT NOT NULL DEFAULT '[]',
  secrets_json TEXT NOT NULL DEFAULT '[]',
  gift_items_json TEXT NOT NULL DEFAULT '{}',
  accept_cost_json TEXT NOT NULL DEFAULT '{}',
  aid_cost_json TEXT NOT NULL DEFAULT '{}',
  story_pitch TEXT NOT NULL,
  portrait_key TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','ACCEPTED','AIDED_DECLINED','REJECTED','EXPIRED')),
  arrived_at_utc_ms INTEGER NOT NULL,
  expires_at_utc_ms INTEGER NOT NULL,
  resolved_at_utc_ms INTEGER
);

CREATE INDEX IF NOT EXISTS idx_residents_world_status ON residents(world_id, status);
CREATE INDEX IF NOT EXISTS idx_wanderers_world_status ON wanderer_arrivals(world_id, status);
