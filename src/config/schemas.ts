import { z } from 'zod';

const obj = (shape: z.ZodRawShape) => z.object(shape).strict();
const num = z.number(); const text = z.string(); const bool = z.boolean();
const numMap = z.record(text, num); const itemQty = numMap;
const cost = obj({ items: itemQty.optional(), power: num.optional(), water: num.optional(), food: num.optional(), defense: num.optional(), scrap_metal: num.optional(), clean_water: num.optional(), cloth: num.optional(), battery_cell: num.optional(), canned_food: num.optional() });
const level = obj({
  upgrade_duration_minutes: num.optional(),
  world_tier: num.optional(),
  max_building_level: num.optional(),
  max_awakening_stage: num.optional(),
  enemy_scale_pct: num.optional(),
  loot_quality_bonus_pct: num.optional(),
  unlock_tier: num.optional(),
  hidden_signal_bonus_pct: num.optional(),
  wanderer_chance_bonus_pct: num.optional(),
  water_per_day: num.optional(),
  food_per_day: num.optional(),
  power_per_day: num.optional(),
  defense_per_day: num.optional(),
  power_upkeep_per_day: num.optional(),
  rad_clean_per_hour: num.optional(),
  max_recipe_tier: num.optional(),
  repair_discount_pct: num.optional(),
  defense_max_bonus: num.optional(),
  resident_capacity_bonus: num.optional(),
  unlimited_resident_cap: bool.optional(),
  community_trust_per_day: num.optional(),
  scavenger_capacity_bonus: num.optional(),
  unlimited_scavenger_cap: bool.optional(),
  passive_stamina_per_hour_bonus: num.optional(),
  passive_hp_per_hour_bonus: num.optional(),
  med_heal_bonus_pct: num.optional(),
  awaken_success_bonus_pct: num.optional(),
  resource_cap_bonus: num.optional(),
  upgrade_cost: cost.optional(),
});
const named = obj({ name: text });
const resourcesSchema = obj({ time: obj({ game_day_real_hours: num, heartbeat_hour_gmt7: num, field_timeout_hours: z.literal(12), strategic_timeout_hours: z.literal(24) }), starting_resources: numMap, caps: numMap, daily_base_drain: numMap, hibernation: obj({ floor: num, wake_threshold: num, flags: z.array(text), aggregate_flag: text, hysteresis: obj({ water_stasis: obj({ on_at_or_below: num, off_at_or_above: num, lock: z.array(text) }), power_stasis: obj({ on_at_or_below: num, off_at_or_above: num, lock: z.array(text) }), food_stasis: obj({ on_at_or_below: num, off_at_or_above: num, stamina_cap: num, lock: z.array(text) }) }) }), fortify_base: obj({ cost: obj({ items: itemQty, power: num }), defense_gain: num }), starter_inventory: itemQty, starter_scavenger: obj({ hp: num, stamina: num, radiation: num, morale: num }) });
const itemEffects = obj({ base_water: num.optional(), base_food: num.optional(), base_power: num.optional(), hp: num.optional(), stamina: num.optional(), radiation: num.optional(), morale: num.optional(), repair_gear_durability: num.optional() });
const itemSchema = obj({ name: text, category: z.enum(['consumable','material','unlock_gear','tool','special','bio_material']), effects: itemEffects.optional() });
const recipeSchema = obj({ workbench_tier: num, craft_duration_minutes: num, output_item: text, output_qty: num, ingredients: itemQty, power_cost: num });
const zoneSchema = obj({ name: text, tier: num, duration_min: num, stamina_cost: num, radiation_gain: num, encounter_chance: num, needs_climbing: bool, unlock_requires: obj({ radio_station_level: num, consume_or_have_item: obj({ item_id: text, qty: num }).optional(), require_item: obj({ item_id: text, qty: num }).optional() }), threat_exposure: numMap, loot_table: z.array(obj({ item_id: text, min: num, max: num, weight: num })) });
const threatOption = obj({ id: text, cost, locked: bool });
const threatSystem = obj({ name: text, daily_drift: num, mitigate_cost: cost, mitigate_pressure_reduction: num, mitigate_pct_gain: num, foreshadow_1: obj({ title: text, detail: text }), foreshadow_2: obj({ title: text, detail: text }), crisis_title: text, crisis_description: text, soft_deadline_hours: z.union([z.literal(24),z.literal(36)]), stages: obj({ 1: obj({ label: text, options: z.array(threatOption) }), 2: obj({ label: text, options: z.array(threatOption), locked_options: z.array(text) }) }), negotiate_base_cost: obj({ water: num, food: num, items: itemQty }).optional() });
const trait = z.enum(['CAUTIOUS','PRAGMATIC','RECKLESS','LOYAL']);
const action = z.enum(['FIGHT','COUNTERMEASURE','RETREAT','NEGOTIATE']);
const leadershipTag = z.enum(['HUMANE','PRAGMATIC','RUTHLESS','CAUTIOUS','AGGRESSIVE','DELEGATED']);
const feedback = z.enum(['APPROVE','REPRIMAND','DISMISS']);
const mappingKey = z.enum(['timeout_autonomy','commander_fight','commander_retreat','commander_negotiate','commander_countermeasure','commander_protect_civilians','commander_pay_tribute','commander_punitive_force','commander_cautious_withdrawal','approve','reprimand','dismiss']);
const residentPersonality = z.enum(['STEADY','COMPASSIONATE','PRAGMATIC','STERN','ANXIOUS','IDEALIST']);
const residentRole = z.enum(['MAINTENANCE','MEDICAL','LOGISTICS','FARM_WATER','GUARD','RESTING']);
const residentRelationLabel = z.enum(['ALLY','MENTOR','NEUTRAL','TENSE','RIVAL']);
const genderEnum = z.enum(['male','female']);
const residentsP3Schema = obj({
  rules: obj({ base_capacity: num, max_capacity: num, extra_resident_water_drain: num, extra_resident_food_drain: num, wanderer_daily_chance_pct: num, wanderer_expiry_hours: num }),
  roles: z.record(residentRole, obj({ name: text, summary: text })),
  starter_residents: z.array(obj({ id: text, name: text, gender: genderEnum, age: num, origin: text, personality: residentPersonality, default_role: residentRole, trust: num, loyalty: num, portrait_key: text, goals: z.array(text), skills: numMap, secrets: z.array(text) })),
  starter_relationships: z.array(obj({ a: text, b: text, affinity: num, label: residentRelationLabel })),
  wanderer_pool: z.array(obj({ id: text, name: text, gender: genderEnum, age: num, origin: text, personality: residentPersonality, suggested_role: residentRole, portrait_key: text, skills: numMap, goals: z.array(text), secrets: z.array(text), gift_items: itemQty, accept_cost: cost, aid_cost: cost, story_pitch: text })),
});
const conflictCategory = z.enum(['RESOURCE','INTEREST','RELATIONSHIP','IDEOLOGY','POWER']);
const conflictOptionSchema = obj({
  id: text,
  label: text,
  summary: text,
  cost,
  trust_delta_involved: num,
  trust_delta_others: num,
  loyalty_delta: num,
  affinity_delta: num,
  threat_delta: obj({ system: z.enum(['mutant_beast','mutant_flora','roaming_raiders']), delta: num }).optional(),
  npc_trust_delta: obj({ npc_id: text, delta: num }).optional(),
  leadership_tags: z.array(leadershipTag),
});
const internalConflictsP3Schema = obj({
  rules: obj({ max_pending_conflicts: num, cooldown_days: num, daily_trigger_chance_pct: num, low_trust_power_threshold: num }),
  categories: z.record(conflictCategory, text),
  templates: z.array(obj({ id: text, category: conflictCategory, title: text, description: text, cause_summary: text, external_link_type: text.nullable(), severity: num, options: z.array(conflictOptionSchema) })),
});
const bestiaryRank = z.enum(['COMMON','ELITE','ALPHA','APEX']);
const bestiarySchema = obj({
  ranks: z.record(bestiaryRank, obj({
    label: text,
    raider_label: text,
    power_mult: num,
    crystal_fight_pct: num,
    crystal_cm_pct: num,
    bonus_crystal_chance: num,
    min_world_tier: num,
  })),
  species: z.array(obj({
    id: text,
    name: text,
    threat_system: z.enum(['mutant_beast','mutant_flora','roaming_raiders']),
    min_world_tier: num,
    base_power: num,
    zones: z.array(text),
    traits: z.array(text),
    weakness: text,
    habitat: text,
    drops: z.array(text),
    lore: text,
  })),
});
export const schemas = {
 resources: resourcesSchema,
 buildings: obj({ buildings: z.record(text,obj({ name:text, levels:z.record(text,level) })), condition_rules: obj({ damaged_output_multiplier:num, contaminated_output_multiplier:num, repair_costs:obj({ DAMAGED:z.record(text,cost), CONTAMINATED:z.record(text,cost) }) }) }),
 items: obj({ items:z.record(text,itemSchema) }),
 recipes: obj({ recipes:z.record(text,recipeSchema) }),
 zones: obj({ zones:z.record(text,zoneSchema) }),
 gear: obj({ slots:z.array(z.enum(['weapon','helmet','armor','boots','accessory'])), rarities:z.record(text,obj({ affix_min:num,affix_max:num,max_durability:num })), affixes:z.record(text,obj({ min:num,max:num,stack:z.literal('additive'),cap:num })), durability_wear:obj({ normal_trip:z.tuple([num,num]),combat_extra:z.tuple([num,num]) }) }),
 backgrounds: obj({
  backgrounds:z.record(text,obj({ name:text,modifiers:numMap,radio_tone:text })),
  rarities:z.record(z.enum(['R','SR','SSR']),obj({ label:text,weight:num,perk_count:num,max_hp:z.tuple([num,num]),max_stamina:z.tuple([num,num]),speed_pct:z.tuple([num,num]),base_combat_power:z.tuple([num,num]),loot_bonus_pct:z.tuple([num,num]) })),
  perks:z.record(text,obj({ name:text,description:text,effects:numMap })),
  awakening:obj({ max_stage:num,stages:z.record(text,obj({ title:text,base_success_pct:num.optional(),cost:obj({ items:itemQty,power:num }),bonuses:obj({ max_hp:num,max_stamina:num,base_combat_power:num,loot_bonus_pct:num,speed_pct:num }),unlock_perk:text })) })
 }),
 weather_p2: obj({ weather_codes:z.record(text,obj({ name:text,esp_bulletin:text,web_bulletin:text,modifiers:obj({ power_delta:num,water_delta:num,food_delta:num,stamina_cap_delta:num,rad_per_leg_delta:num,loot_bonus_pct:num,expedition_time_pct:num,threat_bias:numMap,combat_modifiers:numMap }) })), keyword_rules:z.array(obj({ keywords:z.array(text),weather_code:text })) }),
 threats_p2: obj({ rules:obj({ foreshadow_1_threshold:num,foreshadow_2_threshold:num,crisis_threshold:num,max_pressure:num,max_pending_crises:num,cooldown_hours:num,raider_soft_deadline_hours:z.literal(36),default_soft_deadline_hours:z.literal(24),allowed_soft_deadline_hours:z.array(z.union([z.literal(24),z.literal(36)])),stage_escalation:obj({ from:z.literal(1),to:z.literal(2),on_deadline:text,auto_resolve_loss:z.literal(false) }),stage_option_schema:obj({ id:z.literal('string'),cost:z.literal('object'),locked:z.literal('boolean') }),raider_late_negotiate_surcharge_pct:num,max_prepared_mitigation_pct:num }), systems:z.record(text,threatSystem) }),
 combat_p2: obj({ threat_ratings:numMap,severity_multiplier_step:num,base_defender_hp_floor:num,defender_min_eligible_hp:num,tactics:z.record(text,obj({ label:text,force_mult:num,risk_mult:num,costs:z.record(text,cost).optional() })),rewards_on_victory:z.record(text,obj({ items:z.record(text,z.tuple([num,num])),gear_drop_chance:num })) }),
 external_npcs_p2: obj({ npcs:z.record(text,obj({ name:text,role:text,initial_trust:num,zones:z.array(text),offers:z.array(obj({ id:text,label:text,give:itemQty,receive:itemQty,trust_gain:num })),raider_effects:obj({ friendly_trust_threshold:num,friendly_pressure_reduction_pct:num,friendly_negotiate_discount_pct:num,hostile_trust_threshold:num,hostile_pressure_increase_pct:num,hostile_negotiate_surcharge_pct:num }).optional() })) }),
 blind_vault_fallback: obj({ discovery:obj({ base_chance:num,min_chance:num,max_chance:num }),entries:z.array(obj({ id:text,kind:text,min_tier:num,max_tier:num,pages:z.array(text),choices:z.array(obj({ id:text,label:text,outcome:obj({ hp_delta:num,radiation_delta:num.optional(),items:itemQty,gear_bonus_rarity:z.enum(['common','uncommon','rare','epic']).optional() }) })) })) }),
 story_tapes: obj({ decode_cost:obj({ power:num }),tapes:z.array(obj({ id:text,chapter:num,title:text,zone_hint:text,speaker:text,lore_text:text })) }),
 autonomy_matrix: obj({ autonomy_matrix:obj({ timeouts:obj({ field_timeout_hours:z.literal(12),strategic_timeout_hours:z.literal(24) }),traits:z.array(trait),actions:z.array(action),base_weights:z.record(trait,z.record(action,num)),state_modifiers:obj({ hp_low:obj({ threshold:num,RETREAT:num,FIGHT:num }),supplies_low:obj({ threshold:num,COUNTERMEASURE:num,RETREAT:num }),threat_high:obj({ threshold:num,RETREAT:num,COUNTERMEASURE:num }) }),score_formula:text,tie_break:z.literal('deterministic_rng'),decision_factors_max:z.literal(3),risk_cap:obj({ prevent_instant_death_on_first_autonomy:bool,exceptions:z.array(text),preferred_consequences:z.array(text) }),feedback:obj({ APPROVE:obj({ morale:num,directive_bias:z.literal('reinforce') }),REPRIMAND:obj({ morale:num,directive_bias:z.literal('adjust') }),DISMISS:obj({ morale:num,directive_bias:z.literal('unchanged') }) }),telegraph_template:text,telegraph_max_lines:z.union([z.literal(3),z.literal(4)]) }) }),
 leadership_tags:obj({ leadership_tags:obj({ enum:z.tuple([z.literal('HUMANE'),z.literal('PRAGMATIC'),z.literal('RUTHLESS'),z.literal('CAUTIOUS'),z.literal('AGGRESSIVE'),z.literal('DELEGATED')]),pending_field:z.literal('leadership_tags_pending'),mapping:z.record(mappingKey,z.union([z.array(leadershipTag),z.literal('reinforce_decision_tags'),z.literal('adjust_directive_bias_only'),z.literal('no_change')])) }) }),
 residents_p3: residentsP3Schema,
 internal_conflicts_p3: internalConflictsP3Schema,
 bestiary: bestiarySchema,
 world_lore_base: obj({
  setting: obj({ title: text, tone: text, catastrophe: text, location: text, bunker_network: z.array(text) }),
  factions_and_phenomena: z.array(obj({ id: text, name: text, summary: text })),
  open_mysteries: z.array(text),
  guardrails: z.array(text),
 }),
} as const;
export type ConfigName = keyof typeof schemas;
export type LeadershipTag = z.infer<typeof leadershipTag>;
export type LeadershipMappingKey = z.infer<typeof mappingKey>;
export type Action = z.infer<typeof action>;
export type Feedback = z.infer<typeof feedback>;
