-- M17.2: Real NPC Offer Bargaining Overrides & Bunker Intercom Broadcast Cooldown
ALTER TABLE npc_offers ADD COLUMN give_override_json TEXT;
ALTER TABLE npc_offers ADD COLUMN receive_override_json TEXT;
ALTER TABLE npc_offers ADD COLUMN negotiation_note TEXT;

ALTER TABLE worlds ADD COLUMN last_bunker_broadcast_day INTEGER;
ALTER TABLE worlds ADD COLUMN last_bunker_broadcast_json TEXT;
