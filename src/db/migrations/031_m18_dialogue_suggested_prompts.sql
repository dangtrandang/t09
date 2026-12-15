-- M18: Store contextual follow-up suggested prompts per dialogue session
ALTER TABLE dialogue_sessions ADD COLUMN suggested_prompts_json TEXT;
