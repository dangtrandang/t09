import Fastify, { type FastifyInstance } from 'fastify';
import compress from '@fastify/compress';
import sensible from '@fastify/sensible';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { GameDatabase } from '../db/connection.js';
import { applyHeartbeat, getDailyEconomyForecast } from '../engine/heartbeat.js';
import { dispatchExpedition, advanceExpedition, resolveEncounter, claimExpedition, previewExpedition, getEncounterPreview, calcScavengerProfile, ENEMY_MUTATION_RANKS, ZONE_POLLUTION_RANK_WEIGHTS } from '../engine/expedition.js';
import { runAutonomyForExpired, reviewDebrief } from '../engine/autonomy.js';
import { resolveCrisis, addThreatPressure, escalateDueCrises, mitigateThreat, getBaseDefensePreview } from '../engine/crisis.js';
import { adminTriggerIllnessOrAge, assignResidentRole, BROADCAST_CALL_POWER_COST, broadcastSurvivorCall, ensureStarterResidents, getCommunityState, pardonDetainedResident, releaseExpiredDetainees, resolveWandererArrival, spawnWandererArrival, treatResidentIllness } from '../engine/residents.js';
import { evaluateAndTriggerInternalConflict, listConflictHistory, listPendingConflicts, resolveInternalConflict } from '../engine/conflicts.js';
import { expireOverdueCrimeCases, generateCrimeCase, inspectCaseEvidence, listClosedCrimeCases, listOpenCrimeCases, projectCrimeCaseForClient, questionWitness, submitCaseVerdict, updateWitnessStatementText } from '../engine/investigation.js';
import { computeStationIdentity, getBroadcastTowerEndingsState, getWorldResetFloorSeq, triggerBroadcastEnding } from '../engine/identity.js';
import { ALLOWED_COMMANDER_PORTRAITS, ensureCommanderPerceptions, getCommanderIdentity, getCommanderPerceptions, getSurvivalDay, updateCommanderIdentity } from '../engine/perception.js';
import { checkExpiredUltimatums, getUnrestState, listPendingUltimatums, resolveUltimatum, spawnUltimatumIfNeeded, succeedDynastyAfterCoup } from '../engine/unrest.js';
import { getCaptainChronicle } from '../engine/chronicle.js';
import { buildOrUpgrade, repairBuilding, fortifyBase, craftItem, completeStationJobs, applyPassiveBaseRecovery, getScavengerPassiveRecoveryInfo, getStationRecoveryBonuses, getMaxLivingScavengers, getWorldTier, getWorldTierEffects, getAwakeningPreview, awakenScavenger, parsePerks, syncDefenseMax, syncStationCaps, equipGear, unequipGear, quickEquipBestGear, unequipAllGear, healScavenger, resupplyStation, resupplyStationBatch, repairGear, repairAllGear, repairGearDirect, salvageGear, setScavengerRepairPriority, getWorkbenchRepairDiscountPct, getDirectRepairCost, getGearSalvageYield, restScavenger, recruitScavenger, dischargeScavenger, ensureRecruitPool, getBuildingUpgradePreview, FORTIFY_COST, MAX_LIVING_SCAVENGERS, MAX_BUILDING_LEVEL } from '../engine/station.js';
import { getBestiaryCatalog, getBestiaryState } from '../engine/bestiary.js';
import { advanceExternalWorld, dailyWorldTick, tradeWithNpc, getEffectiveNpcOfferTerms, claimBlindVault, decodeStoryTape, getDeterministicWeather, getBlindVaultAdminStats, getStoryTapesCatalog } from '../engine/world.js';
import { ingestRealWeather, overrideWeatherAndTime } from '../services/weatherIngest.js';
import { DEFAULT_RSS_FEEDS, acknowledgeWorldNewsSignal, completeDueWorldNewsSignals, ingestNewsRssSignal, normalizeWorldNewsSignal, resolveWorldNewsSignal, sanitizeSignalCopy, scheduleDailyRssNewsIngest, testRssFeeds } from '../services/newsRssIngest.js';
import { listSupplyHistory } from '../engine/supplyLedger.js';
import { readIngestSettings, saveIngestSettings, maskApiKey, type IngestSettings } from '../services/ingestSettings.js';
import { DEFAULT_LLM_BASE_URLS, DEFAULT_LLM_MODELS, DEFAULT_LLM_SYSTEM_PROMPT } from '../services/llmClient.js';
import { listLlmModels, testLlmConnection } from '../services/llmTest.js';
import { narrateWitnessStatement, scheduleMorningWeatherIngest } from '../services/narrativeEngine.js';
import { compactAndPruneDialogueSessions, normalizeMemoryList } from '../engine/memory.js';
import { broadcastBunkerSpeech, closeDialogueSession, getDialogueSessionView, openOrGetDialogueSession, sendDialogueMessage, streamDialogueMessage } from '../services/dialogueEngine.js';
import { expireOldSocialDirectorEvents, generateSocialDirectorEvent, listPendingSocialDirectorEvents, resolveSocialDirectorEvent, scheduleDailySocialDirector } from '../services/socialDirector.js';
import { EventLedger } from '../engine/ledger.js';
import { getCachedConfigs } from '../config/loader.js';
import { createCommanderAuth } from './commanderAuth.js';
import { capturePushSnapshot, collectNewPushNotifications, createPushService, type PushSender } from '../push/pushService.js';

const LEADERSHIP=['HUMANE','PRAGMATIC','RUTHLESS','CAUTIOUS','AGGRESSIVE','DELEGATED'] as const;
const zstr=z.string().trim().min(1).max(120);
const actionSchema=z.object({worldId:z.string().optional(),nowUtcMs:z.number().int().nonnegative().optional()}).passthrough();
function json<T=any>(s:string|undefined,fallback:T):T {try{return s?JSON.parse(s):fallback}catch{return fallback}}
function seedId(){return `station-09-${Date.now().toString(36)}`}
export function bootstrapWorld(db:GameDatabase,now=Date.now(),id='station-09'){
 if(db.db.prepare('SELECT 1 FROM base_resources LIMIT 1').get()) return String((db.db.prepare('SELECT id FROM worlds LIMIT 1').get() as any).id);
 db.createWorld(id,seedId(),now);
 const initFeeds=process.env.RSS_FEEDS?process.env.RSS_FEEDS.split(',').map(s=>s.trim()).filter(Boolean):DEFAULT_RSS_FEEDS;
 db.db.prepare('UPDATE worlds SET rss_enabled=?,llm_enabled=?,rss_feeds_json=?,weather_lat=?,weather_lon=?,weather_location=? WHERE id=?').run(process.env.RSS_ENABLED==='1'?1:0,process.env.LLM_ENABLED==='1'?1:0,JSON.stringify(initFeeds),Number(process.env.WEATHER_LAT??21.0285),Number(process.env.WEATHER_LON??105.8542),String(process.env.WEATHER_LOCATION||'Thành phố Cảng (VN)'),id);
 const people:any[][]=[
  ['scav-cautious','Mai An','female','field_medic',['CAUTIOUS'],'R',96,108,0,19,6,['field_triage']],
  ['scav-pragmatic','Trọng','male','mechanic',['PRAGMATIC'],'R',114,102,4,25,8,['scrap_mastery']],
 ];
 for(const [sid,name,gender,bg,traits,rarity,maxHp,maxStam,speedPct,combatPow,lootPct,perks] of people) db.db.prepare("INSERT INTO scavengers(id,world_id,name,gender,background_id,traits_json,status,hp,max_hp,stamina,max_stamina,radiation,morale,rarity,speed_pct,base_combat_power,loot_bonus_pct,passive_perks_json,awakening_stage,created_at_utc_ms,updated_at_utc_ms,last_recovery_at_utc_ms,portrait_key) VALUES(?,?,?,?,?,?,'IDLE',?,?,?,?,0,75,?,?,?,?,?,0,?,?,?,?)").run(sid,id,name,gender,bg,JSON.stringify(traits),maxHp,maxHp,maxStam,maxStam,rarity,speedPct,combatPow,lootPct,JSON.stringify(perks),now,now,now,sid);
 syncStationCaps(db,id);
 const gear=[['gear-knife','weapon','Dao dã chiến','COMMON',28,'{"combat_power":8}'],['gear-coat','armor','Áo khoác sáp','COMMON',28,'{"evasion":5}'],['gear-radio','accessory','Bộ đàm cầm tay','COMMON',28,'{"rad_resist":6}']];
 for(const [gid,slot,name,rarity,dur,affix] of gear) db.db.prepare('INSERT OR IGNORE INTO gear_items(id,world_id,slot,name,rarity,durability,max_durability,affixes_json) VALUES(?,?,?,?,?,?,?,?)').run(gid,id,slot,name,rarity,dur,dur,affix);
 db.db.prepare('UPDATE gear_items SET is_equipped_by=? WHERE id=?').run('scav-pragmatic','gear-knife'); db.db.prepare('UPDATE gear_items SET is_equipped_by=? WHERE id=?').run('scav-cautious','gear-coat');
 ensureStarterResidents(db,id,now);
 ensureCommanderPerceptions(db,id,now);
 dailyWorldTick(db,id,now);
 return id;
}
const leadershipCache = new WeakMap<GameDatabase, Map<string, { maxSeq: number; leadership: Record<string, number> }>>();
let staticCatalogsCache: Record<string, any> | null = null;
let staticCatalogsEtag: string | null = null;
export function getStaticCatalogs(){
 if(staticCatalogsCache) return staticCatalogsCache;
 const cfg=getCachedConfigs() as any;
 const tapeCatalog=getStoryTapesCatalog();
 staticCatalogsCache={buildings:cfg.buildings.buildings,items:cfg.items.items,backgrounds:cfg.backgrounds.backgrounds,rarities:cfg.backgrounds.rarities,perks:cfg.backgrounds.perks,awakening:cfg.backgrounds.awakening,bestiary_ranks:getBestiaryCatalog().ranks,npcs:cfg.external_npcs_p2.npcs,threats:cfg.threats_p2.systems,weather:cfg.weather_p2.weather_codes,recipes:cfg.recipes.recipes,story_tapes_meta:{total:tapeCatalog.tapes.length,decode_cost:tapeCatalog.decode_cost}};
 staticCatalogsEtag=`W/"cat-${createHash('sha256').update(JSON.stringify(staticCatalogsCache)).digest('hex').slice(0,16)}"`;
 return staticCatalogsCache;
}
function getStaticCatalogsEtag(){
 if(!staticCatalogsEtag) getStaticCatalogs();
 return staticCatalogsEtag!;
}
function getLeadershipCounts(db:GameDatabase,worldId:string,resetFloorSeq:number):Record<string,number>{
 const maxRow=db.db.prepare('SELECT COALESCE(MAX(seq),0) AS max_seq FROM event_ledger WHERE world_id=? AND seq>?').get(worldId,resetFloorSeq) as any;
 const maxSeq=Number(maxRow?.max_seq??0);
 let byKey=leadershipCache.get(db);
 if(!byKey){byKey=new Map();leadershipCache.set(db,byKey);}
 const key=`${worldId}:${resetFloorSeq}`;
 const cached=byKey.get(key);
 if(cached&&cached.maxSeq===maxSeq) return cached.leadership;
 const rows=db.db.prepare('SELECT leadership_tags_json FROM event_ledger WHERE world_id=? AND seq>?').all(worldId,resetFloorSeq) as Array<{leadership_tags_json?:string}>;
 const counts:Record<string,number>=Object.fromEntries(LEADERSHIP.map(t=>[t,0]));
 for(const r of rows){
  const tags=json<string[]>(r.leadership_tags_json,[]);
  for(const t of tags){if(t in counts)counts[t]+=1;}
 }
 byKey.set(key,{maxSeq,leadership:counts});
 return counts;
}
export function getWorldState(db:GameDatabase,worldId:string,now=Date.now(),opts?:{omitCatalogs?:boolean}){
 const cfg=getCachedConfigs() as any;
 const row=db.db.prepare('SELECT * FROM worlds WHERE id=?').get(worldId) as any;if(!row)throw new Error('Không tìm thấy Trạm 09.');
 const one=(sql:string)=>db.db.prepare(sql).all(worldId) as any[];
 const resources=db.db.prepare('SELECT * FROM base_resources WHERE world_id=?').get(worldId) as any;
 const buildingRows=one('SELECT * FROM buildings WHERE world_id=?');
 const allGear=one('SELECT * FROM gear_items WHERE world_id=?').map((g:any)=>({...g,direct_repair_cost:Number(g.durability)<Number(g.max_durability)?getDirectRepairCost(db,worldId,g):null,salvage_yield:getGearSalvageYield(String(g.rarity||'COMMON'))}));
 const gearById=new Map<string,any>(allGear.map((g:any)=>[g.id,g]));
 const gearByOwner=new Map<string,any[]>();
 for(const g of allGear){if(g.is_equipped_by){let list=gearByOwner.get(g.is_equipped_by);if(!list){list=[];gearByOwner.set(g.is_equipped_by,list);}list.push(g);}}
 const inventoryRows=one('SELECT * FROM inventory_items WHERE world_id=?');
 const invQtyById=new Map<string,number>(inventoryRows.map((i:any)=>[i.item_id,Number(i.quantity??0)]));
 const stationRecoveryBonuses=getStationRecoveryBonuses(db,worldId);
 const scavengers=one('SELECT * FROM scavengers WHERE world_id=?').map((s:any)=>{const prof=calcScavengerProfile(db,worldId,s);const memEntries=normalizeMemoryList(s.memories_json);return {...s,repair_priority:Number(s.repair_priority??0),portrait_key:s.portrait_key||'',rarity:s.rarity||'R',max_hp:Number(s.max_hp??100),max_stamina:Number(s.max_stamina??100),speed_pct:Number(s.speed_pct??0),base_combat_power:Number(s.base_combat_power??20),loot_bonus_pct:Number(s.loot_bonus_pct??0),awakening_stage:Number(s.awakening_stage??0),perks:parsePerks(s.passive_perks_json),traits:json(s.traits_json,[]),directive_bias:json(s.directive_bias_json,{}),memories:memEntries.map(m=>m.text),memory_entries:memEntries,radiation_status:prof.radiationStatus,effective_stats:{combat_power:prof.combatPower,base_combat_power:prof.baseCombatPower,perk_combat_power:prof.perkCombatPower,gear_combat_power:prof.gearCombatPower,evasion:prof.evasion,rad_resist:prof.radResist,speed_pct:prof.speedPct,loot_bonus_pct:prof.lootBonusPct,crystal_drop_bonus_pct:prof.crystalDropBonusPct,safe_trip_hp_regen:prof.safeTripHpRegen},passive_recovery:getScavengerPassiveRecoveryInfo(s,resources,stationRecoveryBonuses),awakening_preview:getAwakeningPreview(db,worldId,s),gear:gearByOwner.get(s.id)??[]};});
   const simNow=Number(row.clock_anchor_sim_utc_ms||0)>0?Number(row.clock_anchor_sim_utc_ms)+Math.max(0,now-Number(row.clock_anchor_real_utc_ms||now))*Number(row.time_scale||1):Number(row.last_advanced_at_utc_ms||now);
  const expeditions=one('SELECT * FROM expeditions WHERE world_id=?').map((e:any)=>{const duration=Number(e.total_duration_ms||0),started=Number(e.started_at_utc_ms||0);const eta=Number(e.eta_return_utc_ms)||started+duration;const nextPhase=e.phase==='WAITING_ORDER'?Number(e.waiting_deadline_utc_ms||simNow):e.phase==='TRAVELING_OUT'?started+duration*0.25:e.phase==='EXPLORING'?started+duration*0.55:e.phase==='RETURNING'?eta:null;const stagedLoot=json(e.staged_loot_json,[]);return {...e,leg_events:json(e.leg_events_json,[]),staged_loot:stagedLoot,field_loot_bag:stagedLoot,staged_gear:json(e.staged_gear_json,[]),eta_utc_ms:e.phase==='WAITING_ORDER'?null:eta,next_phase_utc_ms:nextPhase,sim_now_utc_ms:simNow,time_scale:Number(row.time_scale||1)};});
 const crises=one("SELECT * FROM crises WHERE world_id=? AND status='CRISIS_PENDING'").map((c:any)=>{const opts:any=json(c.stage_options_json,{});return {...c,stage_options:opts,options:opts[c.stage]?.options??[]}});
 const weatherRaw=getDeterministicWeather(db,worldId,simNow) as any;
 const weather={...weatherRaw,modifiers:json(weatherRaw.modifiers_json,{}),headline_raw:json(weatherRaw.headline_raw_json,{})};
 const blind_vault_rows=one('SELECT * FROM blind_vault_entries WHERE world_id=?');
 const waiting_orders=expeditions.filter((e:any)=>e.phase==='WAITING_ORDER').map((e:any)=>{const pe:any=json(e.pending_event_json,{});const vaultRow=pe.kind==='BLIND_VAULT'?blind_vault_rows.find((v:any)=>v.id===pe.entryId):null;const vault_entry=vaultRow?{id:vaultRow.id,kind:vaultRow.kind,status:vaultRow.status,min_tier:vaultRow.min_tier,max_tier:vaultRow.max_tier,payload:json(vaultRow.payload_json,{})}:null;return {...e,pending_event:pe,vault_entry,risk:previewExpedition(db,worldId,e.scavenger_id,e.zone_id,weather.weather_code),encounter_preview:pe.kind==='BLIND_VAULT'?null:getEncounterPreview(db,worldId,e)};});
 const pending_debriefs=one("SELECT * FROM debrief_reports WHERE world_id=? AND status='PENDING_REVIEW'").map((d:any)=>({...d,report:json(d.report_json,{}),decision_factors:json(d.decision_factors_json,[])}));
 const return_reports=one('SELECT * FROM return_reports WHERE world_id=? ORDER BY created_at_utc_ms DESC LIMIT 30').map((r:any)=>({...r,...json(r.report_json,{}),acknowledged:Boolean(r.acknowledged_at_utc_ms)}));
  const corpse_beacons=one('SELECT * FROM corpse_beacons WHERE world_id=?').map((b:any)=>({...b,recovered:Boolean(b.recovered),gear:json<string[]>(b.gear_ids_json,[]).map((id:string)=>{const g=gearById.get(id);return g?{id:g.id,name:g.name,slot:g.slot,durability:g.durability,max_durability:g.max_durability}:null;}).filter(Boolean)}));
   const fallen=one("SELECT s.id,s.name,s.status,s.background_id,s.portrait_key,s.hp,s.updated_at_utc_ms,e.id expedition_id,e.zone_id,e.phase,e.outcome_json,e.log_json FROM scavengers s LEFT JOIN expeditions e ON e.scavenger_id=s.id AND e.phase='FAILED_DEAD' WHERE s.world_id=? AND (s.status='DEAD' OR s.hp<=0)").map((s:any)=>{const beacon=corpse_beacons.find((b:any)=>b.scavenger_id===s.id);const deathEvent=s.expedition_id?db.db.prepare("SELECT occurred_at_utc_ms,summary_short,facts_json,outcome_json FROM event_ledger WHERE world_id=? AND facts_json LIKE ? ORDER BY seq DESC LIMIT 1").get(worldId,`%${s.expedition_id}%`) as any:null;const facts:any=json(deathEvent?.facts_json,{});const outcome:any=json(deathEvent?.outcome_json,{});const threatName=cfg.threats_p2.systems[facts.threat]?.name;const actionLabel:Record<string,string>={FIGHT:'Đụng độ trực diện',COUNTERMEASURE:'Dùng đối sách',RETREAT:'Rút lui',NEGOTIATE:'Thương lượng'};const zoneName=cfg.zones.zones[s.zone_id]?.name??s.zone_id;return {...s,zone_name:zoneName,died_at_utc_ms:Number(deathEvent?.occurred_at_utc_ms??beacon?.created_at_utc_ms??s.updated_at_utc_ms),cause:deathEvent?`${actionLabel[facts.action]??'Đụng độ'}${threatName?` với ${threatName}`:''}`:'Không rõ nguyên nhân',last_trip:`Thám hiểm tại ${zoneName}`,beacon,recovered_gear:beacon?.recovered?beacon.gear:[],gear:beacon?.gear??[],death_outcome:outcome};});
  const scavCap=getMaxLivingScavengers(db,worldId);
  const recruitment={max_living:scavCap.capacity,unlimited:scavCap.unlimited,max_capacity:scavCap.maxCapacity,barracks_level:scavCap.barracksLevel,living_count:scavengers.filter((s:any)=>!['DEAD','DISCHARGED'].includes(s.status)&&Number(s.hp)>0).length};

 const jobs=one("SELECT * FROM station_jobs WHERE world_id=? AND status='IN_PROGRESS' ORDER BY started_at_utc_ms").map((j:any)=>({...j,duration_minutes:Math.max(0,Math.round((Number(j.finishes_at_utc_ms)-Number(j.started_at_utc_ms))/60_000)),meta:json(j.meta_json,{})}));const active_upgrade=jobs.find((j:any)=>j.job_type==='UPGRADE')??null;const active_craft=jobs.find((j:any)=>j.job_type==='CRAFT')??null;
 const world_news_signals=one("SELECT * FROM world_news_signals WHERE world_id=? AND status='ACTIVE' ORDER BY created_at_utc_ms DESC LIMIT 3").map((n:any)=>normalizeWorldNewsSignal(n));
 const world_news_reports=one("SELECT * FROM world_news_signals WHERE world_id=? AND status='RESOLVED' AND acknowledged_at_utc_ms IS NULL ORDER BY resolved_at_utc_ms DESC LIMIT 6").map((n:any)=>({...normalizeWorldNewsSignal(n),acknowledged:false}));
 const world_news_history=one('SELECT * FROM world_news_signals WHERE world_id=? ORDER BY created_at_utc_ms DESC LIMIT 6').map((n:any)=>normalizeWorldNewsSignal(n));
 const supply_history=listSupplyHistory(db,worldId,{limit:80});
 const tapeCatalog=getStoryTapesCatalog();
 const decodedTapeRows=one('SELECT * FROM decoded_tapes WHERE world_id=? ORDER BY chapter ASC, decoded_at_utc_ms ASC').map((t:any)=>{const meta=tapeCatalog.tapes.find((x:any)=>x.id===t.tape_id);return {...t,title:t.title||meta?.title||t.tape_id,chapter:Number(t.chapter||meta?.chapter||0),speaker:meta?.speaker||'',zone_hint:t.zone_hint||meta?.zone_hint||''};});
 const decodedIds=new Set(decodedTapeRows.map((t:any)=>t.tape_id));
 const nextTape=tapeCatalog.tapes.find((t:any)=>!decodedIds.has(t.id))??null;
 const story_tapes_summary={decoded_count:decodedTapeRows.length,total:tapeCatalog.tapes.length,decode_cost:tapeCatalog.decode_cost,next_chapter:nextTape?{id:nextTape.id,chapter:nextTape.chapter,title:nextTape.title,zone_hint:nextTape.zone_hint}:null,tapes:decodedTapeRows};
 const resetFloorSeq=getWorldResetFloorSeq(db,worldId);
 const latest=db.db.prepare("SELECT outcome_json FROM event_ledger WHERE world_id=? AND seq>? AND outcome_json LIKE '%telegraph_esp32%' ORDER BY seq DESC LIMIT 1").get(worldId,resetFloorSeq) as any;
 const leadership=getLeadershipCounts(db,worldId,resetFloorSeq);
 const station_identity=computeStationIdentity(db,worldId,leadership);
 const broadcast_endings=getBroadcastTowerEndingsState(db,worldId);
 const worldTier=getWorldTier(db,worldId);
 const worldTierEffects=getWorldTierEffects(worldTier);
 const bestiary=getBestiaryState(db,worldId);
 const buildingRowById=new Map<string,any>(buildingRows.map((b:any)=>[b.building_id,b]));
 const buildings=Object.keys(cfg.buildings.buildings).map((bid:string)=>{
  const existing=buildingRowById.get(bid);
  const rowObj=existing??{world_id:worldId,building_id:bid,level:0,status:'NOT_BUILT',condition:'INTACT'};
  return {...rowObj,...getBuildingUpgradePreview(bid,Number(rowObj.level),rowObj.condition,worldTier)};
 });
 const recruit_pool=ensureRecruitPool(db,worldId,simNow);
 const radioLevel=Number(buildingRowById.get('radio_station')?.level??0);
 const zones=Object.entries(cfg.zones.zones).map(([id,z]:any)=>{const req=z.unlock_requires??{};const gate=req.require_item??req.consume_or_have_item??null;const available=gate?(gate.item_id==='story_tape'?(invQtyById.get('story_tape')??0)+decodedTapeRows.length:gate.item_id==='filter_mask'?(invQtyById.get('filter_mask')??0)+(invQtyById.get('rad_suit')??0):(invQtyById.get(gate.item_id)??0)):0;return {id,...z,unlock:{radio_station_level:radioLevel,required_radio_station_level:Number(req.radio_station_level??0),item_requirement:gate?{item_id:gate.item_id,qty:Number(gate.qty),available,consumed:false}:null,unlocked:radioLevel>=Number(req.radio_station_level??0)&&(!gate||available>=Number(gate.qty))}};});
 const stationActions={fortify:{cost:FORTIFY_COST,defense:Number(resources.defense),defense_max:Number(resources.defense_max)},broadcast_call:{power_cost:BROADCAST_CALL_POWER_COST}};
 const catalogs=opts?.omitCatalogs?{station_actions:stationActions}:{...getStaticCatalogs(),station_actions:stationActions};
 const rawTelegraph=(json(latest?.outcome_json,{} as any) as any).telegraph_esp32??null;
 const cleanTelegraph=rawTelegraph?sanitizeSignalCopy(rawTelegraph):null;
 const simDate=new Date(simNow);const simHourFloat=simDate.getHours()+simDate.getMinutes()/60;const dayPeriod=simHourFloat>=5&&simHourFloat<7.5?'DAWN':simHourFloat>=7.5&&simHourFloat<17.5?'DAY':simHourFloat>=17.5&&simHourFloat<19.5?'DUSK':'NIGHT';
 ensureStarterResidents(db,worldId,simNow);
 ensureCommanderPerceptions(db,worldId,simNow);
 const commander_identity=getCommanderIdentity(db,worldId,simNow);
 const commander_perceptions=getCommanderPerceptions(db,worldId,simNow);
 const unrest_state=getUnrestState(db,worldId);
 const ultimatums=listPendingUltimatums(db,worldId);
 const captain_chronicle=getCaptainChronicle(db,worldId,simNow,{limit:80});
 const community={...getCommunityState(db,worldId,simNow),conflicts_history:listConflictHistory(db,worldId,8),closed_cases:listClosedCrimeCases(db,worldId,8)};
 const internal_conflicts=listPendingConflicts(db,worldId);
 const crime_cases=listOpenCrimeCases(db,worldId);
 const social_events=listPendingSocialDirectorEvents(db,worldId);
 const defense_preview=getBaseDefensePreview(db,worldId);
 const threatRows=one('SELECT * FROM threat_states WHERE world_id=?');
 const clueRows=one('SELECT * FROM foreshadowing_clues WHERE world_id=? ORDER BY occurred_at_utc_ms DESC LIMIT 12');
 const threats=Object.entries(cfg.threats_p2.systems as Record<string,any>).map(([sysId,sysDef])=>{
  const row=threatRows.find((r:any)=>r.threat_system===sysId);
  const pressure=Number(row?.pressure??0);
  const st=String(row?.state??'DORMANT');
  const preparedPct=Number(row?.prepared_mitigation_pct??0);
  const canMitigate=!['CRISIS_ACTIVE','COOLDOWN_48H'].includes(st)&&pressure>=Number(cfg.threats_p2.rules.foreshadow_1_threshold);
  const clues=clueRows.filter((cl:any)=>cl.threat_system===sysId&&(!row?.cause_chain_key||cl.cause_chain_key===row.cause_chain_key));
  return {threat_system:sysId,name:sysDef.name,state:st,pressure,max_pressure:Number(cfg.threats_p2.rules.max_pressure),prepared_mitigation_pct:preparedPct,can_mitigate:canMitigate,mitigate_cost:sysDef.mitigate_cost,mitigate_pressure_reduction:sysDef.mitigate_pressure_reduction,mitigate_pct_gain:sysDef.mitigate_pct_gain,clues};
 });
 const active_foreshadowing=threats.filter((t:any)=>t.can_mitigate);
 let externalNpcRows=one('SELECT * FROM external_npcs WHERE world_id=?');
 if(externalNpcRows.length<Object.keys(cfg.external_npcs_p2.npcs).length){advanceExternalWorld(db,worldId,simNow);externalNpcRows=one('SELECT * FROM external_npcs WHERE world_id=?');}
 const daily_economy=getDailyEconomyForecast(db,worldId,weather.modifiers);
 const activeNpcOffers=one("SELECT * FROM npc_offers WHERE world_id=? AND status='ACTIVE'").filter((o:any)=>o.expires_at_utc_ms>simNow).map((o:any)=>{const npcDef=cfg.external_npcs_p2.npcs[o.npc_id];const offerDef=npcDef?.offers?.find((x:any)=>x.id===o.offer_id);const eff=offerDef?getEffectiveNpcOfferTerms(o,offerDef):null;return {...o,effective_give:eff?.give??null,effective_receive:eff?.receive??null,negotiated:Boolean(eff?.negotiated),negotiation_note:eff?.negotiation_note??null};});
 const scavengersWithChat=scavengers.map((s:any)=>({...s,chatted_today:Number(s.last_chat_effect_day??-1)===commander_identity.survival_day}));
   return {world:{id:row.id,seed:row.world_seed,simulatedClockUtcMs:simNow,sim_now_utc_ms:simNow,sim_hour:Number(simHourFloat.toFixed(2)),day_period:dayPeriod,realClockUtcMs:now,time_scale:Number(row.time_scale||1),started_at_utc_ms:commander_identity.started_at_utc_ms,survival_day:commander_identity.survival_day,unrest:unrest_state.unrest,unrest_tier:unrest_state.tier,station_status:unrest_state.station_status,fallen_summary:unrest_state.fallen_summary,dynasty_number:commander_identity.dynasty_number,commander_name:commander_identity.commander_name,commander_portrait_key:commander_identity.commander_portrait_key,rss_enabled:Boolean(row.rss_enabled),llm_enabled:Boolean(row.llm_enabled),rss_feeds:json<string[]>(row.rss_feeds_json,DEFAULT_RSS_FEEDS),weather_lat:Number(row.weather_lat??21.0285),weather_lon:Number(row.weather_lon??105.8542),weather_location:String(row.weather_location||'Thành phố Cảng (VN)')},commander_identity,commander_perceptions,commander_portraits:ALLOWED_COMMANDER_PORTRAITS,unrest_state,captain_chronicle,recruitment,recruit_pool,station:{world_tier:worldTier,max_building_level:MAX_BUILDING_LEVEL,world_tier_effects:worldTierEffects,workbench_repair_discount_pct:getWorkbenchRepairDiscountPct(db,worldId),resources,buildings,active_upgrade,active_craft,weather,defense_preview,daily_economy,telegraph_esp32:cleanTelegraph},bestiary,threats,priority_queue:{ultimatums,ill_residents:community.ill_residents,crises,waiting_orders,pending_debriefs,return_reports,world_news_signals,world_news_reports,wanderer_arrivals:community.wanderer_arrivals,internal_conflicts,crime_cases,social_events,foreshadowing_alerts:active_foreshadowing,external_npc_offers:activeNpcOffers},roster:{scavengers:scavengersWithChat},community,gear:allGear,zones,expeditions,corpse_beacons,fallen,external_npcs:externalNpcRows,inventory:inventoryRows,blind_vault:blind_vault_rows.filter((v:any)=>v.status!=='SEALED').map((v:any)=>({...v,payload:json(v.payload_json,{})})),story_tapes:decodedTapeRows,story_tapes_summary,world_news_history,supply_history,leadership_profile:leadership,station_identity,broadcast_endings,catalogs};
}
export interface AppOptions {db?:GameDatabase; databasePath?:string; worldId?:string; clock?:()=>number; staticDir?:string; logger?:boolean; pushSender?:PushSender; enableBackgroundTicker?:boolean; tickerInterval1xMs?:number; tickerIntervalFastMs?:number}
export function buildServer(options:AppOptions={}):FastifyInstance {
 const configs=getCachedConfigs(); const db=options.db??new GameDatabase(options.databasePath??process.env.DB_PATH??path.resolve('data/t09.sqlite'));const clock=options.clock??Date.now;const worldId=options.worldId??bootstrapWorld(db,clock());const commanderAuth=createCommanderAuth(process.env.COMMANDER_PASSWORD||process.env.OWNER_PASSWORD);const pushService=createPushService(db,{sender:options.pushSender,now:clock});const clockAnchors=db.db.prepare('SELECT clock_anchor_real_utc_ms,clock_anchor_sim_utc_ms,last_advanced_at_utc_ms FROM worlds WHERE id=?').get(worldId) as any;if(!Number(clockAnchors?.clock_anchor_real_utc_ms)||!Number(clockAnchors?.clock_anchor_sim_utc_ms)){const anchorReal=clock();const anchorSim=Number(clockAnchors?.last_advanced_at_utc_ms)||anchorReal;db.db.prepare('UPDATE worlds SET clock_anchor_real_utc_ms=?,clock_anchor_sim_utc_ms=? WHERE id=?').run(anchorReal,anchorSim,worldId);}const app=Fastify({logger:options.logger??false});
 (app as any).gameDb=db;(app as any).worldId=worldId;(app as any).pushService=pushService;
 const simClock=()=>{const w=db.db.prepare('SELECT * FROM worlds WHERE id=?').get(worldId) as any;const real=clock();return Number(w.clock_anchor_sim_utc_ms||0)>0?Number(w.clock_anchor_sim_utc_ms)+Math.max(0,real-Number(w.clock_anchor_real_utc_ms||real))*Number(w.time_scale||1):Number(w.last_advanced_at_utc_ms)||real;};
  const withPushDiff=<T>(id:string,now:number,fn:()=>T):T=>{const before=capturePushSnapshot(db,id);const result=fn();const queued=collectNewPushNotifications(db,id,before,configs,now);pushService.enqueueBatch(queued);return result;};
     const advanceTimeline=(id:string,now:number)=>{const safeStep=<T>(label:string,fn:()=>T,fallback:T):T=>{try{return db.transaction(fn);}catch(err){app.log.error({err,worldId:id,step:label},'advanceTimeline isolated step failed');return fallback;}};safeStep('passive-recovery-start',()=>applyPassiveBaseRecovery(db,id,now),0);const autonomy:any[]=[];let rounds=0,changed=true;while(changed&&rounds++<32){changed=false;if(safeStep('station-jobs',()=>completeStationJobs(db,id,now),0))changed=true;if(safeStep('news-signals',()=>completeDueWorldNewsSignals(db,id,now),0))changed=true;const orphanChanges=safeStep('orphan-expeditions',()=>db.db.prepare("UPDATE expeditions SET phase=CASE WHEN EXISTS(SELECT 1 FROM scavengers dead WHERE dead.id=expeditions.scavenger_id AND (dead.status='DEAD' OR dead.hp<=0)) THEN 'FAILED_DEAD' ELSE 'COMPLETED' END,waiting_deadline_utc_ms=NULL,paused_at_utc_ms=NULL,pending_event_json=NULL,remaining_trip_ms=0 WHERE expeditions.world_id=? AND expeditions.phase='WAITING_ORDER' AND EXISTS(SELECT 1 FROM scavengers s WHERE s.id=expeditions.scavenger_id AND (s.status='IDLE' OR s.status='DEAD' OR s.hp<=0))").run(id).changes,0);if(orphanChanges)changed=true;const active=db.db.prepare("SELECT id,phase FROM expeditions WHERE world_id=? AND phase NOT IN ('WAITING_ORDER','ARRIVED_WAIT_CLAIM','FAILED_DEAD','COMPLETED') ORDER BY started_at_utc_ms").all(id) as any[];for(const e of active){const next=safeStep(`advance-exp:${e.id}`,()=>advanceExpedition(db,e.id,now),null as any);if(next&&next.phase!==e.phase)changed=true;}const due=safeStep('autonomy-expired',()=>runAutonomyForExpired(db,now),[] as any[]);if(due.length){autonomy.push(...due);changed=true;}const arrivals=db.db.prepare("SELECT id FROM expeditions WHERE world_id=? AND phase='ARRIVED_WAIT_CLAIM'").all(id) as any[];for(const e of arrivals){const claimed=safeStep(`claim-exp:${e.id}`,()=>{claimExpedition(db,e.id,now);return true;},false);if(claimed)changed=true;}}safeStep('passive-recovery-end',()=>applyPassiveBaseRecovery(db,id,now),0);safeStep('expire-crimes',()=>expireOverdueCrimeCases(db,id,now),0);safeStep('expire-ultimatums',()=>checkExpiredUltimatums(db,id,now),null as any);const escalated=safeStep('escalate-crises',()=>escalateDueCrises(db,id,now),0);return {autonomy,escalated};};
  const syncTimeline=(id:string,now:number)=>withPushDiff(id,now,()=>{const w=db.db.prepare('SELECT last_heartbeat_day_key FROM worlds WHERE id=?').get(id) as any;const day=new Date(now+3_600_000).toISOString().slice(0,10);if(w?.last_heartbeat_day_key!==day){dailyWorldTick(db,id,now);db.db.prepare('UPDATE worlds SET last_heartbeat_day_key=? WHERE id=?').run(day,id);scheduleMorningWeatherIngest(db,id,now);scheduleDailySocialDirector(db,id,now);}scheduleDailyRssNewsIngest(db,id,now);releaseExpiredDetainees(db,id,getSurvivalDay(db,id,now).survivalDay,now);compactAndPruneDialogueSessions(db,id,now);expireOldSocialDirectorEvents(db,id,now);const result=advanceTimeline(id,now);db.db.prepare('UPDATE worlds SET last_advanced_at_utc_ms=? WHERE id=?').run(now,id);return result;});
  let requestQueue:Promise<void>=Promise.resolve();
  const withWriteLock=async<T>(fn:()=>Promise<T>|T):Promise<T>=>{const previous=requestQueue;let unlock!:()=>void;const gate=new Promise<void>(resolve=>{unlock=resolve;});requestQueue=previous.then(()=>gate);await previous;try{return await fn();}finally{unlock();}};
  const releaseRequest=(req:any)=>{const release=req.__t09Release;if(release){req.__t09Release=null;release();}};
  app.addHook('preHandler',async(req:any)=>{if(!/^\/api\/(state|actions\/|admin\/)/.test(req.url))return;const previous=requestQueue;let unlock!:()=>void;const gate=new Promise<void>(resolve=>{unlock=resolve;});requestQueue=previous.then(()=>gate);await previous;let released=false;req.__t09Release=()=>{if(!released){released=true;unlock();}};});
  app.addHook('onResponse',async(req:any)=>releaseRequest(req));
  app.addHook('onError',async(req:any)=>releaseRequest(req));
  app.addHook('onRequest',async(req:any,reply:any)=>{const url=String(req.url).split('?')[0];const protectedApi=url==='/api/state'||url==='/api/risk'||url==='/api/supply-history'||url.startsWith('/api/actions/')||url.startsWith('/api/audio/')||url.startsWith('/api/push/');if(protectedApi&&!commanderAuth.authenticate(req)){return reply.code(401).send({error:'Hồ sơ Trạm 09 đang niêm phong. Hãy đăng nhập để tiếp tục.',message:'Hồ sơ Trạm 09 đang niêm phong. Hãy đăng nhập để tiếp tục.'});}});
  app.addHook('onSend',async(req:any,reply:any,payload:any)=>{const url=String(req.url).split('?')[0];if(url==='/sw.js'||url==='/manifest.webmanifest'){reply.header('cache-control','no-cache');}else if(url.startsWith('/assets/sketches/')||url.startsWith('/icons/')||url.startsWith('/assets/audio/')){reply.header('cache-control','public, max-age=604800');}else if(url.startsWith('/assets/')&&/\.(js|css|woff2?|svg|png|webp)$/i.test(url)){reply.header('cache-control','public, max-age=31536000, immutable');}return payload;});
  let tickerClosed=false;let tickerTimer:ReturnType<typeof setTimeout>|null=null;
  const runBackgroundTick=()=>withWriteLock(()=>{if(tickerClosed)return null;return syncTimeline(worldId,simClock());});
  const startBackgroundTicker=()=>{if(tickerTimer||tickerClosed)return;const interval1x=options.tickerInterval1xMs??20_000;const intervalFast=options.tickerIntervalFastMs??2_000;const schedule=()=>{if(tickerClosed)return;let scale=1;try{scale=Number((db.db.prepare('SELECT time_scale FROM worlds WHERE id=?').get(worldId) as any)?.time_scale||1);}catch{return;}const delay=scale>1?intervalFast:interval1x;tickerTimer=setTimeout(async()=>{tickerTimer=null;if(tickerClosed)return;try{await runBackgroundTick();}catch(err){app.log.error({err},'Background timeline tick failed');}schedule();},delay);tickerTimer.unref?.();};schedule();};
  const stopBackgroundTicker=()=>{tickerClosed=true;if(tickerTimer){clearTimeout(tickerTimer);tickerTimer=null;}};
  (app as any).withWriteLock=withWriteLock;(app as any).runBackgroundTick=runBackgroundTick;(app as any).flushPushQueue=()=>pushService.flush();(app as any).startBackgroundTicker=startBackgroundTicker;(app as any).stopBackgroundTicker=stopBackgroundTicker;
  if(options.enableBackgroundTicker)startBackgroundTicker();
 const viError=(raw:string)=>{
  const items=(configs as any).items.items as Record<string,{name:string}>;
  const insufItem=raw.match(/^Insufficient item (\w+)$/i)||raw.match(/^Insufficient (\w+)$/i);
  if(insufItem){const key=insufItem[1];if(key==='water')return 'Không đủ Nước.';if(key==='food')return 'Không đủ Lương thực.';if(key==='power')return 'Không đủ Điện.';if(key==='defense')return 'Không đủ Phòng thủ.';return `Không đủ vật tư: ${items[key]?.name||key}.`;}
  if(/NPC offer expired|Timed NPC offer is unavailable/i.test(raw))return 'Đề nghị trao đổi từ NPC đã hết hạn hoặc không còn khả dụng.';
  if(/NPC trade limit reached/i.test(raw))return 'Hôm nay đã giao dịch với NPC này rồi. Hãy chờ sang ngày mới.';
  if(/Cannot discharge a deceased Scavenger/i.test(raw))return 'Không thể giải ngũ nhân sự đã hy sinh.';if(/Scavenger already discharged/i.test(raw))return 'Nhân sự này đã được giải ngũ.';if(/Scavenger must be IDLE to discharge/i.test(raw))return 'Chỉ có thể giải ngũ nhân sự đang ở Trạm.';if(/Cannot discharge the last living Scavenger/i.test(raw))return 'Không thể giải ngũ người sống cuối cùng tại Trạm.';
   if(/Power stasis locks/i.test(raw))return 'Trạm 09 đã cạn Điện (0). Cần nạp thêm Pin/Lõi điện để mở lại công trình & xưởng.';
  if(/Water stasis locks/i.test(raw))return 'Trạm 09 đã cạn Nước (0). Cần tiếp tế Nước sạch ngay.';
  if(/Insufficient water or food to rest/i.test(raw))return 'Không đủ Nước hoặc Lương thực để cho nhân sự nghỉ ngơi.';
  if(/^Insufficient water$/i.test(raw))return 'Không đủ Nước để tiếp nhận ứng viên.';
  if(/^Insufficient food$/i.test(raw))return 'Không đủ Lương thực để tiếp nhận ứng viên.';
  if(/Water stasis locks recruitment/i.test(raw))return 'Tê liệt Nước đang khóa chiêu mộ; cần hồi phục Nước lên trên ngưỡng nguy cấp.';
  if(/Food stasis locks recruitment/i.test(raw))return 'Tê liệt Lương thực đang khóa chiêu mộ; cần hồi phục Lương thực lên trên ngưỡng nguy cấp.';
  const msg=raw.match(/Another building upgrade is already in progress|Another craft job is already in progress/i);if(msg)return /upgrade/i.test(raw)?'Đang có một công trình khác thi công nâng cấp.':'Xưởng đang bận chế tạo một món khác.';
   if(/Workbench tier too low/i.test(raw))return 'Cấp Bàn Chế Tạo chưa đủ để chế tạo công thức này.';
  if(/No Story Tape available/i.test(raw))return 'Không có Băng ghi âm nào trong kho để giải mã.';
  if(/All Story Tapes decoded/i.test(raw))return 'Đã giải mã toàn bộ kho băng ghi âm cốt truyện Trạm 09.';
  if(/Gear is lost on a corpse beacon/i.test(raw))return 'Trang bị đang thất lạc cùng tín hiệu xác ngoài thực địa — cần cử người thu hồi trước.';
  if(/Cannot take gear equipped by an active Scavenger/i.test(raw))return 'Không thể tháo hoặc lấy trang bị đang được nhân sự mang ngoài thực địa.';
  if(/Scavenger must be IDLE to (equip|unequip|heal|rest)/i.test(raw))return 'Nhân sự đang ngoài thực địa — chỉ thao tác được khi đang ở Trạm 09.';
  if(/Cannot (heal|rest) a deceased Scavenger/i.test(raw))return 'Không thể hồi phục cho nhân sự đã hy sinh.';
  if(/Scavenger must be IDLE to repair equipped gear/i.test(raw))return 'Nhân sự đang ngoài hiện trường — chỉ sửa được trang bị khi ở Trạm hoặc trong kho.';
  if(/Scavenger must be IDLE/i.test(raw))return 'Nhân sự này hiện không rảnh tại trạm.';
  if(/Insufficient stamina/i.test(raw))return 'Thể lực nhân sự không đủ cho chuyến đi này.';
  if(/Gear unavailable or broken/i.test(raw))return 'Trang bị không còn dùng được hoặc đã hỏng.';
  if(/Item cannot resupply station resources/i.test(raw))return 'Vật phẩm này không dùng để tiếp tế tài nguyên Trạm.';
  if(/Station resource already at maximum/i.test(raw))return 'Tài nguyên tương ứng của Trạm đã đầy.';
  if(/Gear is already at maximum durability/i.test(raw))return 'Trang bị này đã đạt độ bền tối đa.';
  if(/Unequip gear before salvaging/i.test(raw))return 'Hãy tháo trang bị khỏi nhân sự trước khi tháo rã.';
  if(/Cannot salvage gear lost on a corpse/i.test(raw))return 'Không thể tháo rã trang bị đang nằm ngoài thực địa theo tín hiệu xác.';
  if(/Broken gear requires a repair kit/i.test(raw))return 'Trang bị đã hỏng 0 độ bền cần dùng Bộ đồ nghề để phục hồi ban đầu.';
  if(/Vault entry unavailable/i.test(raw))return 'Kho bí mật này không còn khả dụng.';
  if(/not available in crisis stage/i.test(raw))return 'Phương án này không khả dụng ở giai đoạn khủng hoảng hiện tại.';
  return raw;
 };
 app.register(compress,{global:true,threshold:1024});app.register(sensible);app.setErrorHandler((err:any,req,reply)=>{const raw=err.message??'Yêu cầu không hợp lệ.';const msg=viError(raw);const code=err.validation?400:/unknown|not found|không tìm thấy/i.test(raw)?404:/busy|limit|duplicate|expired|hết hạn|đang chờ|not available|unavailable|in progress|khóa/i.test(raw)?409:400;reply.code(code).send({error:msg,message:msg});});
 app.register(async (routeApp)=>{
  const audioRoots=()=>process.env.NODE_ENV==='production'?[path.resolve(process.cwd(),'dist/public/assets/audio'),path.resolve(process.cwd(),'web/public/assets/audio')]:[path.resolve(process.cwd(),'web/public/assets/audio'),path.resolve(process.cwd(),'dist/public/assets/audio')];
  routeApp.get('/api/audio/tracks',async()=>{const roots=[path.resolve(process.cwd(),'dist/public/assets/audio'),path.resolve(process.cwd(),'web/public/assets/audio')];const dir=roots.find(x=>fs.existsSync(x)&&fs.readdirSync(x).some(name=>/\.(mp3|ogg|wav)$/i.test(name)))??roots.find(x=>fs.existsSync(x));if(!dir)return {tracks:[]};const tracks=fs.readdirSync(dir,{withFileTypes:true}).filter(x=>x.isFile()&&/\.(mp3|ogg|wav)$/i.test(x.name)).map(x=>({name:x.name,url:`/assets/audio/${encodeURIComponent(x.name)}`})).sort((a,b)=>a.name.localeCompare(b.name,'en'));return {tracks};});
  routeApp.get('/assets/audio/:filename',async(req,reply)=>{const {filename}=z.object({filename:z.string().regex(/^[\w.-]+\.(mp3|ogg|wav)$/i)}).parse((req as any).params);const roots=[path.resolve(process.cwd(),'dist/public/assets/audio'),path.resolve(process.cwd(),'web/public/assets/audio')];const file=roots.map(dir=>path.join(dir,filename)).find(candidate=>fs.existsSync(candidate));if(!file)return reply.code(404).send({message:'Không tìm thấy file âm thanh.'});const mime=filename.toLowerCase().endsWith('.wav')?'audio/wav':filename.toLowerCase().endsWith('.ogg')?'audio/ogg':'audio/mpeg';const stat=fs.statSync(file);const total=stat.size;reply.header('accept-ranges','bytes');reply.header('cache-control','public, max-age=604800');const range=String(req.headers.range||'');if(range.startsWith('bytes=')){const [sRaw,eRaw]=range.slice(6).split('-');const start=Math.max(0,Number(sRaw||0));const end=eRaw?Math.min(total-1,Number(eRaw)):total-1;if(!Number.isFinite(start)||!Number.isFinite(end)||start>end||start>=total)return reply.code(416).header('content-range',`bytes */${total}`).send();reply.code(206).type(mime).header('content-range',`bytes ${start}-${end}/${total}`).header('content-length',end-start+1);return reply.send(fs.createReadStream(file,{start,end}));}reply.type(mime).header('content-length',total);return reply.send(fs.createReadStream(file));});
  routeApp.get('/api/auth/status',async(req)=>({required:commanderAuth.required,authenticated:commanderAuth.authenticate(req)}));
  routeApp.post('/api/auth/login',async(req:any,reply:any)=>{const body=z.object({password:z.string().min(1).max(1024)}).parse(req.body);if(!commanderAuth.required)return {required:false,authenticated:true};const token=commanderAuth.login(body.password);if(!token)return reply.code(401).send({error:'Mật khẩu chỉ huy không chính xác.',message:'Mật khẩu chỉ huy không chính xác.'});reply.header('set-cookie',commanderAuth.cookie(req,token));return {required:true,authenticated:true};});
  routeApp.post('/api/auth/logout',async(req:any,reply:any)=>{reply.header('set-cookie',commanderAuth.cookie(req,'',true));return {required:commanderAuth.required,authenticated:!commanderAuth.required};});
  routeApp.get('/api/push/vapid-public-key',async()=>({publicKey:pushService.vapidPublicKey,subscriptionCount:pushService.listSubscriptions().length}));
  routeApp.post('/api/push/subscribe',async(req:any)=>{const b=z.object({endpoint:z.string().url().max(2048),keys:z.object({p256dh:z.string().min(10).max(512),auth:z.string().min(6).max(256)})}).parse(req.body);return pushService.subscribe({endpoint:b.endpoint,keys:b.keys,userAgent:String(req.headers['user-agent']??'')});});
  routeApp.post('/api/push/unsubscribe',async(req:any)=>{const b=z.object({endpoint:z.string().url().max(2048)}).parse(req.body);return pushService.unsubscribe(b.endpoint);});
  routeApp.post('/api/push/test',async()=>{const result=await pushService.sendTestNotification();return {ok:true,...result};});
  routeApp.get('/health',async()=>({status:'ok',configsLoaded:Object.keys(configs).length,worldId}));
  routeApp.get('/api/catalogs',async(req,reply)=>{const cats=getStaticCatalogs();const etag=getStaticCatalogsEtag();reply.header('cache-control','public, max-age=86400');reply.header('etag',etag);if(req.headers['if-none-match']===etag)return reply.code(304).send();return cats;});
  routeApp.addHook('preSerialization',async(req:any,reply:any,payload:any)=>{
   if(req.method==='POST'&&req.url.startsWith('/api/actions/')&&!req.url.includes('/stream')&&req.headers['x-t09-include-state']!=='0'&&reply.statusCode>=200&&reply.statusCode<300&&payload&&typeof payload==='object'&&!Array.isArray(payload)){
    const omitCatalogs=req.headers['x-t09-omit-catalogs']!=='0';
    const freshState=getWorldState(db,worldId,clock(),{omitCatalogs});
    return {...payload,state:freshState,__state:freshState};
   }
   return payload;
  });
 routeApp.get('/api/state',async(req)=>{const q=z.object({worldId:z.string().optional(),includeCatalogs:z.string().optional(),omitCatalogs:z.string().optional()}).parse((req as any).query);const id=q.worldId??worldId;const real=clock();const sim=simClock();syncTimeline(id,sim);const omitCatalogs=!(q.includeCatalogs==='1'||q.omitCatalogs==='0'||req.headers['x-t09-omit-catalogs']==='0');return getWorldState(db,id,real,{omitCatalogs})});
 routeApp.get('/api/supply-history',async(req)=>{const q=z.object({worldId:z.string().optional(),sourceType:z.string().optional(),limit:z.coerce.number().int().min(1).max(200).default(80)}).parse((req as any).query);const id=q.worldId??worldId;return {entries:listSupplyHistory(db,id,{sourceType:q.sourceType,limit:q.limit})};});
 routeApp.get('/api/chronicle',async(req)=>{const q=z.object({worldId:z.string().optional(),category:z.enum(['ALL','SOCIETY','CRISIS','EXPEDITION','JUSTICE','STATION','WORLD','DYNASTY']).optional(),limit:z.coerce.number().int().min(1).max(200).default(80)}).parse((req as any).query);const id=q.worldId??worldId;return getCaptainChronicle(db,id,simClock(),{category:q.category,limit:q.limit});});
 routeApp.get('/api/risk',async(req)=>{const q=z.object({scavengerId:zstr,zoneId:zstr}).parse((req as any).query);const now=simClock();const weather=getDeterministicWeather(db,worldId,now) as any;return previewExpedition(db,worldId,q.scavengerId,q.zoneId,weather.weather_code)});
  routeApp.post('/api/actions/heartbeat',async(req)=>{const b=actionSchema.parse(req.body??{});const now=simClock();return withPushDiff(worldId,now,()=>{const heartbeat=applyHeartbeat(db,worldId,now);db.db.prepare('UPDATE worlds SET last_heartbeat_day_key=? WHERE id=?').run(new Date(now+3_600_000).toISOString().slice(0,10),worldId);return {heartbeat,...advanceTimeline(worldId,now)};});});
 routeApp.post('/api/actions/dispatch',async(req)=>{const b=z.object({scavengerId:zstr,zoneId:zstr,bringCountermeasure:z.boolean().optional(),useMapBoost:z.boolean().optional()}).parse(req.body);const now=simClock();const weather=getDeterministicWeather(db,worldId,now) as any;const risk=previewExpedition(db,worldId,b.scavengerId,b.zoneId,weather.weather_code);if(risk.blocked)throw new Error(risk.locks.includes('dispatch_tier_3')?'Đang khóa do food_stasis; cần phục hồi Food lên 20.':'Khu vực chưa mở khóa hoặc thiếu điều kiện.');return dispatchExpedition(db,worldId,b.scavengerId,b.zoneId,now,weather.weather_code,{bringCountermeasure:b.bringCountermeasure,useMapBoost:b.useMapBoost})});
 routeApp.post('/api/actions/order',async(req)=>{const b=z.object({expeditionId:zstr,action:z.enum(['FIGHT','COUNTERMEASURE','RETREAT','NEGOTIATE'])}).parse(req.body);const now=simClock();return withPushDiff(worldId,now,()=>resolveEncounter(db,b.expeditionId,b.action,now));});
 routeApp.post('/api/actions/expedition-report/:id/ack',async(req)=>{const {id}=z.object({id:zstr}).parse((req as any).params);const result=db.db.prepare('UPDATE return_reports SET acknowledged_at_utc_ms=? WHERE id=? AND world_id=? AND acknowledged_at_utc_ms IS NULL').run(simClock(),id,worldId);if(!result.changes)throw new Error('Return report not found or already acknowledged');return {id,acknowledged:true}});
  routeApp.post('/api/actions/debrief/:id/feedback',async(req)=>{const {id}=z.object({id:zstr}).parse((req as any).params);const b=z.object({decision:z.enum(['APPROVE','REPRIMAND','DISMISS'])}).parse(req.body);return reviewDebrief(db,id,b.decision,simClock())});
 routeApp.post('/api/actions/crisis/:id/resolve',async(req)=>{const p=z.object({id:zstr}).parse((req as any).params);const b=z.object({optionId:zstr}).parse(req.body);return resolveCrisis(db,worldId,p.id,b.optionId,simClock())});
 routeApp.post('/api/actions/threat/:system/mitigate',async(req)=>{const p=z.object({system:z.enum(['mutant_beast','mutant_flora','roaming_raiders'])}).parse((req as any).params);return mitigateThreat(db,worldId,p.system,simClock())});
 routeApp.post('/api/actions/station/building',async(req)=>{const b=z.object({action:z.enum(['build','upgrade','repair','fortify']),buildingId:z.string().optional()}).parse(req.body);if(b.action==='fortify')return fortifyBase(db,worldId,simClock());if(!b.buildingId)throw new Error('Thiếu mã công trình.');if(b.action==='repair')return repairBuilding(db,worldId,b.buildingId,simClock());return buildOrUpgrade(db,worldId,b.buildingId,simClock())});
 routeApp.post('/api/actions/station/broadcast-call',async()=>broadcastSurvivorCall(db,worldId,simClock()));
 routeApp.post('/api/actions/station/craft',async(req)=>{const b=z.object({recipeId:zstr,count:z.number().int().min(1).max(20).optional()}).parse(req.body);return craftItem(db,worldId,b.recipeId,simClock(),b.count??1)});
 routeApp.post('/api/actions/station/equip',async(req)=>{const b=z.object({scavengerId:zstr,gearId:zstr,unequip:z.boolean().optional()}).parse(req.body);return b.unequip?unequipGear(db,worldId,b.scavengerId,b.gearId,simClock()):equipGear(db,worldId,b.scavengerId,b.gearId,simClock())});
 routeApp.post('/api/actions/station/quick-equip',async(req)=>{const b=z.object({scavengerId:zstr}).parse(req.body);return quickEquipBestGear(db,worldId,b.scavengerId,simClock())});
 routeApp.post('/api/actions/station/unequip-all',async(req)=>{const b=z.object({scavengerId:zstr}).parse(req.body);return unequipAllGear(db,worldId,b.scavengerId,simClock())});
 routeApp.post('/api/actions/station/heal',async(req)=>{const b=z.object({scavengerId:zstr,itemId:zstr}).parse(req.body);return healScavenger(db,worldId,b.scavengerId,b.itemId,simClock())});
 routeApp.post('/api/actions/station/resupply',async(req)=>{const b=z.union([z.object({items:z.array(z.object({itemId:zstr,quantity:z.number().int().min(1).max(20).default(1)})).min(1).max(10)}),z.object({itemId:zstr,quantity:z.number().int().min(1).max(20).default(1)})]).parse(req.body);return 'items' in b?resupplyStationBatch(db,worldId,b.items,simClock()):resupplyStation(db,worldId,b.itemId,b.quantity,simClock());});
 routeApp.post('/api/actions/station/repair-gear',async(req)=>{const b=z.object({gearId:zstr}).parse(req.body);return repairGear(db,worldId,b.gearId,simClock())});
 routeApp.post('/api/actions/station/repair-all-gear',async()=>repairAllGear(db,worldId,simClock()));
 routeApp.post('/api/actions/station/repair-gear-direct',async(req)=>{const b=z.object({gearId:zstr}).parse(req.body);return repairGearDirect(db,worldId,b.gearId,simClock())});
 routeApp.post('/api/actions/station/salvage',async(req)=>{const b=z.object({gearId:zstr}).parse(req.body);return salvageGear(db,worldId,b.gearId,simClock())});
 routeApp.post('/api/actions/station/repair-priority',async(req)=>{const b=z.object({scavengerId:zstr,priority:z.boolean()}).parse(req.body);return setScavengerRepairPriority(db,worldId,b.scavengerId,b.priority,simClock())});
 routeApp.post('/api/actions/station/rest',async(req)=>{const b=z.object({scavengerId:zstr}).parse(req.body);return restScavenger(db,worldId,b.scavengerId,simClock())});
 routeApp.post('/api/actions/station/awaken',async(req)=>{const b=z.object({scavengerId:zstr}).parse(req.body);return awakenScavenger(db,worldId,b.scavengerId,simClock())});
 routeApp.post('/api/actions/station/discharge',async(req)=>{const b=z.object({scavengerId:zstr}).parse(req.body);return dischargeScavenger(db,worldId,b.scavengerId,simClock())});
  routeApp.post('/api/actions/station/recruit',async(req)=>{const b=z.object({candidateId:zstr}).parse(req.body);return recruitScavenger(db,worldId,b.candidateId,simClock())});
 routeApp.post('/api/actions/residents/:id/assign',async(req)=>{const p=z.object({id:zstr}).parse((req as any).params);const b=z.object({jobRole:z.enum(['MAINTENANCE','MEDICAL','LOGISTICS','FARM_WATER','GUARD','RESTING'])}).parse(req.body);return assignResidentRole(db,worldId,p.id,b.jobRole,simClock())});
 routeApp.post('/api/actions/residents/:id/treat',async(req)=>{const p=z.object({id:zstr}).parse((req as any).params);const b=z.object({itemId:z.enum(['herbal_medkit','rad_detox']).default('herbal_medkit')}).parse(req.body??{});const now=simClock();return withPushDiff(worldId,now,()=>treatResidentIllness(db,worldId,p.id,b.itemId,now));});
 routeApp.post('/api/actions/residents/:id/pardon',async(req)=>{const p=z.object({id:zstr}).parse((req as any).params);const now=simClock();return withPushDiff(worldId,now,()=>pardonDetainedResident(db,worldId,p.id,now));});
 routeApp.post('/api/actions/wanderers/:id/resolve',async(req)=>{const p=z.object({id:zstr}).parse((req as any).params);const b=z.object({decision:z.enum(['ACCEPT','AID_AND_DECLINE','REJECT'])}).parse(req.body);return resolveWandererArrival(db,worldId,p.id,b.decision,simClock())});
 routeApp.post('/api/actions/conflicts/:id/resolve',async(req)=>{const p=z.object({id:zstr}).parse((req as any).params);const b=z.object({optionId:zstr}).parse(req.body);return resolveInternalConflict(db,worldId,p.id,b.optionId,simClock())});
 routeApp.post('/api/actions/cases/:id/inspect',async(req)=>{const p=z.object({id:zstr}).parse((req as any).params);const b=z.object({evidenceId:zstr}).parse(req.body);return inspectCaseEvidence(db,worldId,p.id,b.evidenceId,simClock())});
 routeApp.post('/api/actions/cases/:id/question',async(req)=>{const p=z.object({id:zstr}).parse((req as any).params);const b=z.object({residentId:zstr}).parse(req.body);const now=simClock();const res=questionWitness(db,worldId,p.id,b.residentId,now);if(readIngestSettings(db,worldId).llm_enabled){const caseRow=db.db.prepare('SELECT case_facts_json FROM crime_cases WHERE id=? AND world_id=?').get(p.id,worldId) as any;const facts=json<any>(caseRow?.case_facts_json,{});const knowledge=(facts.witness_knowledge??[]).find((w:any)=>w.resident_id===b.residentId);const rRow=db.db.prepare('SELECT personality FROM residents WHERE id=? AND world_id=?').get(b.residentId,worldId) as any;if(knowledge){const narrated=await narrateWitnessStatement(db,worldId,p.id,knowledge,String(rRow?.personality||'STEADY'),now);if(narrated.source!=='FALLBACK'){updateWitnessStatementText(db,worldId,p.id,b.residentId,narrated.statement.statement_text);res.statement=narrated.statement;res.case=projectCrimeCaseForClient(db.db.prepare('SELECT * FROM crime_cases WHERE id=?').get(p.id));}}}return res;});
 routeApp.post('/api/actions/cases/:id/verdict',async(req)=>{const p=z.object({id:zstr}).parse((req as any).params);const b=z.object({accusedResidentId:z.string().nullable().optional(),sentence:z.enum(['WARNING','RESTITUTION','DETAIN','EXILE','EXECUTE','DISMISS_CASE'])}).parse(req.body);return submitCaseVerdict(db,worldId,p.id,b.accusedResidentId??null,b.sentence,simClock())});
 routeApp.post('/api/actions/dialogue/open',async(req)=>{const b=z.object({sessionType:z.enum(['CASE_INTERROGATION','ULTIMATUM_NEGOTIATION','CONFLICT_NEGOTIATION','NPC_NEGOTIATION','RESIDENT_CHAT','SCAVENGER_CHAT']),targetId:zstr,contextRefId:z.string().trim().max(120).nullable().optional(),maxTurns:z.number().int().min(6).max(8).optional()}).parse(req.body);return openOrGetDialogueSession(db,worldId,b,simClock());});
 routeApp.get('/api/actions/dialogue/:sessionId',async(req)=>{const p=z.object({sessionId:zstr}).parse((req as any).params);const view=getDialogueSessionView(db,worldId,p.sessionId);if(!view)throw new Error('Không tìm thấy phiên đối thoại.');return view;});
 routeApp.post('/api/actions/dialogue/:sessionId/message',async(req)=>{const p=z.object({sessionId:zstr}).parse((req as any).params);const b=z.object({message:z.string().trim().min(1).max(400)}).parse(req.body);return sendDialogueMessage(db,worldId,p.sessionId,b.message,simClock());});
 routeApp.post('/api/actions/dialogue/:sessionId/stream',async(req,reply)=>{
  const p=z.object({sessionId:zstr}).parse((req as any).params);
  const b=z.object({message:z.string().trim().min(1).max(400)}).parse(req.body);
  reply.hijack();
  const raw=reply.raw;
  raw.writeHead(200,{
   'Content-Type':'text/event-stream; charset=utf-8',
   'Cache-Control':'no-cache, no-transform',
   'Connection':'keep-alive',
   'X-Accel-Buffering':'no',
  });
  const writeEvent=(payload:any)=>{if(!raw.writableEnded){raw.write(`data: ${JSON.stringify(payload)}\n\n`);}};
  try{
   const result=await streamDialogueMessage(db,worldId,p.sessionId,b.message,simClock(),(chunk)=>{writeEvent({type:'delta',text:chunk});});
   writeEvent({type:'done',result});
  }catch(err:any){
   writeEvent({type:'error',message:String(err?.message||'Lỗi kết nối đối thoại.')});
  }finally{
   if(!raw.writableEnded)raw.end();
   releaseRequest(req);
  }
 });
 routeApp.post('/api/actions/dialogue/:sessionId/close',async(req)=>{const p=z.object({sessionId:zstr}).parse((req as any).params);return closeDialogueSession(db,worldId,p.sessionId,simClock());});
 routeApp.post('/api/actions/bunker/broadcast',async(req)=>{const b=z.object({message:z.string().trim().min(4).max(320)}).parse(req.body);return broadcastBunkerSpeech(db,worldId,b.message,simClock());});
 routeApp.post('/api/actions/social-events/:id/resolve',async(req)=>{const p=z.object({id:zstr}).parse((req as any).params);const b=z.object({optionId:zstr}).parse(req.body);return resolveSocialDirectorEvent(db,worldId,p.id,b.optionId,simClock());});
 routeApp.post('/api/actions/station/ending-broadcast',async(req)=>{const b=z.object({endingId:z.enum(['BEACON_OF_HOPE','FORTRESS_DECREE','TRUTH_BROADCAST'])}).parse(req.body);return triggerBroadcastEnding(db,worldId,b.endingId,simClock())});
 routeApp.post('/api/actions/ultimatums/:id/resolve',async(req)=>{const p=z.object({id:zstr}).parse((req as any).params);const b=z.object({optionId:z.enum(['CONCEDE','MEDIATE','CRACKDOWN'])}).parse(req.body);const now=simClock();return withPushDiff(worldId,now,()=>resolveUltimatum(db,worldId,p.id,b.optionId,now));});
 routeApp.post('/api/actions/commander/identity',async(req)=>{const b=z.object({commander_name:z.string().trim().min(1).max(48).optional(),commander_portrait_key:z.string().trim().min(1).max(40).optional()}).parse(req.body??{});return updateCommanderIdentity(db,worldId,b);});
 routeApp.post('/api/actions/station/succeed',async(req)=>{const b=z.object({commander_name:z.string().trim().min(1).max(48),commander_portrait_key:z.string().trim().min(1).max(40).optional()}).parse(req.body??{});const now=clock();return succeedDynastyAfterCoup(db,worldId,{commanderName:b.commander_name,commanderPortraitKey:b.commander_portrait_key},now,(d,w,t)=>{for(const building of ['command_core','radio_station','water_purifier','hydroponic_garden','workbench','solar_grid']) d.db.prepare('INSERT INTO buildings(world_id,building_id,level) VALUES(?,?,1)').run(w,building);for(const [item,qty] of Object.entries({clean_water:2,canned_food:2,herbal_medkit:1,scrap_metal:6,cloth:4,repair_kit:1})) d.db.prepare('INSERT INTO inventory_items(world_id,item_id,quantity) VALUES(?,?,?)').run(w,item,qty);const people:any[][]=[['scav-cautious','Mai An','female','field_medic',['CAUTIOUS'],'R',96,108,0,19,6,['field_triage']],['scav-pragmatic','Trọng','male','mechanic',['PRAGMATIC'],'R',114,102,4,25,8,['scrap_mastery']]];for(const [sid,name,gender,bg,traits,rarity,maxHp,maxStam,speedPct,combatPow,lootPct,perks] of people) d.db.prepare("INSERT INTO scavengers(id,world_id,name,gender,background_id,traits_json,status,hp,max_hp,stamina,max_stamina,radiation,morale,rarity,speed_pct,base_combat_power,loot_bonus_pct,passive_perks_json,awakening_stage,created_at_utc_ms,updated_at_utc_ms,last_recovery_at_utc_ms,portrait_key) VALUES(?,?,?,?,?,?,'IDLE',?,?,?,?,0,75,?,?,?,?,?,0,?,?,?,?)").run(sid,w,name,gender,bg,JSON.stringify(traits),maxHp,maxHp,maxStam,maxStam,rarity,speedPct,combatPow,lootPct,JSON.stringify(perks),t,t,t,sid);const gear:any[][]=[['gear-knife','weapon','Dao dã chiến','COMMON',28,'{"combat_power":8}'],['gear-coat','armor','Áo khoác sáp','COMMON',28,'{"evasion":5}'],['gear-radio','accessory','Bộ đàm cầm tay','COMMON',28,'{"rad_resist":6}']];for(const [gid,slot,name,rarity,dur,affix] of gear) d.db.prepare('INSERT OR IGNORE INTO gear_items(id,world_id,slot,name,rarity,durability,max_durability,affixes_json) VALUES(?,?,?,?,?,?,?,?)').run(gid,w,slot,name,rarity,dur,dur,affix);d.db.prepare('UPDATE gear_items SET is_equipped_by=? WHERE id=?').run('scav-pragmatic','gear-knife');d.db.prepare('UPDATE gear_items SET is_equipped_by=? WHERE id=?').run('scav-cautious','gear-coat');ensureStarterResidents(d,w,t);ensureCommanderPerceptions(d,w,t);syncStationCaps(d,w);advanceExternalWorld(d,w,t);});});
 routeApp.post('/api/actions/npc/:id/offer',async(req)=>{const p=z.object({id:zstr}).parse((req as any).params);const b=z.object({offerId:zstr}).parse(req.body);return tradeWithNpc(db,worldId,p.id,b.offerId,simClock())});
 routeApp.post('/api/actions/vault/decode',async(req)=>{const b=z.object({entryId:z.string().optional(),choiceId:z.string().optional(),tapeId:z.string().optional()}).parse(req.body??{});const now=simClock();if(b.entryId&&b.choiceId)return withPushDiff(worldId,now,()=>claimBlindVault(db,worldId,b.entryId!,b.choiceId!,now));return decodeStoryTape(db,worldId,now,b.tapeId);});
 routeApp.post('/api/actions/world/news-signal/:id/resolve',async(req)=>{const p=z.object({id:zstr}).parse((req as any).params);const b=z.object({choiceId:zstr}).parse(req.body);const now=simClock();return withPushDiff(worldId,now,()=>resolveWorldNewsSignal(db,worldId,p.id,b.choiceId,now));});
 routeApp.post('/api/actions/world-encounter/:id/resolve',async(req)=>{const p=z.object({id:zstr}).parse((req as any).params);const b=z.object({choiceId:zstr}).parse(req.body);const now=simClock();return withPushDiff(worldId,now,()=>resolveWorldNewsSignal(db,worldId,p.id,b.choiceId,now));});
 routeApp.post('/api/actions/world/news-signal/:id/ack',async(req)=>{const p=z.object({id:zstr}).parse((req as any).params);return acknowledgeWorldNewsSignal(db,worldId,p.id,simClock());});
 routeApp.post('/api/actions/world-encounter/:id/ack',async(req)=>{const p=z.object({id:zstr}).parse((req as any).params);return acknowledgeWorldNewsSignal(db,worldId,p.id,simClock());});
 const admin=async(req:any,reply:any)=>{const token=process.env.ADMIN_TOKEN;if(process.env.NODE_ENV==='production'&&!token)return reply.code(401).send({message:'Thiếu ADMIN_TOKEN: khu vực quản trị đã khóa.'});if(token&&req.headers['x-admin-token']!==token)return reply.code(401).send({message:'Mã quản trị không hợp lệ.'});};
  routeApp.addHook('preHandler',async(req:any,reply:any)=>{if(req.url.startsWith('/api/admin/')){await admin(req,reply);if(reply.sent)return;if(req.method==='POST'&&!['/api/admin/time-advance','/api/admin/time-scale','/api/admin/reset','/api/admin/ingest-settings','/api/admin/llm/test','/api/admin/llm/models','/api/admin/rss/test','/api/admin/weather/override'].includes(req.url.split('?')[0]))syncTimeline(worldId,simClock());}else if(req.method==='POST'&&req.url.startsWith('/api/actions/'))syncTimeline(worldId,simClock());});
  const requireCommanderForAdmin=(req:any,reply:any)=>{if(!commanderAuth.authenticate(req)){reply.code(401).send({message:'Cần đăng nhập Chỉ huy để quản lý nguồn ingest.'});return false;}return true;};
  const llmProviderEnum=z.enum(['gemini','openai','openai_compatible']);
  routeApp.get('/api/admin/ingest-settings',async(req:any,reply:any)=>{if(!requireCommanderForAdmin(req,reply))return;const s=readIngestSettings(db,worldId);return {...s,llm_api_key:undefined,has_llm_api_key:Boolean(s.llm_api_key),llm_api_key_masked:maskApiKey(s.llm_api_key),default_base_urls:DEFAULT_LLM_BASE_URLS,default_models:DEFAULT_LLM_MODELS,default_system_prompt:DEFAULT_LLM_SYSTEM_PROMPT};});
  routeApp.post('/api/admin/ingest-settings',async(req:any,reply:any)=>{if(!requireCommanderForAdmin(req,reply))return;const schema=z.object({rss_enabled:z.boolean().optional(),llm_enabled:z.boolean().optional(),weather_location:z.string().trim().min(1).max(80).optional(),weather_lat:z.number().min(-90).max(90).optional(),weather_lon:z.number().min(-180).max(180).optional(),rss_feeds:z.array(z.string().url().max(400)).max(10).optional(),llm_provider:llmProviderEnum.optional(),llm_api_key:z.string().max(4096).optional(),llm_base_url:z.string().trim().max(500).optional(),llm_model:z.string().trim().max(160).optional(),llm_system_prompt:z.string().max(4000).optional(),clear_api_key:z.boolean().optional()}).strict();const b=schema.parse(req.body??{});const current=readIngestSettings(db,worldId);const providerChanged=b.llm_provider!==undefined&&b.llm_provider!==current.llm_provider;const next:IngestSettings={...current,...Object.fromEntries(Object.entries(b).filter(([k,v])=>v!==undefined&&k!=='llm_api_key'&&k!=='clear_api_key'))} as IngestSettings;if(providerChanged&&b.llm_base_url===undefined)next.llm_base_url='';if(b.clear_api_key)next.llm_api_key='';else if(b.llm_api_key?.trim())next.llm_api_key=b.llm_api_key.trim();saveIngestSettings(db,next,simClock());const saved=readIngestSettings(db,worldId);db.db.prepare('UPDATE worlds SET rss_enabled=?,llm_enabled=?,rss_feeds_json=?,weather_lat=?,weather_lon=?,weather_location=? WHERE id=?').run(Number(saved.rss_enabled),Number(saved.llm_enabled),JSON.stringify(saved.rss_feeds),saved.weather_lat,saved.weather_lon,saved.weather_location,worldId);return {...saved,llm_api_key:undefined,has_llm_api_key:Boolean(saved.llm_api_key),llm_api_key_masked:maskApiKey(saved.llm_api_key),default_base_urls:DEFAULT_LLM_BASE_URLS,default_models:DEFAULT_LLM_MODELS,default_system_prompt:DEFAULT_LLM_SYSTEM_PROMPT};});
  routeApp.post('/api/admin/llm/models',async(req:any,reply:any)=>{if(!requireCommanderForAdmin(req,reply))return;const schema=z.object({llm_provider:llmProviderEnum.optional(),llm_api_key:z.string().max(4096).optional(),llm_base_url:z.string().trim().max(500).optional()}).strict();const b=schema.parse(req.body??{});const saved=readIngestSettings(db,worldId);const provider=b.llm_provider??saved.llm_provider;const sameProvider=provider===saved.llm_provider;return listLlmModels({provider,apiKey:b.llm_api_key?.trim()||saved.llm_api_key,baseUrl:b.llm_base_url!==undefined?b.llm_base_url:(sameProvider?saved.llm_base_url:'')});});
  routeApp.post('/api/admin/llm/test',async(req:any,reply:any)=>{if(!requireCommanderForAdmin(req,reply))return;const schema=z.object({llm_provider:llmProviderEnum.optional(),llm_api_key:z.string().max(4096).optional(),llm_base_url:z.string().trim().max(500).optional(),llm_model:z.string().trim().max(160).optional()}).strict();const b=schema.parse(req.body??{});const saved=readIngestSettings(db,worldId);const provider=b.llm_provider??saved.llm_provider;const sameProvider=provider===saved.llm_provider;return testLlmConnection({provider,apiKey:b.llm_api_key?.trim()||saved.llm_api_key,baseUrl:b.llm_base_url!==undefined?b.llm_base_url:(sameProvider?saved.llm_base_url:''),model:b.llm_model!==undefined?b.llm_model:(sameProvider?saved.llm_model:'')});});
  routeApp.post('/api/admin/rss/test',async(req:any,reply:any)=>{if(!requireCommanderForAdmin(req,reply))return;const schema=z.object({rss_feeds:z.array(z.string().url().max(400)).max(10).optional()}).strict();const b=schema.parse(req.body??{});const saved=readIngestSettings(db,worldId);return testRssFeeds(b.rss_feeds??saved.rss_feeds);});
    routeApp.post('/api/admin/time-scale',async(req)=>{const b=z.object({time_scale:z.union([z.literal(1),z.literal(2),z.literal(5),z.literal(20),z.literal(100)])}).parse(req.body);const real=clock();const current=simClock();syncTimeline(worldId,current);db.transaction(()=>db.db.prepare('UPDATE worlds SET clock_anchor_real_utc_ms=?,clock_anchor_sim_utc_ms=?,last_advanced_at_utc_ms=?,time_scale=? WHERE id=?').run(real,current,current,b.time_scale,worldId));return {time_scale:b.time_scale,sim_now_utc_ms:current}});
   routeApp.post('/api/admin/time-advance',async(req)=>{const b=z.object({hours:z.union([z.literal(1),z.literal(6),z.literal(12),z.literal(24),z.literal(36)])}).parse(req.body);const previous=simClock();const now=previous+b.hours*3600000;db.transaction(()=>db.db.prepare('UPDATE worlds SET clock_anchor_real_utc_ms=?,clock_anchor_sim_utc_ms=?,last_advanced_at_utc_ms=? WHERE id=?').run(clock(),now,now,worldId));advanceExternalWorld(db,worldId,now);const timeline=syncTimeline(worldId,now);return {nowUtcMs:now,timeline};});
 routeApp.post('/api/admin/resources',async(req)=>{const b=z.object({water:z.number().int().min(0).max(100).optional(),food:z.number().int().min(0).max(100).optional(),power:z.number().int().min(0).max(100).optional(),defense:z.number().int().min(0).max(100).optional()}).refine(x=>Object.keys(x).length>0).parse(req.body);const now=simClock();return withPushDiff(worldId,now,()=>{const sets=Object.keys(b).map(k=>`${k}=?`).join(',');db.db.prepare(`UPDATE base_resources SET ${sets} WHERE world_id=?`).run(...Object.values(b) as (string|number)[],worldId);return applyHeartbeat(db,worldId,now);});});
 routeApp.post('/api/admin/spawn-crisis',async(req)=>{const b=z.object({threat:z.enum(['roaming_raiders','mutant_beast','mutant_flora']).default('roaming_raiders')}).parse(req.body??{});const now=simClock();return withPushDiff(worldId,now,()=>{db.db.prepare('UPDATE threat_states SET pressure=0,cause_chain_key=? WHERE world_id=? AND threat_system=?').run(`admin:${now}`,worldId,b.threat);const {crisisId}=addThreatPressure(db,worldId,b.threat,100,now);if(!crisisId)throw new Error('Không đủ điều kiện tạo Crisis; thử lại sau.');return {crisisId,stage:1};});});
 routeApp.post('/api/admin/trigger-encounter',async(req)=>{const b=z.object({scavengerId:zstr.optional(),zoneId:zstr.default('old_tenement')}).parse(req.body??{});const scav=b.scavengerId??(db.db.prepare("SELECT id FROM scavengers WHERE world_id=? AND status='IDLE' LIMIT 1").get(worldId) as any)?.id;if(!scav)throw new Error('Không có Scavenger rảnh.');return dispatchExpedition(db,worldId,scav,b.zoneId,simClock())});
 routeApp.post('/api/admin/spawn-wanderer',async()=>{const now=simClock();const w=spawnWandererArrival(db,worldId,now,{force:true});if(!w)throw new Error('Không còn hồ sơ người xin trú mới trong danh sách.');return w;});
 routeApp.post('/api/admin/add-threat-pressure',async(req)=>{const b=z.object({threat:z.enum(['roaming_raiders','mutant_beast','mutant_flora']).default('mutant_beast'),amount:z.number().int().min(10).max(95).default(45)}).parse(req.body??{});return addThreatPressure(db,worldId,b.threat,b.amount,simClock());});
 routeApp.post('/api/admin/spawn-conflict',async(req)=>{const b=z.object({category:z.enum(['RESOURCE','INTEREST','RELATIONSHIP','IDEOLOGY','POWER']).optional()}).parse(req.body??{});const c=evaluateAndTriggerInternalConflict(db,worldId,simClock(),{force:true,forceCategory:b.category});if(!c)throw new Error('Hiện đã có xung đột nội bộ đang chờ xử lý.');return c;});
 routeApp.post('/api/admin/spawn-case',async(req)=>{const b=z.object({crimeType:z.enum(['THEFT','SABOTAGE','BRAWL','ESPIONAGE','MURDER']).optional()}).parse(req.body??{});const c=generateCrimeCase(db,worldId,simClock(),{force:true,crimeType:b.crimeType});if(!c)throw new Error('Hiện đã có vụ án đang mở hoặc chưa đủ cư dân.');return c;});
 routeApp.post('/api/admin/spawn-social-event',async()=>{const ev=await generateSocialDirectorEvent(db,worldId,simClock(),{force:true});if(!ev)throw new Error('Không thể tạo sự kiện đời sống mới.');return ev;});
 routeApp.post('/api/admin/set-unrest',async(req)=>{const b=z.object({unrest:z.number().int().min(0).max(100).optional(),delta:z.number().int().min(-100).max(100).optional(),spawnUltimatum:z.boolean().optional()}).parse(req.body??{});const now=simClock();return withPushDiff(worldId,now,()=>{const cur=Number((db.db.prepare('SELECT unrest FROM worlds WHERE id=?').get(worldId) as any)?.unrest??0);const next=Math.max(0,Math.min(100,b.unrest!==undefined?b.unrest:cur+Number(b.delta??0)));db.db.prepare('UPDATE worlds SET unrest=? WHERE id=?').run(next,worldId);const ult=b.spawnUltimatum||next>=70?spawnUltimatumIfNeeded(db,worldId,now,{force:Boolean(b.spawnUltimatum),reason:'Áp lực thiếu thốn và bất mãn trong boong-ke đã chạm ngưỡng đỏ. Một nhóm cư dân ngừng ca trực, tập trung trước cửa thép Phòng Chỉ huy đòi Trạm trưởng trả lời dứt khoát trong 24 giờ tới.'}):null;return {unrest:next,ultimatum:ult};});});
 routeApp.post('/api/admin/resident-trust',async(req)=>{const b=z.object({trust:z.number().int().min(0).max(100).optional(),loyalty:z.number().int().min(0).max(100).optional()}).refine(x=>x.trust!==undefined||x.loyalty!==undefined,'Cần nhập trust hoặc loyalty.').parse(req.body??{});const now=simClock();const sets:string[]=[];const vals:any[]=[];if(b.trust!==undefined){sets.push('trust=?');vals.push(b.trust);}if(b.loyalty!==undefined){sets.push('loyalty=?');vals.push(b.loyalty);}sets.push('updated_at_utc_ms=?');vals.push(now,worldId);const r=db.db.prepare(`UPDATE residents SET ${sets.join(',')} WHERE world_id=? AND status IN ('ACTIVE','INJURED')`).run(...vals);return {updated:Number(r.changes??0),trust:b.trust,loyalty:b.loyalty};});
 routeApp.post('/api/admin/lifecycle/trigger-illness',async(req)=>{const b=z.object({mode:z.enum(['SICK','CRITICAL','AGE']).default('CRITICAL')}).parse(req.body??{});const now=simClock();return withPushDiff(worldId,now,()=>adminTriggerIllnessOrAge(db,worldId,b.mode,now));});
 routeApp.get('/api/admin/ledger',async(req)=>{const q=z.object({eventType:z.string().optional(),entity:z.string().optional(),tag:z.enum(LEADERSHIP).optional(),limit:z.coerce.number().int().min(1).max(500).default(100)}).parse((req as any).query);const floorSeq=getWorldResetFloorSeq(db,worldId);let rows=db.db.prepare('SELECT * FROM event_ledger WHERE world_id=? AND seq>? ORDER BY seq DESC LIMIT ?').all(worldId,floorSeq,q.limit) as any[];if(q.eventType)rows=rows.filter(x=>x.event_type===q.eventType!);if(q.entity)rows=rows.filter(x=>JSON.stringify(x.facts_json).includes(q.entity!));if(q.tag)rows=rows.filter(x=>(json<string[]>(x.leadership_tags_json,[])).includes(q.tag!));const stats=Object.fromEntries(LEADERSHIP.map(t=>[t,rows.reduce((n,x)=>n+json(x.leadership_tags_json,[]).filter((v:string)=>v===t).length,0)]));return {events:rows.map(x=>({...x,facts:json(x.facts_json,{}),outcome:json(x.outcome_json,{}),leadership_tags:json(x.leadership_tags_json,[])})),leadership_tags:stats}});
 routeApp.get('/api/admin/telemetry',async()=>{
  const state=getWorldState(db,worldId,clock()) as any;
  const cfg=getCachedConfigs() as any;
  const livingScavs=(state.roster?.scavengers??[]).filter((s:any)=>!['DEAD','DISCHARGED'].includes(s.status)&&Number(s.hp)>0);
  const rarityCounts={R:0,SR:0,SSR:0} as Record<string,number>;
  for(const s of livingScavs) rarityCounts[String(s.rarity||'R')]=(rarityCounts[String(s.rarity||'R')]??0)+1;
  const totalPower=livingScavs.reduce((sum:number,s:any)=>sum+Number(s.effective_stats?.combat_power??s.base_combat_power??20),0);
  const completedExp=Number((db.db.prepare("SELECT COUNT(*) n FROM expeditions WHERE world_id=? AND phase='COMPLETED'").get(worldId) as any)?.n??0);
  const deadExp=Number((db.db.prepare("SELECT COUNT(*) n FROM expeditions WHERE world_id=? AND phase='FAILED_DEAD'").get(worldId) as any)?.n??0);
  const rarities=cfg.backgrounds?.rarities??{};
  const totalWeight=Object.values(rarities).reduce((s:number,r:any)=>s+Number(r.weight??0),0)||100;
  return {
   live:{
    world_seed:state.world?.seed,
    world_tier:state.station?.world_tier??1,
    world_tier_effects:state.station?.world_tier_effects,
    bestiary_discovered:state.bestiary?.discovered_count??0,
    bestiary_total:state.bestiary?.total_count??12,
    sim_now_utc_ms:state.world?.sim_now_utc_ms,
    time_scale:state.world?.time_scale,
    scavengers_living:livingScavs.length,
    scavengers_cap:state.recruitment?.max_living??3,
    scavengers_by_rarity:rarityCounts,
    total_combat_power:totalPower,
    residents_living:state.community?.living_count??0,
    residents_cap:state.community?.capacity??6,
    avg_resident_trust:state.station_identity?.average_resident_trust??60,
    buildings_built:(state.station?.buildings??[]).filter((b:any)=>Number(b.level)>0).length,
    buildings_total:(state.station?.buildings??[]).length,
    external_npcs_count:(state.external_npcs??[]).length,
    expeditions_completed:completedExp,
    expeditions_fallen:deadExp,
    daily_economy:state.station?.daily_economy,
    threats:(state.threats??[]).map((t:any)=>({id:t.threat_system,name:t.name,pressure:t.pressure,state:t.state})),
   },
   balance:{
    recruit_rates:Object.fromEntries(Object.entries(rarities).map(([k,v]:any)=>[k,Number(((Number(v.weight)/totalWeight)*100).toFixed(1))])),
    enemy_mutation_ranks:{
     COMMON:{label:ENEMY_MUTATION_RANKS.COMMON.label,power_mult:ENEMY_MUTATION_RANKS.COMMON.powerMult,crystal_fight_pct:Math.round(ENEMY_MUTATION_RANKS.COMMON.crystalChance*100),crystal_cm_pct:Math.round(ENEMY_MUTATION_RANKS.COMMON.crystalCmChance*100)},
     ELITE:{label:ENEMY_MUTATION_RANKS.ELITE.label,power_mult:ENEMY_MUTATION_RANKS.ELITE.powerMult,crystal_fight_pct:Math.round(ENEMY_MUTATION_RANKS.ELITE.crystalChance*100),crystal_cm_pct:Math.round(ENEMY_MUTATION_RANKS.ELITE.crystalCmChance*100)},
     ALPHA:{label:ENEMY_MUTATION_RANKS.ALPHA.label,power_mult:ENEMY_MUTATION_RANKS.ALPHA.powerMult,crystal_fight_pct:Math.round(ENEMY_MUTATION_RANKS.ALPHA.crystalChance*100),crystal_cm_pct:Math.round(ENEMY_MUTATION_RANKS.ALPHA.crystalCmChance*100)},
     APEX:{label:ENEMY_MUTATION_RANKS.APEX.label,power_mult:ENEMY_MUTATION_RANKS.APEX.powerMult,crystal_fight_pct:Math.round(ENEMY_MUTATION_RANKS.APEX.crystalChance*100),crystal_cm_pct:Math.round(ENEMY_MUTATION_RANKS.APEX.crystalCmChance*100),min_world_tier:ENEMY_MUTATION_RANKS.APEX.minWorldTier},
    },
    zone_pollution_rank_weights:ZONE_POLLUTION_RANK_WEIGHTS,
    shortwave_crystal_pct:12,
    awakening_rates:{
     max_stage:Number(cfg.backgrounds?.awakening?.max_stage??10),
     stage_1_pct:Number(cfg.backgrounds?.awakening?.stages?.['1']?.base_success_pct??75),
     stage_5_pct:Number(cfg.backgrounds?.awakening?.stages?.['5']?.base_success_pct??42),
     stage_10_pct:Number(cfg.backgrounds?.awakening?.stages?.['10']?.base_success_pct??15),
     medical_bay_per_lv_pct:3,
     rarity_sr_pct:5,
     rarity_ssr_pct:10,
     pity_per_fail_pct:8,
     max_pct:95,
    },
    gear_wear:cfg.gear?.durability_wear??{normal_trip:[3,5],combat_extra:[5,9]},
    economy_formula:{water_food_per_scavenger:1.5,water_food_per_resident:0.8,base_water_food_drain:4,base_power_drain:4,realchill_floor:10,wake_threshold:20},
    event_rates:{wanderer_base_pct:Number(cfg.residents_p3?.rules?.wanderer_daily_chance_pct??45),conflict_pct:Number(cfg.internal_conflicts_p3?.rules?.daily_trigger_chance_pct??25),crime_pct:25,crime_deadline_hours:72,blind_vault_pct:Math.round(Number(cfg.blind_vault_fallback?.discovery?.base_chance??0.2)*100)},
   },
  };
 });
 routeApp.post('/api/admin/world-feeds',async(req)=>{const b=z.object({rss_enabled:z.boolean().optional(),llm_enabled:z.boolean().optional(),rss_feeds:z.array(z.string().url().max(400)).max(5).optional(),weather_lat:z.number().min(-90).max(90).optional(),weather_lon:z.number().min(-180).max(180).optional(),weather_location:z.string().trim().min(1).max(80).optional()}).parse(req.body??{});const row=db.db.prepare('SELECT * FROM worlds WHERE id=?').get(worldId) as any;const nextRss=b.rss_enabled!==undefined?(b.rss_enabled?1:0):Number(row.rss_enabled??0);const nextLlm=b.llm_enabled!==undefined?(b.llm_enabled?1:0):Number(row.llm_enabled??0);const nextFeeds=b.rss_feeds!==undefined?JSON.stringify(b.rss_feeds):String(row.rss_feeds_json||JSON.stringify(DEFAULT_RSS_FEEDS));const nextLat=b.weather_lat!==undefined?b.weather_lat:Number(row.weather_lat??21.0285);const nextLon=b.weather_lon!==undefined?b.weather_lon:Number(row.weather_lon??105.8542);const nextLoc=b.weather_location!==undefined?b.weather_location:String(row.weather_location||'Thành phố Cảng (VN)');db.db.prepare('UPDATE worlds SET rss_enabled=?,llm_enabled=?,rss_feeds_json=?,weather_lat=?,weather_lon=?,weather_location=? WHERE id=?').run(nextRss,nextLlm,nextFeeds,nextLat,nextLon,nextLoc,worldId);return {rss_enabled:Boolean(nextRss),llm_enabled:Boolean(nextLlm),rss_feeds:json<string[]>(nextFeeds,DEFAULT_RSS_FEEDS),weather_lat:nextLat,weather_lon:nextLon,weather_location:nextLoc};});
 routeApp.post('/api/admin/weather/refresh',async(req)=>{const b=z.object({includeNews:z.boolean().default(true)}).parse(req.body??{});const now=simClock();const weather=await ingestRealWeather(db,worldId,now,{force:true});const signal=b.includeNews?await ingestNewsRssSignal(db,worldId,now,{force:true}):null;return {weather:{...weather,modifiers:json(weather.modifiers_json,{}),headline_raw:json(weather.headline_raw_json,{})},signal};});
 routeApp.post('/api/admin/weather/override',async(req)=>{const b=z.object({weather_code:z.string().trim().min(1).max(60).optional(),day_period:z.enum(['DAWN','DAY','DUSK','NIGHT']).optional()}).refine(x=>Boolean(x.weather_code||x.day_period),'Cần chọn thời tiết hoặc buổi trong ngày.').parse(req.body??{});const real=clock();const curSim=simClock();const result=overrideWeatherAndTime(db,worldId,real,curSim,{weatherCode:b.weather_code,dayPeriod:b.day_period});return {weather:{...result.weather,modifiers:json(result.weather.modifiers_json,{}),headline_raw:json(result.weather.headline_raw_json,{})},sim_now_utc_ms:result.sim_now_utc_ms,day_period:result.day_period};});
 routeApp.get('/api/admin/blind-vault/stats',async()=>getBlindVaultAdminStats(db,worldId));
 routeApp.get('/api/admin/configs',async()=>{const dir=path.resolve('config');return Object.fromEntries(fs.readdirSync(dir).filter(x=>x.endsWith('.yaml')).map(file=>[file,fs.readFileSync(path.join(dir,file),'utf8')]))});
 routeApp.post('/api/admin/reset',async(req)=>{z.object({confirm:z.literal('RESET')}).parse(req.body);return {worldId:resetWorld(db,worldId,clock())}});
 });
 const staticDir=options.staticDir??path.resolve('dist/public');if(fs.existsSync(staticDir)){app.register(fastifyStatic,{root:staticDir,prefix:'/'});app.setNotFoundHandler((req,reply)=>req.url.startsWith('/api/')||req.url.startsWith('/assets/')||req.url.startsWith('/icons/')?reply.code(404).send({message:'Không tìm thấy tài nguyên.'}):reply.sendFile('index.html'));}
 app.addHook('onClose',async()=>{stopBackgroundTicker();await pushService.flush();if(!options.db)db.close()});return app;
}
export function resetWorld(db:GameDatabase,worldId:string,now=Date.now()){
 const seed=seedId();
 const dayKey=new Date(now+3_600_000).toISOString().slice(0,10);
 db.transaction(()=>{
  for(const table of ['return_reports','debrief_reports','npc_offers','blind_vault_entries','expeditions','corpse_beacons','gear_items','scavenger_candidates','decoded_tapes','daily_weather','external_npcs','inventory_items','buildings','scavengers','threat_cooldowns','foreshadowing_clues','crises','threat_states','narration_cache','command_idempotency','recruit_pool_candidates','recruit_pool_state','station_jobs','push_dispatched_keys','world_news_signals','supply_ledger','resident_relationships','residents','wanderer_arrivals','internal_conflicts','crime_cases','bestiary_discoveries','unrest_ultimatums','commander_perceptions','dialogue_messages','dialogue_sessions','social_director_events']) db.db.prepare(`DELETE FROM ${table} WHERE world_id=?`).run(worldId);
  db.db.prepare('DELETE FROM app_settings WHERE key=?').run(`ending_broadcast:${worldId}`);
  db.db.prepare('UPDATE base_resources SET water=50,food=50,power=55,defense=25,water_max=100,food_max=100,power_max=100,defense_max=55,water_stasis=0,power_stasis=0,food_stasis=0,is_hibernating=0 WHERE world_id=?').run(worldId);
  db.db.prepare("UPDATE worlds SET world_seed=?,time_scale=1,clock_anchor_real_utc_ms=?,clock_anchor_sim_utc_ms=?,last_advanced_at_utc_ms=?,last_heartbeat_day_key=?,started_at_utc_ms=?,unrest=0,station_status='ACTIVE',fallen_at_utc_ms=NULL,fallen_summary_json=NULL,dynasty_number=1,state_rev=state_rev+1 WHERE id=?").run(seed,now,now,now,dayKey,now,worldId);
  for(const building of ['command_core','radio_station','water_purifier','hydroponic_garden','workbench','solar_grid']) db.db.prepare('INSERT INTO buildings(world_id,building_id,level) VALUES(?,?,1)').run(worldId,building);
  for(const [item,qty] of Object.entries({clean_water:2,canned_food:2,herbal_medkit:1,scrap_metal:6,cloth:4,repair_kit:1})) db.db.prepare('INSERT INTO inventory_items(world_id,item_id,quantity) VALUES(?,?,?)').run(worldId,item,qty);
  const people:any[][]=[
   ['scav-cautious','Mai An','female','field_medic',['CAUTIOUS'],'R',96,108,0,19,6,['field_triage']],
   ['scav-pragmatic','Trọng','male','mechanic',['PRAGMATIC'],'R',114,102,4,25,8,['scrap_mastery']],
  ];
  for(const [sid,name,gender,bg,traits,rarity,maxHp,maxStam,speedPct,combatPow,lootPct,perks] of people) db.db.prepare("INSERT INTO scavengers(id,world_id,name,gender,background_id,traits_json,status,hp,max_hp,stamina,max_stamina,radiation,morale,rarity,speed_pct,base_combat_power,loot_bonus_pct,passive_perks_json,awakening_stage,created_at_utc_ms,updated_at_utc_ms,last_recovery_at_utc_ms,portrait_key) VALUES(?,?,?,?,?,?,'IDLE',?,?,?,?,0,75,?,?,?,?,?,0,?,?,?,?)").run(sid,worldId,name,gender,bg,JSON.stringify(traits),maxHp,maxHp,maxStam,maxStam,rarity,speedPct,combatPow,lootPct,JSON.stringify(perks),now,now,now,sid);
  const gear:any[][]=[['gear-knife','weapon','Dao dã chiến','COMMON',28,'{"combat_power":8}'],['gear-coat','armor','Áo khoác sáp','COMMON',28,'{"evasion":5}'],['gear-radio','accessory','Bộ đàm cầm tay','COMMON',28,'{"rad_resist":6}']];
  for(const [gid,slot,name,rarity,dur,affix] of gear) db.db.prepare('INSERT INTO gear_items(id,world_id,slot,name,rarity,durability,max_durability,affixes_json) VALUES(?,?,?,?,?,?,?,?)').run(gid,worldId,slot,name,rarity,dur,dur,affix);
  db.db.prepare('UPDATE gear_items SET is_equipped_by=? WHERE id=?').run('scav-pragmatic','gear-knife');db.db.prepare('UPDATE gear_items SET is_equipped_by=? WHERE id=?').run('scav-cautious','gear-coat');
  new EventLedger(db).append({worldId,eventType:'WORLD_RESET',actorType:'COMMANDER',occurredAtUtcMs:now,seed,summaryShort:'World reset with new deterministic seed',facts:{},outcome:{},consequences:{}});
 });
 ensureStarterResidents(db,worldId,now);
 ensureCommanderPerceptions(db,worldId,now);
 syncStationCaps(db,worldId);
 advanceExternalWorld(db,worldId,now);
 return worldId;
}
