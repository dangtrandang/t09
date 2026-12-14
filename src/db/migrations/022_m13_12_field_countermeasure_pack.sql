ALTER TABLE expeditions ADD COLUMN carried_countermeasure INTEGER NOT NULL DEFAULT 0;
ALTER TABLE expeditions ADD COLUMN carried_countermeasure_cost_json TEXT NOT NULL DEFAULT '{}';
