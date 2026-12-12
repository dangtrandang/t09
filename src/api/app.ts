import Fastify, { type FastifyInstance } from 'fastify';
import sensible from '@fastify/sensible';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { GameDatabase } from '../db/connection.js';
import { applyHeartbeat } from '../engine/heartbeat.js';
import { dispatchExpedition, advanceExpedition, resolveEncounter, claimExpedition, previewExpedition } from '../engine/expedition.js';
import { runAutonomyForExpired, reviewDebrief } from '../engine/autonomy.js';
import { resolveCrisis, addThreatPressure, escalateDueCrises } from '../engine/crisis.js';
import { buildOrUpgrade, repairBuilding, fortifyBase, craftItem, equipGear, unequipGear, healScavenger, restScavenger, recruitScavenger } from '../engine/station.js';
import { advanceExternalWorld, dailyWorldTick, tradeWithNpc, claimBlindVault, decodeStoryTape, getDeterministicWeather } from '../engine/world.js';
import { EventLedger } from '../engine/ledger.js';
import { loadAndValidateAllConfigs } from '../config/loader.js';

const LEADERSHIP=['HUMANE','PRAGMATIC','RUTHLESS','CAUTIOUS','AGGRESSIVE','DELEGATED'] as const;
const zstr=z.string().trim().min(1).max(120);
const actionSchema=z.object({worldId:z.string().optional(),nowUtcMs:z.number().int().nonnegative().optional()}).passthrough();
function json<T=any>(s:string|undefined,fallback:T):T {try{return s?JSON.parse(s):fallback}catch{return fallback}}
function seedId(){return `station-09-${Date.now().toString(36)}`}
export function bootstrapWorld(db:GameDatabase,now=Date.now(),id='station-09'){
 if(db.db.prepare('SELECT 1 FROM base_resources LIMIT 1').get()) return String((db.db.prepare('SELECT id FROM worlds LIMIT 1').get() as any).id);
 db.createWorld(id,seedId(),now);
 const people:any[][]=[['scav-cautious','Mai An','field_medic',['CAUTIOUS']],['scav-pragmatic','Trọng','mechanic',['PRAGMATIC']],['scav-reckless','Hải Đăng','night_guard',['RECKLESS']],['scav-loyal','Bình','courier',['LOYAL']]];
 for(const [sid,name,bg,traits] of people) db.db.prepare("INSERT INTO scavengers(id,world_id,name,background_id,traits_json,status,hp,stamina,radiation,morale,created_at_utc_ms,updated_at_utc_ms) VALUES(?,?,?,? ,?,'IDLE',100,100,0,75,?,?)").run(sid,id,name,bg,JSON.stringify(traits),now,now);
 const gear=[['gear-knife','WEAPON','Dao dã chiến','COMMON',100,'{"combat_power":8}'],['gear-coat','ARMOR','Áo khoác sáp','COMMON',100,'{"evasion":5}'],['gear-radio','UTILITY','Bộ đàm cầm tay','COMMON',100,'{"signal_range":1}']];
 for(const [gid,slot,name,rarity,dur,affix] of gear) db.db.prepare('INSERT OR IGNORE INTO gear_items(id,world_id,slot,name,rarity,durability,max_durability,affixes_json) VALUES(?,?,?,?,?,?,?,?)').run(gid,id,slot,name,rarity,dur,dur,affix);
 db.db.prepare('UPDATE gear_items SET is_equipped_by=? WHERE id=?').run('scav-pragmatic','gear-knife'); db.db.prepare('UPDATE gear_items SET is_equipped_by=? WHERE id=?').run('scav-cautious','gear-coat');
 dailyWorldTick(db,id,now);
 return id;
}
export function getWorldState(db:GameDatabase,worldId:string,now=Date.now()){
 const row=db.db.prepare('SELECT * FROM worlds WHERE id=?').get(worldId) as any;if(!row)throw new Error('Không tìm thấy Trạm 09.');
 const one=(sql:string)=>db.db.prepare(sql).all(worldId) as any[];
 const resources=db.db.prepare('SELECT * FROM base_resources WHERE world_id=?').get(worldId) as any;
 const buildings=one('SELECT * FROM buildings WHERE world_id=?'); const scavengers=one('SELECT * FROM scavengers WHERE world_id=?').map((s:any)=>({...s,traits:json(s.traits_json,[]),directive_bias:json(s.directive_bias_json,{}),gear:db.db.prepare('SELECT * FROM gear_items WHERE world_id=? AND is_equipped_by=?').all(worldId,s.id)}));
 const expeditions=one('SELECT * FROM expeditions WHERE world_id=?');
 const crises=one("SELECT * FROM crises WHERE world_id=? AND status='CRISIS_PENDING'").map((c:any)=>{const opts:any=json(c.stage_options_json,{});return {...c,stage_options:opts,options:opts[c.stage]?.options??[]}});
 const waiting_orders=expeditions.filter((e:any)=>e.phase==='WAITING_ORDER').map((e:any)=>({...e,pending_event:json(e.pending_event_json,{}),risk:previewExpedition(db,worldId,e.scavenger_id,e.zone_id)}));
 const pending_debriefs=one("SELECT * FROM debrief_reports WHERE world_id=? AND status='PENDING_REVIEW'").map((d:any)=>({...d,report:json(d.report_json,{}),decision_factors:json(d.decision_factors_json,[])}));
   const simNow=Number(row.clock_anchor_sim_utc_ms||0)>0?Number(row.clock_anchor_sim_utc_ms)+Math.max(0,now-Number(row.clock_anchor_real_utc_ms||now))*Number(row.time_scale||1):Number(row.last_advanced_at_utc_ms||now);
 const weather=getDeterministicWeather(db,worldId,simNow) as any;
 const latest=db.db.prepare("SELECT outcome_json FROM event_ledger WHERE world_id=? AND outcome_json LIKE '%telegraph_esp32%' ORDER BY seq DESC LIMIT 1").get(worldId) as any;
 const ledger=one('SELECT * FROM event_ledger WHERE world_id=?');
 const leadership=Object.fromEntries(LEADERSHIP.map(t=>[t,ledger.reduce((n:number,e:any)=>n+json(e.leadership_tags_json,[]).filter((x:string)=>x===t).length,0)]));
 const cfg=loadAndValidateAllConfigs() as any;
 const zones=Object.entries(cfg.zones.zones).map(([id,z]:any)=>({id,...z}));
 const catalogs={buildings:cfg.buildings.buildings,items:cfg.items.items,backgrounds:cfg.backgrounds.backgrounds,npcs:cfg.external_npcs_p2.npcs,threats:cfg.threats_p2.systems,weather:cfg.weather_p2.weather_codes,recipes:cfg.recipes.recipes};
   return {world:{id:row.id,seed:row.world_seed,simulatedClockUtcMs:simNow,sim_now_utc_ms:simNow,realClockUtcMs:now,time_scale:Number(row.time_scale||1)},station:{resources,buildings,weather,telegraph_esp32:(json(latest?.outcome_json,{} as any) as any).telegraph_esp32??null},priority_queue:{crises,waiting_orders,pending_debriefs,external_npc_offers:one("SELECT * FROM npc_offers WHERE world_id=? AND status='ACTIVE'").filter((o:any)=>o.expires_at_utc_ms>simNow)},roster:{scavengers},gear:one('SELECT * FROM gear_items WHERE world_id=?'),zones,expeditions,corpse_beacons:one('SELECT * FROM corpse_beacons WHERE world_id=? AND active=1'),external_npcs:one('SELECT * FROM external_npcs WHERE world_id=?'),inventory:one('SELECT * FROM inventory_items WHERE world_id=?'),blind_vault:one('SELECT * FROM blind_vault_entries WHERE world_id=?'),story_tapes:one('SELECT * FROM decoded_tapes WHERE world_id=?'),leadership_profile:leadership,catalogs};
}
export interface AppOptions {db?:GameDatabase; databasePath?:string; worldId?:string; clock?:()=>number; staticDir?:string; logger?:boolean}
export function buildServer(options:AppOptions={}):FastifyInstance {
 const configs=loadAndValidateAllConfigs(); const db=options.db??new GameDatabase(options.databasePath??process.env.DB_PATH??path.resolve('data/t09.sqlite'));const clock=options.clock??Date.now;const worldId=bootstrapWorld(db,clock(),options.worldId??'station-09');const app=Fastify({logger:options.logger??false});
 (app as any).gameDb=db;(app as any).worldId=worldId;
 const simClock=()=>{const w=db.db.prepare('SELECT * FROM worlds WHERE id=?').get(worldId) as any;const real=clock();return Number(w.clock_anchor_sim_utc_ms||0)>0?Number(w.clock_anchor_sim_utc_ms)+Math.max(0,real-Number(w.clock_anchor_real_utc_ms||real))*Number(w.time_scale||1):Number(w.last_advanced_at_utc_ms)||real;};
  const w0=db.db.prepare('SELECT * FROM worlds WHERE id=?').get(worldId) as any;if(!Number(w0.clock_anchor_real_utc_ms))db.db.prepare('UPDATE worlds SET clock_anchor_real_utc_ms=?,clock_anchor_sim_utc_ms=CASE WHEN last_advanced_at_utc_ms>0 THEN last_advanced_at_utc_ms ELSE ? END WHERE id=?').run(clock(),clock(),worldId);
 const viError=(raw:string)=>{
  const items=(configs as any).items.items as Record<string,{name:string}>;
  const insufItem=raw.match(/^Insufficient item (\w+)$/i)||raw.match(/^Insufficient (\w+)$/i);
  if(insufItem){const key=insufItem[1];if(key==='water')return 'Không đủ Nước.';if(key==='food')return 'Không đủ Lương thực.';if(key==='power')return 'Không đủ Điện.';if(key==='defense')return 'Không đủ Phòng thủ.';return `Không đủ vật tư: ${items[key]?.name||key}.`;}
  if(/NPC offer expired|Timed NPC offer is unavailable/i.test(raw))return 'Đề nghị trao đổi từ NPC đã hết hạn hoặc không còn khả dụng.';
  if(/NPC trade limit reached/i.test(raw))return 'Hôm nay đã giao dịch với NPC này rồi. Hãy chờ sang ngày mới.';
  if(/Power stasis locks/i.test(raw))return 'Đang bị khóa do Tê liệt Điện. Cần hồi phục Điện lên từ 20 trở lên.';
  if(/Water stasis locks/i.test(raw))return 'Đang bị khóa do Tê liệt Nước. Cần hồi phục Nước lên từ 20 trở lên.';
  if(/Insufficient water or food to rest/i.test(raw))return 'Cần tối thiểu 12 Nước và 12 Lương thực để cho nhân sự nghỉ ngơi.';
  if(/Workbench tier too low/i.test(raw))return 'Cấp Bàn Chế Tạo chưa đủ để chế tạo công thức này.';
  if(/No Story Tape available/i.test(raw))return 'Không có Băng ghi âm nào trong kho để giải mã.';
  if(/Scavenger must be IDLE/i.test(raw))return 'Nhân sự này hiện không rảnh tại trạm.';
  if(/Insufficient stamina/i.test(raw))return 'Thể lực nhân sự không đủ cho chuyến đi này.';
  if(/Gear unavailable or broken/i.test(raw))return 'Trang bị không còn dùng được hoặc đã hỏng.';
  if(/Vault entry unavailable/i.test(raw))return 'Kho bí mật này không còn khả dụng.';
  if(/not available in crisis stage/i.test(raw))return 'Phương án này không khả dụng ở giai đoạn khủng hoảng hiện tại.';
  return raw;
 };
 app.register(sensible);app.setErrorHandler((err:any,req,reply)=>{const raw=err.message??'Yêu cầu không hợp lệ.';const msg=viError(raw);const code=err.validation?400:/unknown|not found|không tìm thấy/i.test(raw)?404:/busy|limit|duplicate|expired|hết hạn|đang chờ|not available|unavailable|khóa/i.test(raw)?409:400;reply.code(code).send({error:msg,message:msg});});
 app.get('/health',async()=>({status:'ok',configsLoaded:Object.keys(configs).length,worldId}));
 app.get('/api/state',async(req)=>{const q=z.object({worldId:z.string().optional()}).parse((req as any).query);const id=q.worldId??worldId;const w=db.db.prepare('SELECT * FROM worlds WHERE id=?').get(id) as any;const real=clock();const sim=Number(w.clock_anchor_sim_utc_ms)+Math.max(0,real-Number(w.clock_anchor_real_utc_ms))*Number(w.time_scale||1);if(Number(w.time_scale)>1){const simDay=new Date(sim+3_600_000).toISOString().slice(0,10);if(w.last_heartbeat_day_key!==simDay){dailyWorldTick(db,id,sim);db.db.prepare('UPDATE worlds SET last_heartbeat_day_key=? WHERE id=?').run(simDay,id);}for(const e of db.db.prepare("SELECT id FROM expeditions WHERE world_id=? AND phase NOT IN ('WAITING_ORDER','ARRIVED_WAIT_CLAIM','FAILED_DEAD','COMPLETED')").all(id) as any[])advanceExpedition(db,e.id,sim);for(const e of db.db.prepare("SELECT id FROM expeditions WHERE world_id=? AND phase='ARRIVED_WAIT_CLAIM'").all(id) as any[])claimExpedition(db,e.id,sim);runAutonomyForExpired(db,sim);escalateDueCrises(db,id,sim);db.db.prepare('UPDATE worlds SET last_advanced_at_utc_ms=? WHERE id=?').run(sim,id);}return getWorldState(db,id,real)});
 app.get('/api/risk',async(req)=>{const q=z.object({scavengerId:zstr,zoneId:zstr}).parse((req as any).query);const weather=getDeterministicWeather(db,worldId,clock()) as any;return previewExpedition(db,worldId,q.scavengerId,q.zoneId,weather.weather_code)});
  app.post('/api/actions/heartbeat',async(req)=>{const b=actionSchema.parse(req.body??{});return applyHeartbeat(db,worldId,b.nowUtcMs??clock())});
 app.post('/api/actions/dispatch',async(req)=>{const b=z.object({scavengerId:zstr,zoneId:zstr}).parse(req.body);const now=simClock();const weather=getDeterministicWeather(db,worldId,now) as any;const risk=previewExpedition(db,worldId,b.scavengerId,b.zoneId,weather.weather_code);if(risk.blocked)throw new Error(risk.locks.includes('dispatch_tier_3')?'Đang khóa do food_stasis; cần phục hồi Food lên 20.':'Khu vực chưa mở khóa hoặc thiếu điều kiện.');return dispatchExpedition(db,worldId,b.scavengerId,b.zoneId,now,weather.weather_code)});
 app.post('/api/actions/order',async(req)=>{const b=z.object({expeditionId:zstr,action:z.enum(['FIGHT','COUNTERMEASURE','RETREAT','NEGOTIATE'])}).parse(req.body);return resolveEncounter(db,b.expeditionId,b.action,clock())});
 app.post('/api/actions/debrief/:id/feedback',async(req)=>{const {id}=z.object({id:zstr}).parse((req as any).params);const b=z.object({decision:z.enum(['APPROVE','REPRIMAND','DISMISS'])}).parse(req.body);return reviewDebrief(db,id,b.decision,clock())});
 app.post('/api/actions/crisis/:id/resolve',async(req)=>{const p=z.object({id:zstr}).parse((req as any).params);const b=z.object({optionId:zstr}).parse(req.body);return resolveCrisis(db,worldId,p.id,b.optionId,clock())});
 app.post('/api/actions/station/building',async(req)=>{const b=z.object({action:z.enum(['build','upgrade','repair','fortify']),buildingId:z.string().optional()}).parse(req.body);if(b.action==='fortify')return fortifyBase(db,worldId,clock());if(!b.buildingId)throw new Error('Thiếu mã công trình.');if(b.action==='repair')return repairBuilding(db,worldId,b.buildingId,clock());return buildOrUpgrade(db,worldId,b.buildingId,clock())});
 app.post('/api/actions/station/craft',async(req)=>{const b=z.object({recipeId:zstr}).parse(req.body);return craftItem(db,worldId,b.recipeId,clock())});
 app.post('/api/actions/station/equip',async(req)=>{const b=z.object({scavengerId:zstr,gearId:zstr,unequip:z.boolean().optional()}).parse(req.body);return b.unequip?unequipGear(db,worldId,b.scavengerId,b.gearId,clock()):equipGear(db,worldId,b.scavengerId,b.gearId,clock())});
 app.post('/api/actions/station/heal',async(req)=>{const b=z.object({scavengerId:zstr,itemId:zstr}).parse(req.body);return healScavenger(db,worldId,b.scavengerId,b.itemId,simClock())});
 app.post('/api/actions/station/rest',async(req)=>{const b=z.object({scavengerId:zstr}).parse(req.body);return restScavenger(db,worldId,b.scavengerId,simClock())});
 app.post('/api/actions/station/recruit',async(req)=>{const b=z.object({name:zstr,backgroundId:zstr}).parse(req.body);return recruitScavenger(db,worldId,b.name,b.backgroundId,simClock())});
 app.post('/api/actions/npc/:id/offer',async(req)=>{const p=z.object({id:zstr}).parse((req as any).params);const b=z.object({offerId:zstr}).parse(req.body);return tradeWithNpc(db,worldId,p.id,b.offerId,simClock())});
 app.post('/api/actions/vault/decode',async(req)=>{const b=z.object({entryId:z.string().optional(),choiceId:z.string().optional(),tapeId:z.string().optional(),loreText:z.string().optional()}).parse(req.body);if(b.entryId&&b.choiceId)return claimBlindVault(db,worldId,b.entryId,b.choiceId,simClock());if(b.tapeId&&b.loreText)return decodeStoryTape(db,worldId,b.tapeId,b.loreText,simClock());throw new Error('Cần chọn Kho bí mật hoặc Băng ghi âm hợp lệ.')});
 const admin=async(req:any,reply:any)=>{const token=process.env.ADMIN_TOKEN;if(process.env.NODE_ENV==='production'&&!token)return reply.code(401).send({message:'Thiếu ADMIN_TOKEN: khu vực quản trị đã khóa.'});if(token&&req.headers['x-admin-token']!==token)return reply.code(401).send({message:'Mã quản trị không hợp lệ.'});};
 app.addHook('preHandler',async(req,reply)=>{if(req.url.startsWith('/api/admin/'))await admin(req,reply)});
 app.post('/api/admin/time-scale',async(req)=>{const b=z.object({time_scale:z.union([z.literal(1),z.literal(2),z.literal(5),z.literal(20),z.literal(100)])}).parse(req.body);const real=clock();const current=simClock();db.transaction(()=>db.db.prepare('UPDATE worlds SET clock_anchor_real_utc_ms=?,clock_anchor_sim_utc_ms=?,last_advanced_at_utc_ms=?,time_scale=? WHERE id=?').run(real,current,current,b.time_scale,worldId));return {time_scale:b.time_scale,sim_now_utc_ms:current}});
  app.post('/api/admin/time-advance',async(req)=>{const b=z.object({hours:z.union([z.literal(1),z.literal(6),z.literal(12),z.literal(24),z.literal(36)])}).parse(req.body);const previous=simClock();const now=previous+b.hours*3600000;db.transaction(()=>db.db.prepare('UPDATE worlds SET clock_anchor_real_utc_ms=?,clock_anchor_sim_utc_ms=?,last_advanced_at_utc_ms=? WHERE id=?').run(clock(),now,now,worldId));advanceExternalWorld(db,worldId,now);const h=applyHeartbeat(db,worldId,now);for(const e of db.db.prepare("SELECT * FROM expeditions WHERE world_id=? AND phase NOT IN ('WAITING_ORDER','ARRIVED_WAIT_CLAIM','FAILED_DEAD','COMPLETED')").all(worldId) as any[]){const encounterAt=Math.max(previous,Number(e.started_at_utc_ms)+Number(e.total_duration_ms)*0.3);advanceExpedition(db,e.id,Math.min(now,encounterAt));}const timeoutRows=db.db.prepare("SELECT id,waiting_type,waiting_deadline_utc_ms FROM expeditions WHERE world_id=? AND phase='WAITING_ORDER' AND paused_at_utc_ms>? AND paused_at_utc_ms<=?").all(worldId,previous,now) as any[];for(const e of timeoutRows){const hours=e.waiting_type==='STRATEGIC'?24:12;const dispatchDeadline=previous+hours*3600000;if(dispatchDeadline<=now)db.db.prepare('UPDATE expeditions SET waiting_deadline_utc_ms=? WHERE id=?').run(Math.min(Number(e.waiting_deadline_utc_ms),dispatchDeadline),e.id);}const autonomy=runAutonomyForExpired(db,now);for(const e of db.db.prepare("SELECT * FROM expeditions WHERE world_id=? AND phase NOT IN ('WAITING_ORDER','ARRIVED_WAIT_CLAIM','FAILED_DEAD','COMPLETED')").all(worldId) as any[])advanceExpedition(db,e.id,now);return {nowUtcMs:now,heartbeat:h,autonomy,escalated:escalateDueCrises(db,worldId,now)};});
 app.post('/api/admin/resources',async(req)=>{const b=z.object({water:z.number().int().min(0).max(100).optional(),food:z.number().int().min(0).max(100).optional(),power:z.number().int().min(0).max(100).optional(),defense:z.number().int().min(0).max(40).optional()}).refine(x=>Object.keys(x).length>0).parse(req.body);const sets=Object.keys(b).map(k=>`${k}=?`).join(',');db.db.prepare(`UPDATE base_resources SET ${sets} WHERE world_id=?`).run(...Object.values(b) as (string|number)[],worldId);return applyHeartbeat(db,worldId,clock())});
 app.post('/api/admin/spawn-crisis',async(req)=>{const b=z.object({threat:z.enum(['roaming_raiders','mutant_beast','mutant_flora']).default('roaming_raiders')}).parse(req.body??{});const state=db.db.prepare('SELECT * FROM threat_states WHERE world_id=? AND threat_system=?').get(worldId,b.threat) as any;db.db.prepare('UPDATE threat_states SET pressure=39,cause_chain_key=? WHERE world_id=? AND threat_system=?').run(`admin:${clock()}`,worldId,b.threat);const {crisisId}=addThreatPressure(db,worldId,b.threat,100,clock());if(!crisisId)throw new Error('Không đủ điều kiện tạo Crisis; thử lại sau.');return {crisisId,stage:1}});
 app.post('/api/admin/trigger-encounter',async(req)=>{const b=z.object({scavengerId:zstr.optional(),zoneId:zstr.default('old_tenement')}).parse(req.body??{});const scav=b.scavengerId??(db.db.prepare("SELECT id FROM scavengers WHERE world_id=? AND status='IDLE' LIMIT 1").get(worldId) as any)?.id;if(!scav)throw new Error('Không có Scavenger rảnh.');return dispatchExpedition(db,worldId,scav,b.zoneId,clock())});
 app.get('/api/admin/ledger',async(req)=>{const q=z.object({eventType:z.string().optional(),entity:z.string().optional(),tag:z.enum(LEADERSHIP).optional(),limit:z.coerce.number().int().min(1).max(500).default(100)}).parse((req as any).query);let rows=db.db.prepare('SELECT * FROM event_ledger WHERE world_id=? ORDER BY seq DESC LIMIT ?').all(worldId,q.limit) as any[];if(q.eventType)rows=rows.filter(x=>x.event_type===q.eventType!);if(q.entity)rows=rows.filter(x=>JSON.stringify(x.facts_json).includes(q.entity!));if(q.tag)rows=rows.filter(x=>(json<string[]>(x.leadership_tags_json,[])).includes(q.tag!));const stats=Object.fromEntries(LEADERSHIP.map(t=>[t,rows.reduce((n,x)=>n+json(x.leadership_tags_json,[]).filter((v:string)=>v===t).length,0)]));return {events:rows.map(x=>({...x,facts:json(x.facts_json,{}),outcome:json(x.outcome_json,{}),leadership_tags:json(x.leadership_tags_json,[])})),leadership_tags:stats}});
 app.get('/api/admin/configs',async()=>{const dir=path.resolve('config');return Object.fromEntries(fs.readdirSync(dir).filter(x=>x.endsWith('.yaml')).map(file=>[file,fs.readFileSync(path.join(dir,file),'utf8')]))});
 app.post('/api/admin/reset',async(req)=>{z.object({confirm:z.literal('RESET')}).parse(req.body);return {worldId:resetWorld(db,worldId,clock())}});
 const staticDir=options.staticDir??path.resolve('dist/public');if(fs.existsSync(staticDir)){app.register(fastifyStatic,{root:staticDir,prefix:'/'});app.setNotFoundHandler((req,reply)=>req.url.startsWith('/api/')||req.url.startsWith('/assets/')?reply.code(404).send({message:'Không tìm thấy tài nguyên.'}):reply.sendFile('index.html'));}
 app.addHook('onClose',async()=>{if(!options.db)db.close()});return app;
}
export function resetWorld(db:GameDatabase,worldId:string,now=Date.now()){
 const seed=seedId();db.transaction(()=>{
  for(const table of ['debrief_reports','npc_offers','expeditions','corpse_beacons','gear_items','scavenger_candidates','blind_vault_entries','decoded_tapes','daily_weather','external_npcs','inventory_items','buildings','scavengers','threat_cooldowns','foreshadowing_clues','crises','threat_states']) db.db.prepare(`DELETE FROM ${table} WHERE world_id=?`).run(worldId);
  db.db.prepare('UPDATE base_resources SET water=50,food=50,power=55,defense=25,water_stasis=0,power_stasis=0,food_stasis=0,is_hibernating=0 WHERE world_id=?').run(worldId);
  db.db.prepare('UPDATE worlds SET world_seed=?,last_advanced_at_utc_ms=?,last_heartbeat_day_key=NULL,state_rev=state_rev+1 WHERE id=?').run(seed,now,worldId);
  for(const building of ['radio_station','water_purifier','hydroponic_garden','workbench','solar_grid']) db.db.prepare('INSERT INTO buildings(world_id,building_id,level) VALUES(?,?,1)').run(worldId,building);
  for(const [item,qty] of Object.entries({clean_water:2,canned_food:2,herbal_medkit:1,scrap_metal:6,cloth:4,repair_kit:1})) db.db.prepare('INSERT INTO inventory_items(world_id,item_id,quantity) VALUES(?,?,?)').run(worldId,item,qty);
  const people:any[][]=[['scav-cautious','Mai An','field_medic',['CAUTIOUS']],['scav-pragmatic','Trọng','mechanic',['PRAGMATIC']],['scav-reckless','Hải Đăng','night_guard',['RECKLESS']],['scav-loyal','Bình','courier',['LOYAL']]];
  for(const [sid,name,bg,traits] of people) db.db.prepare("INSERT INTO scavengers(id,world_id,name,background_id,traits_json,status,hp,stamina,radiation,morale,created_at_utc_ms,updated_at_utc_ms) VALUES(?,?,?,?,?,'IDLE',100,100,0,75,?,?)").run(sid,worldId,name,bg,JSON.stringify(traits),now,now);
  const gear:any[][]=[['gear-knife','WEAPON','Dao dã chiến','COMMON',100,'{"combat_power":8}'],['gear-coat','ARMOR','Áo khoác sáp','COMMON',100,'{"evasion":5}'],['gear-radio','UTILITY','Bộ đàm cầm tay','COMMON',100,'{"signal_range":1}']];
  for(const [gid,slot,name,rarity,dur,affix] of gear) db.db.prepare('INSERT INTO gear_items(id,world_id,slot,name,rarity,durability,max_durability,affixes_json) VALUES(?,?,?,?,?,?,?,?)').run(gid,worldId,slot,name,rarity,dur,dur,affix);
  db.db.prepare('UPDATE gear_items SET is_equipped_by=? WHERE id=?').run('scav-pragmatic','gear-knife');db.db.prepare('UPDATE gear_items SET is_equipped_by=? WHERE id=?').run('scav-cautious','gear-coat');
 });dailyWorldTick(db,worldId,now);new EventLedger(db).append({worldId,eventType:'WORLD_RESET',actorType:'COMMANDER',occurredAtUtcMs:now,seed,summaryShort:'World reset with new deterministic seed',facts:{},outcome:{},consequences:{}});return worldId;
}
