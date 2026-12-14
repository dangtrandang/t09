-- M17: Live Dialogue Sessions, 3-Tier Bounded Memory, Anti-Exploit Chat Cooldown & AI Social Director
ALTER TABLE scavengers ADD COLUMN memories_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE scavengers ADD COLUMN last_chat_effect_day INTEGER;
ALTER TABLE residents ADD COLUMN last_chat_effect_day INTEGER;
ALTER TABLE worlds ADD COLUMN last_social_director_day_key TEXT;

CREATE TABLE IF NOT EXISTS dialogue_sessions (
  id TEXT PRIMARY KEY,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  session_type TEXT NOT NULL CHECK(session_type IN (
    'CASE_INTERROGATION',
    'ULTIMATUM_NEGOTIATION',
    'CONFLICT_NEGOTIATION',
    'NPC_NEGOTIATION',
    'RESIDENT_CHAT',
    'SCAVENGER_CHAT'
  )),
  target_type TEXT NOT NULL CHECK(target_type IN ('RESIDENT','SCAVENGER','EXTERNAL_NPC','ULTIMATUM','CONFLICT')),
  target_id TEXT NOT NULL,
  target_name TEXT NOT NULL,
  context_ref_id TEXT,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN','CLOSED')),
  turn_count INTEGER NOT NULL DEFAULT 0,
  max_turns INTEGER NOT NULL DEFAULT 8 CHECK(max_turns BETWEEN 1 AND 8),
  persuasion_score INTEGER NOT NULL DEFAULT 0,
  effect_applied INTEGER NOT NULL DEFAULT 0,
  summary_memory TEXT,
  created_at_utc_ms INTEGER NOT NULL,
  updated_at_utc_ms INTEGER NOT NULL,
  closed_at_utc_ms INTEGER
);

CREATE TABLE IF NOT EXISTS dialogue_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES dialogue_sessions(id) ON DELETE CASCADE,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  sender TEXT NOT NULL CHECK(sender IN ('COMMANDER','CHARACTER','SYSTEM')),
  content TEXT NOT NULL,
  created_at_utc_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS social_director_events (
  id TEXT PRIMARY KEY,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  day_key TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'LLM' CHECK(source IN ('LLM','FALLBACK')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  featured_names_json TEXT NOT NULL DEFAULT '[]',
  options_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','RESOLVED','EXPIRED')),
  chosen_option_id TEXT,
  outcome_summary TEXT,
  created_at_utc_ms INTEGER NOT NULL,
  expires_at_utc_ms INTEGER NOT NULL,
  resolved_at_utc_ms INTEGER
);

CREATE INDEX IF NOT EXISTS idx_dialogue_sessions_world_status ON dialogue_sessions(world_id, status, updated_at_utc_ms);
CREATE INDEX IF NOT EXISTS idx_dialogue_sessions_lookup ON dialogue_sessions(world_id, session_type, target_id, context_ref_id, status);
CREATE INDEX IF NOT EXISTS idx_dialogue_messages_session ON dialogue_messages(session_id, id);
CREATE INDEX IF NOT EXISTS idx_social_director_world_status ON social_director_events(world_id, status, created_at_utc_ms);
