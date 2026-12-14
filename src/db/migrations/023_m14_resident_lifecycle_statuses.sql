-- M14 Resident 5-State Lifecycle: expand residents.status CHECK to include MURDERED and LEFT
CREATE TEMP TABLE _tmp_m14_resident_relationships AS SELECT * FROM resident_relationships;
DELETE FROM resident_relationships;

CREATE TABLE residents_m14_new (
  id TEXT PRIMARY KEY,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  age INTEGER NOT NULL CHECK(age BETWEEN 16 AND 85),
  origin TEXT NOT NULL,
  personality TEXT NOT NULL CHECK(personality IN ('STEADY','COMPASSIONATE','PRAGMATIC','STERN','ANXIOUS','IDEALIST')),
  job_role TEXT NOT NULL DEFAULT 'RESTING' CHECK(job_role IN ('MAINTENANCE','MEDICAL','LOGISTICS','FARM_WATER','GUARD','RESTING')),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','INJURED','DETAINED','DEAD','MURDERED','EXILED','LEFT','MISSING')),
  trust INTEGER NOT NULL DEFAULT 60 CHECK(trust BETWEEN 0 AND 100),
  loyalty INTEGER NOT NULL DEFAULT 60 CHECK(loyalty BETWEEN 0 AND 100),
  goals_json TEXT NOT NULL DEFAULT '[]',
  needs_json TEXT NOT NULL DEFAULT '{"rest":80,"safety":75,"supply":80}',
  skills_json TEXT NOT NULL DEFAULT '{}',
  memories_json TEXT NOT NULL DEFAULT '[]',
  secrets_json TEXT NOT NULL DEFAULT '[]',
  portrait_key TEXT NOT NULL DEFAULT '',
  joined_at_utc_ms INTEGER NOT NULL,
  updated_at_utc_ms INTEGER NOT NULL,
  gender TEXT NOT NULL DEFAULT 'male' CHECK(gender IN ('male','female'))
);

INSERT INTO residents_m14_new(
  id, world_id, name, age, origin, personality, job_role, status,
  trust, loyalty, goals_json, needs_json, skills_json, memories_json, secrets_json,
  portrait_key, joined_at_utc_ms, updated_at_utc_ms, gender
)
SELECT
  id, world_id, name, age, origin, personality, job_role, status,
  trust, loyalty, goals_json, needs_json, skills_json, memories_json, secrets_json,
  portrait_key, joined_at_utc_ms, updated_at_utc_ms, gender
FROM residents;

DROP TABLE residents;
ALTER TABLE residents_m14_new RENAME TO residents;
CREATE INDEX IF NOT EXISTS idx_residents_world_status ON residents(world_id, status);

INSERT INTO resident_relationships SELECT * FROM _tmp_m14_resident_relationships;
DROP TABLE _tmp_m14_resident_relationships;
