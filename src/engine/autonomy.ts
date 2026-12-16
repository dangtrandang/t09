import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { GameDatabase } from '../db/connection.js';
import { DeterministicRng } from './rng.js';
import { EventLedger } from './ledger.js';
import { getNegotiateCost, resolveEncounter } from './expedition.js';
import { claimBlindVault } from './world.js';
import { recordPerceptionDecision } from './perception.js';
const matrix=YAML.parse(fs.readFileSync(path.resolve(process.cwd(),'config/autonomy_matrix.yaml'),'utf8')).autonomy_matrix as any;
const combatCfg=YAML.parse(fs.readFileSync(path.resolve(process.cwd(),'config/combat_p2.yaml'),'utf8')).tactics as any;
const counterCosts=combatCfg.COUNTERMEASURE.costs as any;
const negotiateCosts=combatCfg.NEGOTIATE?.costs as any;
const validActions=['FIGHT','COUNTERMEASURE','RETREAT','NEGOTIATE'] as const;
export type AutonomyAction=typeof validActions[number]; export type FeedbackDecision='APPROVE'|'REPRIMAND'|'DISMISS';
export function scoreAutonomy(input:{trait:string;hp:number;supplies:number;threat:number;directiveBias:Record<string,number>;rng:DeterministicRng;key:string;decisionCount:number;availableActions?:readonly AutonomyAction[]}){
 const actions=input.availableActions??validActions;
 const components=validActions.filter(action=>actions.includes(action)).map(action=>{let state=0;const factors:{reason:string;weight:number}[]=[];const add=(label:string,weight:number)=>{if(weight)factors.push({reason:`${label} ${action} ${weight>0?'+':''}${weight}`,weight});};
  if(input.hp<=matrix.state_modifiers.hp_low.threshold){const w=Number(matrix.state_modifiers.hp_low[action]??0);state+=w;add('HP',w);}if(input.supplies<=matrix.state_modifiers.supplies_low.threshold){const w=Number(matrix.state_modifiers.supplies_low[action]??0);state+=w;add('SUPPLIES',w);}if(input.threat>=matrix.state_modifiers.threat_high.threshold){const w=Number(matrix.state_modifiers.threat_high[action]??0);state+=w;add('THREAT',w);}const base=Number(matrix.base_weights[input.trait]?.[action]??0),bias=Number(input.directiveBias[action]??0);if(base)factors.push({reason:`TRAIT ${input.trait} ${action} ${base>0?'+':''}${base}`,weight:base});add('DIRECTIVE',bias);return {action,base,state,bias,score:base+state+bias,factors};});
 const max=Math.max(...components.map(c=>c.score));const tied=components.filter(c=>c.score===max).map(c=>c.action);const action=tied.length===1?tied[0]:input.rng.pick(tied,'autonomy-tie',input.key,input.decisionCount);const selected=components.find(c=>c.action===action)!;const factors=selected.factors.map((x,index)=>({...x,index})).sort((a,b)=>Math.abs(b.weight)-Math.abs(a.weight)||a.index-b.index).slice(0,matrix.decision_factors_max).map(x=>x.reason);return {action,scores:components,decision_factors:factors};
}
export function setWaitingOrder(db:GameDatabase,expeditionId:string,event:unknown,waitingType:'FIELD'|'STRATEGIC',nowUtcMs:number):number{return db.transaction(()=>{const count=(db.db.prepare("SELECT COUNT(*) n FROM expeditions WHERE world_id=(SELECT world_id FROM expeditions WHERE id=?) AND phase='WAITING_ORDER'").get(expeditionId) as any)?.n??0;if(count>=2)throw new Error('WAITING_ORDER queue limit (2) reached');const e=db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(expeditionId) as any;if(!e)throw new Error(`Unknown expedition ${expeditionId}`);const hours=waitingType==='FIELD'?matrix.timeouts.field_timeout_hours:matrix.timeouts.strategic_timeout_hours;const deadline=nowUtcMs+hours*3600000;const eta=Number(e.eta_return_utc_ms)||Number(e.started_at_utc_ms)+Number(e.total_duration_ms);const remaining=Math.max(0,eta-nowUtcMs);db.db.prepare("UPDATE expeditions SET phase='WAITING_ORDER',waiting_type=?,paused_at_utc_ms=?,waiting_deadline_utc_ms=?,remaining_trip_ms=?,eta_return_utc_ms=0,pending_event_json=? WHERE id=?").run(waitingType,nowUtcMs,deadline,remaining,JSON.stringify(event),expeditionId);new EventLedger(db).append({worldId:e.world_id,eventType:'WAITING_ORDER_STARTED',actorType:'SYSTEM',occurredAtUtcMs:nowUtcMs,seed:e.seed,summaryShort:`Scavenger waiting ${waitingType.toLowerCase()} order`,facts:{expeditionId,waitingType,deadlineUtcMs:deadline,event},outcome:{phase:'WAITING_ORDER'},consequences:{}});return deadline;});}
export function runAutonomyForExpired(db:GameDatabase,nowUtcMs:number):any[]{const due=db.db.prepare("SELECT * FROM expeditions WHERE phase='WAITING_ORDER' AND waiting_deadline_utc_ms<=? ORDER BY waiting_deadline_utc_ms").all(nowUtcMs) as any[];const reports:any[]=[];
 for(const e of due){
  try{
   const scav=db.db.prepare('SELECT * FROM scavengers WHERE id=?').get(e.scavenger_id) as any;if(!scav)continue;const event=JSON.parse(e.pending_event_json??'{}');const deadline=Number(e.waiting_deadline_utc_ms);
   if(event.kind==='BLIND_VAULT'&&event.entryId){const vaultRow=db.db.prepare("SELECT * FROM blind_vault_entries WHERE id=? AND world_id=? AND status='DISCOVERED'").get(event.entryId,e.world_id) as any;if(vaultRow){const vp=JSON.parse(vaultRow.payload_json||'{}');const safeChoice=[...(vp.choices??[])].sort((a:any,b:any)=>Number(b.outcome?.hp_delta??0)-Number(a.outcome?.hp_delta??0))[0];if(safeChoice){const reportItem=db.transaction(()=>{const vaultRes=claimBlindVault(db,e.world_id,event.entryId,safeChoice.id,deadline);const waitedHours=Math.max(0,(deadline-Number(e.paused_at_utc_ms))/3600000);const report={initial_problem:'BLIND_VAULT',waited_hours:waitedHours,reason_for_choice:'Hết hạn 24h chờ lệnh — tự chọn phương án an toàn tại Kho bí mật',action_taken:safeChoice.label,outcome_and_consequences:{outcome:vaultRes,consequences:{hp:scav.hp+vaultRes.hpDelta,phase:'RETURNING'}}};const telegraph=[`AUTO VAULT ${Math.round(waitedHours)}H`,safeChoice.label.slice(0,40),'Đang quay về Trạm 09'].join('\n');const id=`debrief-${e.id}`;db.db.prepare('UPDATE scavengers SET autonomy_decision_count=autonomy_decision_count+1 WHERE id=?').run(e.scavenger_id);db.db.prepare('UPDATE expeditions SET debrief_json=?,telegraph_esp32=? WHERE id=?').run(JSON.stringify(report),telegraph,e.id);db.db.prepare("INSERT OR REPLACE INTO debrief_reports(id,world_id,expedition_id,report_json,decision_factors_json,telegraph_esp32,pending_tags_json,status,created_at_utc_ms) VALUES(?,?,?,?,?,?,?,'PENDING_REVIEW',?)").run(id,e.world_id,e.id,JSON.stringify(report),JSON.stringify(['Hết hạn 24h chờ lệnh Kho bí mật']),telegraph,JSON.stringify(['DELEGATED']),deadline);return {reportId:id,report,decision:{action:'VAULT_SAFE'},telegraph_esp32:telegraph};});reports.push(reportItem);continue;}}}
   const threat:number=(Object.values(event.threatExposure??{}) as number[]).reduce<number>((n,v)=>n+Number(v),0);
   const supplies=['clean_water','canned_food','herbal_medkit','repair_kit','battery_cell'].reduce<number>((n,id)=>n+Number((db.db.prepare('SELECT quantity FROM inventory_items WHERE world_id=? AND item_id=?').get(e.world_id,id) as any)?.quantity??0),0);
   const trait=JSON.parse(scav.traits_json??'[]')[0]??'PRAGMATIC';
   const exposure=event.threatExposure??{};
   const primary=event.threatId||Object.keys(exposure).sort((a,b)=>Number(exposure[b])-Number(exposure[a]))[0];
   const availableActions:AutonomyAction[]=['FIGHT','RETREAT'];
   const negCost=primary==='roaming_raiders'?getNegotiateCost(db,e.world_id):null;
   const basePower=Number((db.db.prepare('SELECT power FROM base_resources WHERE world_id=?').get(e.world_id) as any)?.power??0);
   const canNegotiate=primary==='roaming_raiders'&&Boolean(negCost)&&Object.entries(negCost!.items??{}).every(([id,q])=>Number((db.db.prepare('SELECT quantity FROM inventory_items WHERE world_id=? AND item_id=?').get(e.world_id,id) as any)?.quantity??0)>=Number(q))&&(Number(negCost!.power??0)<=0||basePower>=Number(negCost!.power??0));
   if(canNegotiate)availableActions.push('NEGOTIATE');
   const stagedBag:Array<{qty?:number}>=JSON.parse(e.staged_loot_json??'[]');
   if(stagedBag.reduce((s,it)=>s+Number(it?.qty??0),0)>=1)availableActions.push('COUNTERMEASURE');
   const directiveBias=JSON.parse(scav.directive_bias_json??'{}');
   let candidateActions:AutonomyAction[]=[...availableActions];
   let decision=scoreAutonomy({trait,hp:scav.hp,supplies,threat,directiveBias,rng:new DeterministicRng(e.seed),key:e.id,decisionCount:scav.autonomy_decision_count,availableActions:candidateActions});
   let resolution:any=null;
   while(candidateActions.length>0){
    try{
     resolution=db.transaction(()=>resolveEncounter(db,e.id,decision.action,deadline,true));
     break;
    }catch(resolveErr){
     candidateActions=candidateActions.filter(a=>a!==decision.action);
     if(candidateActions.length===0)throw resolveErr;
     decision=scoreAutonomy({trait,hp:scav.hp,supplies,threat,directiveBias,rng:new DeterministicRng(e.seed),key:e.id,decisionCount:scav.autonomy_decision_count,availableActions:candidateActions});
    }
   }
   const waitedHours=Math.max(0,(deadline-Number(e.paused_at_utc_ms))/3600000);
   const report={initial_problem:event.kind??'FIELD_EVENT',waited_hours:waitedHours,reason_for_choice:decision.decision_factors.join('; '),action_taken:decision.action,outcome_and_consequences:{outcome:resolution.result,consequences:{hp:resolution.hp,phase:resolution.phase}}};
   const telegraph=[`AUTO ${e.waiting_type} ${Math.round(waitedHours)}H`,`${decision.action}: ${decision.decision_factors[0]??'best available score'}`,`HP ${resolution.hp}; ${resolution.phase}`].join('\n');
   const id=`debrief-${e.id}`;const pending=['DELEGATED'];
   db.transaction(()=>{
    db.db.prepare('UPDATE scavengers SET autonomy_decision_count=autonomy_decision_count+1 WHERE id=?').run(e.scavenger_id);
    db.db.prepare('UPDATE expeditions SET debrief_json=?,telegraph_esp32=? WHERE id=?').run(JSON.stringify(report),telegraph,e.id);
    db.db.prepare('INSERT OR REPLACE INTO debrief_reports(id,world_id,expedition_id,report_json,decision_factors_json,telegraph_esp32,pending_tags_json,status,created_at_utc_ms) VALUES(?,?,?,?,?,?,?,\'PENDING_REVIEW\',?)').run(id,e.world_id,e.id,JSON.stringify(report),JSON.stringify(decision.decision_factors),telegraph,JSON.stringify(pending),deadline);
    new EventLedger(db).append({worldId:e.world_id,eventType:'SCAVENGER_AUTONOMY',actorType:'SCAVENGER',occurredAtUtcMs:deadline,seed:e.seed,summaryShort:`Autonomy ${decision.action} in ${e.zone_id}`,preconditions:{waitingType:e.waiting_type,decisionCount:scav.autonomy_decision_count},facts:{decisionFactors:decision.decision_factors,scores:decision.scores,event},outcome:{action:decision.action,report,telegraph_esp32:telegraph},consequences:report.outcome_and_consequences.consequences,leadershipTagsPending:pending as any});
   });
   reports.push({reportId:id,report,decision,telegraph_esp32:telegraph});
  }catch(err){
   console.error(`[autonomy] failed for expedition ${e.id}:`,err);
  }
 }
 return reports;}
export function reviewDebrief(db:GameDatabase,reportId:string,decision:FeedbackDecision,nowUtcMs:number):any{if(!['APPROVE','REPRIMAND','DISMISS'].includes(decision))throw new Error(`Invalid feedback ${decision}`);return db.transaction(()=>{const r=db.db.prepare("SELECT * FROM debrief_reports WHERE id=? AND status='PENDING_REVIEW'").get(reportId) as any;if(!r)throw new Error(`Pending debrief not found: ${reportId}`);const exp=db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(r.expedition_id) as any;const scav=db.db.prepare('SELECT * FROM scavengers WHERE id=?').get(exp.scavenger_id) as any;const report=JSON.parse(r.report_json);const bias=JSON.parse(scav.directive_bias_json??'{}');const tags=decision==='DISMISS'?['DELEGATED']:JSON.parse(r.pending_tags_json??'[]') as string[];const moraleDelta=decision==='APPROVE'?2:decision==='REPRIMAND'?-2:0;if(decision==='APPROVE')bias[report.action_taken]=(bias[report.action_taken]??0)+1;if(decision==='REPRIMAND')bias[report.action_taken]=(bias[report.action_taken]??0)-1;db.db.prepare('UPDATE scavengers SET morale=MIN(100,MAX(0,morale+?)),directive_bias_json=?,updated_at_utc_ms=? WHERE id=?').run(moraleDelta,JSON.stringify(bias),nowUtcMs,scav.id);db.db.prepare("UPDATE debrief_reports SET status='REVIEWED',feedback_decision=?,reviewed_at_utc_ms=? WHERE id=?").run(decision,nowUtcMs,reportId);recordPerceptionDecision(db,r.world_id,'AUTONOMY_FEEDBACK',{subjectName:scav.name,action:decision},nowUtcMs);new EventLedger(db).append({worldId:r.world_id,eventType:'DEBRIEF_REVIEWED',actorType:'COMMANDER',occurredAtUtcMs:nowUtcMs,seed:exp.seed,summaryShort:`Debrief ${decision.toLowerCase()}`,facts:{reportId,decision,action:report.action_taken},outcome:{moraleDelta,directiveBias:bias},consequences:{},leadershipTags:tags as any});return {reportId,decision,moraleDelta,directiveBias:bias,leadershipTags:tags};});}
