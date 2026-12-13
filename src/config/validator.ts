import type { ConfigName, LeadershipTag } from './schemas.js';
export type Configs = Record<ConfigName, any>;
function assertRef(ok: boolean, message: string): asserts ok { if (!ok) throw new Error(`Cross-reference validation failed: ${message}`); }
const allowedTags = new Set<LeadershipTag>(['HUMANE','PRAGMATIC','RUTHLESS','CAUTIOUS','AGGRESSIVE','DELEGATED']);
const validMappingKeys = new Set(['timeout_autonomy','commander_fight','commander_retreat','commander_negotiate','commander_countermeasure','commander_protect_civilians','commander_pay_tribute','commander_punitive_force','commander_cautious_withdrawal','approve','reprimand','dismiss']);
export function validateCrossReferences(c: Configs): void {
 const items = new Set(Object.keys(c.items.items)); const zones = new Set(Object.keys(c.zones.zones)); const threats = new Set(Object.keys(c.threats_p2.systems));
  for (const [id,b] of Object.entries(c.buildings.buildings) as [string,any][]) for(const [level,def] of Object.entries(b.levels) as [string,any][]) { if(Number(level)>1 || def.upgrade_cost) assertRef(Number.isFinite(def.upgrade_duration_minutes)&&def.upgrade_duration_minutes>0,`building ${id} level ${level} upgrade_duration_minutes must be positive`); for(const itemId of Object.keys(def.upgrade_cost?.items??{})) assertRef(items.has(itemId),`building ${id} level ${level} upgrade_cost item ${itemId}`); }
 for (const [id,r] of Object.entries(c.recipes.recipes) as [string,any][]) { assertRef(Number.isFinite(r.craft_duration_minutes)&&r.craft_duration_minutes>0,`recipe ${id} craft_duration_minutes must be positive`); assertRef(items.has(r.output_item),`recipe ${id} output_item ${r.output_item}`); for(const k of Object.keys(r.ingredients)) assertRef(items.has(k),`recipe ${id} ingredient ${k}`); }
 for (const [id,z] of Object.entries(c.zones.zones) as [string,any][]) { for(const k of Object.keys(z.threat_exposure)) assertRef(threats.has(k),`zone ${id} threat ${k}`); for(const l of z.loot_table) assertRef(items.has(l.item_id),`zone ${id} loot ${l.item_id}`); for(const v of Object.values(z.unlock_requires) as any[]) if(v?.item_id) assertRef(items.has(v.item_id),`zone ${id} unlock item ${v.item_id}`); }
 for(const [id,n] of Object.entries(c.external_npcs_p2.npcs) as [string,any][]) { for(const zone of n.zones) assertRef(zones.has(zone),`npc ${id} zone ${zone}`); for(const offer of n.offers) for(const key of [...Object.keys(offer.give),...Object.keys(offer.receive)]) assertRef(items.has(key),`npc ${id} offer ${key}`); }
 for(const [threat,s] of Object.entries(c.threats_p2.systems) as [string,any][]) for(const stage of Object.values(s.stages) as any[]) for(const opt of stage.options) { for(const key of Object.keys(opt.cost)) assertRef(items.has(key)||['water','food','power','defense'].includes(key),`threat ${threat} cost ${key}`); if(opt.cost.items) for(const key of Object.keys(opt.cost.items)) assertRef(items.has(key),`threat ${threat} item cost ${key}`); }
 for(const [threat,rew] of Object.entries(c.combat_p2.rewards_on_victory) as [string,any][]) { assertRef(threats.has(threat),`combat reward threat ${threat}`); for(const itemId of Object.keys(rew.items)) assertRef(items.has(itemId),`combat reward ${threat} item ${itemId}`); }
 for(const [tactic,tDef] of Object.entries(c.combat_p2.tactics) as [string,any][]) if(tDef.costs) for(const [threat,cDef] of Object.entries(tDef.costs) as [string,any][]) { assertRef(threats.has(threat),`combat tactic ${tactic} threat ${threat}`); if(cDef.items) for(const itemId of Object.keys(cDef.items)) assertRef(items.has(itemId),`combat tactic ${tactic} item ${itemId}`); }
 const perkIds = new Set(Object.keys(c.backgrounds.perks ?? {}));
 for(const [st,sDef] of Object.entries(c.backgrounds.awakening?.stages ?? {}) as [string,any][]) { assertRef(perkIds.has(sDef.unlock_perk),`awakening stage ${st} unlock_perk ${sDef.unlock_perk}`); for(const itemId of Object.keys(sDef.cost.items)) assertRef(items.has(itemId),`awakening stage ${st} item ${itemId}`); }
 for(const entry of c.blind_vault_fallback.entries as any[]) for(const choice of entry.choices as any[]) for(const itemId of Object.keys(choice.outcome.items??{})) assertRef(items.has(itemId),`blind_vault ${entry.id} item ${itemId}`);
 const tapeChapters = new Set<number>();
 for(const t of c.story_tapes.tapes as any[]) { assertRef(!tapeChapters.has(t.chapter),`duplicate story_tape chapter ${t.chapter}`); tapeChapters.add(t.chapter); }
 const starterIds = new Set((c.residents_p3.starter_residents as any[]).map((r: any) => r.id));
 for(const rel of c.residents_p3.starter_relationships as any[]) { assertRef(starterIds.has(rel.a) && starterIds.has(rel.b) && rel.a !== rel.b, `invalid starter relationship ${rel.a} <-> ${rel.b}`); }
 for(const w of c.residents_p3.wanderer_pool as any[]) { for(const itemId of Object.keys(w.gift_items ?? {})) assertRef(items.has(itemId), `wanderer ${w.id} gift_item ${itemId}`); }
 const npcIds = new Set(Object.keys(c.external_npcs_p2.npcs));
 for(const tpl of c.internal_conflicts_p3.templates as any[]) { for(const opt of tpl.options as any[]) { if(opt.npc_trust_delta) assertRef(npcIds.has(opt.npc_trust_delta.npc_id), `conflict ${tpl.id} unknown npc ${opt.npc_trust_delta.npc_id}`); } }
 const speciesIds = new Set<string>();
 for (const sp of c.bestiary.species as any[]) {
   assertRef(!speciesIds.has(sp.id), `duplicate bestiary species ${sp.id}`);
   speciesIds.add(sp.id);
   assertRef(threats.has(sp.threat_system), `bestiary ${sp.id} unknown threat_system ${sp.threat_system}`);
   for (const zId of sp.zones as string[]) assertRef(zones.has(zId), `bestiary ${sp.id} unknown zone ${zId}`);
   for (const itemId of sp.drops as string[]) assertRef(items.has(itemId), `bestiary ${sp.id} unknown drop ${itemId}`);
 }
 const tags = c.leadership_tags.leadership_tags;
 for(const [key,value] of Object.entries(tags.mapping) as [string,any][]) { assertRef(validMappingKeys.has(key),`unknown leadership mapping trigger/action ${key}`); if(Array.isArray(value)) for(const tag of value) assertRef(allowedTags.has(tag),`leadership mapping ${key} has invalid tag ${tag}`); }
 const autonomy = c.autonomy_matrix.autonomy_matrix; const lines = autonomy.telegraph_template.replace(/\\n/g,'\n').split(/\r?\n/).length;
 assertRef(lines >= 3 && lines <= 4 && lines <= autonomy.telegraph_max_lines,`telegraph_esp32 must be 3-4 lines (found ${lines})`);
}
export function validateAll(configs: Configs): Configs { validateCrossReferences(configs); return configs; }
