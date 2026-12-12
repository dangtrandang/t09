import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { GameDatabase } from '../db/connection.js';
import { EventLedger } from './ledger.js';
import { getActionLocks, recomputeStasis } from './heartbeat.js';
import { DeterministicRng } from './rng.js';
const buildings=YAML.parse(fs.readFileSync(path.resolve(process.cwd(),'config/buildings.yaml'),'utf8')) as any;
const resourcesCfg=YAML.parse(fs.readFileSync(path.resolve(process.cwd(),'config/resources.yaml'),'utf8')) as any;
const recipes=YAML.parse(fs.readFileSync(path.resolve(process.cwd(),'config/recipes.yaml'),'utf8')).recipes as any;
const itemConfig=YAML.parse(fs.readFileSync(path.resolve(process.cwd(),'config/items.yaml'),'utf8')).items as any;
const bgConfig=YAML.parse(fs.readFileSync(path.resolve(process.cwd(),'config/backgrounds.yaml'),'utf8')).backgrounds as any;
const POOL_CYCLE_MS=12*3_600_000;
const SURNAME=['Nguyễn','Trần','Lê','Phạm','Hoàng','Vũ','Đặng','Bùi','Đỗ','Hồ','Ngô','Dương','Lý','Võ','Đinh'];
const GIVEN=['An','Bảo','Chi','Duy','Hạnh','Hải','Hòa','Huy','Khang','Khánh','Lan','Linh','Mai','Minh','Nam','Ngọc','Phúc','Quân','Quỳnh','Sơn','Tâm','Thảo','Thư','Tùng','Uyên','Vân','Việt','Vy','Yến'];
const INTRO=['Đã đi qua nhiều mùa thiếu nước nhưng vẫn giữ bình tĩnh.','Mang theo bộ đồ nghề cũ và lời hứa sẽ không bỏ ai lại phía sau.','Từng sống bằng những chuyến hàng liều lĩnh giữa vùng hoang.','Nói ít, quan sát kỹ và luôn để dành một lối rút.','Tìm đến Trạm 09 sau khi nhóm cũ tan tác.'];
function candidateCost(backgroundId:string,index:number){const byBackground:Record<string,Record<string,number>>={electrician:{battery_cell:1},field_medic:{herbal_medkit:1},courier:{canned_food:1},mechanic:{scrap_metal:2},night_guard:{cloth:2}};return {water:1+(index%2),food:1+(index%2),items:byBackground[backgroundId]??{cloth:1}};}
export function getBuildingUpgradePreview(buildingId:string,level:number,condition='INTACT'){
 const def=buildings.buildings[buildingId];const nextLevel=level<4?level+1:null;const current=def?.levels?.[level]??{};const next=nextLevel?def?.levels?.[nextLevel]??{}:null;
 const effects=next?Object.fromEntries(Object.entries(next).filter(([key])=>key!=='upgrade_cost'&&key!=='upgrade_duration_minutes').map(([key,value]:any)=>[key,{from:Number(current[key]??0),to:Number(value),delta:Number(value)-Number(current[key]??0)}])):{};
 return {next_level:nextLevel,upgrade_cost:next?.upgrade_cost??null,upgrade_duration_minutes:next?.upgrade_duration_minutes??null,next_effects:effects,repair_cost:condition!=='INTACT'?buildings.condition_rules.repair_costs[condition]?.[level]??null:null};
}
export const FORTIFY_COST={items:{scrap_metal:3},power:4,defense_gain:8};
export function syncDefenseMax(db:GameDatabase,worldId:string):number{
 const baseMax=Number(resourcesCfg?.caps?.base_defense_max??40);
 const solar=db.db.prepare("SELECT level FROM buildings WHERE world_id=? AND building_id='solar_grid'").get(worldId) as any;
 const level=Math.max(1,Math.min(4,Number(solar?.level??1)));
 const bonus=Number(buildings.buildings?.solar_grid?.levels?.[level]?.defense_max_bonus??15);
 const nextMax=baseMax+bonus;
 db.db.prepare('UPDATE base_resources SET defense_max=? WHERE world_id=?').run(nextMax,worldId);
 return nextMax;
}
export function getScavengerPassiveRecoveryInfo(scav:any,resources:any){
 const isIdleLiving=scav.status==='IDLE'&&Number(scav.hp)>0;
 const waterStasis=Boolean(resources?.water_stasis);
 const foodStasis=Boolean(resources?.food_stasis);
 const staminaCap=foodStasis?60:100;
 const hpCap=100;
 const moraleCap=80;
 const hpRate=(waterStasis&&foodStasis)?1:2;
 const staminaRate=6;
 const moraleRate=2;
 const radRate=waterStasis?0:0.5;
 const needsStamina=Number(scav.stamina)<staminaCap;
 const needsHp=Number(scav.hp)<hpCap;
 const needsMorale=Number(scav.morale)<moraleCap;
 const needsRad=Number(scav.radiation)>0&&radRate>0;
 const recovering=isIdleLiving&&(needsStamina||needsHp||needsMorale||needsRad);
 return {active:recovering,stamina_cap:staminaCap,morale_cap:moraleCap,rates:{stamina_per_hour:staminaRate,hp_per_hour:hpRate,morale_per_hour:moraleRate,rad_per_hour:radRate},needs:{stamina:needsStamina,hp:needsHp,morale:needsMorale,radiation:needsRad},slowed_by_stasis:waterStasis||foodStasis};
}
export function applyPassiveBaseRecovery(db:GameDatabase,worldId:string,simNow:number):number{
 return db.transaction(()=>{
  const res=db.db.prepare('SELECT water_stasis,food_stasis FROM base_resources WHERE world_id=?').get(worldId) as any;
  if(!res)return 0;
  const waterStasis=Boolean(res.water_stasis);
  const foodStasis=Boolean(res.food_stasis);
  const staminaCap=foodStasis?60:100;
  const D=7_200_000;
  const hpNum=(waterStasis&&foodStasis)?2:4;
  const radNum=waterStasis?0:1;
  const rows=db.db.prepare('SELECT id,status,hp,stamina,morale,radiation,updated_at_utc_ms,last_recovery_at_utc_ms,recovery_hp_rem,recovery_stamina_rem,recovery_morale_rem,recovery_rad_rem FROM scavengers WHERE world_id=?').all(worldId) as any[];
  let updatedCount=0;
  for(const s of rows){
   const isIdleLiving=s.status==='IDLE'&&Number(s.hp)>0;
   if(!isIdleLiving){
    if(Number(s.last_recovery_at_utc_ms)!==simNow||Number(s.recovery_hp_rem)!==0||Number(s.recovery_stamina_rem)!==0||Number(s.recovery_morale_rem)!==0||Number(s.recovery_rad_rem)!==0){
     db.db.prepare('UPDATE scavengers SET last_recovery_at_utc_ms=?,recovery_hp_rem=0,recovery_stamina_rem=0,recovery_morale_rem=0,recovery_rad_rem=0 WHERE id=?').run(simNow,s.id);
    }
    continue;
   }
   const anchor=Number(s.last_recovery_at_utc_ms)>0?Number(s.last_recovery_at_utc_ms):Number(s.updated_at_utc_ms||simNow);
   if(simNow<=anchor){
    if(Number(s.last_recovery_at_utc_ms)<=0){
     db.db.prepare('UPDATE scavengers SET last_recovery_at_utc_ms=? WHERE id=?').run(anchor,s.id);
    }
    continue;
   }
   const elapsedMs=simNow-anchor;
   let nextHp=Number(s.hp),nextHpRem=Math.round(Number(s.recovery_hp_rem||0));
   if(nextHp<100){
    const total=nextHpRem+elapsedMs*hpNum;const gain=Math.floor(total/D);
    nextHp=Math.min(100,nextHp+gain);nextHpRem=nextHp>=100?0:total%D;
   }else{nextHpRem=0;}

   let nextStamina=Number(s.stamina),nextStaminaRem=Math.round(Number(s.recovery_stamina_rem||0));
   if(nextStamina<staminaCap){
    const total=nextStaminaRem+elapsedMs*12;const gain=Math.floor(total/D);
    nextStamina=Math.min(staminaCap,nextStamina+gain);nextStaminaRem=nextStamina>=staminaCap?0:total%D;
   }else{nextStaminaRem=0;}

   let nextMorale=Number(s.morale),nextMoraleRem=Math.round(Number(s.recovery_morale_rem||0));
   if(nextMorale<80){
    const total=nextMoraleRem+elapsedMs*4;const gain=Math.floor(total/D);
    nextMorale=Math.min(80,nextMorale+gain);nextMoraleRem=nextMorale>=80?0:total%D;
   }else{nextMoraleRem=0;}

   let nextRad=Number(s.radiation),nextRadRem=Math.round(Number(s.recovery_rad_rem||0));
   if(nextRad>0&&radNum>0){
    const total=nextRadRem+elapsedMs*radNum;const drop=Math.floor(total/D);
    nextRad=Math.max(0,nextRad-drop);nextRadRem=nextRad<=0?0:total%D;
   }else if(nextRad<=0){nextRadRem=0;}

   const statChanged=nextHp!==Number(s.hp)||nextStamina!==Number(s.stamina)||nextMorale!==Number(s.morale)||nextRad!==Number(s.radiation);
   db.db.prepare('UPDATE scavengers SET hp=?,stamina=?,morale=?,radiation=?,last_recovery_at_utc_ms=?,recovery_hp_rem=?,recovery_stamina_rem=?,recovery_morale_rem=?,recovery_rad_rem=?,updated_at_utc_ms=CASE WHEN ? THEN ? ELSE updated_at_utc_ms END WHERE id=?').run(nextHp,nextStamina,nextMorale,nextRad,simNow,nextHpRem,nextStaminaRem,nextMoraleRem,nextRadRem,statChanged?1:0,simNow,s.id);
   if(statChanged)updatedCount++;
  }
  return updatedCount;
 });
}
function inventory(db:GameDatabase,w:string,id:string):number{return Number((db.db.prepare('SELECT quantity FROM inventory_items WHERE world_id=? AND item_id=?').get(w,id) as any)?.quantity??0);}
function chargeItems(db:GameDatabase,w:string,cost:Record<string,number>={}){for(const [id,qty] of Object.entries(cost)){const r=db.db.prepare('UPDATE inventory_items SET quantity=quantity-? WHERE world_id=? AND item_id=? AND quantity>=?').run(qty,w,id,qty);if(!r.changes)throw new Error(`Insufficient item ${id}`);}}
function locks(db:GameDatabase,w:string):string[]{const r=db.db.prepare('SELECT * FROM base_resources WHERE world_id=?').get(w) as any;return getActionLocks({water_stasis:!!r.water_stasis,food_stasis:!!r.food_stasis,power_stasis:!!r.power_stasis});}
function log(db:GameDatabase,w:string,type:string,now:number,summary:string,facts:any,outcome:any={},leadershipTags:any[]=[]){const seed=(db.db.prepare('SELECT world_seed FROM worlds WHERE id=?').get(w) as any).world_seed;return new EventLedger(db).append({worldId:w,eventType:type,actorType:'COMMANDER',occurredAtUtcMs:now,seed,summaryShort:summary,facts,outcome,consequences:{},leadershipTags});}
function costPower(db:GameDatabase,w:string,power:number,allowAtFloor=false,allowPowerStasis=false){if(power>0&&locks(db,w).includes('building_upgrade')&&!allowPowerStasis)throw new Error('Power stasis locks power-consuming station actions');const r=db.db.prepare('UPDATE base_resources SET power=power-? WHERE world_id=? AND power-?>=?').run(power,w,power,allowAtFloor?10:0);if(power&&!r.changes)throw new Error('Insufficient power');}
export function buildOrUpgrade(db:GameDatabase,worldId:string,buildingId:string,nowUtcMs:number){const def=buildings.buildings[buildingId];if(!def)throw new Error(`Unknown building ${buildingId}`);return db.transaction(()=>{const b=db.db.prepare('SELECT * FROM buildings WHERE world_id=? AND building_id=?').get(worldId,buildingId) as any;const level=Number(b?.level??0);if(level>=4)throw new Error('Building already at maximum level');if(level===0){db.db.prepare('INSERT INTO buildings(world_id,building_id,level) VALUES(?,?,1)').run(worldId,buildingId);if(buildingId==='solar_grid')syncDefenseMax(db,worldId);log(db,worldId,'BUILDING_BUILT',nowUtcMs,`Built ${buildingId}`,{buildingId,level:1});return {buildingId,level:1};}if(db.db.prepare("SELECT 1 FROM station_jobs WHERE world_id=? AND job_type='UPGRADE' AND status='IN_PROGRESS'").get(worldId))throw new Error('Another building upgrade is already in progress');if(locks(db,worldId).includes('building_upgrade'))throw new Error('Power stasis locks upgrades');const next=level+1;const levelDef=def.levels[next];const cost=levelDef.upgrade_cost??{items:{},power:0};chargeItems(db,worldId,cost.items);costPower(db,worldId,cost.power??0);const duration=Number(levelDef.upgrade_duration_minutes);const id=`job-upgrade-${worldId}-${buildingId}-${nowUtcMs}`;db.db.prepare("INSERT INTO station_jobs(id,world_id,job_type,target_id,target_level,started_at_utc_ms,finishes_at_utc_ms,status,meta_json) VALUES(?,?,'UPGRADE',?,?,?,?,'IN_PROGRESS',?)").run(id,worldId,buildingId,next,nowUtcMs,nowUtcMs+duration*60_000,JSON.stringify({building_name:def.name,cost}));return {buildingId,level,jobId:id,started:true,finishes_at_utc_ms:nowUtcMs+duration*60_000,duration_minutes:duration};});}
export function repairBuilding(db:GameDatabase,worldId:string,buildingId:string,nowUtcMs:number){return db.transaction(()=>{const b=db.db.prepare('SELECT * FROM buildings WHERE world_id=? AND building_id=?').get(worldId,buildingId) as any;if(!b||b.condition==='INTACT')throw new Error('Building is not damaged');const cost=buildings.condition_rules.repair_costs[b.condition][b.level];chargeItems(db,worldId,cost.items);costPower(db,worldId,cost.power??0,false,true);db.db.prepare("UPDATE buildings SET condition='INTACT',status='ACTIVE' WHERE world_id=? AND building_id=?").run(worldId,buildingId);log(db,worldId,'BUILDING_REPAIRED',nowUtcMs,`Repaired ${buildingId}`,{buildingId,condition:b.condition,cost});return {buildingId,condition:'INTACT'};});}
export function fortifyBase(db:GameDatabase,worldId:string,nowUtcMs:number){return db.transaction(()=>{const r=db.db.prepare('SELECT defense,defense_max FROM base_resources WHERE world_id=?').get(worldId) as any;if(Number(r.defense)>=Number(r.defense_max))throw new Error('Defense already at maximum');chargeItems(db,worldId,FORTIFY_COST.items);costPower(db,worldId,FORTIFY_COST.power,true);const defense=Math.min(r.defense_max,r.defense+FORTIFY_COST.defense_gain);db.db.prepare('UPDATE base_resources SET defense=? WHERE world_id=?').run(defense,worldId);log(db,worldId,'BASE_FORTIFIED',nowUtcMs,'Fortified Trạm 09',{cost:FORTIFY_COST},{defense});return {defense};});}
export function craftItem(db:GameDatabase,worldId:string,recipeId:string,nowUtcMs:number){const recipe=recipes[recipeId];if(!recipe)throw new Error(`Unknown recipe ${recipeId}`);return db.transaction(()=>{if(db.db.prepare("SELECT 1 FROM station_jobs WHERE world_id=? AND job_type='CRAFT' AND status='IN_PROGRESS'").get(worldId))throw new Error('Another craft job is already in progress');if(locks(db,worldId).includes('building_upgrade'))throw new Error('Power stasis blocks crafting');const bench=db.db.prepare("SELECT level FROM buildings WHERE world_id=? AND building_id='workbench'").get(worldId) as any;if(Number(bench?.level??0)<recipe.workbench_tier)throw new Error('Workbench tier too low');chargeItems(db,worldId,recipe.ingredients);costPower(db,worldId,recipe.power_cost);const duration=Number(recipe.craft_duration_minutes);const id=`job-craft-${worldId}-${recipeId}-${nowUtcMs}`;db.db.prepare("INSERT INTO station_jobs(id,world_id,job_type,target_id,quantity,started_at_utc_ms,finishes_at_utc_ms,status,meta_json) VALUES(?,?,'CRAFT',?,?,?,?, 'IN_PROGRESS',?)").run(id,worldId,recipeId,Number(recipe.output_qty),nowUtcMs,nowUtcMs+duration*60_000,JSON.stringify({output_item:recipe.output_item,output_qty:Number(recipe.output_qty),ingredients:recipe.ingredients,power_cost:Number(recipe.power_cost)}));return {recipeId,jobId:id,started:true,finishes_at_utc_ms:nowUtcMs+duration*60_000,duration_minutes:duration,output_item:recipe.output_item,output_qty:Number(recipe.output_qty)};});}
export function equipGear(db:GameDatabase,worldId:string,scavengerId:string,gearId:string,nowUtcMs:number){return db.transaction(()=>{const g=db.db.prepare('SELECT * FROM gear_items WHERE id=? AND world_id=?').get(gearId,worldId) as any;if(!g||g.durability<=0)throw new Error('Gear unavailable or broken');db.db.prepare('UPDATE gear_items SET is_equipped_by=NULL WHERE world_id=? AND is_equipped_by=? AND slot=?').run(worldId,scavengerId,g.slot);db.db.prepare('UPDATE gear_items SET is_equipped_by=? WHERE id=?').run(scavengerId,gearId);log(db,worldId,'GEAR_EQUIPPED',nowUtcMs,`Equipped ${gearId}`,{scavengerId,gearId,slot:g.slot});return {gearId,slot:g.slot};});}
export function unequipGear(db:GameDatabase,worldId:string,scavengerId:string,gearId:string,nowUtcMs:number){return db.transaction(()=>{const res=db.db.prepare('UPDATE gear_items SET is_equipped_by=NULL WHERE id=? AND world_id=? AND is_equipped_by=?').run(gearId,worldId,scavengerId);if(!res.changes)throw new Error('Gear is not equipped by this Scavenger');log(db,worldId,'GEAR_UNEQUIPPED',nowUtcMs,`Unequipped ${gearId}`,{scavengerId,gearId});return {gearId,equipped:false};});}
export function healScavenger(db:GameDatabase,worldId:string,scavengerId:string,itemId:string,nowUtcMs:number){const item=itemConfig[itemId];const eff=item?.effects;if(!eff||(eff.hp===undefined&&eff.stamina===undefined&&eff.radiation===undefined&&eff.morale===undefined))throw new Error('Item has no recovery effects');return db.transaction(()=>{const scav=db.db.prepare('SELECT * FROM scavengers WHERE id=? AND world_id=?').get(scavengerId,worldId) as any;if(!scav)throw new Error('Unknown Scavenger');chargeItems(db,worldId,{[itemId]:1});const hp=Math.min(100,scav.hp+(eff.hp??0)),stamina=Math.min(100,scav.stamina+(eff.stamina??0)),radiation=Math.max(0,scav.radiation+(eff.radiation??0)),morale=Math.min(100,scav.morale+(eff.morale??0));db.db.prepare('UPDATE scavengers SET hp=?,stamina=?,radiation=?,morale=?,updated_at_utc_ms=? WHERE id=?').run(hp,stamina,radiation,morale,nowUtcMs,scavengerId);log(db,worldId,'SCAVENGER_HEALED',nowUtcMs,`Used ${itemId}`,{scavengerId,itemId},{hp,stamina,radiation,morale});return {hp,stamina,radiation,morale};});}
export function resupplyStation(db:GameDatabase,worldId:string,itemId:string,quantity=1,nowUtcMs=Date.now()){
 return resupplyStationBatch(db,worldId,[{itemId,quantity}],nowUtcMs);
}
export function resupplyStationBatch(db:GameDatabase,worldId:string,entries:Array<{itemId:string;quantity?:number}>,nowUtcMs=Date.now()){
 if(!entries.length)throw new Error('Item cannot resupply station resources');
 const normalized=entries.map(e=>({itemId:e.itemId,qty:Math.max(1,Math.min(20,Math.floor(Number(e.quantity)||1)))}));
 const merged=new Map<string,number>();
 for(const e of normalized)merged.set(e.itemId,(merged.get(e.itemId)??0)+e.qty);
 let totalBaseWater=0,totalBaseFood=0,totalBasePower=0;
 const labels:string[]=[];
 for(const [itemId,qty] of merged.entries()){
  const item=itemConfig[itemId];
  const bw=Number(item?.effects?.base_water??0),bf=Number(item?.effects?.base_food??0),bp=Number(item?.effects?.base_power??0);
  if(bw<=0&&bf<=0&&bp<=0)throw new Error('Item cannot resupply station resources');
  totalBaseWater+=bw*qty;totalBaseFood+=bf*qty;totalBasePower+=bp*qty;
  labels.push(`${item.name} ×${qty}`);
 }
 return db.transaction(()=>{
  const cur=db.db.prepare('SELECT water,food,power,water_max,food_max,power_max,water_stasis,food_stasis,power_stasis FROM base_resources WHERE world_id=?').get(worldId) as any;
  if(!cur)throw new Error(`Unknown world ${worldId}`);
  const canGainWater=totalBaseWater>0&&Number(cur.water)<Number(cur.water_max);
  const canGainFood=totalBaseFood>0&&Number(cur.food)<Number(cur.food_max);
  const canGainPower=totalBasePower>0&&Number(cur.power)<Number(cur.power_max);
  if(!canGainWater&&!canGainFood&&!canGainPower)throw new Error('Station resource already at maximum');
  const costObj=Object.fromEntries(merged.entries());
  chargeItems(db,worldId,costObj);
  const water=Math.min(Number(cur.water_max),Number(cur.water)+totalBaseWater);
  const food=Math.min(Number(cur.food_max),Number(cur.food)+totalBaseFood);
  const power=Math.min(Number(cur.power_max),Number(cur.power)+totalBasePower);
  const prevFlags={water_stasis:!!cur.water_stasis,food_stasis:!!cur.food_stasis,power_stasis:!!cur.power_stasis};
  const flags=recomputeStasis({water,food,power,...prevFlags});
  db.db.prepare('UPDATE base_resources SET water=?,food=?,power=?,water_stasis=?,food_stasis=?,power_stasis=?,is_hibernating=? WHERE world_id=?').run(water,food,power,+flags.water_stasis,+flags.food_stasis,+flags.power_stasis,+flags.is_hibernating,worldId);
  db.db.prepare("UPDATE buildings SET status=CASE WHEN (?=1 AND building_id='water_purifier') OR (?=1 AND building_id<>'solar_grid') THEN 'PAUSED_HIBERNATION' ELSE 'ACTIVE' END WHERE world_id=?").run(+flags.water_stasis,+flags.power_stasis,worldId);
  const gained={water:water-Number(cur.water),food:food-Number(cur.food),power:power-Number(cur.power)};
  const clearedStasis:string[]=[];
  if(prevFlags.water_stasis&&!flags.water_stasis)clearedStasis.push('Nước');
  if(prevFlags.food_stasis&&!flags.food_stasis)clearedStasis.push('Lương thực');
  if(prevFlags.power_stasis&&!flags.power_stasis)clearedStasis.push('Điện');
  const gainParts=[gained.water>0?`+${gained.water} Nước`:'',gained.food>0?`+${gained.food} Lương thực`:'',gained.power>0?`+${gained.power} Điện`:''].filter(Boolean).join(', ');
  const stasisNote=clearedStasis.length?` — đã gỡ Tê liệt ${clearedStasis.join(', ')}`:'';
  const message=`Tiếp tế Trạm 09 (${gainParts})${stasisNote}.`;
  const summaryShort=message.slice(0,140);
  log(db,worldId,'STATION_RESUPPLIED',nowUtcMs,summaryShort,{items:costObj,labels,gained,clearedStasis},{resources:{water,food,power,...flags},telegraph_esp32:message});
  const first=normalized[0];
  return {itemId:first.itemId,quantity:first.qty,items:costObj,gained,clearedStasis,resources:{water,food,power,...flags}};
 });
}
export function repairGear(db:GameDatabase,worldId:string,gearId:string,nowUtcMs:number){
 const kit=itemConfig['repair_kit'];
 const gain=Number(kit?.effects?.repair_gear_durability??0);
 if(gain<=0)throw new Error('repair_kit has no durability effect');
 return db.transaction(()=>{
  const gear=db.db.prepare('SELECT id,name,slot,durability,max_durability,is_equipped_by FROM gear_items WHERE id=? AND world_id=?').get(gearId,worldId) as any;
  if(!gear)throw new Error('Unknown gear item');
  if(gear.is_equipped_by){
   const holder=db.db.prepare('SELECT id,status FROM scavengers WHERE id=? AND world_id=?').get(gear.is_equipped_by,worldId) as any;
   if(holder&&holder.status!=='IDLE')throw new Error('Scavenger must be IDLE to repair equipped gear');
  }
  const curDur=Number(gear.durability),maxDur=Number(gear.max_durability);
  if(curDur>=maxDur)throw new Error('Gear is already at maximum durability');
  chargeItems(db,worldId,{repair_kit:1});
  const nextDur=Math.min(maxDur,curDur+gain);
  db.db.prepare('UPDATE gear_items SET durability=? WHERE id=? AND world_id=?').run(nextDur,gearId,worldId);
  const repaired=nextDur-curDur;
  const message=`Đã sửa ${gear.name} (+${repaired} độ bền → ${nextDur}/${maxDur}).`;
  log(db,worldId,'GEAR_REPAIRED',nowUtcMs,message,{gearId,itemId:'repair_kit',from:curDur,to:nextDur},{durability:nextDur,max_durability:maxDur,repaired,telegraph_esp32:message});
  return {gearId,name:gear.name,durability:nextDur,max_durability:maxDur,repaired};
 });
}
export function restScavenger(db:GameDatabase,worldId:string,scavengerId:string,nowUtcMs:number){return db.transaction(()=>{if(locks(db,worldId).includes('water_consuming_recovery'))throw new Error('Water stasis locks recovery actions');const s=db.db.prepare('SELECT * FROM scavengers WHERE id=? AND world_id=?').get(scavengerId,worldId) as any;if(!s)throw new Error('Unknown Scavenger');const r=db.db.prepare('UPDATE base_resources SET water=water-2,food=food-2 WHERE world_id=? AND water>=12 AND food>=12').run(worldId);if(!r.changes)throw new Error('Insufficient water or food to rest');const cap=(db.db.prepare('SELECT food_stasis FROM base_resources WHERE world_id=?').get(worldId) as any).food_stasis?60:100;const stamina=Math.min(cap,s.stamina+30);db.db.prepare('UPDATE scavengers SET stamina=?,updated_at_utc_ms=? WHERE id=?').run(stamina,nowUtcMs,scavengerId);log(db,worldId,'SCAVENGER_RESTED',nowUtcMs,`Rested ${s.name}`,{scavengerId,cost:{water:2,food:2}},{stamina});return {stamina};});}
export function dischargeScavenger(db:GameDatabase,worldId:string,scavengerId:string,nowUtcMs:number){return db.transaction(()=>{const scav=db.db.prepare('SELECT id,name,status,hp FROM scavengers WHERE id=? AND world_id=?').get(scavengerId,worldId) as any;if(!scav)throw new Error('Unknown Scavenger');if(scav.status==='DEAD'||Number(scav.hp)<=0)throw new Error('Cannot discharge a deceased Scavenger');if(scav.status==='DISCHARGED')throw new Error('Scavenger already discharged');if(scav.status!=='IDLE')throw new Error('Scavenger must be IDLE to discharge');const alive=Number((db.db.prepare("SELECT COUNT(*) n FROM scavengers WHERE world_id=? AND status NOT IN ('DEAD','DISCHARGED') AND hp>0").get(worldId) as any).n);if(alive<=1)throw new Error('Cannot discharge the last living Scavenger');const gear=db.db.prepare('SELECT id,name FROM gear_items WHERE world_id=? AND is_equipped_by=?').all(worldId,scavengerId) as any[];db.db.prepare('UPDATE gear_items SET is_equipped_by=NULL WHERE world_id=? AND is_equipped_by=?').run(worldId,scavengerId);db.db.prepare("UPDATE scavengers SET status='DISCHARGED',updated_at_utc_ms=? WHERE id=? AND world_id=? AND status='IDLE'").run(nowUtcMs,scavengerId,worldId);const message=`${scav.name} đã rời Trạm 09; trang bị được trả về kho.`;log(db,worldId,'SCAVENGER_DISCHARGED',nowUtcMs,message,{scavengerId,name:scav.name,returnedGear:gear.map(g=>g.id)},{telegraph_esp32:message},['PRAGMATIC']);return {scavengerId,name:scav.name,status:'DISCHARGED',returnedGear:gear};});}
export const MAX_LIVING_SCAVENGERS = 6;
export function completeStationJobs(db:GameDatabase,worldId:string,simNow:number){return db.transaction(()=>{const due=db.db.prepare("SELECT * FROM station_jobs WHERE world_id=? AND status='IN_PROGRESS' AND finishes_at_utc_ms<=? ORDER BY finishes_at_utc_ms,id").all(worldId,simNow) as any[];for(const job of due){const meta=JSON.parse(job.meta_json||'{}');if(job.job_type==='UPGRADE'){db.db.prepare('UPDATE buildings SET level=? WHERE world_id=? AND building_id=?').run(job.target_level,worldId,job.target_id);if(job.target_id==='solar_grid')syncDefenseMax(db,worldId);const name=meta.building_name||buildings.buildings[job.target_id]?.name||job.target_id;const message=`Hoàn tất nâng cấp ${name} lên cấp ${job.target_level}`;log(db,worldId,'BUILDING_UPGRADE_COMPLETED',Number(job.finishes_at_utc_ms),message,{jobId:job.id,buildingId:job.target_id,level:job.target_level},{telegraph_esp32:message});}else{db.db.prepare('INSERT INTO inventory_items(world_id,item_id,quantity) VALUES(?,?,?) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=quantity+excluded.quantity').run(worldId,meta.output_item,Number(meta.output_qty??job.quantity??1));const name=itemConfig[meta.output_item]?.name||meta.output_item;const message=`Xưởng đã chế tạo xong ${name}`;log(db,worldId,'CRAFT_COMPLETED',Number(job.finishes_at_utc_ms),message,{jobId:job.id,recipeId:job.target_id,itemId:meta.output_item,quantity:Number(meta.output_qty??job.quantity??1)},{itemId:meta.output_item,quantity:Number(meta.output_qty??job.quantity??1),telegraph_esp32:message});}db.db.prepare("UPDATE station_jobs SET status='COMPLETED',completed_at_utc_ms=? WHERE id=? AND status='IN_PROGRESS'").run(Number(job.finishes_at_utc_ms),job.id);}return due.length;});}
export function ensureRecruitPool(db:GameDatabase,worldId:string,simNow:number){return db.transaction(()=>{const current=db.db.prepare('SELECT * FROM recruit_pool_state WHERE world_id=?').get(worldId) as any;const elapsed=current?Math.max(0,Math.floor((simNow-Number(current.next_refresh_at_utc_ms))/POOL_CYCLE_MS)+1):0;const cycle=current?Number(current.cycle_index)+elapsed:0;const next=current?Number(current.next_refresh_at_utc_ms)+(elapsed||0)*POOL_CYCLE_MS:simNow+POOL_CYCLE_MS;if(!current||elapsed>0){db.db.prepare('DELETE FROM recruit_pool_candidates WHERE world_id=?').run(worldId);db.db.prepare('INSERT INTO recruit_pool_state(world_id,cycle_index,next_refresh_at_utc_ms) VALUES(?,?,?) ON CONFLICT(world_id) DO UPDATE SET cycle_index=excluded.cycle_index,next_refresh_at_utc_ms=excluded.next_refresh_at_utc_ms').run(worldId,cycle,next);const seed=String((db.db.prepare('SELECT world_seed FROM worlds WHERE id=?').get(worldId) as any).world_seed);const rng=new DeterministicRng(seed);const key=String(cycle);const count=rng.int(4,6,'recruit-pool-count',key,0);const backgrounds=Object.keys(bgConfig);const traits=['CAUTIOUS','PRAGMATIC','RECKLESS','LOYAL'];const used=new Set((db.db.prepare('SELECT name FROM scavengers WHERE world_id=?').all(worldId) as any[]).map(x=>String(x.name).toLocaleLowerCase('vi')));for(let i=0;i<count;i++){let name='';for(let attempt=0;attempt<100;attempt++){const first=rng.pick(SURNAME,'recruit-pool-surname',key,i*100+attempt);const given=rng.pick(GIVEN,'recruit-pool-given',key,i*100+attempt);const proposed=`${first} ${given}`;if(!used.has(proposed.toLocaleLowerCase('vi'))){name=proposed;used.add(name.toLocaleLowerCase('vi'));break;}}if(!name)name=`Người sống sót ${cycle}-${i+1}`;const backgroundId=rng.pick(backgrounds,'recruit-pool-background',key,i);const trait=rng.pick(traits,'recruit-pool-trait',key,i);const stats={hp:rng.int(75,100,'recruit-pool-hp',key,i),stamina:rng.int(65,100,'recruit-pool-stamina',key,i),radiation:rng.int(0,8,'recruit-pool-radiation',key,i),morale:rng.int(55,85,'recruit-pool-morale',key,i)};const id=`candidate-${rng.uint32('recruit-pool-id',key,i).toString(16)}`;const intro=INTRO[rng.int(0,INTRO.length-1,'recruit-pool-intro',key,i)];db.db.prepare('INSERT INTO recruit_pool_candidates(id,world_id,cycle_index,name,background_id,traits_json,stats_json,intro,cost_json,status,created_at_utc_ms) VALUES(?,?,?,?,?,?,?,?,?,\'AVAILABLE\',?)').run(id,worldId,cycle,name,backgroundId,JSON.stringify([trait]),JSON.stringify(stats),intro,JSON.stringify(candidateCost(backgroundId,i)),simNow);}}const state=db.db.prepare('SELECT next_refresh_at_utc_ms FROM recruit_pool_state WHERE world_id=?').get(worldId) as any;const candidates=(db.db.prepare("SELECT * FROM recruit_pool_candidates WHERE world_id=? AND cycle_index=? AND status='AVAILABLE' ORDER BY name").all(worldId,cycle) as any[]).map(c=>({...c,traits:JSON.parse(c.traits_json),stats:JSON.parse(c.stats_json),cost:JSON.parse(c.cost_json)}));return {candidates,next_refresh_at_sim_ms:Number(state.next_refresh_at_utc_ms),cycle_index:cycle};});}
export function recruitScavenger(db:GameDatabase,worldId:string,candidateId:string,nowUtcMs:number){ensureRecruitPool(db,worldId,nowUtcMs);return db.transaction(()=>{const candidate=db.db.prepare("SELECT * FROM recruit_pool_candidates WHERE id=? AND world_id=? AND status='AVAILABLE'").get(candidateId,worldId) as any;if(!candidate)throw new Error('Recruit candidate unavailable or expired');const alive=Number((db.db.prepare("SELECT COUNT(*) n FROM scavengers WHERE world_id=? AND status NOT IN ('DEAD','DISCHARGED') AND hp>0").get(worldId) as any).n);if(alive>=MAX_LIVING_SCAVENGERS)throw new Error(`Living roster is full (${alive}/${MAX_LIVING_SCAVENGERS})`);const cost=JSON.parse(candidate.cost_json);const resource=db.db.prepare('SELECT water,food,water_stasis,food_stasis FROM base_resources WHERE world_id=?').get(worldId) as any;if(resource.water_stasis)throw new Error('Water stasis locks recruitment');if(resource.food_stasis)throw new Error('Food stasis locks recruitment');if(Number(resource.water)<Number(cost.water))throw new Error('Insufficient water');if(Number(resource.food)<Number(cost.food))throw new Error('Insufficient food');chargeItems(db,worldId,cost.items);const paid=db.db.prepare('UPDATE base_resources SET water=water-?,food=food-? WHERE world_id=? AND water>=? AND food>=?').run(cost.water,cost.food,worldId,cost.water,cost.food);if(!paid.changes)throw new Error('Insufficient recruitment resources');const stats=JSON.parse(candidate.stats_json);const id=`scav-${candidate.id.slice('candidate-'.length)}`;db.db.prepare("INSERT INTO scavengers(id,world_id,name,background_id,traits_json,status,hp,stamina,radiation,morale,created_at_utc_ms,updated_at_utc_ms,last_recovery_at_utc_ms) VALUES(?,?,?,?,?,'IDLE',?,?,?,?,?,?,?)").run(id,worldId,candidate.name,candidate.background_id,candidate.traits_json,stats.hp,stats.stamina,stats.radiation,stats.morale,nowUtcMs,nowUtcMs,nowUtcMs);db.db.prepare("UPDATE recruit_pool_candidates SET status='RECRUITED' WHERE id=?").run(candidateId);log(db,worldId,'SCAVENGER_RECRUITED',nowUtcMs,`Recruited ${candidate.name}`,{candidateId,backgroundId:candidate.background_id,cost},{scavengerId:id,stats});return {id,name:candidate.name,backgroundId:candidate.background_id,traits:JSON.parse(candidate.traits_json),stats,cost};});}
