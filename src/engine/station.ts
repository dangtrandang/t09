import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { GameDatabase } from '../db/connection.js';
import { EventLedger } from './ledger.js';
import { getActionLocks, recomputeStasis } from './heartbeat.js';
import { recordPerceptionDecision } from './perception.js';
import { DeterministicRng } from './rng.js';
import {
  getInventoryQty,
  getResourceSnapshot,
  makeItemDelta,
  makeResourceDelta,
  recordSupplyLedger,
  type SupplyEntryDelta,
} from './supplyLedger.js';
const buildings=YAML.parse(fs.readFileSync(path.resolve(process.cwd(),'config/buildings.yaml'),'utf8')) as any;
const resourcesCfg=YAML.parse(fs.readFileSync(path.resolve(process.cwd(),'config/resources.yaml'),'utf8')) as any;
const recipes=YAML.parse(fs.readFileSync(path.resolve(process.cwd(),'config/recipes.yaml'),'utf8')).recipes as any;
const itemConfig=YAML.parse(fs.readFileSync(path.resolve(process.cwd(),'config/items.yaml'),'utf8')).items as any;
const bgFile=YAML.parse(fs.readFileSync(path.resolve(process.cwd(),'config/backgrounds.yaml'),'utf8')) as any;
const bgConfig=bgFile.backgrounds as any;
const rarityConfig=bgFile.rarities as Record<'R'|'SR'|'SSR',any>;
const perkConfig=bgFile.perks as Record<string,any>;
const awakeningConfig=bgFile.awakening as {max_stage:number;stages:Record<string,any>};
const POOL_CYCLE_MS=12*3_600_000;
const SURNAME=['Nguyễn','Trần','Lê','Phạm','Hoàng','Vũ','Đặng','Bùi','Đỗ','Hồ','Ngô','Dương','Lý','Võ','Đinh'];
const GIVEN_FEMALE=['Lan','Linh','Mai','Ngọc','Quỳnh','Thảo','Thư','Uyên','Vân','Vy','Yến','Hạnh','Chi','Phương','Trang','Hương','Tuyết','Hà','My','Nhung'];
const GIVEN_MALE=['Bảo','Duy','Hải','Huy','Khang','Minh','Nam','Phúc','Quân','Sơn','Tùng','Việt','Đạt','Khoa','Long','Phong','Tài','Toàn','Trung','Tuấn'];
const INTL_SURNAME=['Vance','Okafor','Patel','Morales','Sato','Hassan','Kowalski','Mensah','Cruz','Reyes'];
const INTL_FEMALE=['Elena','Amara','Priya','Sofia','Nadia','Hana','Maya','Zara','Clara','Sora'];
const INTL_MALE=['Marcus','Tariq','Devon','Kenji','Mateo','Rohan','Daniel','Omar','Lucas','Sami'];
export interface PortraitEntry { key: string; gender: 'female' | 'male'; heritage: 'vn' | 'intl' }
export const PORTRAIT_POOL_FEMALE: readonly PortraitEntry[] = [
  { key: 'diverse_01', gender: 'female', heritage: 'vn' },
  { key: 'diverse_03', gender: 'female', heritage: 'vn' },
  { key: 'diverse_05', gender: 'female', heritage: 'intl' },
  { key: 'diverse_07', gender: 'female', heritage: 'vn' },
  { key: 'diverse_09', gender: 'female', heritage: 'intl' },
  { key: 'electrician', gender: 'female', heritage: 'vn' },
  { key: 'courier', gender: 'female', heritage: 'vn' },
];
export const PORTRAIT_POOL_MALE: readonly PortraitEntry[] = [
  { key: 'diverse_02', gender: 'male', heritage: 'vn' },
  { key: 'diverse_04', gender: 'male', heritage: 'intl' },
  { key: 'diverse_06', gender: 'male', heritage: 'intl' },
  { key: 'diverse_08', gender: 'male', heritage: 'vn' },
  { key: 'diverse_10', gender: 'male', heritage: 'intl' },
  { key: 'field_medic', gender: 'male', heritage: 'vn' },
  { key: 'mechanic', gender: 'male', heritage: 'vn' },
  { key: 'night_guard', gender: 'male', heritage: 'vn' },
];
const INTRO=['Đã đi qua nhiều mùa thiếu nước nhưng vẫn giữ bình tĩnh.','Mang theo bộ đồ nghề cũ và lời hứa sẽ không bỏ ai lại phía sau.','Từng sống bằng những chuyến hàng liều lĩnh giữa vùng hoang.','Nói ít, quan sát kỹ và luôn để dành một lối rút.','Tìm đến Trạm 09 sau khi nhóm cũ tan tác.'];
export function parsePerks(raw:string|string[]|null|undefined):string[]{if(Array.isArray(raw))return raw;if(!raw)return [];try{const arr=JSON.parse(raw);return Array.isArray(arr)?arr:[];}catch{return [];}}
export function getPerkEffectSum(perks:string[],key:string):number{return perks.reduce((sum,id)=>sum+Number(perkConfig?.[id]?.effects?.[key]??0),0);}
export function getAwakeningFailStreak(db:GameDatabase,worldId:string,scavengerId:string):number{
 const resetFloor=Number((db.db.prepare("SELECT MAX(seq) AS seq FROM event_ledger WHERE world_id=? AND event_type='WORLD_RESET'").get(worldId) as any)?.seq??0);
 const rows=db.db.prepare("SELECT event_type,facts_json FROM event_ledger WHERE world_id=? AND seq>? AND event_type IN ('SCAVENGER_AWAKENED','SCAVENGER_AWAKEN_FAILED') ORDER BY seq DESC").all(worldId,resetFloor) as any[];
 let streak=0;
 for(const r of rows){
  try{
   const f=JSON.parse(r.facts_json||'{}');
   if(f.scavengerId!==scavengerId)continue;
   if(r.event_type==='SCAVENGER_AWAKENED')break;
   if(r.event_type==='SCAVENGER_AWAKEN_FAILED')streak++;
  }catch{}
 }
 return streak;
}
export const MAX_BUILDING_LEVEL = 10;
export function getWorldTier(db:GameDatabase,worldId:string):number{
 const core=getStationBuildingRow(db,worldId,'command_core');
 return Math.max(1,Math.min(MAX_BUILDING_LEVEL,Number(core?.level??1)));
}
export function getWorldTierEffects(worldTier:number){
 const wt=Math.max(1,Math.min(MAX_BUILDING_LEVEL,Math.floor(worldTier||1)));
 const def=buildings.buildings?.command_core?.levels?.[wt]??{};
 return {
  world_tier:wt,
  max_building_level:Number(def.max_building_level??wt),
  max_awakening_stage:Number(def.max_awakening_stage??wt),
  enemy_scale_pct:Number(def.enemy_scale_pct??0),
  loot_quality_bonus_pct:Number(def.loot_quality_bonus_pct??0),
 };
}
export function computeAwakeningSuccessChance(db:GameDatabase,worldId:string,scav:any,nextStage:number){
 const def=awakeningConfig.stages[String(nextStage)];
 const basePct=Number(def?.base_success_pct??Math.max(15,80-nextStage*7));
 const med=getStationBuildingRow(db,worldId,'medical_bay');
 const medMult=med&&med.status==='ACTIVE'&&med.level>0?(med.condition==='INTACT'?1:0.5):0;
 const medLvDef=med&&med.level>0?(buildings.buildings?.medical_bay?.levels?.[med.level]??{}):{};
 const medBonusRaw=Number(medLvDef.awaken_success_bonus_pct??(med?.level??0)*3);
 const medicalBayBonusPct=Math.floor(medBonusRaw*medMult);
 const rarity=String(scav.rarity||'R');
 const rarityBonusPct=rarity==='SSR'?10:rarity==='SR'?5:0;
 const failStreak=getAwakeningFailStreak(db,worldId,scav.id);
 const pityBonusPct=Math.min(40,failStreak*8);
 const totalPct=Math.max(10,Math.min(95,basePct+medicalBayBonusPct+rarityBonusPct+pityBonusPct));
 return {totalPct,basePct,medicalBayBonusPct,rarityBonusPct,pityBonusPct,failStreak};
}
export function getAwakeningPreview(db:GameDatabase,worldId:string,scav:any){
 const stage=Number(scav.awakening_stage??0);
 const maxStage=Number(awakeningConfig?.max_stage??10);
 const worldTier=getWorldTier(db,worldId);
 if(stage>=maxStage)return {stage,max_stage:maxStage,world_tier:worldTier,requires_command_core_level:null,next_stage:null,can_awaken:false,reason:'Đã đạt đỉnh Thức Tỉnh.'};
 const nextStage=stage+1;
 const def=awakeningConfig.stages[String(nextStage)];
 if(!def)return {stage,max_stage:maxStage,world_tier:worldTier,requires_command_core_level:null,next_stage:null,can_awaken:false,reason:'Không có bậc kế tiếp.'};
 const res=db.db.prepare('SELECT power,power_stasis FROM base_resources WHERE world_id=?').get(worldId) as any;
 const missing:string[]=[];
 const requiresCore=nextStage>worldTier?nextStage:null;
 if(requiresCore)missing.push(`Cần nâng Trung Tâm Chỉ Huy Trạm 09 lên Cấp ${nextStage} để mở Thức Tỉnh Bậc ${nextStage}.`);
 if(scav.status!=='IDLE'||Number(scav.hp)<=0)missing.push('Nhân sự phải đang rảnh tại Trạm.');
 if(res?.power_stasis)missing.push('Đang khóa do Tê liệt Điện.');
 if(Number(res?.power??0)<Number(def.cost.power??0))missing.push(`Thiếu Điện (${res?.power??0}/${def.cost.power}).`);
 for(const [itemId,qty] of Object.entries(def.cost.items??{}) as [string,number][]){
  const have=inventory(db,worldId,itemId);
  if(have<qty)missing.push(`Thiếu ${itemConfig[itemId]?.name||itemId} (${have}/${qty}).`);
 }
 const chance=computeAwakeningSuccessChance(db,worldId,scav,nextStage);
 return {stage,max_stage:maxStage,world_tier:worldTier,requires_command_core_level:requiresCore,next_stage:nextStage,title:def.title,cost:def.cost,bonuses:def.bonuses,unlock_perk:def.unlock_perk,unlock_perk_name:perkConfig?.[def.unlock_perk]?.name||def.unlock_perk,success_chance_pct:chance.totalPct,chance_breakdown:chance,can_awaken:missing.length===0,reason:missing[0]??null,missing};
}
function candidateCost(backgroundId:string,index:number,rarity:'R'|'SR'|'SSR'='R'){
 const byBackground:Record<string,Record<string,number>>={electrician:{battery_cell:1},field_medic:{herbal_medkit:1},courier:{canned_food:1},mechanic:{scrap_metal:2},night_guard:{cloth:2}};
 const extra=rarity==='SSR'?2:rarity==='SR'?1:0;
 const items={...(byBackground[backgroundId]??{cloth:1})};
 if(rarity==='SSR')items.mutant_crystal=(items.mutant_crystal??0)+1;
 return {water:1+(index%2)+extra,food:1+(index%2)+extra,items};
}
export function getBuildingUpgradePreview(buildingId:string,level:number,condition='INTACT',worldTier=MAX_BUILDING_LEVEL){
 const def=buildings.buildings[buildingId];const nextLevel=level<MAX_BUILDING_LEVEL?level+1:null;const current=level>0?(def?.levels?.[level]??{}):{};const next=nextLevel?def?.levels?.[nextLevel]??{}:null;
 const effects=next?Object.fromEntries(Object.entries(next).filter(([key])=>key!=='upgrade_cost'&&key!=='upgrade_duration_minutes').map(([key,value]:any)=>{if(typeof value==='boolean'){const prev=Boolean(current[key]);return [key,{from:prev,to:value,delta:value&&!prev?1:0}];}return [key,{from:Number(current[key]??0),to:Number(value),delta:Number(value)-Number(current[key]??0)}];})):{};
 const requiresCore=buildingId!=='command_core'&&nextLevel!==null&&nextLevel>worldTier?nextLevel:null;
 return {next_level:nextLevel,max_level:MAX_BUILDING_LEVEL,requires_command_core_level:requiresCore,upgrade_cost:next?.upgrade_cost??null,upgrade_duration_minutes:next?.upgrade_duration_minutes??null,next_effects:effects,repair_cost:level>0&&condition!=='INTACT'?buildings.condition_rules.repair_costs[condition]?.[level]??null:null};
}
export const FORTIFY_COST={items:{scrap_metal:3},power:4,defense_gain:8};
export function getStationBuildingRow(db:GameDatabase,worldId:string,buildingId:string):{level:number;status:string;condition:string}|null{
 const row=db.db.prepare('SELECT level,status,condition FROM buildings WHERE world_id=? AND building_id=?').get(worldId,buildingId) as any;
 return row?{level:Number(row.level),status:String(row.status),condition:String(row.condition)}:null;
}
export function getMaxLivingScavengers(db:GameDatabase,worldId:string):{capacity:number;unlimited:boolean;base:number;maxCapacity:number;barracksLevel:number}{
 const barracks=getStationBuildingRow(db,worldId,'barracks');
 const lv=barracks?Math.max(0,Math.min(MAX_BUILDING_LEVEL,barracks.level)):0;
 const def=lv>0?buildings.buildings?.barracks?.levels?.[lv]:null;
 const bonus=Number(def?.scavenger_capacity_bonus??0);
 const maxBonus=Number(buildings.buildings?.barracks?.levels?.[MAX_BUILDING_LEVEL]?.scavenger_capacity_bonus??21);
 return {capacity:MAX_LIVING_SCAVENGERS+bonus,unlimited:false,base:MAX_LIVING_SCAVENGERS,maxCapacity:MAX_LIVING_SCAVENGERS+maxBonus,barracksLevel:lv};
}
export function getStationRecoveryBonuses(db:GameDatabase,worldId:string):{hpPerHourBonus:number;staminaPerHourBonus:number;radPerHourBonus:number;medHealBonusPct:number;maintenancePerHour:number}{
 const med=getStationBuildingRow(db,worldId,'medical_bay');
 const bar=getStationBuildingRow(db,worldId,'barracks');
 const wb=getStationBuildingRow(db,worldId,'workbench');
 let hpPerHourBonus=0,radPerHourBonus=0,medHealBonusPct=0,staminaPerHourBonus=0;
 if(med&&med.status==='ACTIVE'&&med.level>0){
  const mult=med.condition==='INTACT'?1:0.5;
  const def=buildings.buildings?.medical_bay?.levels?.[med.level]??{};
  hpPerHourBonus=Math.floor(Number(def.passive_hp_per_hour_bonus??0)*mult);
  radPerHourBonus=Number(def.rad_clean_per_hour??0)*mult;
  medHealBonusPct=Math.floor(Number(def.med_heal_bonus_pct??0)*mult);
 }
 if(bar&&bar.status==='ACTIVE'&&bar.level>0){
  const mult=bar.condition==='INTACT'?1:0.5;
  const def=buildings.buildings?.barracks?.levels?.[bar.level]??{};
  staminaPerHourBonus=Math.floor(Number(def.passive_stamina_per_hour_bonus??0)*mult);
 }
 const maintResidents=Number((db.db.prepare("SELECT COUNT(*) n FROM residents WHERE world_id=? AND status='ACTIVE' AND job_role='MAINTENANCE'").get(worldId) as any)?.n??0);
 const maintenancePerHour=wb&&wb.status==='ACTIVE'&&wb.level>=1?2+maintResidents*2:0;
 return {hpPerHourBonus,staminaPerHourBonus,radPerHourBonus,medHealBonusPct,maintenancePerHour};
}
export function syncStationCaps(db:GameDatabase,worldId:string):{water_max:number;food_max:number;power_max:number;defense_max:number}{
 const baseDefMax=Number(resourcesCfg?.caps?.base_defense_max??40);
 const baseWaterMax=Number(resourcesCfg?.caps?.water_max??100);
 const baseFoodMax=Number(resourcesCfg?.caps?.food_max??100);
 const basePowerMax=Number(resourcesCfg?.caps?.power_max??100);
 const solar=getStationBuildingRow(db,worldId,'solar_grid');
 const solarLv=Math.max(1,Math.min(MAX_BUILDING_LEVEL,Number(solar?.level??1)));
 const solarDefBonus=Number(buildings.buildings?.solar_grid?.levels?.[solarLv]?.defense_max_bonus??15);
 const fort=getStationBuildingRow(db,worldId,'bunker_fortification');
 const fortDefBonus=fort&&fort.level>0?Number(buildings.buildings?.bunker_fortification?.levels?.[fort.level]?.defense_max_bonus??0):0;
 const depot=getStationBuildingRow(db,worldId,'storage_depot');
 const capBonus=depot&&depot.level>0?Number(buildings.buildings?.storage_depot?.levels?.[depot.level]?.resource_cap_bonus??0):0;
 const water_max=baseWaterMax+capBonus;
 const food_max=baseFoodMax+capBonus;
 const power_max=basePowerMax+capBonus;
 const defense_max=baseDefMax+solarDefBonus+fortDefBonus;
 db.db.prepare('UPDATE base_resources SET water_max=?,food_max=?,power_max=?,defense_max=? WHERE world_id=?').run(water_max,food_max,power_max,defense_max,worldId);
 return {water_max,food_max,power_max,defense_max};
}
export function syncDefenseMax(db:GameDatabase,worldId:string):number{
 return syncStationCaps(db,worldId).defense_max;
}
export function getWorkbenchRepairDiscountPct(db:GameDatabase,worldId:string):number{
 const wb=getStationBuildingRow(db,worldId,'workbench');
 const lv=wb?Math.max(1,Math.min(MAX_BUILDING_LEVEL,Number(wb.level??1))):1;
 if(wb&&wb.status==='PAUSED_HIBERNATION')return 0;
 const mult=wb&&wb.condition!=='INTACT'?0.5:1;
 return Math.round(Number(buildings.buildings?.workbench?.levels?.[lv]?.repair_discount_pct??0)*mult);
}
export function getDirectRepairCost(db:GameDatabase,worldId:string,gear:{rarity?:string;durability:number;max_durability:number}):{items:Record<string,number>;discountPct:number;missing:number}{
 const missing=Math.max(0,Number(gear.max_durability)-Number(gear.durability));
 const discountPct=getWorkbenchRepairDiscountPct(db,worldId);
 if(missing<=0)return {items:{},discountPct,missing:0};
 const discountMult=Math.max(0.35,1-discountPct/100);
 const rar=String(gear.rarity||'common').toLowerCase();
 if(missing<=6){
  return {items:rar==='epic'||rar==='rare'?{alloy_plate:1}:{scrap_metal:1},discountPct,missing};
 }
 const items:Record<string,number>={};
 if(rar==='epic'){
  items.alloy_plate=Math.max(1,Math.round(Math.ceil(missing/16)*2*discountMult));
  items.electronic_parts=Math.max(1,Math.round(Math.ceil(missing/24)*discountMult));
 }else if(rar==='rare'){
  items.scrap_metal=Math.max(1,Math.round(Math.ceil(missing/10)*2*discountMult));
  items.alloy_plate=Math.max(1,Math.round(Math.ceil(missing/20)*discountMult));
 }else if(rar==='uncommon'){
  items.scrap_metal=Math.max(1,Math.round(Math.ceil(missing/10)*2*discountMult));
  items.cloth=Math.max(1,Math.round(Math.ceil(missing/14)*discountMult));
 }else{
  items.scrap_metal=Math.max(1,Math.round(Math.ceil(missing/12)*2*discountMult));
  items.cloth=Math.max(1,Math.round(Math.ceil(missing/18)*discountMult));
 }
 return {items,discountPct,missing};
}
export function getGearSalvageYield(rarity:string):Record<string,number>{
 const rar=String(rarity||'common').toLowerCase();
 if(rar==='epic')return {alloy_plate:4,electronic_parts:2,cloth:2};
 if(rar==='rare')return {scrap_metal:3,alloy_plate:2,electronic_parts:1};
 if(rar==='uncommon')return {scrap_metal:3,cloth:2};
 return {scrap_metal:2,cloth:1};
}
export function getScavengerPassiveRecoveryInfo(scav:any,resources:any,stationBonuses?:{hpPerHourBonus:number;staminaPerHourBonus:number;radPerHourBonus:number;maintenancePerHour?:number}){
 const isIdleLiving=scav.status==='IDLE'&&Number(scav.hp)>0;
 const waterStasis=Boolean(resources?.water_stasis);
 const foodStasis=Boolean(resources?.food_stasis);
 const powerStasis=Boolean(resources?.power_stasis);
 const maxHp=Math.max(1,Number(scav.max_hp??100));
 const radVal=Number(scav.radiation??0);
 const hpCapPenaltyPct=radVal>=90?30:radVal>=60?20:0;
 const effectiveMaxHp=Math.max(15,Math.round(maxHp*(1-hpCapPenaltyPct/100)));
 const maxStamina=Math.max(1,Number(scav.max_stamina??100));
 const staminaCap=foodStasis?Math.min(70,maxStamina):maxStamina;
 const hpCap=effectiveMaxHp;
 const moraleCap=80;
 const radStamMult=radVal>=90?0.25:radVal>=60?0.5:radVal>=30?0.7:1;
 const hpRate=((waterStasis&&foodStasis)?1:2)+Number(stationBonuses?.hpPerHourBonus??0);
 const staminaRate=Math.max(1,Math.round((6+Number(stationBonuses?.staminaPerHourBonus??0))*radStamMult));
 const moraleRate=2;
 const radRate=waterStasis?0:2+Number(stationBonuses?.radPerHourBonus??0);
 const maintRate=powerStasis?0:Number(stationBonuses?.maintenancePerHour??0);
 const needsStamina=Number(scav.stamina)<staminaCap;
 const needsHp=Number(scav.hp)<hpCap;
 const needsMorale=Number(scav.morale)<moraleCap;
 const needsRad=Number(scav.radiation)>0&&radRate>0;
 const recovering=isIdleLiving&&(needsStamina||needsHp||needsMorale||needsRad);
 return {active:recovering,stamina_cap:staminaCap,hp_cap:hpCap,morale_cap:moraleCap,hp_cap_penalty_pct:hpCapPenaltyPct,rates:{stamina_per_hour:staminaRate,hp_per_hour:hpRate,morale_per_hour:moraleRate,rad_per_hour:radRate,maintenance_per_hour:maintRate},needs:{stamina:needsStamina,hp:needsHp,morale:needsMorale,radiation:needsRad},slowed_by_stasis:waterStasis||foodStasis};
}
export function applyPassiveBaseRecovery(db:GameDatabase,worldId:string,simNow:number):number{
 return db.transaction(()=>{
  const res=db.db.prepare('SELECT water_stasis,food_stasis,power_stasis FROM base_resources WHERE world_id=?').get(worldId) as any;
  if(!res)return 0;
  const waterStasis=Boolean(res.water_stasis);
  const foodStasis=Boolean(res.food_stasis);
  const powerStasis=Boolean(res.power_stasis);
  const bonuses=getStationRecoveryBonuses(db,worldId);
  const D=7_200_000;
  const hpNum=(((waterStasis&&foodStasis)?1:2)+bonuses.hpPerHourBonus)*2;
  const baseStaminaNum=(6+bonuses.staminaPerHourBonus)*2;
  const radNum=waterStasis?0:Math.round((2+bonuses.radPerHourBonus)*2);
  const maintResidents=Number((db.db.prepare("SELECT COUNT(*) n FROM residents WHERE world_id=? AND status='ACTIVE' AND job_role='MAINTENANCE'").get(worldId) as any)?.n??0);
  const wbRow=getStationBuildingRow(db,worldId,'workbench');
  const canAutoMaint=!powerStasis&&Boolean(wbRow&&wbRow.level>=1&&wbRow.status==='ACTIVE');
  const discountPct=getWorkbenchRepairDiscountPct(db,worldId);
  const durPerScrap=Math.max(4,Math.round(6/Math.max(0.4,1-discountPct/100)));
  const maintRate=2+maintResidents*2;
  const rows=db.db.prepare('SELECT id,status,hp,max_hp,stamina,max_stamina,morale,radiation,injury_state,repair_priority,maintenance_dur_rem,updated_at_utc_ms,last_recovery_at_utc_ms,recovery_hp_rem,recovery_stamina_rem,recovery_morale_rem,recovery_rad_rem FROM scavengers WHERE world_id=? ORDER BY repair_priority DESC, id ASC').all(worldId) as any[];
  let updatedCount=0;
  for(const s of rows){
   const isIdleLiving=s.status==='IDLE'&&Number(s.hp)>0;
   if(!isIdleLiving){
    if(Number(s.last_recovery_at_utc_ms)!==simNow||Number(s.recovery_hp_rem)!==0||Number(s.recovery_stamina_rem)!==0||Number(s.recovery_morale_rem)!==0||Number(s.recovery_rad_rem)!==0||Number(s.maintenance_dur_rem||0)!==0){
     db.db.prepare('UPDATE scavengers SET last_recovery_at_utc_ms=?,recovery_hp_rem=0,recovery_stamina_rem=0,recovery_morale_rem=0,recovery_rad_rem=0,maintenance_dur_rem=0 WHERE id=?').run(simNow,s.id);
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
   const maxHp=Math.max(1,Number(s.max_hp??100));
   const radVal=Number(s.radiation??0);
   const hpCapPenaltyPct=radVal>=90?30:radVal>=60?20:0;
   const effectiveHpCap=Math.max(15,Math.round(maxHp*(1-hpCapPenaltyPct/100)));
   const maxStamina=Math.max(1,Number(s.max_stamina??100));
   const staminaCap=foodStasis?Math.min(70,maxStamina):maxStamina;
   const radStamMult=radVal>=90?0.25:radVal>=60?0.5:radVal>=30?0.7:1;
   const staminaNum=Math.max(1,Math.round(baseStaminaNum*radStamMult));
   const elapsedMs=simNow-anchor;
   let nextHp=Number(s.hp),nextHpRem=Math.round(Number(s.recovery_hp_rem||0));
   if(nextHp<effectiveHpCap){
    const total=nextHpRem+elapsedMs*hpNum;const gain=Math.floor(total/D);
    nextHp=Math.min(effectiveHpCap,nextHp+gain);nextHpRem=nextHp>=effectiveHpCap?0:total%D;
   }else{nextHpRem=0;}

   let nextStamina=Number(s.stamina),nextStaminaRem=Math.round(Number(s.recovery_stamina_rem||0));
   if(nextStamina<staminaCap){
    const total=nextStaminaRem+elapsedMs*staminaNum;const gain=Math.floor(total/D);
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

   let nextMaintRem=Math.round(Number(s.maintenance_dur_rem||0));
   let gearRepairedAmt=0;
   if(canAutoMaint){
    const wornGear=db.db.prepare('SELECT id,name,durability,max_durability FROM gear_items WHERE world_id=? AND is_equipped_by=? AND corpse_beacon_id IS NULL AND durability > 0 AND durability < max_durability ORDER BY (CAST(durability AS REAL)/MAX(1,max_durability)) ASC').all(worldId,s.id) as any[];
    const totalMissing=wornGear.reduce((sum,g)=>sum+Math.max(0,Number(g.max_durability)-Number(g.durability)),0);
    if(totalMissing>0){
     const totalUnits=nextMaintRem+elapsedMs*(maintRate*2);
     const readyPts=Math.floor(totalUnits/D);
     const scrapAvail=inventory(db,worldId,'scrap_metal');
     const usableScrap=Math.max(0,scrapAvail-5); // Giữ tối thiểu 5 Phế liệu dự trữ cho xây dựng/chế tạo
     if((readyPts>=durPerScrap||(readyPts>0&&readyPts>=totalMissing))&&usableScrap>=1){
      const maxByScrap=usableScrap*durPerScrap;
      const toApply=Math.min(readyPts,totalMissing,maxByScrap);
      if(toApply>0){
       const scrapSpent=Math.min(usableScrap,Math.max(1,Math.ceil(toApply/durPerScrap)));
       const spent=chargeItemsLogged(db,worldId,{scrap_metal:scrapSpent});
       let remPts=toApply;
       for(const wg of wornGear){
        if(remPts<=0)break;
        const miss=Number(wg.max_durability)-Number(wg.durability);
        const add=Math.min(miss,remPts);
        if(add>0){
         db.db.prepare('UPDATE gear_items SET durability=durability+? WHERE id=? AND world_id=?').run(add,wg.id,worldId);
         remPts-=add;
         gearRepairedAmt+=add;
        }
       }
       nextMaintRem=Math.max(0,totalUnits-gearRepairedAmt*D);
       recordSupplyLedger(db,{worldId,simTimestamp:simNow,sourceType:'STATION',sourceId:`auto-maint-${s.id}-${simNow}`,sourceTitle:`Bảo dưỡng tự động · ${s.name}`,spent,note:`+${gearRepairedAmt} độ bền`});
      }
     }else{
      nextMaintRem=usableScrap<=0?Math.min(totalUnits,durPerScrap*D):totalUnits;
     }
    }else{
     nextMaintRem=0;
    }
   }else{
    nextMaintRem=0;
   }

   const nextInjury=nextHp<=0?'DEAD':nextHp<=15?'CRITICAL_INJURY':nextHp<=30?'INJURED':'NONE';
   const statChanged=nextHp!==Number(s.hp)||nextStamina!==Number(s.stamina)||nextMorale!==Number(s.morale)||nextRad!==Number(s.radiation)||nextInjury!==String(s.injury_state||'NONE')||gearRepairedAmt>0;
   db.db.prepare('UPDATE scavengers SET hp=?,stamina=?,morale=?,radiation=?,injury_state=?,last_recovery_at_utc_ms=?,recovery_hp_rem=?,recovery_stamina_rem=?,recovery_morale_rem=?,recovery_rad_rem=?,maintenance_dur_rem=?,updated_at_utc_ms=CASE WHEN ? THEN ? ELSE updated_at_utc_ms END WHERE id=?').run(nextHp,nextStamina,nextMorale,nextRad,nextInjury,simNow,nextHpRem,nextStaminaRem,nextMoraleRem,nextRadRem,nextMaintRem,statChanged?1:0,simNow,s.id);
   if(statChanged)updatedCount++;
  }
  return updatedCount;
 });
}
function inventory(db:GameDatabase,w:string,id:string):number{return Number((db.db.prepare('SELECT quantity FROM inventory_items WHERE world_id=? AND item_id=?').get(w,id) as any)?.quantity??0);}
function chargeItems(db:GameDatabase,w:string,cost:Record<string,number>={}){for(const [id,qty] of Object.entries(cost)){const r=db.db.prepare('UPDATE inventory_items SET quantity=quantity-? WHERE world_id=? AND item_id=? AND quantity>=?').run(qty,w,id,qty);if(!r.changes)throw new Error(`Insufficient item ${id}`);}}
function chargeItemsLogged(db:GameDatabase,w:string,cost:Record<string,number>={}):SupplyEntryDelta[]{const deltas:SupplyEntryDelta[]=[];for(const [id,qty] of Object.entries(cost)){const q=Number(qty);if(q<=0)continue;const before=getInventoryQty(db,w,id);const r=db.db.prepare('UPDATE inventory_items SET quantity=quantity-? WHERE world_id=? AND item_id=? AND quantity>=?').run(q,w,id,q);if(!r.changes)throw new Error(`Insufficient item ${id}`);deltas.push(makeItemDelta(id,-q,before,before-q));}return deltas;}
function locks(db:GameDatabase,w:string):string[]{const r=db.db.prepare('SELECT * FROM base_resources WHERE world_id=?').get(w) as any;return getActionLocks({water_stasis:!!r.water_stasis,food_stasis:!!r.food_stasis,power_stasis:!!r.power_stasis});}
function log(db:GameDatabase,w:string,type:string,now:number,summary:string,facts:any,outcome:any={},leadershipTags:any[]=[]){const seed=(db.db.prepare('SELECT world_seed FROM worlds WHERE id=?').get(w) as any).world_seed;return new EventLedger(db).append({worldId:w,eventType:type,actorType:'COMMANDER',occurredAtUtcMs:now,seed,summaryShort:summary,facts,outcome,consequences:{},leadershipTags});}
function costPower(db:GameDatabase,w:string,power:number,_allowAtFloor=false,allowPowerStasis=false):SupplyEntryDelta|null{if(power>0&&locks(db,w).includes('building_upgrade')&&!allowPowerStasis)throw new Error('Power stasis locks power-consuming station actions');const before=power>0?getResourceSnapshot(db,w).power:0;const r=db.db.prepare('UPDATE base_resources SET power=power-? WHERE world_id=? AND power>=?').run(power,w,power);if(power&&!r.changes)throw new Error('Insufficient power');return power>0?makeResourceDelta('power',-power,before,before-power):null;}
export function buildOrUpgrade(db:GameDatabase,worldId:string,buildingId:string,nowUtcMs:number){const def=buildings.buildings[buildingId];if(!def)throw new Error(`Unknown building ${buildingId}`);return db.transaction(()=>{const b=db.db.prepare('SELECT * FROM buildings WHERE world_id=? AND building_id=?').get(worldId,buildingId) as any;const level=Number(b?.level??0);if(level>=MAX_BUILDING_LEVEL)throw new Error('Building already at maximum level');const next=level+1;const worldTier=getWorldTier(db,worldId);if(buildingId!=='command_core'&&next>worldTier)throw new Error(`Cần nâng Trung Tâm Chỉ Huy Trạm 09 lên Cấp ${next} trước khi nâng công trình này.`);const levelDef=def.levels[next];if(level===0&&!levelDef?.upgrade_cost){db.db.prepare('INSERT INTO buildings(world_id,building_id,level) VALUES(?,?,1)').run(worldId,buildingId);syncStationCaps(db,worldId);log(db,worldId,'BUILDING_BUILT',nowUtcMs,`Built ${buildingId}`,{buildingId,level:1});return {buildingId,level:1};}if(db.db.prepare("SELECT 1 FROM station_jobs WHERE world_id=? AND job_type='UPGRADE' AND status='IN_PROGRESS'").get(worldId))throw new Error('Another building upgrade is already in progress');if(locks(db,worldId).includes('building_upgrade'))throw new Error('Power stasis locks upgrades');const cost=levelDef.upgrade_cost??{items:{},power:0};const spent=chargeItemsLogged(db,worldId,cost.items);const pDelta=costPower(db,worldId,cost.power??0);if(pDelta)spent.push(pDelta);const duration=Number(levelDef.upgrade_duration_minutes);const id=`job-upgrade-${worldId}-${buildingId}-${nowUtcMs}`;db.db.prepare("INSERT INTO station_jobs(id,world_id,job_type,target_id,target_level,started_at_utc_ms,finishes_at_utc_ms,status,meta_json) VALUES(?,?,'UPGRADE',?,?,?,?,'IN_PROGRESS',?)").run(id,worldId,buildingId,next,nowUtcMs,nowUtcMs+duration*60_000,JSON.stringify({building_name:def.name,is_construction:level===0,cost,spent_deltas:spent}));recordSupplyLedger(db,{worldId,simTimestamp:nowUtcMs,sourceType:'STATION',sourceId:id,sourceTitle:level===0?`Xây dựng ${def.name} → Cấp 1`:`Nâng cấp ${def.name} → Cấp ${next}`,spent});return {buildingId,level,jobId:id,started:true,finishes_at_utc_ms:nowUtcMs+duration*60_000,duration_minutes:duration};});}
export function repairBuilding(db:GameDatabase,worldId:string,buildingId:string,nowUtcMs:number){return db.transaction(()=>{const b=db.db.prepare('SELECT * FROM buildings WHERE world_id=? AND building_id=?').get(worldId,buildingId) as any;if(!b||b.condition==='INTACT')throw new Error('Building is not damaged');const cost=buildings.condition_rules.repair_costs[b.condition][b.level];const spent=chargeItemsLogged(db,worldId,cost.items);const pDelta=costPower(db,worldId,cost.power??0,false,true);if(pDelta)spent.push(pDelta);db.db.prepare("UPDATE buildings SET condition='INTACT',status='ACTIVE' WHERE world_id=? AND building_id=?").run(worldId,buildingId);const bName=buildings.buildings[buildingId]?.name||buildingId;recordSupplyLedger(db,{worldId,simTimestamp:nowUtcMs,sourceType:'STATION',sourceId:`repair-${buildingId}`,sourceTitle:`Sửa chữa ${bName}`,spent});log(db,worldId,'BUILDING_REPAIRED',nowUtcMs,`Repaired ${buildingId}`,{buildingId,condition:b.condition,cost});return {buildingId,condition:'INTACT'};});}
export function fortifyBase(db:GameDatabase,worldId:string,nowUtcMs:number){return db.transaction(()=>{const r=db.db.prepare('SELECT defense,defense_max FROM base_resources WHERE world_id=?').get(worldId) as any;if(Number(r.defense)>=Number(r.defense_max))throw new Error('Defense already at maximum');const beforeDef=Number(r.defense);const spent=chargeItemsLogged(db,worldId,FORTIFY_COST.items);const pDelta=costPower(db,worldId,FORTIFY_COST.power,true);if(pDelta)spent.push(pDelta);const defense=Math.min(r.defense_max,beforeDef+FORTIFY_COST.defense_gain);db.db.prepare('UPDATE base_resources SET defense=? WHERE world_id=?').run(defense,worldId);recordSupplyLedger(db,{worldId,simTimestamp:nowUtcMs,sourceType:'STATION',sourceId:'fortify',sourceTitle:'Gia cố phòng thủ Trạm 09',spent,gained:defense>beforeDef?[makeResourceDelta('defense',defense-beforeDef,beforeDef,defense)]:[]});log(db,worldId,'BASE_FORTIFIED',nowUtcMs,'Fortified Trạm 09',{cost:FORTIFY_COST},{defense});return {defense};});}
export function craftItem(db:GameDatabase,worldId:string,recipeId:string,nowUtcMs:number,batchCount=1){const recipe=recipes[recipeId];if(!recipe)throw new Error(`Unknown recipe ${recipeId}`);const count=Math.max(1,Math.min(20,Math.floor(Number(batchCount)||1)));return db.transaction(()=>{if(db.db.prepare("SELECT 1 FROM station_jobs WHERE world_id=? AND job_type='CRAFT' AND status='IN_PROGRESS'").get(worldId))throw new Error('Another craft job is already in progress');const totalPower=Number(recipe.power_cost??0)*count;if(totalPower>0&&locks(db,worldId).includes('building_upgrade'))throw new Error('Power stasis blocks crafting');const bench=db.db.prepare("SELECT level FROM buildings WHERE world_id=? AND building_id='workbench'").get(worldId) as any;if(Number(bench?.level??0)<recipe.workbench_tier)throw new Error('Workbench tier too low');const scaledIngredients:Record<string,number>={};for(const [k,v] of Object.entries(recipe.ingredients??{})){scaledIngredients[k]=Number(v)*count;}const spent=chargeItemsLogged(db,worldId,scaledIngredients);const pDelta=costPower(db,worldId,totalPower);if(pDelta)spent.push(pDelta);const duration=Number(recipe.craft_duration_minutes)*count;const totalOut=Number(recipe.output_qty)*count;const id=`job-craft-${worldId}-${recipeId}-${nowUtcMs}`;db.db.prepare("INSERT INTO station_jobs(id,world_id,job_type,target_id,quantity,started_at_utc_ms,finishes_at_utc_ms,status,meta_json) VALUES(?,?,'CRAFT',?,?,?,?, 'IN_PROGRESS',?)").run(id,worldId,recipeId,totalOut,nowUtcMs,nowUtcMs+duration*60_000,JSON.stringify({output_item:recipe.output_item,output_qty:totalOut,batch_count:count,ingredients:scaledIngredients,power_cost:totalPower,spent_deltas:spent}));return {recipeId,jobId:id,started:true,finishes_at_utc_ms:nowUtcMs+duration*60_000,duration_minutes:duration,output_item:recipe.output_item,output_qty:totalOut,batch_count:count};});}
export function normalizeGearSlot(slot:string):'weapon'|'helmet'|'armor'|'boots'|'accessory'{
 const s=String(slot||'').toLowerCase();
 if(s==='weapon'||s==='helmet'||s==='armor'||s==='boots'||s==='accessory')return s;
 return 'accessory';
}
export function equipGear(db:GameDatabase,worldId:string,scavengerId:string,gearId:string,nowUtcMs:number){return db.transaction(()=>{const scav=db.db.prepare('SELECT id,status,hp FROM scavengers WHERE id=? AND world_id=?').get(scavengerId,worldId) as any;if(!scav||scav.status!=='IDLE'||Number(scav.hp)<=0)throw new Error('Scavenger must be IDLE to equip gear');const g=db.db.prepare('SELECT * FROM gear_items WHERE id=? AND world_id=?').get(gearId,worldId) as any;if(!g||g.durability<=0)throw new Error('Gear unavailable or broken');if(g.corpse_beacon_id)throw new Error('Gear is lost on a corpse beacon and must be recovered first');if(g.is_equipped_by&&g.is_equipped_by!==scavengerId){const holder=db.db.prepare('SELECT id,status,hp FROM scavengers WHERE id=? AND world_id=?').get(g.is_equipped_by,worldId) as any;if(holder&&holder.status!=='IDLE')throw new Error('Cannot take gear equipped by an active Scavenger on expedition');}const normSlot=normalizeGearSlot(g.slot);if(g.slot!==normSlot)db.db.prepare('UPDATE gear_items SET slot=? WHERE id=?').run(normSlot,gearId);db.db.prepare("UPDATE gear_items SET is_equipped_by=NULL WHERE world_id=? AND is_equipped_by=? AND (LOWER(slot)=? OR (?='accessory' AND LOWER(slot)='utility'))").run(worldId,scavengerId,normSlot,normSlot);db.db.prepare('UPDATE gear_items SET is_equipped_by=?, slot=? WHERE id=?').run(scavengerId,normSlot,gearId);log(db,worldId,'GEAR_EQUIPPED',nowUtcMs,`Equipped ${gearId}`,{scavengerId,gearId,slot:normSlot});return {gearId,slot:normSlot};});}
export function unequipGear(db:GameDatabase,worldId:string,scavengerId:string,gearId:string,nowUtcMs:number){return db.transaction(()=>{const scav=db.db.prepare('SELECT id,status,hp FROM scavengers WHERE id=? AND world_id=?').get(scavengerId,worldId) as any;if(!scav)throw new Error('Unknown Scavenger');if(scav.status!=='IDLE'||Number(scav.hp)<=0)throw new Error('Scavenger must be IDLE to unequip gear');const res=db.db.prepare('UPDATE gear_items SET is_equipped_by=NULL WHERE id=? AND world_id=? AND is_equipped_by=?').run(gearId,worldId,scavengerId);if(!res.changes)throw new Error('Gear is not equipped by this Scavenger');log(db,worldId,'GEAR_UNEQUIPPED',nowUtcMs,`Unequipped ${gearId}`,{scavengerId,gearId});return {gearId,equipped:false};});}
const GEAR_RARITY_SCORE:Record<string,number>={LEGENDARY:40,EPIC:28,RARE:18,UNCOMMON:10,COMMON:0};
function scoreGearForQuickEquip(g:any):number{
 const dur=Number(g?.durability??0);
 if(dur<=0)return -1;
 const maxDur=Math.max(1,Number(g?.max_durability??dur));
 let aff:Record<string,unknown>={};
 try{aff=typeof g.affixes_json==='string'?JSON.parse(g.affixes_json||'{}'):(g.affixes_json||{});}catch{aff={};}
 let statScore=0;
 for(const [k,v] of Object.entries(aff)){
  const n=Number(v??0);
  if(!Number.isFinite(n))continue;
  if(k==='combat_power')statScore+=n*3;
  else if(k==='evasion'||k==='rad_resist')statScore+=n*2;
  else if(k==='hp_bonus'||k==='stamina_bonus')statScore+=n*0.5;
  else statScore+=n*1.5;
 }
 const rarScore=GEAR_RARITY_SCORE[String(g?.rarity||'COMMON').toUpperCase()]??0;
 return statScore+rarScore+(dur/maxDur)*4;
}
export function quickEquipBestGear(db:GameDatabase,worldId:string,scavengerId:string,nowUtcMs:number){
 return db.transaction(()=>{
  const scav=db.db.prepare('SELECT id,name,status,hp FROM scavengers WHERE id=? AND world_id=?').get(scavengerId,worldId) as any;
  if(!scav)throw new Error('Unknown Scavenger');
  if(scav.status!=='IDLE'||Number(scav.hp)<=0)throw new Error('Scavenger must be IDLE to equip gear');
  const equippedRows=db.db.prepare('SELECT * FROM gear_items WHERE world_id=? AND is_equipped_by=?').all(worldId,scavengerId) as any[];
  const warehouseRows=db.db.prepare('SELECT * FROM gear_items WHERE world_id=? AND is_equipped_by IS NULL AND corpse_beacon_id IS NULL AND durability>0').all(worldId) as any[];
  const bySlotCur=new Map<string,any>();
  for(const g of equippedRows)bySlotCur.set(normalizeGearSlot(g.slot),g);
  const bySlotPool=new Map<string,any[]>();
  for(const g of warehouseRows){
   const slot=normalizeGearSlot(g.slot);
   const list=bySlotPool.get(slot)??[];
   list.push(g);
   bySlotPool.set(slot,list);
  }
  const slots:Array<'weapon'|'helmet'|'armor'|'boots'|'accessory'>=['weapon','helmet','armor','boots','accessory'];
  const equipped:Array<{slot:string;gearId:string;name:string;replacedId:string|null}>=[];
  for(const slot of slots){
   const pool=bySlotPool.get(slot);
   if(!pool||pool.length===0)continue;
   pool.sort((a,b)=>scoreGearForQuickEquip(b)-scoreGearForQuickEquip(a));
   const best=pool[0];
   const cur=bySlotCur.get(slot)??null;
   const bestScore=scoreGearForQuickEquip(best);
   const curScore=cur?scoreGearForQuickEquip(cur):-1;
   if(!cur||Number(cur.durability)<=0||bestScore>curScore){
    if(cur)db.db.prepare('UPDATE gear_items SET is_equipped_by=NULL WHERE id=? AND world_id=?').run(cur.id,worldId);
    db.db.prepare('UPDATE gear_items SET is_equipped_by=?, slot=? WHERE id=? AND world_id=?').run(scavengerId,slot,best.id,worldId);
    equipped.push({slot,gearId:best.id,name:best.name,replacedId:cur?.id??null});
   }
  }
  if(equipped.length===0){
   return {scavengerId,equippedCount:0,equipped:[],banner_message:`${scav.name} đã mang bộ trang bị tốt nhất hiện có trong kho.`};
  }
  const msg=`Đã mặc nhanh ${equipped.length} trang bị tốt nhất cho ${scav.name}.`;
  log(db,worldId,'GEAR_QUICK_EQUIPPED',nowUtcMs,msg,{scavengerId,equippedCount:equipped.length,equipped},{equippedCount:equipped.length,telegraph_esp32:msg});
  return {scavengerId,equippedCount:equipped.length,equipped,banner_message:msg};
 });
}
export function unequipAllGear(db:GameDatabase,worldId:string,scavengerId:string,nowUtcMs:number){
 return db.transaction(()=>{
  const scav=db.db.prepare('SELECT id,name,status,hp FROM scavengers WHERE id=? AND world_id=?').get(scavengerId,worldId) as any;
  if(!scav)throw new Error('Unknown Scavenger');
  if(scav.status!=='IDLE'||Number(scav.hp)<=0)throw new Error('Scavenger must be IDLE to unequip gear');
  const equippedRows=db.db.prepare('SELECT id,name FROM gear_items WHERE world_id=? AND is_equipped_by=?').all(worldId,scavengerId) as any[];
  if(equippedRows.length===0){
   return {scavengerId,unequippedCount:0,banner_message:`${scav.name} hiện không mang trang bị nào.`};
  }
  db.db.prepare('UPDATE gear_items SET is_equipped_by=NULL WHERE world_id=? AND is_equipped_by=?').run(worldId,scavengerId);
  const msg=`Đã tháo nhanh ${equippedRows.length} trang bị của ${scav.name} về kho Trạm 09.`;
  log(db,worldId,'GEAR_UNEQUIPPED_ALL',nowUtcMs,msg,{scavengerId,unequippedCount:equippedRows.length,gearIds:equippedRows.map(g=>g.id)},{unequippedCount:equippedRows.length,telegraph_esp32:msg});
  return {scavengerId,unequippedCount:equippedRows.length,banner_message:msg};
 });
}
export function healScavenger(db:GameDatabase,worldId:string,scavengerId:string,itemId:string,nowUtcMs:number){
 const item=itemConfig[itemId];const eff=item?.effects;
 if(!eff||(eff.hp===undefined&&eff.stamina===undefined&&eff.radiation===undefined&&eff.morale===undefined))throw new Error('Item has no recovery effects');
 return db.transaction(()=>{
  const scav=db.db.prepare('SELECT * FROM scavengers WHERE id=? AND world_id=?').get(scavengerId,worldId) as any;
  if(!scav)throw new Error('Unknown Scavenger');
  if(scav.status==='DEAD'||Number(scav.hp)<=0)throw new Error('Cannot heal a deceased Scavenger');
  if(scav.status!=='IDLE')throw new Error('Scavenger must be IDLE to heal');
  const spent=chargeItemsLogged(db,worldId,{[itemId]:1});
  const bgMod=bgConfig[scav.background_id]?.modifiers??{};
  const perks=parsePerks(scav.passive_perks_json);
  const medBonusPct=Number(bgMod.med_heal_bonus_pct??0)+getPerkEffectSum(perks,'med_heal_bonus_pct')+getStationRecoveryBonuses(db,worldId).medHealBonusPct;
  const medMult=1+medBonusPct/100;
  const maxHp=Math.max(1,Number(scav.max_hp??100));
  const maxStamina=Math.max(1,Number(scav.max_stamina??100));
  const hpGain=eff.hp?Math.round(Number(eff.hp)*medMult):0;
  const radDelta=eff.radiation?Math.round(Number(eff.radiation)*medMult):0;
  const radiation=Math.max(0,Number(scav.radiation)+radDelta);
  const hpCapPenaltyPct=radiation>=90?30:radiation>=60?20:0;
  const effectiveHpCap=Math.max(15,Math.round(maxHp*(1-hpCapPenaltyPct/100)));
  const hp=Math.min(effectiveHpCap,Number(scav.hp)+hpGain);
  const stamina=Math.min(maxStamina,Number(scav.stamina)+(eff.stamina??0));
  const morale=Math.min(100,Number(scav.morale)+(eff.morale??0));
  const injuryState=hp<=0?'DEAD':hp<=15?'CRITICAL_INJURY':hp<=30?'INJURED':'NONE';
  db.db.prepare('UPDATE scavengers SET hp=?,stamina=?,radiation=?,morale=?,injury_state=?,updated_at_utc_ms=? WHERE id=?').run(hp,stamina,radiation,morale,injuryState,nowUtcMs,scavengerId);
  recordSupplyLedger(db,{worldId,simTimestamp:nowUtcMs,sourceType:'STATION',sourceId:`heal-${scavengerId}`,sourceTitle:`Điều trị cho ${scav.name}`,spent});
  log(db,worldId,'SCAVENGER_HEALED',nowUtcMs,`Used ${itemId}`,{scavengerId,itemId,medBonusPct},{hp,stamina,radiation,morale,injuryState});
  return {hp,max_hp:maxHp,effective_max_hp:effectiveHpCap,stamina,max_stamina:maxStamina,radiation,morale,injury_state:injuryState,medBonusPct};
 });
}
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
  const spent=chargeItemsLogged(db,worldId,costObj);
  const water=Math.min(Number(cur.water_max),Number(cur.water)+totalBaseWater);
  const food=Math.min(Number(cur.food_max),Number(cur.food)+totalBaseFood);
  const power=Math.min(Number(cur.power_max),Number(cur.power)+totalBasePower);
  const prevFlags={water_stasis:!!cur.water_stasis,food_stasis:!!cur.food_stasis,power_stasis:!!cur.power_stasis};
  const flags=recomputeStasis({water,food,power,...prevFlags});
  db.db.prepare('UPDATE base_resources SET water=?,food=?,power=?,water_stasis=?,food_stasis=?,power_stasis=?,is_hibernating=? WHERE world_id=?').run(water,food,power,+flags.water_stasis,+flags.food_stasis,+flags.power_stasis,+flags.is_hibernating,worldId);
  db.db.prepare("UPDATE buildings SET status=CASE WHEN ?=1 AND building_id<>'solar_grid' THEN 'PAUSED_HIBERNATION' ELSE 'ACTIVE' END WHERE world_id=?").run(+flags.power_stasis,worldId);
  const gained={water:water-Number(cur.water),food:food-Number(cur.food),power:power-Number(cur.power)};
  const gainedDeltas:SupplyEntryDelta[]=[];
  if(gained.water>0)gainedDeltas.push(makeResourceDelta('water',gained.water,Number(cur.water),water));
  if(gained.food>0)gainedDeltas.push(makeResourceDelta('food',gained.food,Number(cur.food),food));
  if(gained.power>0)gainedDeltas.push(makeResourceDelta('power',gained.power,Number(cur.power),power));
  recordSupplyLedger(db,{worldId,simTimestamp:nowUtcMs,sourceType:'STATION',sourceId:'resupply',sourceTitle:'Tiếp tế tài nguyên Trạm 09',spent,gained:gainedDeltas});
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
  const gear=db.db.prepare('SELECT id,name,slot,durability,max_durability,is_equipped_by,corpse_beacon_id FROM gear_items WHERE id=? AND world_id=?').get(gearId,worldId) as any;
  if(!gear)throw new Error('Unknown gear item');
  if(gear.corpse_beacon_id)throw new Error('Gear is lost on a corpse beacon and must be recovered first');
  if(gear.is_equipped_by){
   const holder=db.db.prepare('SELECT id,status FROM scavengers WHERE id=? AND world_id=?').get(gear.is_equipped_by,worldId) as any;
   if(holder&&holder.status!=='IDLE')throw new Error('Scavenger must be IDLE to repair equipped gear');
  }
  const curDur=Number(gear.durability),maxDur=Number(gear.max_durability);
  if(curDur>=maxDur)throw new Error('Gear is already at maximum durability');
  const hasIdleMechanic=Boolean(db.db.prepare("SELECT 1 FROM scavengers WHERE world_id=? AND background_id='mechanic' AND status='IDLE' AND hp>0 LIMIT 1").get(worldId));
  const holderIsMechanic=gear.is_equipped_by?Boolean(db.db.prepare("SELECT 1 FROM scavengers WHERE id=? AND background_id='mechanic'").get(gear.is_equipped_by)):false;
  const repairBonusPct=(hasIdleMechanic||holderIsMechanic)?Number(bgConfig.mechanic?.modifiers?.repair_bonus_pct??0):0;
  const effectivePool=Math.round(gain*(1+repairBonusPct/100));
  const spent=chargeItemsLogged(db,worldId,{repair_kit:1});
  const primaryAdd=Math.min(maxDur-curDur,effectivePool);
  const nextDur=curDur+primaryAdd;
  db.db.prepare('UPDATE gear_items SET durability=? WHERE id=? AND world_id=?').run(nextDur,gearId,worldId);
  let poolLeft=effectivePool-primaryAdd;
  let spilloverRepaired=0;
  const repairedOther:Array<{gearId:string;name:string;repaired:number}>=[];
  if(poolLeft>0&&gear.is_equipped_by){
   const siblingGear=db.db.prepare('SELECT id,name,durability,max_durability FROM gear_items WHERE world_id=? AND is_equipped_by=? AND id<>? AND corpse_beacon_id IS NULL AND durability < max_durability ORDER BY (CAST(durability AS REAL)/MAX(1,max_durability)) ASC').all(worldId,gear.is_equipped_by,gearId) as any[];
   for(const sg of siblingGear){
    if(poolLeft<=0)break;
    const miss=Number(sg.max_durability)-Number(sg.durability);
    const add=Math.min(miss,poolLeft);
    if(add>0){
     db.db.prepare('UPDATE gear_items SET durability=durability+? WHERE id=? AND world_id=?').run(add,sg.id,worldId);
     poolLeft-=add;
     spilloverRepaired+=add;
     repairedOther.push({gearId:sg.id,name:sg.name,repaired:add});
    }
   }
  }
  const totalRepaired=primaryAdd+spilloverRepaired;
  const message=spilloverRepaired>0
   ?`Đã sửa ${gear.name} (+${primaryAdd} → ${nextDur}/${maxDur}) & phân bổ +${spilloverRepaired} độ bền sang ${repairedOther.length} món cùng bộ.`
   :`Đã sửa ${gear.name} (+${primaryAdd} độ bền → ${nextDur}/${maxDur}).`;
  recordSupplyLedger(db,{worldId,simTimestamp:nowUtcMs,sourceType:'STATION',sourceId:gearId,sourceTitle:`Sửa trang bị · ${gear.name}`,spent,note:`+${totalRepaired} độ bền`});
  log(db,worldId,'GEAR_REPAIRED',nowUtcMs,message,{gearId,itemId:'repair_kit',from:curDur,to:nextDur,repairBonusPct,poolBudget:effectivePool,repairedOther},{durability:nextDur,max_durability:maxDur,repaired:primaryAdd,totalRepaired,spilloverRepaired,poolBudget:effectivePool,telegraph_esp32:message});
  return {gearId,name:gear.name,durability:nextDur,max_durability:maxDur,repaired:primaryAdd,totalRepaired,spilloverRepaired,poolBudget:effectivePool,repairBonusPct,banner_message:message};
 });
}
export function repairAllGear(db:GameDatabase,worldId:string,nowUtcMs:number){
 const kit=itemConfig['repair_kit'];
 const gain=Number(kit?.effects?.repair_gear_durability??0);
 if(gain<=0)throw new Error('repair_kit has no durability effect');
 return db.transaction(()=>{
  const kitsAvailable=inventory(db,worldId,'repair_kit');
  if(kitsAvailable<=0)throw new Error('Insufficient item repair_kit');
  const allGear=db.db.prepare(`
    SELECT g.id,g.name,g.slot,g.durability,g.max_durability,g.is_equipped_by,s.status AS holder_status,s.background_id AS holder_bg,COALESCE(s.repair_priority,0) AS repair_priority
    FROM gear_items g
    LEFT JOIN scavengers s ON s.id=g.is_equipped_by AND s.world_id=g.world_id
    WHERE g.world_id=? AND g.corpse_beacon_id IS NULL AND g.durability < g.max_durability
  `).all(worldId) as any[];
  const eligible=allGear
    .filter(g=>!g.is_equipped_by||g.holder_status==='IDLE')
    .sort((a,b)=>{
      const aPrio=Number(a.repair_priority??0),bPrio=Number(b.repair_priority??0);
      if(aPrio!==bPrio)return bPrio-aPrio;
      const aEq=a.is_equipped_by?0:1,bEq=b.is_equipped_by?0:1;
      if(aEq!==bEq)return aEq-bEq;
      return (Number(a.durability)/Math.max(1,Number(a.max_durability)))-(Number(b.durability)/Math.max(1,Number(b.max_durability)));
    });
  if(eligible.length===0)throw new Error('Gear is already at maximum durability');
  const hasIdleMechanic=Boolean(db.db.prepare("SELECT 1 FROM scavengers WHERE world_id=? AND background_id='mechanic' AND status='IDLE' AND hp>0 LIMIT 1").get(worldId));
  const bonusPct=(hasIdleMechanic||eligible.some(g=>g.holder_bg==='mechanic'))?Number(bgConfig.mechanic?.modifiers?.repair_bonus_pct??0):0;
  const perKit=Math.max(1,Math.round(gain*(1+bonusPct/100)));
  const totalMissing=eligible.reduce((sum,g)=>sum+Math.max(0,Number(g.max_durability)-Number(g.durability)),0);
  const kitsUsed=Math.min(kitsAvailable,Math.max(1,Math.ceil(totalMissing/perKit)));
  let poolLeft=kitsUsed*perKit;
  const repairedItems:Array<{gearId:string;name:string;from:number;to:number;max_durability:number;repaired:number}>=[];
  for(const g of eligible){
   if(poolLeft<=0)break;
   const cur=Number(g.durability),max=Number(g.max_durability);
   const add=Math.min(max-cur,poolLeft);
   if(add<=0)continue;
   const next=cur+add;
   db.db.prepare('UPDATE gear_items SET durability=? WHERE id=? AND world_id=?').run(next,g.id,worldId);
   poolLeft-=add;
   repairedItems.push({gearId:g.id,name:g.name,from:cur,to:next,max_durability:max,repaired:add});
  }
  const spent=chargeItemsLogged(db,worldId,{repair_kit:kitsUsed});
  const msg=`Đã phân bổ ${kitsUsed} bộ đồ nghề (${kitsUsed*perKit}đ) sửa ${repairedItems.length} trang bị.`;
  recordSupplyLedger(db,{worldId,simTimestamp:nowUtcMs,sourceType:'STATION',sourceId:`repair-all-${nowUtcMs}`,sourceTitle:`Sửa toàn bộ trang bị (${repairedItems.length} món)`,spent,note:repairedItems.map(x=>`${x.name}: ${x.from}→${x.to}`).join(', ').slice(0,180)});
  log(db,worldId,'GEAR_REPAIRED_ALL',nowUtcMs,msg,{kitsUsed,repairedCount:repairedItems.length},{repairedItems,telegraph_esp32:msg});
  return {kitsUsed,repairedCount:repairedItems.length,repairedItems,remainingDamaged:Math.max(0,eligible.length-repairedItems.filter(x=>x.to>=x.max_durability).length),banner_message:msg};
 });
}
export function repairGearDirect(db:GameDatabase,worldId:string,gearId:string,nowUtcMs:number){
 return db.transaction(()=>{
  const gear=db.db.prepare('SELECT id,name,slot,rarity,durability,max_durability,is_equipped_by,corpse_beacon_id FROM gear_items WHERE id=? AND world_id=?').get(gearId,worldId) as any;
  if(!gear)throw new Error('Unknown gear item');
  if(gear.corpse_beacon_id)throw new Error('Gear is lost on a corpse beacon and must be recovered first');
  if(gear.is_equipped_by){
   const holder=db.db.prepare('SELECT id,status FROM scavengers WHERE id=? AND world_id=?').get(gear.is_equipped_by,worldId) as any;
   if(holder&&holder.status!=='IDLE')throw new Error('Scavenger must be IDLE to repair equipped gear');
  }
  const cur=Number(gear.durability),max=Number(gear.max_durability);
  if(cur<=0)throw new Error('Broken gear requires a repair kit');
  if(cur>=max)throw new Error('Gear is already at maximum durability');
  const cost=getDirectRepairCost(db,worldId,gear);
  const spent=chargeItemsLogged(db,worldId,cost.items);
  db.db.prepare('UPDATE gear_items SET durability=? WHERE id=? AND world_id=?').run(max,gearId,worldId);
  const msg=`Đã sửa tại Bàn Chế Tạo: ${gear.name} (${cur}→${max}${cost.discountPct>0?` · giảm ${cost.discountPct}%`:''}).`;
  recordSupplyLedger(db,{worldId,simTimestamp:nowUtcMs,sourceType:'STATION',sourceId:`repair-direct-${gearId}`,sourceTitle:`Sửa tại Xưởng · ${gear.name}`,spent,note:`${cur} → ${max}`});
  log(db,worldId,'GEAR_REPAIRED_DIRECT',nowUtcMs,msg,{gearId,cost,from:cur,to:max},{durability:max,max_durability:max,repaired:max-cur,discountPct:cost.discountPct,telegraph_esp32:msg});
  return {gearId,name:gear.name,durability:max,max_durability:max,repaired:max-cur,discountPct:cost.discountPct,itemsSpent:cost.items,banner_message:msg};
 });
}
export function salvageGear(db:GameDatabase,worldId:string,gearId:string,nowUtcMs:number){
 return db.transaction(()=>{
  const gear=db.db.prepare('SELECT id,name,slot,rarity,is_equipped_by,corpse_beacon_id FROM gear_items WHERE id=? AND world_id=?').get(gearId,worldId) as any;
  if(!gear)throw new Error('Unknown gear item');
  if(gear.corpse_beacon_id)throw new Error('Gear is lost on a corpse beacon and must be recovered first');
  if(gear.is_equipped_by)throw new Error('Unequip gear before salvaging');
  const yields=getGearSalvageYield(gear.rarity);
  const gained:SupplyEntryDelta[]=[];
  for(const [itemId,qty] of Object.entries(yields)){
   if(qty<=0)continue;
   const before=getInventoryQty(db,worldId,itemId);
   db.db.prepare('INSERT INTO inventory_items(world_id,item_id,quantity) VALUES(?,?,?) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=quantity+excluded.quantity').run(worldId,itemId,qty);
   gained.push(makeItemDelta(itemId,qty,before,before+qty));
  }
  db.db.prepare('DELETE FROM gear_items WHERE id=? AND world_id=?').run(gearId,worldId);
  const msg=`Đã tháo rã ${gear.name}, thu về ${Object.entries(yields).map(([k,v])=>`${itemConfig[k]?.name||k} ×${v}`).join(', ')}.`;
  recordSupplyLedger(db,{worldId,simTimestamp:nowUtcMs,sourceType:'STATION',sourceId:`salvage-${gearId}`,sourceTitle:`Tháo rã · ${gear.name}`,gained});
  log(db,worldId,'GEAR_SALVAGED',nowUtcMs,msg,{gearId,name:gear.name,rarity:gear.rarity,yields},{yields,telegraph_esp32:msg});
  return {gearId,name:gear.name,yields,banner_message:msg};
 });
}
export function setScavengerRepairPriority(db:GameDatabase,worldId:string,scavengerId:string,priority:boolean,nowUtcMs:number){
 return db.transaction(()=>{
  const scav=db.db.prepare('SELECT id,name FROM scavengers WHERE id=? AND world_id=?').get(scavengerId,worldId) as any;
  if(!scav)throw new Error('Unknown Scavenger');
  const val=priority?1:0;
  db.db.prepare('UPDATE scavengers SET repair_priority=?,updated_at_utc_ms=? WHERE id=? AND world_id=?').run(val,nowUtcMs,scavengerId,worldId);
  const msg=val?`Đã bật Ưu tiên bảo dưỡng trang bị cho ${scav.name}.`:`Đã tắt Ưu tiên bảo dưỡng trang bị cho ${scav.name}.`;
  return {scavengerId,repair_priority:val,banner_message:msg};
 });
}
export function restScavenger(db:GameDatabase,worldId:string,scavengerId:string,nowUtcMs:number){
 return db.transaction(()=>{
  if(locks(db,worldId).includes('water_consuming_recovery'))throw new Error('Insufficient water: water stasis locks recovery actions');
  const s=db.db.prepare('SELECT * FROM scavengers WHERE id=? AND world_id=?').get(scavengerId,worldId) as any;
  if(!s)throw new Error('Unknown Scavenger');
  if(s.status==='DEAD'||Number(s.hp)<=0)throw new Error('Cannot rest a deceased Scavenger');
  if(s.status!=='IDLE')throw new Error('Scavenger must be IDLE to rest');
  const restWaterPct=Number(bgConfig[s.background_id]?.modifiers?.rest_water_cost_pct??0);
  const waterCost=Math.max(2,Math.ceil(2*(1+restWaterPct/100)));
  const foodCost=2;
  const beforeRes=getResourceSnapshot(db,worldId);
  const r=db.db.prepare('UPDATE base_resources SET water=water-?,food=food-? WHERE world_id=? AND water>=? AND food>=?').run(waterCost,foodCost,worldId,waterCost,foodCost);
  if(!r.changes)throw new Error('Insufficient water or food to rest');
  const maxStamina=Math.max(1,Number(s.max_stamina??100));
  const cap=(db.db.prepare('SELECT food_stasis FROM base_resources WHERE world_id=?').get(worldId) as any).food_stasis?Math.min(70,maxStamina):maxStamina;
  const stamina=Math.min(cap,Number(s.stamina)+30);
  db.db.prepare('UPDATE scavengers SET stamina=?,updated_at_utc_ms=? WHERE id=?').run(stamina,nowUtcMs,scavengerId);
  recordSupplyLedger(db,{worldId,simTimestamp:nowUtcMs,sourceType:'STATION',sourceId:`rest-${scavengerId}`,sourceTitle:`Nghỉ ngơi · ${s.name}`,spent:[makeResourceDelta('water',-waterCost,beforeRes.water,beforeRes.water-waterCost),makeResourceDelta('food',-foodCost,beforeRes.food,beforeRes.food-foodCost)]});
  log(db,worldId,'SCAVENGER_RESTED',nowUtcMs,`Rested ${s.name}`,{scavengerId,cost:{water:waterCost,food:foodCost}},{stamina,max_stamina:maxStamina});
  return {stamina,max_stamina:maxStamina,cost:{water:waterCost,food:foodCost}};
 });
}
export function awakenScavenger(db:GameDatabase,worldId:string,scavengerId:string,nowUtcMs:number){
 return db.transaction(()=>{
  const scav=db.db.prepare('SELECT * FROM scavengers WHERE id=? AND world_id=?').get(scavengerId,worldId) as any;
  if(!scav)throw new Error('Unknown Scavenger');
  if(scav.status!=='IDLE'||Number(scav.hp)<=0)throw new Error('Scavenger must be IDLE');
  const currentStage=Number(scav.awakening_stage??0);
  const maxStage=Number(awakeningConfig?.max_stage??10);
  if(currentStage>=maxStage)throw new Error('Scavenger has reached maximum Awakening stage');
  const nextStage=currentStage+1;
  const worldTier=getWorldTier(db,worldId);
  if(nextStage>worldTier)throw new Error(`Cần nâng Trung Tâm Chỉ Huy Trạm 09 lên Cấp ${nextStage} để mở Thức Tỉnh Bậc ${nextStage}.`);
  const def=awakeningConfig.stages[String(nextStage)];
  if(!def)throw new Error('Awakening stage is not configured');
  const chance=computeAwakeningSuccessChance(db,worldId,scav,nextStage);
  const spent=chargeItemsLogged(db,worldId,def.cost.items);
  const pDelta=costPower(db,worldId,Number(def.cost.power??0));
  if(pDelta)spent.push(pDelta);
  const worldSeed=String((db.db.prepare('SELECT world_seed FROM worlds WHERE id=?').get(worldId) as any)?.world_seed||'seed');
  const rng=new DeterministicRng(worldSeed);
  const roll=rng.int(1,100,'awaken-roll',`${scavengerId}:s${nextStage}`,chance.failStreak);
  const succeeded=roll<=chance.totalPct;
  if(!succeeded){
   const nextHp=Math.max(15,Number(scav.hp)-18);
   const nextRad=Math.min(100,Number(scav.radiation)+12);
   const nextMorale=Math.max(10,Number(scav.morale)-6);
   db.db.prepare('UPDATE scavengers SET hp=?,radiation=?,morale=?,updated_at_utc_ms=? WHERE id=?').run(nextHp,nextRad,nextMorale,nowUtcMs,scavengerId);
   const nextChance=Math.min(95,chance.totalPct+8);
   const message=`Đột phá ${def.title} của ${scav.name} THẤT BẠI (tỉ lệ ${chance.totalPct}%)! Chịu phản phệ sinh học (-18 HP, +12 Xạ, -6 Tinh thần) · lần sau tăng lên ${nextChance}%.`;
   recordSupplyLedger(db,{worldId,simTimestamp:nowUtcMs,sourceType:'STATION',sourceId:`awaken-fail-${scavengerId}-${nextStage}-${nowUtcMs}`,sourceTitle:`Thức Tỉnh thất bại · ${scav.name} (${def.title})`,spent,note:`Tỉ lệ ${chance.totalPct}% · Phản phệ HP/Xạ`});
   log(db,worldId,'SCAVENGER_AWAKEN_FAILED',nowUtcMs,message.slice(0,140),{scavengerId,stage:nextStage,cost:def.cost,chancePct:chance.totalPct,roll,failStreak:chance.failStreak+1},{succeeded:false,hp:nextHp,radiation:nextRad,morale:nextMorale,next_chance_pct:nextChance,telegraph_esp32:message},['PRAGMATIC']);
   return {succeeded:false,scavengerId,name:scav.name,awakening_stage:currentStage,attempted_stage:nextStage,title:def.title,chance_pct:chance.totalPct,roll,next_chance_pct:nextChance,hp:nextHp,radiation:nextRad,morale:nextMorale,banner_message:message};
  }
  const b=def.bonuses;
  const nextMaxHp=Number(scav.max_hp??100)+Number(b.max_hp??0);
  const nextMaxStamina=Number(scav.max_stamina??100)+Number(b.max_stamina??0);
  const nextHp=Math.min(nextMaxHp,Number(scav.hp)+Number(b.max_hp??0));
  const nextStamina=Math.min(nextMaxStamina,Number(scav.stamina)+Number(b.max_stamina??0));
  const nextPower=Number(scav.base_combat_power??20)+Number(b.base_combat_power??0);
  const nextLoot=Number(scav.loot_bonus_pct??0)+Number(b.loot_bonus_pct??0);
  const nextSpeed=Number(scav.speed_pct??0)+Number(b.speed_pct??0);
  const perks=parsePerks(scav.passive_perks_json);
  let unlockedPerk:string|null=null;
  const preferred=[def.unlock_perk,...Object.keys(perkConfig??{})];
  for(const p of preferred){if(p&&perkConfig?.[p]&&!perks.includes(p)){perks.push(p);unlockedPerk=p;break;}}
  db.db.prepare('UPDATE scavengers SET awakening_stage=?,max_hp=?,max_stamina=?,hp=?,stamina=?,base_combat_power=?,loot_bonus_pct=?,speed_pct=?,passive_perks_json=?,updated_at_utc_ms=? WHERE id=?').run(nextStage,nextMaxHp,nextMaxStamina,nextHp,nextStamina,nextPower,nextLoot,nextSpeed,JSON.stringify(perks),nowUtcMs,scavengerId);
  const message=`${scav.name} đã đột phá THÀNH CÔNG ${def.title} (tỉ lệ ${chance.totalPct}%)${unlockedPerk?` · mở nội tại ${perkConfig[unlockedPerk]?.name}`:''}.`;
  recordSupplyLedger(db,{worldId,simTimestamp:nowUtcMs,sourceType:'STATION',sourceId:`awaken-${scavengerId}-${nextStage}`,sourceTitle:`Thức Tỉnh · ${scav.name} (${def.title})`,spent});
  log(db,worldId,'SCAVENGER_AWAKENED',nowUtcMs,message.slice(0,140),{scavengerId,stage:nextStage,cost:def.cost,chancePct:chance.totalPct,roll,unlockedPerk},{succeeded:true,max_hp:nextMaxHp,max_stamina:nextMaxStamina,base_combat_power:nextPower,loot_bonus_pct:nextLoot,speed_pct:nextSpeed,perks,telegraph_esp32:message},['PRAGMATIC']);
  return {succeeded:true,scavengerId,name:scav.name,awakening_stage:nextStage,title:def.title,chance_pct:chance.totalPct,roll,max_hp:nextMaxHp,max_stamina:nextMaxStamina,base_combat_power:nextPower,loot_bonus_pct:nextLoot,speed_pct:nextSpeed,perks,unlockedPerk,banner_message:message};
 });
}
export function dischargeScavenger(db:GameDatabase,worldId:string,scavengerId:string,nowUtcMs:number){return db.transaction(()=>{const scav=db.db.prepare('SELECT id,name,status,hp FROM scavengers WHERE id=? AND world_id=?').get(scavengerId,worldId) as any;if(!scav)throw new Error('Unknown Scavenger');if(scav.status==='DEAD'||Number(scav.hp)<=0)throw new Error('Cannot discharge a deceased Scavenger');if(scav.status==='DISCHARGED')throw new Error('Scavenger already discharged');if(scav.status!=='IDLE')throw new Error('Scavenger must be IDLE to discharge');const alive=Number((db.db.prepare("SELECT COUNT(*) n FROM scavengers WHERE world_id=? AND status NOT IN ('DEAD','DISCHARGED') AND hp>0").get(worldId) as any).n);if(alive<=1)throw new Error('Cannot discharge the last living Scavenger');const gear=db.db.prepare('SELECT id,name FROM gear_items WHERE world_id=? AND is_equipped_by=?').all(worldId,scavengerId) as any[];db.db.prepare('UPDATE gear_items SET is_equipped_by=NULL WHERE world_id=? AND is_equipped_by=?').run(worldId,scavengerId);db.db.prepare("UPDATE scavengers SET status='DISCHARGED',updated_at_utc_ms=? WHERE id=? AND world_id=? AND status='IDLE'").run(nowUtcMs,scavengerId,worldId);const message=`${scav.name} đã rời Trạm 09; trang bị được trả về kho.`;recordPerceptionDecision(db,worldId,'SCAVENGER_DISCHARGED',{subjectName:scav.name},nowUtcMs);log(db,worldId,'SCAVENGER_DISCHARGED',nowUtcMs,message,{scavengerId,name:scav.name,returnedGear:gear.map(g=>g.id)},{telegraph_esp32:message},['PRAGMATIC']);return {scavengerId,name:scav.name,status:'DISCHARGED',returnedGear:gear};});}
export const MAX_LIVING_SCAVENGERS = 3;
export function completeStationJobs(db:GameDatabase,worldId:string,simNow:number){return db.transaction(()=>{const due=db.db.prepare("SELECT * FROM station_jobs WHERE world_id=? AND status='IN_PROGRESS' AND finishes_at_utc_ms<=? ORDER BY finishes_at_utc_ms,id").all(worldId,simNow) as any[];for(const job of due){const meta=JSON.parse(job.meta_json||'{}');if(job.job_type==='UPGRADE'){db.db.prepare("INSERT INTO buildings(world_id,building_id,level,status,condition) VALUES(?,?,?,'ACTIVE','INTACT') ON CONFLICT(world_id,building_id) DO UPDATE SET level=excluded.level").run(worldId,job.target_id,job.target_level);syncStationCaps(db,worldId);const name=meta.building_name||buildings.buildings[job.target_id]?.name||job.target_id;const message=job.target_id==='command_core'?`Trung Tâm Chỉ Huy Trạm 09 đạt Cấp ${job.target_level} · Thế Giới bước sang Tầng ${job.target_level}!`:Number(job.target_level)===1?`Hoàn tất xây dựng ${name} (Cấp 1)`:`Hoàn tất nâng cấp ${name} lên cấp ${job.target_level}`;log(db,worldId,Number(job.target_level)===1?'BUILDING_BUILT':'BUILDING_UPGRADE_COMPLETED',Number(job.finishes_at_utc_ms),message,{jobId:job.id,buildingId:job.target_id,level:job.target_level},{telegraph_esp32:message});}else{const outQty=Number(meta.output_qty??job.quantity??1);const beforeQty=getInventoryQty(db,worldId,meta.output_item);db.db.prepare('INSERT INTO inventory_items(world_id,item_id,quantity) VALUES(?,?,?) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=quantity+excluded.quantity').run(worldId,meta.output_item,outQty);const name=itemConfig[meta.output_item]?.name||meta.output_item;const message=`Xưởng đã chế tạo xong ${name}`;const spentDeltas:SupplyEntryDelta[]=Array.isArray(meta.spent_deltas)?meta.spent_deltas:[];recordSupplyLedger(db,{worldId,simTimestamp:Number(job.finishes_at_utc_ms),sourceType:'CRAFT',sourceId:job.id,sourceTitle:`Chế tạo · ${name}`,spent:spentDeltas,gained:[makeItemDelta(meta.output_item,outQty,beforeQty,beforeQty+outQty)]});log(db,worldId,'CRAFT_COMPLETED',Number(job.finishes_at_utc_ms),message,{jobId:job.id,recipeId:job.target_id,itemId:meta.output_item,quantity:outQty},{itemId:meta.output_item,quantity:outQty,telegraph_esp32:message});}db.db.prepare("UPDATE station_jobs SET status='COMPLETED',completed_at_utc_ms=? WHERE id=? AND status='IN_PROGRESS'").run(Number(job.finishes_at_utc_ms),job.id);}return due.length;});}
export function ensureRecruitPool(db:GameDatabase,worldId:string,simNow:number){return db.transaction(()=>{const current=db.db.prepare('SELECT * FROM recruit_pool_state WHERE world_id=?').get(worldId) as any;const elapsed=current?Math.max(0,Math.floor((simNow-Number(current.next_refresh_at_utc_ms))/POOL_CYCLE_MS)+1):0;const cycle=current?Number(current.cycle_index)+elapsed:0;const next=current?Number(current.next_refresh_at_utc_ms)+(elapsed||0)*POOL_CYCLE_MS:simNow+POOL_CYCLE_MS;if(!current||elapsed>0){db.db.prepare('DELETE FROM recruit_pool_candidates WHERE world_id=?').run(worldId);db.db.prepare('INSERT INTO recruit_pool_state(world_id,cycle_index,next_refresh_at_utc_ms) VALUES(?,?,?) ON CONFLICT(world_id) DO UPDATE SET cycle_index=excluded.cycle_index,next_refresh_at_utc_ms=excluded.next_refresh_at_utc_ms').run(worldId,cycle,next);const seed=String((db.db.prepare('SELECT world_seed FROM worlds WHERE id=?').get(worldId) as any).world_seed);const rng=new DeterministicRng(seed);const key=String(cycle);const count=rng.int(4,6,'recruit-pool-count',key,0);const backgrounds=Object.keys(bgConfig);const traits=['CAUTIOUS','PRAGMATIC','RECKLESS','LOYAL'];const allPerks=Object.keys(perkConfig);const rarityEntries=Object.entries(rarityConfig) as ['R'|'SR'|'SSR',any][];const totalRarityWeight=rarityEntries.reduce((n,[,r])=>n+Number(r.weight),0);const livingRows=db.db.prepare("SELECT id,name,portrait_key FROM scavengers WHERE world_id=? AND status NOT IN ('DEAD','DISCHARGED') AND hp>0").all(worldId) as any[];const used=new Set((db.db.prepare('SELECT name FROM scavengers WHERE world_id=?').all(worldId) as any[]).map(x=>String(x.name).toLocaleLowerCase('vi')));const livingPortraits=new Set(livingRows.map(x=>String(x.portrait_key||x.id)).filter(Boolean));const batchPortraits=new Set<string>();for(let i=0;i<count;i++){const gender:('F'|'M')=((i+rng.int(0,1,'recruit-pool-gender-offset',key,0))%2===0)?'F':'M';const genderPool=gender==='F'?PORTRAIT_POOL_FEMALE:PORTRAIT_POOL_MALE;const freshFromAll=genderPool.filter(p=>!batchPortraits.has(p.key)&&!livingPortraits.has(p.key));const freshFromBatch=genderPool.filter(p=>!batchPortraits.has(p.key));const chosenPortrait=freshFromAll.length?rng.pick(freshFromAll,'recruit-pool-portrait',key,i):freshFromBatch.length?rng.pick(freshFromBatch,'recruit-pool-portrait',key,i):rng.pick(genderPool,'recruit-pool-portrait',key,i);batchPortraits.add(chosenPortrait.key);const useIntl=chosenPortrait.heritage==='intl';let name='';for(let attempt=0;attempt<100;attempt++){const proposed=useIntl?`${rng.pick(gender==='F'?INTL_FEMALE:INTL_MALE,'recruit-pool-intl-given',key,i*100+attempt)} ${rng.pick(INTL_SURNAME,'recruit-pool-intl-surname',key,i*100+attempt)}`:`${rng.pick(SURNAME,'recruit-pool-surname',key,i*100+attempt)} ${rng.pick(gender==='F'?GIVEN_FEMALE:GIVEN_MALE,'recruit-pool-given',key,i*100+attempt)}`;if(!used.has(proposed.toLocaleLowerCase('vi'))){name=proposed;used.add(name.toLocaleLowerCase('vi'));break;}}if(!name)name=`Người sống sót ${cycle}-${i+1}`;const backgroundId=rng.pick(backgrounds,'recruit-pool-background',key,i);const trait=rng.pick(traits,'recruit-pool-trait',key,i);let rRoll=rng.next('recruit-pool-rarity',key,i)*totalRarityWeight;let rarity:'R'|'SR'|'SSR'='R';for(const [rk,rv] of rarityEntries){rRoll-=Number(rv.weight);if(rRoll<0){rarity=rk;break;}}const rDef=rarityConfig[rarity];const maxHp=rng.int(rDef.max_hp[0],rDef.max_hp[1],'recruit-pool-max-hp',key,i);const maxStamina=rng.int(rDef.max_stamina[0],rDef.max_stamina[1],'recruit-pool-max-stamina',key,i);const speedPct=rng.int(rDef.speed_pct[0],rDef.speed_pct[1],'recruit-pool-speed',key,i);const combatPower=rng.int(rDef.base_combat_power[0],rDef.base_combat_power[1],'recruit-pool-power',key,i);const lootBonusPct=rng.int(rDef.loot_bonus_pct[0],rDef.loot_bonus_pct[1],'recruit-pool-loot',key,i);const pickedPerks:string[]=[];const perkCount=Math.min(allPerks.length,Number(rDef.perk_count??1));for(let p=0;p<perkCount;p++){const pool=allPerks.filter(x=>!pickedPerks.includes(x));if(!pool.length)break;pickedPerks.push(rng.pick(pool,'recruit-pool-perk',key,i*10+p));}const stats={hp:rng.int(Math.max(60,Math.floor(maxHp*0.8)),maxHp,'recruit-pool-hp',key,i),max_hp:maxHp,stamina:rng.int(Math.max(55,Math.floor(maxStamina*0.75)),maxStamina,'recruit-pool-stamina',key,i),max_stamina:maxStamina,radiation:rng.int(0,8,'recruit-pool-radiation',key,i),morale:rng.int(55,85,'recruit-pool-morale',key,i),speed_pct:speedPct,base_combat_power:combatPower,loot_bonus_pct:lootBonusPct};const id=`candidate-${rng.uint32('recruit-pool-id',key,i).toString(16)}`;const intro=INTRO[rng.int(0,INTRO.length-1,'recruit-pool-intro',key,i)];db.db.prepare('INSERT INTO recruit_pool_candidates(id,world_id,cycle_index,name,gender,background_id,traits_json,stats_json,intro,cost_json,status,created_at_utc_ms,rarity,passive_perks_json,portrait_key) VALUES(?,?,?,?,?,?,?,?,?,?,\'AVAILABLE\',?,?,?,?)').run(id,worldId,cycle,name,gender==='F'?'female':'male',backgroundId,JSON.stringify([trait]),JSON.stringify(stats),intro,JSON.stringify(candidateCost(backgroundId,i,rarity)),simNow,rarity,JSON.stringify(pickedPerks),chosenPortrait.key);}}const state=db.db.prepare('SELECT next_refresh_at_utc_ms FROM recruit_pool_state WHERE world_id=?').get(worldId) as any;const candidates=(db.db.prepare("SELECT * FROM recruit_pool_candidates WHERE world_id=? AND cycle_index=? AND status='AVAILABLE' ORDER BY CASE rarity WHEN 'SSR' THEN 0 WHEN 'SR' THEN 1 ELSE 2 END, name").all(worldId,cycle) as any[]).map(c=>({...c,gender:c.gender==='female'?'female':'male',portrait_key:c.portrait_key||'',rarity:c.rarity||'R',perks:parsePerks(c.passive_perks_json),traits:JSON.parse(c.traits_json),stats:JSON.parse(c.stats_json),cost:JSON.parse(c.cost_json)}));return {candidates,next_refresh_at_sim_ms:Number(state.next_refresh_at_utc_ms),cycle_index:cycle};});}
export function recruitScavenger(db:GameDatabase,worldId:string,candidateId:string,nowUtcMs:number){ensureRecruitPool(db,worldId,nowUtcMs);return db.transaction(()=>{const candidate=db.db.prepare("SELECT * FROM recruit_pool_candidates WHERE id=? AND world_id=? AND status='AVAILABLE'").get(candidateId,worldId) as any;if(!candidate)throw new Error('Recruit candidate unavailable or expired');const alive=Number((db.db.prepare("SELECT COUNT(*) n FROM scavengers WHERE world_id=? AND status NOT IN ('DEAD','DISCHARGED') AND hp>0").get(worldId) as any).n);const scavCap=getMaxLivingScavengers(db,worldId);if(!scavCap.unlimited&&scavCap.capacity!==null&&alive>=scavCap.capacity)throw new Error(`Living roster is full (${alive}/${scavCap.capacity})`);const cost=JSON.parse(candidate.cost_json);const resource=db.db.prepare('SELECT water,food,water_stasis,food_stasis FROM base_resources WHERE world_id=?').get(worldId) as any;if(Number(resource.water)<Number(cost.water))throw new Error('Insufficient water');if(Number(resource.food)<Number(cost.food))throw new Error('Insufficient food');const spent=chargeItemsLogged(db,worldId,cost.items);const beforeWater=Number(resource.water),beforeFood=Number(resource.food);const paid=db.db.prepare('UPDATE base_resources SET water=water-?,food=food-? WHERE world_id=? AND water>=? AND food>=?').run(cost.water,cost.food,worldId,cost.water,cost.food);if(!paid.changes)throw new Error('Insufficient recruitment resources');if(Number(cost.water)>0)spent.push(makeResourceDelta('water',-Number(cost.water),beforeWater,beforeWater-Number(cost.water)));if(Number(cost.food)>0)spent.push(makeResourceDelta('food',-Number(cost.food),beforeFood,beforeFood-Number(cost.food)));const stats=JSON.parse(candidate.stats_json);const rarity=candidate.rarity||'R';const perksJson=candidate.passive_perks_json||'[]';const portraitKey=String(candidate.portrait_key||candidate.background_id||'');const candGender=candidate.gender==='female'?'female':'male';const id=`scav-${candidate.id.slice('candidate-'.length)}`;db.db.prepare("INSERT INTO scavengers(id,world_id,name,gender,background_id,traits_json,status,hp,max_hp,stamina,max_stamina,radiation,morale,rarity,speed_pct,base_combat_power,loot_bonus_pct,passive_perks_json,awakening_stage,created_at_utc_ms,updated_at_utc_ms,last_recovery_at_utc_ms,portrait_key) VALUES(?,?,?,?,?,?,'IDLE',?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?)").run(id,worldId,candidate.name,candGender,candidate.background_id,candidate.traits_json,stats.hp,stats.max_hp??100,stats.stamina,stats.max_stamina??100,stats.radiation,stats.morale,rarity,stats.speed_pct??0,stats.base_combat_power??20,stats.loot_bonus_pct??0,perksJson,nowUtcMs,nowUtcMs,nowUtcMs,portraitKey);db.db.prepare("UPDATE recruit_pool_candidates SET status='RECRUITED' WHERE id=?").run(candidateId);recordSupplyLedger(db,{worldId,simTimestamp:nowUtcMs,sourceType:'STATION',sourceId:id,sourceTitle:`Chiêu mộ · ${candidate.name} (${rarity})`,spent});log(db,worldId,'SCAVENGER_RECRUITED',nowUtcMs,`Recruited ${candidate.name} (${rarity})`,{candidateId,backgroundId:candidate.background_id,gender:candGender,rarity,portraitKey,perks:parsePerks(perksJson),cost},{scavengerId:id,gender:candGender,portraitKey,stats});return {id,name:candidate.name,gender:candGender,backgroundId:candidate.background_id,rarity,portrait_key:portraitKey,perks:parsePerks(perksJson),traits:JSON.parse(candidate.traits_json),stats,cost};});}
