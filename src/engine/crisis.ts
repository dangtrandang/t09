import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { GameDatabase } from '../db/connection.js';
import { EventLedger } from './ledger.js';
import { DeterministicRng } from './rng.js';
import { resolveBaseDefenseCombat, type BaseCombatOutcome, type EligibleDefender } from './combatResolver.js';
import { getResidentRoleBonuses } from './residents.js';
import { adjustUnrest } from './unrest.js';
import { recordPerceptionDecision } from './perception.js';
import { getInventoryQty, getResourceSnapshot, makeItemDelta, makeResourceDelta, recordSupplyLedger, type SupplyEntryDelta } from './supplyLedger.js';

const config=YAML.parse(fs.readFileSync(path.resolve(process.cwd(),'config/threats_p2.yaml'),'utf8')) as any;
const combatConfig=YAML.parse(fs.readFileSync(path.resolve(process.cwd(),'config/combat_p2.yaml'),'utf8')) as any;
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
export function mitigateThreat(database:GameDatabase,worldId:string,system:string,nowUtcMs:number){
 if(!config.systems[system]) throw new Error(`Unknown threat system ${system}`);
 const ledger=new EventLedger(database);
 return database.transaction(()=>{
  const state=threatState(database,worldId,system);
  if(['CRISIS_ACTIVE','COOLDOWN_48H'].includes(state.state)) throw new Error('Mối đe dọa đang ở trạng thái khủng hoảng hoặc hồi chiêu, không thể phòng ngừa sớm.');
  if(Number(state.pressure)<Number(config.rules.foreshadow_1_threshold)) throw new Error('Chưa có dấu hiệu cảnh báo đủ ngưỡng để triển khai phòng ngừa sớm.');
  const sysCfg=config.systems[system];
  const mitCost=sysCfg.mitigate_cost??{};
  const spent:SupplyEntryDelta[]=[];
  if(mitCost.items){
   for(const [item,qty] of Object.entries(mitCost.items as Record<string,number>)){
    const q=Number(qty);if(q<=0)continue;
    const before=getInventoryQty(database,worldId,item);
    const r=database.db.prepare('UPDATE inventory_items SET quantity=quantity-? WHERE world_id=? AND item_id=? AND quantity>=?').run(q,worldId,item,q);
    if(!r.changes) throw new Error(`Insufficient item ${item}`);
    spent.push(makeItemDelta(item,-q,before,before-q));
   }
  }
  if(Number(mitCost.power??0)>0){
   const pCost=Number(mitCost.power);
   const before=getResourceSnapshot(database,worldId).power;
   const r=database.db.prepare('UPDATE base_resources SET power=power-? WHERE world_id=? AND power>=?').run(pCost,worldId,pCost);
   if(!r.changes) throw new Error('Insufficient power');
   spent.push(makeResourceDelta('power',-pCost,before,before-pCost));
  }
  const pressureBefore=Number(state.pressure);
  const pressureAfter=Math.max(0,pressureBefore-Number(sysCfg.mitigate_pressure_reduction??30));
  const maxPct=Number(config.rules.max_prepared_mitigation_pct??60);
  const pctBefore=Number(state.prepared_mitigation_pct??0);
  const pctAfter=Math.min(maxPct,pctBefore+Number(sysCfg.mitigate_pct_gain??20));
  const nextState=pressureAfter<=0?'DORMANT':pressureAfter>=config.rules.foreshadow_2_threshold?'FORESHADOW_2':pressureAfter>=config.rules.foreshadow_1_threshold?'FORESHADOW_1':'BUILDING_PRESSURE';
  database.db.prepare('UPDATE threat_states SET pressure=?,state=?,prepared_mitigation_pct=?,updated_at_utc_ms=? WHERE world_id=? AND threat_system=?').run(pressureAfter,nextState,pctAfter,nowUtcMs,worldId,system);
  if(state.cause_chain_key){
   database.db.prepare('UPDATE foreshadowing_clues SET mitigated=1 WHERE world_id=? AND threat_system=? AND cause_chain_key=?').run(worldId,system,state.cause_chain_key);
  }
  if(spent.length>0){
   recordSupplyLedger(database,{worldId,simTimestamp:nowUtcMs,sourceType:'STATION',sourceId:`mitigate:${system}:${nowUtcMs}`,sourceTitle:`Phòng ngừa sớm · ${sysCfg.name}`,spent});
  }
  const seed=String((database.db.prepare('SELECT world_seed FROM worlds WHERE id=?').get(worldId) as any)?.world_seed??'seed');
  ledger.append({worldId,eventType:'THREAT_MITIGATED',actorType:'COMMANDER',occurredAtUtcMs:nowUtcMs,seed,summaryShort:`Phòng ngừa sớm ${sysCfg.name}: áp lực ${pressureBefore}→${pressureAfter}, giảm sát thương ${pctAfter}%`,preconditions:{pressureBefore,state:state.state},facts:{threatSystem:system,cost:mitCost,pressureBefore,pressureAfter,preparedMitigationPct:pctAfter},outcome:{pressure:pressureAfter,prepared_mitigation_pct:pctAfter,state:nextState},consequences:{},leadershipTags:['CAUTIOUS']});
  return {threatSystem:system,pressureBefore,pressure:pressureAfter,prepared_mitigation_pct:pctAfter,state:nextState,spent};
 });
}
export function getBaseDefensePreview(database:GameDatabase,worldId:string){
 const res=database.db.prepare('SELECT defense,defense_max FROM base_resources WHERE world_id=?').get(worldId) as any;
 const minHp=Number(combatConfig.defender_min_eligible_hp??31);
 const idleScavs=database.db.prepare("SELECT id,name,hp,max_hp,base_combat_power FROM scavengers WHERE world_id=? AND status='IDLE' AND hp>=?").all(worldId,minHp) as any[];
 const defenders:EligibleDefender[]=idleScavs.map(s=>{
  const gears=database.db.prepare('SELECT id,durability,max_durability,affixes_json FROM gear_items WHERE world_id=? AND is_equipped_by=? AND durability>0').all(worldId,s.id) as any[];
  const gearCombatPower=gears.reduce((sum,g)=>{try{const val=Number(JSON.parse(g.affixes_json||'{}').combat_power??0);const ratio=Number(g.durability??0)/Math.max(1,Number(g.max_durability??1));return sum+(ratio<0.25?Math.round(val*0.75):val);}catch{return sum;}},0);
  return {id:s.id,name:s.name,hp:Number(s.hp),maxHp:Number(s.max_hp??100),baseCombatPower:Number(s.base_combat_power??20),gearCombatPower,equippedGearIds:gears.map(g=>g.id)};
 });
 const bonuses=getResidentRoleBonuses(database,worldId);
 const activeForceBase=defenders.reduce((n,d)=>n+d.baseCombatPower+d.gearCombatPower,0)+bonuses.assignedGuardCount*14;
 return {baseDefense:Number(res?.defense??0),defenseMax:Number(res?.defense_max??55),defenders,eligibleScavengerCount:defenders.length,assignedGuardCount:bonuses.assignedGuardCount,medicalResidentCount:bonuses.roleCounts.MEDICAL,activeForceBase};
}
export function resolveCrisis(database:GameDatabase,worldId:string,crisisId:string,optionId:string,nowUtcMs:number):unknown {
 const ledger=new EventLedger(database);
 return database.transaction(()=>{
  const c=database.db.prepare("SELECT * FROM crises WHERE id=? AND world_id=? AND status='CRISIS_PENDING'").get(crisisId,worldId) as any;
  if(!c) throw new Error(`Pending crisis not found: ${crisisId}`);
  const opts=JSON.parse(c.stage_options_json); const current=opts[c.stage];
  const option=current.options.find((o:any)=>o.id===optionId);
  if(!option||option.locked) throw new Error(`Option ${optionId} is not available in crisis stage ${c.stage}`);
  const actionId=String(option.action??option.id).replace(/_STAGE2$/,''); const tags=(leadership[`commander_${actionId.toLowerCase()}`]??[]) as string[];const crowTrust=Number((database.db.prepare('SELECT trust_score FROM external_npcs WHERE world_id=? AND npc_id=\'red_crow\'').get(worldId) as any)?.trust_score??0);const costMultiplier=actionId==='NEGOTIATE'?(crowTrust>=25?0.6:crowTrust<=-25?1.5:1):1;const adjusted=(value:number)=>costMultiplier===1?value:Math.max(1,Math.round(value*costMultiplier));
  const crisisSpent:SupplyEntryDelta[]=[];
  const crisisGained:SupplyEntryDelta[]=[];
  for(const [key,value] of Object.entries(option.cost??{})){
   if(key==='items'){for(const [item,qty] of Object.entries(value as Record<string,number>)){const q=Number(qty);if(q<=0)continue;const before=getInventoryQty(database,worldId,item);const r=database.db.prepare('UPDATE inventory_items SET quantity=quantity-? WHERE world_id=? AND item_id=? AND quantity>=?').run(q,worldId,item,q);if(!r.changes)throw new Error(`Insufficient item ${item}`);crisisSpent.push(makeItemDelta(item,-q,before,before-q));}}
   else {const rawAmt=Number(value);if(rawAmt<=0)continue;const col=({water:'water',food:'food',power:'power',defense:'defense'} as Record<string,'water'|'food'|'power'|'defense'>)[key]; if(col){const amt=adjusted(rawAmt);const beforeVal=getResourceSnapshot(database,worldId)[col];const r=database.db.prepare(`UPDATE base_resources SET ${col}=${col}-? WHERE world_id=? AND ${col}>=?`).run(amt,worldId,amt);if(!r.changes)throw new Error(`Insufficient resource ${key}`);crisisSpent.push(makeResourceDelta(col,-amt,beforeVal,beforeVal-amt));} else {const amt=adjusted(rawAmt);const before=getInventoryQty(database,worldId,key);const r=database.db.prepare('UPDATE inventory_items SET quantity=quantity-? WHERE world_id=? AND item_id=? AND quantity>=?').run(amt,worldId,key,amt);if(!r.changes)throw new Error(`Insufficient item ${key}`);crisisSpent.push(makeItemDelta(key,-amt,before,before-amt));}}
  }
  // 2-Layer Base Defense Combat Resolver (Layer 1 Perimeter Defense -> Layer 2 IDLE Scavengers + assignedGuardCount)
  const threatRow=threatState(database,worldId,c.threat_system);
  const defPreview=getBaseDefensePreview(database,worldId);
  const resSnap=getResourceSnapshot(database,worldId);
  const buildings=(database.db.prepare('SELECT building_id,level,condition FROM buildings WHERE world_id=?').all(worldId) as any[]).map(b=>({buildingId:String(b.building_id),level:Number(b.level),condition:b.condition as 'INTACT'|'DAMAGED'|'CONTAMINATED'}));
  const combat:BaseCombatOutcome=resolveBaseDefenseCombat({
   seed:`${(database.db.prepare('SELECT world_seed FROM worlds WHERE id=?').get(worldId) as any)?.world_seed??'seed'}:${crisisId}:${actionId}`,
   crisisId,
   threatSystem:c.threat_system,
   severity:Number(c.severity??1),
   stage:(Number(c.stage)===2?2:1),
   tactic:actionId,
   baseDefense:resSnap.defense,
   preparedMitigationPct:Number(threatRow.prepared_mitigation_pct??0),
   defenders:defPreview.defenders,
   assignedGuardCount:defPreview.assignedGuardCount,
   medicalResidentCount:defPreview.medicalResidentCount,
   buildings,
   resources:{water:resSnap.water,food:resSnap.food,power:resSnap.power},
  });

  if(combat.layer1.defenseLoss>0){
   const beforeDef=getResourceSnapshot(database,worldId).defense;
   const nextDef=Math.max(0,beforeDef-combat.layer1.defenseLoss);
   database.db.prepare('UPDATE base_resources SET defense=? WHERE world_id=?').run(nextDef,worldId);
   crisisSpent.push(makeResourceDelta('defense',nextDef-beforeDef,beforeDef,nextDef));
  }
  for(const [rk,loss] of Object.entries(combat.resourceLosses) as Array<['water'|'food'|'power',number]>){
   if(!loss||loss<=0)continue;
   const beforeVal=getResourceSnapshot(database,worldId)[rk];
   const nextVal=Math.max(0,beforeVal-loss);
   if(nextVal<beforeVal){
    database.db.prepare(`UPDATE base_resources SET ${rk}=? WHERE world_id=?`).run(nextVal,worldId);
    crisisSpent.push(makeResourceDelta(rk,nextVal-beforeVal,beforeVal,nextVal));
   }
  }
  if(combat.damagedBuilding){
   database.db.prepare('UPDATE buildings SET condition=? WHERE world_id=? AND building_id=?').run(combat.damagedBuilding.newCondition,worldId,combat.damagedBuilding.buildingId);
  }
  for(const impact of combat.defenderImpacts){
   if(impact.hpDelta!==0){
    database.db.prepare('UPDATE scavengers SET hp=?,updated_at_utc_ms=? WHERE id=?').run(impact.hpAfter,nowUtcMs,impact.scavengerId);
   }
   if(impact.gearWear>0){
    const eqGears=database.db.prepare('SELECT id,affixes_json FROM gear_items WHERE world_id=? AND is_equipped_by=? AND durability>0').all(worldId,impact.scavengerId) as any[];
    const durSave=eqGears.reduce((n,g)=>{try{return n+Number(JSON.parse(g.affixes_json||'{}').durability_save??0);}catch{return n;}},0);
    const actualWear=Math.max(1,Math.round(impact.gearWear*(1-Math.min(75,durSave)/100)));
    database.db.prepare('UPDATE gear_items SET durability=MAX(0,durability-?) WHERE world_id=? AND is_equipped_by=? AND durability>0').run(actualWear,worldId,impact.scavengerId);
   }
  }
  let injuredResidentName:string|null=null;
  if(combat.injureGuardResident){
   const guard=database.db.prepare("SELECT id,name FROM residents WHERE world_id=? AND status='ACTIVE' AND job_role='GUARD' ORDER BY id ASC LIMIT 1").get(worldId) as any;
   if(guard){
    database.db.prepare("UPDATE residents SET status='INJURED',job_role='RESTING',updated_at_utc_ms=? WHERE id=?").run(nowUtcMs,guard.id);
    injuredResidentName=String(guard.name);
   }
  }
  for(const [itemId,qty] of Object.entries(combat.bonusItems)){
   if(qty<=0)continue;
   const before=getInventoryQty(database,worldId,itemId);
   database.db.prepare('INSERT INTO inventory_items(world_id,item_id,quantity) VALUES(?,?,?) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=quantity+excluded.quantity').run(worldId,itemId,qty);
   crisisGained.push(makeItemDelta(itemId,qty,before,before+qty));
  }

  const threatTitle=config.systems?.[c.threat_system]?.crisis_title||config.systems?.[c.threat_system]?.name||c.threat_system;
  if(crisisSpent.length>0||crisisGained.length>0)recordSupplyLedger(database,{worldId,simTimestamp:nowUtcMs,sourceType:'STATION',sourceId:crisisId,sourceTitle:`Thủ Trạm · ${threatTitle}`,spent:crisisSpent,gained:crisisGained});
  const outcomePayload={optionId,stage:c.stage,combat,injuredResidentName};
  database.db.prepare("UPDATE crises SET status='RESOLVED',resolved_at_utc_ms=?,outcome_json=? WHERE id=?").run(nowUtcMs,JSON.stringify(outcomePayload),crisisId);
  database.db.prepare('INSERT INTO threat_cooldowns(world_id,threat_system,cooldown_until_utc_ms) VALUES(?,?,?) ON CONFLICT(world_id,threat_system) DO UPDATE SET cooldown_until_utc_ms=excluded.cooldown_until_utc_ms').run(worldId,c.threat_system,nowUtcMs+config.rules.cooldown_hours*hours);
  database.db.prepare("UPDATE threat_states SET state='COOLDOWN_48H',pressure=0,prepared_mitigation_pct=0,cause_chain_key=NULL,updated_at_utc_ms=? WHERE world_id=? AND threat_system=?").run(nowUtcMs,worldId,c.threat_system);
  // Promote any QUEUED_FROZEN threat now that a crisis slot freed up
  const frozen=database.db.prepare("SELECT threat_system,pressure FROM threat_states WHERE world_id=? AND state='QUEUED_FROZEN' ORDER BY updated_at_utc_ms ASC LIMIT 1").get(worldId) as any;
  if(frozen){
   database.db.prepare("UPDATE threat_states SET state='FORESHADOW_2',updated_at_utc_ms=? WHERE world_id=? AND threat_system=?").run(nowUtcMs,worldId,frozen.threat_system);
  }
  const telegraph=`THỦ TRẠM 09 · ${String(config.systems?.[c.threat_system]?.name||c.threat_system).toUpperCase()}\n${combat.summaryShort.slice(0,55)}\nVòng ngoài -${combat.layer1.defenseLoss} PT | Đội thủ an toàn`;
  if(combat.outcomeTier==='BREACHED_CONTAINED') adjustUnrest(database,worldId,8,`Phòng tuyến bị chọc thủng trong đợt ${threatTitle}.`,nowUtcMs);
  else if(combat.outcomeTier==='DECISIVE_HOLD') adjustUnrest(database,worldId,-4,`Giữ vững phòng tuyến trước ${threatTitle}.`,nowUtcMs);
  recordPerceptionDecision(database,worldId,'CRISIS_RESOLVED',{subjectName:threatTitle,outcomeTier:combat.outcomeTier,leadershipTags:tags as any},nowUtcMs);
  ledger.append({worldId,eventType:'CRISIS_RESOLVED',actorType:'COMMANDER',occurredAtUtcMs:nowUtcMs,seed:crisisId,summaryShort:`Resolved ${c.threat_system} crisis: ${optionId} (${combat.outcomeTier})`.slice(0,140),preconditions:{stage:c.stage,optionId,preparedMitigationPct:threatRow.prepared_mitigation_pct??0},facts:{crisisId,threatSystem:c.threat_system,cost:option.cost,layer1:combat.layer1,layer2:combat.layer2},outcome:{status:'RESOLVED',optionId,stage:c.stage,outcomeTier:combat.outcomeTier,damagedBuilding:combat.damagedBuilding,injuredResidentName,telegraph_esp32:telegraph},consequences:{cooldownHours:config.rules.cooldown_hours,resourceLosses:combat.resourceLosses,bonusItems:combat.bonusItems},leadershipTags:tags as any});
  return {crisisId,stage:c.stage,optionId,status:'RESOLVED',leadershipTags:tags,combat,injuredResidentName};
 });
}


