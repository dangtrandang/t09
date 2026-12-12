import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { GameDatabase } from '../db/connection.js';
import { EventLedger } from './ledger.js';
import { DeterministicRng } from './rng.js';
import { getInventoryQty, getResourceSnapshot, makeItemDelta, makeResourceDelta, recordSupplyLedger, type SupplyEntryDelta } from './supplyLedger.js';

const config=YAML.parse(fs.readFileSync(path.resolve(process.cwd(),'config/threats_p2.yaml'),'utf8')) as any;
const leadership=YAML.parse(fs.readFileSync(path.resolve(process.cwd(),'config/leadership_tags.yaml'),'utf8')).leadership_tags.mapping as Record<string,unknown>;
const hours=3_600_000;
function idFor(seed:string,key:string):string{return new DeterministicRng(seed).uint32('crisis',key,0).toString(16).padStart(8,'0')+'-'+key.replace(/[^a-z0-9]/gi,'').slice(0,20);}
function threatState(db:GameDatabase,worldId:string,system:string):any {
 if(!config.systems[system]) throw new Error(`Unknown threat system ${system}`);
 db.db.prepare('INSERT OR IGNORE INTO threat_states(world_id,threat_system) VALUES(?,?)').run(worldId,system);
 return db.db.prepare('SELECT * FROM threat_states WHERE world_id=? AND threat_system=?').get(worldId,system);
}
export function escalateDueCrises(database:GameDatabase,worldId:string,nowUtcMs:number):number {
 const ledger=new EventLedger(database);
 return database.transaction(()=>{
  let count=0;
  const due=database.db.prepare("SELECT * FROM crises WHERE world_id=? AND status='CRISIS_PENDING' AND stage=1 AND soft_deadline_utc_ms<=? ORDER BY created_at_utc_ms").all(worldId,nowUtcMs) as any[];
  for(const c of due){ database.db.prepare('UPDATE crises SET stage=2,escalated_at_utc_ms=? WHERE id=?').run(nowUtcMs,c.id);
   const telegraph=`CRISIS ESCALATED: ${c.threat_system}\nStage 2 options active\nNo automatic defeat; Commander action required`;
   ledger.append({worldId,eventType:'CRISIS_STAGE_ESCALATED',actorType:'SYSTEM',occurredAtUtcMs:nowUtcMs,seed:c.id,summaryShort:`${c.threat_system} crisis escalated to Stage 2`,facts:{crisisId:c.id,from:1,to:2,deadlineUtcMs:c.soft_deadline_utc_ms},outcome:{stage:2,telegraph_esp32:telegraph},consequences:{lockedStage:1,autoResolveLoss:false}}); count++;
  }
  return count;
 });
}
export function addThreatPressure(database:GameDatabase,worldId:string,system:string,amount:number,nowUtcMs:number):{pressure:number;crisisId?:string;queued:boolean} {
 if(!Number.isFinite(amount)||amount<0) throw new RangeError('Threat pressure amount must be nonnegative');
 const ledger=new EventLedger(database); const seed=(database.db.prepare('SELECT world_seed FROM worlds WHERE id=?').get(worldId) as any)?.world_seed; if(!seed) throw new Error(`Unknown world ${worldId}`);
 return database.transaction(()=>{
  const state=threatState(database,worldId,system); const pressure=Math.min(config.rules.max_pressure,state.pressure+amount); const systemConfig=config.systems[system];
  database.db.prepare('UPDATE threat_states SET pressure=?,state=?,cause_chain_key=?,updated_at_utc_ms=? WHERE world_id=? AND threat_system=?').run(pressure,pressure>=config.rules.foreshadow_2_threshold?'FORESHADOW_2':pressure>=config.rules.foreshadow_1_threshold?'FORESHADOW_1':'BUILDING_PRESSURE',state.cause_chain_key??`${system}:${nowUtcMs}`,nowUtcMs,worldId,system);
  const chain=state.cause_chain_key??`${system}:${nowUtcMs}`;
  const clues=[{stage:1,threshold:config.rules.foreshadow_1_threshold,data:systemConfig.foreshadow_1},{stage:2,threshold:config.rules.foreshadow_2_threshold,data:systemConfig.foreshadow_2}];
  for(const clue of clues){if(state.pressure<clue.threshold&&pressure>=clue.threshold){const clueId=idFor(seed,`${chain}:${clue.stage}`); const ledgerSeq=ledger.append({worldId,eventType:'FORESHADOWING_CLUE',actorType:'SYSTEM',occurredAtUtcMs:nowUtcMs,seed:clueId,summaryShort:clue.data.title,facts:{threatSystem:system,stage:clue.stage,causeChainKey:chain,title:clue.data.title,detail:clue.data.detail},outcome:{pressure},consequences:{}}); database.db.prepare('INSERT OR IGNORE INTO foreshadowing_clues(id,world_id,threat_system,cause_chain_key,stage,title,detail,ledger_seq,occurred_at_utc_ms) VALUES(?,?,?,?,?,?,?,?,?)').run(clueId,worldId,system,chain,clue.stage,clue.data.title,clue.data.detail,ledgerSeq,nowUtcMs);}}
  const count=(database.db.prepare("SELECT COUNT(*) AS n FROM crises WHERE world_id=? AND status='CRISIS_PENDING'").get(worldId) as any).n;
  const cooldown=database.db.prepare('SELECT cooldown_until_utc_ms FROM threat_cooldowns WHERE world_id=? AND threat_system=?').get(worldId,system) as any;
  if(pressure<config.rules.crisis_threshold||cooldown?.cooldown_until_utc_ms>nowUtcMs) return {pressure,queued:false};
  if(count>=config.rules.max_pending_crises){database.db.prepare("UPDATE threat_states SET state='QUEUED_FROZEN' WHERE world_id=? AND threat_system=?").run(worldId,system);return {pressure,queued:true};}
  const clueCount=(database.db.prepare('SELECT COUNT(DISTINCT stage) AS n FROM foreshadowing_clues WHERE world_id=? AND threat_system=? AND cause_chain_key=?').get(worldId,system,chain) as any).n;
  if(clueCount<2) return {pressure,queued:false};
  const deadline=systemConfig.soft_deadline_hours; const crisisId=idFor(seed,`${system}:${nowUtcMs}`);
  const options={1:systemConfig.stages[1],2:{...systemConfig.stages[2],options:systemConfig.stages[2].options.map((o:any)=>({...o,id:`${o.id}_STAGE2`,action:o.id}))}};
  database.db.prepare("INSERT INTO crises(id,world_id,threat_system,cause_chain_key,severity,status,stage,soft_deadline_hours,soft_deadline_utc_ms,stage_options_json,created_at_utc_ms) VALUES(?,?,?,?,?,'CRISIS_PENDING',1,?,?,?,?)").run(crisisId,worldId,system,chain,Math.max(1,Math.min(3,Math.ceil(pressure/50))),deadline,nowUtcMs+deadline*hours,JSON.stringify(options),nowUtcMs);
  database.db.prepare('UPDATE threat_states SET state=?,cause_chain_key=? WHERE world_id=? AND threat_system=?').run(count+1>=config.rules.max_pending_crises?'CRISIS_ACTIVE':'CRISIS_ACTIVE',chain,worldId,system);
  ledger.append({worldId,eventType:'CRISIS_CREATED',actorType:'SYSTEM',occurredAtUtcMs:nowUtcMs,seed:crisisId,summaryShort:systemConfig.crisis_title,facts:{crisisId,threatSystem:system,pressure,causeChainKey:chain,softDeadlineUtcMs:nowUtcMs+deadline*hours,stage:1},outcome:{stage:1,options:options[1]},consequences:{autoResolveLoss:false}});
  return {pressure,crisisId,queued:false};
 });
}
export function reduceThreatPressure(database:GameDatabase,worldId:string,system:string,amount:number,nowUtcMs:number):number {
 if(!Number.isFinite(amount)||amount<=0) return 0;
 return database.transaction(()=>{
  const state=threatState(database,worldId,system);
  const next=Math.max(0,Number(state.pressure)-Math.round(amount));
  const lockedState=['CRISIS_ACTIVE','COOLDOWN_48H','QUEUED_FROZEN'].includes(state.state);
  const nextState=lockedState?state.state:next<=0?'DORMANT':next>=config.rules.foreshadow_2_threshold?'FORESHADOW_2':next>=config.rules.foreshadow_1_threshold?'FORESHADOW_1':'BUILDING_PRESSURE';
  database.db.prepare('UPDATE threat_states SET pressure=?,state=?,updated_at_utc_ms=? WHERE world_id=? AND threat_system=?').run(next,nextState,nowUtcMs,worldId,system);
  return next;
 });
}
export function resolveCrisis(database:GameDatabase,worldId:string,crisisId:string,optionId:string,nowUtcMs:number):unknown {
 const ledger=new EventLedger(database);
 return database.transaction(()=>{
  const c=database.db.prepare("SELECT * FROM crises WHERE id=? AND world_id=? AND status='CRISIS_PENDING'").get(crisisId,worldId) as any;
  if(!c) throw new Error(`Pending crisis not found: ${crisisId}`);
  const opts=JSON.parse(c.stage_options_json); const current=opts[c.stage];
  const option=current.options.find((o:any)=>o.id===optionId);
  if(!option||option.locked) throw new Error(`Option ${optionId} is not available in crisis stage ${c.stage}`);
  const actionId=option.action??option.id; const tags=(leadership[`commander_${String(actionId).toLowerCase()}`]??[]) as string[];const crowTrust=Number((database.db.prepare('SELECT trust_score FROM external_npcs WHERE world_id=? AND npc_id=\'red_crow\'').get(worldId) as any)?.trust_score??0);const costMultiplier=actionId==='NEGOTIATE'?(crowTrust>=25?0.6:crowTrust<=-25?1.5:1):1;const adjusted=(value:number)=>costMultiplier===1?value:Math.max(1,Math.round(value*costMultiplier));
  const crisisSpent:SupplyEntryDelta[]=[];
  for(const [key,value] of Object.entries(option.cost??{})){
   if(key==='items'){for(const [item,qty] of Object.entries(value as Record<string,number>)){const before=getInventoryQty(database,worldId,item);const r=database.db.prepare('UPDATE inventory_items SET quantity=quantity-? WHERE world_id=? AND item_id=? AND quantity>=?').run(qty,worldId,item,qty);if(!r.changes)throw new Error(`Insufficient item ${item}`);crisisSpent.push(makeItemDelta(item,-Number(qty),before,before-Number(qty)));}}
   else {const col=({water:'water',food:'food',power:'power',defense:'defense'} as Record<string,'water'|'food'|'power'|'defense'>)[key]; if(col){const amt=adjusted(Number(value));const beforeVal=getResourceSnapshot(database,worldId)[col];const r=database.db.prepare(`UPDATE base_resources SET ${col}=${col}-? WHERE world_id=? AND ${col}>=?`).run(amt,worldId,amt);if(!r.changes)throw new Error(`Insufficient resource ${key}`);crisisSpent.push(makeResourceDelta(col,-amt,beforeVal,beforeVal-amt));} else {const amt=adjusted(Number(value));const before=getInventoryQty(database,worldId,key);const r=database.db.prepare('UPDATE inventory_items SET quantity=quantity-? WHERE world_id=? AND item_id=? AND quantity>=?').run(amt,worldId,key,amt);if(!r.changes)throw new Error(`Insufficient item ${key}`);crisisSpent.push(makeItemDelta(key,-amt,before,before-amt));}}
  }
  const threatTitle=config.systems?.[c.threat_system]?.crisis_title||config.systems?.[c.threat_system]?.name||c.threat_system;
  if(crisisSpent.length>0)recordSupplyLedger(database,{worldId,simTimestamp:nowUtcMs,sourceType:'STATION',sourceId:crisisId,sourceTitle:`Xử lý khủng hoảng · ${threatTitle}`,spent:crisisSpent});
  database.db.prepare("UPDATE crises SET status='RESOLVED',resolved_at_utc_ms=?,outcome_json=? WHERE id=?").run(nowUtcMs,JSON.stringify({optionId,stage:c.stage}),crisisId);
  database.db.prepare('INSERT INTO threat_cooldowns(world_id,threat_system,cooldown_until_utc_ms) VALUES(?,?,?) ON CONFLICT(world_id,threat_system) DO UPDATE SET cooldown_until_utc_ms=excluded.cooldown_until_utc_ms').run(worldId,c.threat_system,nowUtcMs+config.rules.cooldown_hours*hours);
  database.db.prepare("UPDATE threat_states SET state='COOLDOWN_48H',pressure=0,cause_chain_key=NULL,updated_at_utc_ms=? WHERE world_id=? AND threat_system=?").run(nowUtcMs,worldId,c.threat_system);
  ledger.append({worldId,eventType:'CRISIS_RESOLVED',actorType:'COMMANDER',occurredAtUtcMs:nowUtcMs,seed:crisisId,summaryShort:`Resolved ${c.threat_system} crisis: ${optionId}`,preconditions:{stage:c.stage,optionId},facts:{crisisId,threatSystem:c.threat_system,cost:option.cost},outcome:{status:'RESOLVED',optionId,stage:c.stage},consequences:{cooldownHours:config.rules.cooldown_hours},leadershipTags:tags as any});
  return {crisisId,stage:c.stage,optionId,status:'RESOLVED',leadershipTags:tags};
 });
}


