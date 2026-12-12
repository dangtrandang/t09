ALTER TABLE scavengers ADD COLUMN rarity TEXT NOT NULL DEFAULT 'R';
ALTER TABLE scavengers ADD COLUMN max_hp INTEGER NOT NULL DEFAULT 100;
ALTER TABLE scavengers ADD COLUMN max_stamina INTEGER NOT NULL DEFAULT 100;
ALTER TABLE scavengers ADD COLUMN speed_pct INTEGER NOT NULL DEFAULT 0;
ALTER TABLE scavengers ADD COLUMN base_combat_power INTEGER NOT NULL DEFAULT 20;
ALTER TABLE scavengers ADD COLUMN loot_bonus_pct INTEGER NOT NULL DEFAULT 0;
ALTER TABLE scavengers ADD COLUMN passive_perks_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE scavengers ADD COLUMN awakening_stage INTEGER NOT NULL DEFAULT 0;

ALTER TABLE recruit_pool_candidates ADD COLUMN rarity TEXT NOT NULL DEFAULT 'R';
ALTER TABLE recruit_pool_candidates ADD COLUMN passive_perks_json TEXT NOT NULL DEFAULT '[]';

UPDATE scavengers SET rarity='SR', max_hp=96, max_stamina=108, speed_pct=0, base_combat_power=19, loot_bonus_pct=6, passive_perks_json='["field_triage"]' WHERE id='scav-cautious';
UPDATE scavengers SET rarity='SR', max_hp=114, max_stamina=102, speed_pct=4, base_combat_power=25, loot_bonus_pct=8, passive_perks_json='["scrap_mastery"]' WHERE id='scav-pragmatic';
UPDATE scavengers SET rarity='R', max_hp=108, max_stamina=95, speed_pct=0, base_combat_power=26, loot_bonus_pct=4, passive_perks_json='["predator_instinct"]' WHERE id='scav-reckless';
UPDATE scavengers SET rarity='R', max_hp=92, max_stamina=112, speed_pct=-8, base_combat_power=18, loot_bonus_pct=10, passive_perks_json='["swift_runner"]' WHERE id='scav-loyal';

UPDATE scavengers SET hp=MIN(hp, max_hp), stamina=MIN(stamina, max_stamina);
