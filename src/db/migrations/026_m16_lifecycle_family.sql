-- M16: Resident Lifecycle (Aging 0-95, Life Stage, Health/Illness/Natural Death) & F2 Family (PARTNER/PARENT/CHILD)
CREATE TEMP TABLE _tmp_m16_resident_relationships AS SELECT * FROM resident_relationships;
DELETE FROM resident_relationships;

CREATE TABLE residents_m16_new (
  id TEXT PRIMARY KEY,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  age INTEGER NOT NULL CHECK(age BETWEEN 0 AND 95),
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
  gender TEXT NOT NULL DEFAULT 'male' CHECK(gender IN ('male','female')),
  life_stage TEXT NOT NULL DEFAULT 'ADULT' CHECK(life_stage IN ('INFANT','CHILD','ADULT','ELDER')),
  health INTEGER NOT NULL DEFAULT 100 CHECK(health BETWEEN 0 AND 100),
  illness_state TEXT NOT NULL DEFAULT 'NONE' CHECK(illness_state IN ('NONE','SICK','CRITICAL')),
  illness_days INTEGER NOT NULL DEFAULT 0,
  is_pregnant INTEGER NOT NULL DEFAULT 0,
  pregnancy_partner_id TEXT,
  pregnancy_due_day INTEGER,
  child_matures_at_day INTEGER,
  parent_ids_json TEXT NOT NULL DEFAULT '[]',
  birth_traits_json TEXT NOT NULL DEFAULT '[]',
  last_aged_day INTEGER NOT NULL DEFAULT 1
);

INSERT INTO residents_m16_new(
  id, world_id, name, age, origin, personality, job_role, status,
  trust, loyalty, goals_json, needs_json, skills_json, memories_json, secrets_json,
  portrait_key, joined_at_utc_ms, updated_at_utc_ms, gender,
  life_stage, health, illness_state, illness_days, is_pregnant,
  pregnancy_partner_id, pregnancy_due_day, child_matures_at_day,
  parent_ids_json, birth_traits_json, last_aged_day
)
SELECT
  id, world_id, name, age, origin, personality, job_role, status,
  trust, loyalty, goals_json, needs_json, skills_json, memories_json, secrets_json,
  portrait_key, joined_at_utc_ms, updated_at_utc_ms, gender,
  CASE WHEN age <= 5 THEN 'INFANT' WHEN age <= 14 THEN 'CHILD' WHEN age >= 60 THEN 'ELDER' ELSE 'ADULT' END,
  100, 'NONE', 0, 0, NULL, NULL, NULL, '[]', '[]', 1
FROM residents;

DROP TABLE residents;
ALTER TABLE residents_m16_new RENAME TO residents;
CREATE INDEX IF NOT EXISTS idx_residents_world_status ON residents(world_id, status);

CREATE TABLE resident_relationships_m16_new (
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  resident_a_id TEXT NOT NULL REFERENCES residents(id) ON DELETE CASCADE,
  resident_b_id TEXT NOT NULL REFERENCES residents(id) ON DELETE CASCADE,
  affinity INTEGER NOT NULL DEFAULT 0 CHECK(affinity BETWEEN -100 AND 100),
  relation_label TEXT NOT NULL DEFAULT 'NEUTRAL' CHECK(relation_label IN ('ALLY','MENTOR','NEUTRAL','TENSE','RIVAL','PARTNER','PARENT','CHILD')),
  updated_at_utc_ms INTEGER NOT NULL,
  PRIMARY KEY (world_id, resident_a_id, resident_b_id)
);

INSERT INTO resident_relationships_m16_new(world_id, resident_a_id, resident_b_id, affinity, relation_label, updated_at_utc_ms)
SELECT world_id, resident_a_id, resident_b_id, affinity, relation_label, updated_at_utc_ms
FROM _tmp_m16_resident_relationships;

DROP TABLE resident_relationships;
ALTER TABLE resident_relationships_m16_new RENAME TO resident_relationships;
DROP TABLE _tmp_m16_resident_relationships;
