import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { GameDatabase } from '../db/connection.js';
import { EventLedger } from './ledger.js';
import { escalateDueCrises } from './crisis.js';
import { getResidentRoleBonuses, type ResidentRoleBonuses } from './residents.js';
import { computeStationIdentity } from './identity.js';
import { adjustUnrest } from './unrest.js';
import { recordPerceptionDecision } from './perception.js';

const buildingsCfg = YAML.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'config/buildings.yaml'), 'utf8'),
) as any;

export interface HeartbeatResult { water:number; food:number; power:number; defense:number; water_stasis:boolean; food_stasis:boolean; power_stasis:boolean; is_hibernating:boolean; actionLocks:string[]; nowUtcMs:number; }
export interface WeatherDelta { water_delta?:number; food_delta?:number; power_delta?:number; }
export interface DailyEconomyForecast {
  water: { prod: number; drain: number; net: number };
  food: { prod: number; drain: number; net: number };
  power: { prod: number; drain: number; net: number };
  defense: { prod: number };
  breakdown: {
    livingScavengers: number;
    livingResidents: number;
    waterBuildingOut: number;
    foodBuildingOut: number;
    powerBuildingOut: number;
    waterResidentOut: number;
    foodResidentOut: number;
    powerResidentOut: number;
    baseWaterDrain: number;
    baseFoodDrain: number;
    peopleWaterDrain: number;
    peopleFoodDrain: number;
    basePowerDrain: number;
    buildingPowerLoad: number;
    bunkerDefenseOut: number;
    residentBonuses: ResidentRoleBonuses;
  };
}
function applyFlag(current:number, _old:boolean):boolean { return current <= 0; }
export function recomputeStasis(state:{water:number;food:number;power:number;water_stasis:boolean;food_stasis:boolean;power_stasis:boolean}): Pick<HeartbeatResult,'water_stasis'|'food_stasis'|'power_stasis'|'is_hibernating'> {
 const water_stasis=applyFlag(state.water,state.water_stasis), food_stasis=applyFlag(state.food,state.food_stasis), power_stasis=applyFlag(state.power,state.power_stasis);
 return {water_stasis,food_stasis,power_stasis,is_hibernating:water_stasis||food_stasis||power_stasis};
}
export function getActionLocks(s:Pick<HeartbeatResult,'water_stasis'|'food_stasis'|'power_stasis'>):string[] {
 const locks:string[]=[];
 if(s.water_stasis) locks.push('water_consuming_production','water_consuming_recovery');
 if(s.power_stasis) locks.push('power_consuming_buildings','building_upgrade','building_expansion','crafting','radio_scan');
 return locks;
}
export function getDailyEconomyForecast(database:GameDatabase,worldId:string,weather:WeatherDelta={}):DailyEconomyForecast {
 const current=database.db.prepare('SELECT * FROM base_resources WHERE world_id=?').get(worldId) as any;
 const oldFlags=current?recomputeStasis({water:current.water,food:current.food,power:current.power,water_stasis:!!current.water_stasis,food_stasis:!!current.food_stasis,power_stasis:!!current.power_stasis}):{water_stasis:false,food_stasis:false,power_stasis:false,is_hibernating:false};
 const buildings=database.db.prepare('SELECT building_id,level,status,condition FROM buildings WHERE world_id=?').all(worldId) as any[];
 let waterOut=0,foodOut=0,powerOut=0,bunkerDefenseOut=0,buildingPowerLoad=0;
 const worldRow=database.db.prepare('SELECT unrest FROM worlds WHERE id=?').get(worldId) as any;
 const unrest=Number(worldRow?.unrest??0);
 const prodMult=unrest>=70?0.65:unrest>=35?0.8:1;
 for(const b of buildings){
  if(b.status!=='ACTIVE') continue;
  const mult=(b.condition==='INTACT'?1:0.5)*prodMult;
  const lv=Number(b.level);
  const lvDef=buildingsCfg.buildings?.[b.building_id]?.levels?.[lv]??{};
  if(lvDef.water_per_day && !oldFlags.power_stasis) waterOut+=Math.floor(Number(lvDef.water_per_day)*mult);
  if(lvDef.food_per_day && !oldFlags.power_stasis) foodOut+=Math.floor(Number(lvDef.food_per_day)*mult);
  if(lvDef.power_per_day) powerOut+=Math.floor(Number(lvDef.power_per_day)*mult);
  if(lvDef.defense_per_day && !oldFlags.power_stasis) bunkerDefenseOut+=Math.floor(Number(lvDef.defense_per_day)*mult);
  if(lvDef.power_upkeep_per_day) buildingPowerLoad+=Number(lvDef.power_upkeep_per_day);
 }
 const waterBuildingOut=waterOut, foodBuildingOut=foodOut, powerBuildingOut=powerOut;
 const resBonuses=getResidentRoleBonuses(database,worldId);
 let waterResidentOut=0, foodResidentOut=0, powerResidentOut=0;
 if(resBonuses.livingCount>0){
  if(!oldFlags.power_stasis) waterResidentOut+=Math.floor(resBonuses.farmWaterBonus*prodMult);
  if(!oldFlags.power_stasis) foodResidentOut+=Math.floor(resBonuses.farmFoodBonus*prodMult);
  waterResidentOut+=Math.floor(resBonuses.logisticsWaterSave*prodMult);
  foodResidentOut+=Math.floor(resBonuses.logisticsFoodSave*prodMult);
  powerResidentOut+=Math.floor(resBonuses.maintenancePowerBonus*prodMult);
  waterOut+=waterResidentOut;
  foodOut+=foodResidentOut;
  powerOut+=powerResidentOut;
 }
 const livingScavengers=Number((database.db.prepare("SELECT COUNT(*) n FROM scavengers WHERE world_id=? AND status NOT IN ('DEAD','DISCHARGED') AND hp>0").get(worldId) as any)?.n??0);
 const hasPopulation=livingScavengers>0||resBonuses.livingCount>0;
 const baseWaterDrain=hasPopulation?4:10;
 const baseFoodDrain=hasPopulation?4:10;
 const peopleWaterDrain=hasPopulation?Math.round(livingScavengers*1.5+resBonuses.adultCount*0.8+resBonuses.childCount*0.4):0;
 const peopleFoodDrain=hasPopulation?Math.round(livingScavengers*1.5+resBonuses.adultCount*0.8+resBonuses.childCount*0.4):0;
 const waterDrain=baseWaterDrain+peopleWaterDrain;
 const foodDrain=baseFoodDrain+peopleFoodDrain;
 const basePowerDrain=hasPopulation?4:8;
 const powerDrain=basePowerDrain+(hasPopulation?buildingPowerLoad:0);
 const wDelta=Number(weather.water_delta??0),fDelta=Number(weather.food_delta??0),pDelta=Number(weather.power_delta??0);
 const defMax=Number(current?.defense_max??55);
 const curDef=Number(current?.defense??0);
 let dailyDef=bunkerDefenseOut;
 if(resBonuses.livingCount>0&&!oldFlags.power_stasis){
  dailyDef+=resBonuses.maintenanceDefenseBonus+(curDef<Math.floor(defMax*0.6)?resBonuses.guardDefenseRecovery:0)+computeStationIdentity(database,worldId).modifiers.dailyDefenseBonus;
 }
 return {
  water:{prod:waterOut+Math.max(0,wDelta),drain:waterDrain+Math.max(0,-wDelta),net:waterOut+wDelta-waterDrain},
  food:{prod:foodOut+Math.max(0,fDelta),drain:foodDrain+Math.max(0,-fDelta),net:foodOut+fDelta-foodDrain},
  power:{prod:powerOut+Math.max(0,pDelta),drain:powerDrain+Math.max(0,-pDelta),net:powerOut+pDelta-powerDrain},
  defense:{prod:dailyDef},
  breakdown:{
   livingScavengers,
   livingResidents:resBonuses.livingCount,
   waterBuildingOut,
   foodBuildingOut,
   powerBuildingOut,
   waterResidentOut,
   foodResidentOut,
   powerResidentOut,
   baseWaterDrain,
   baseFoodDrain,
   peopleWaterDrain,
   peopleFoodDrain,
   basePowerDrain,
   buildingPowerLoad,
   bunkerDefenseOut,
   residentBonuses:resBonuses,
  },
 };
}
export function applyHeartbeat(database:GameDatabase,worldId:string,nowUtcMs:number,weather:WeatherDelta={}):HeartbeatResult {
 const ledger=new EventLedger(database);
 escalateDueCrises(database,worldId,nowUtcMs);
 return database.transaction(()=>{
  const current=database.db.prepare('SELECT * FROM base_resources WHERE world_id=?').get(worldId) as any;
  if(!current) throw new Error(`Unknown world ${worldId}`);
  const oldFlags=recomputeStasis({water:current.water,food:current.food,power:current.power,water_stasis:!!current.water_stasis,food_stasis:!!current.food_stasis,power_stasis:!!current.power_stasis});
  const eco=getDailyEconomyForecast(database,worldId,weather);
  const water=Math.max(0,Math.min(current.water_max,current.water+eco.water.net));
  const food=Math.max(0,Math.min(current.food_max,current.food+eco.food.net));
  const power=Math.max(0,Math.min(current.power_max,current.power+eco.power.net));
  const defMax=Number(current.defense_max??55);
  const defense=Math.min(defMax,Number(current.defense)+eco.defense.prod);
  const flags=recomputeStasis({water,food,power,...oldFlags});
  database.db.prepare('UPDATE base_resources SET water=?,food=?,power=?,defense=?,water_stasis=?,food_stasis=?,power_stasis=?,is_hibernating=? WHERE world_id=?').run(water,food,power,defense,+flags.water_stasis,+flags.food_stasis,+flags.power_stasis,+flags.is_hibernating,worldId);
  database.db.prepare("UPDATE buildings SET status=CASE WHEN ?=1 AND building_id<>'solar_grid' THEN 'PAUSED_HIBERNATION' ELSE 'ACTIVE' END WHERE world_id=?").run(+flags.power_stasis,worldId);

  // M15A True Scarcity: real starvation/dehydration/blackout penalties + Unrest shift
  let unrestDelta=0;
  const zeroLabels:string[]=[];
  if(water===0){unrestDelta+=12;zeroLabels.push('Nước');}else if(water<=10){unrestDelta+=4;}
  if(food===0){unrestDelta+=12;zeroLabels.push('Lương thực');}else if(food<=10){unrestDelta+=4;}
  if(power===0){unrestDelta+=8;zeroLabels.push('Điện');}else if(power<=10){unrestDelta+=3;}
  if(water>=25&&food>=25&&power>=20){unrestDelta-=6;}

  if(water===0||food===0){
   const hpLoss=(water===0?5:0)+(food===0?5:0);
   const stamLoss=(water===0?8:0)+(food===0?8:0);
   const moraleLoss=(water===0?6:0)+(food===0?6:0);
   database.db.prepare("UPDATE scavengers SET hp=MAX(15,hp-?),stamina=MAX(10,stamina-?),morale=MAX(5,morale-?),updated_at_utc_ms=? WHERE world_id=? AND status IN ('IDLE','ON_EXPEDITION') AND hp>0").run(hpLoss,stamLoss,moraleLoss,nowUtcMs,worldId);
   recordPerceptionDecision(database,worldId,'STARVATION_DAY',{detail:zeroLabels.join(' & ')},nowUtcMs);
  }
  if(unrestDelta!==0){
   adjustUnrest(database,worldId,unrestDelta,zeroLabels.length?`Cạn kiệt ${zeroLabels.join(', ')} khiến boong-ke đói khát và bất mãn dâng cao.`:'Biến động sinh tồn hằng ngày.',nowUtcMs);
  }
  const result={water,food,power,defense,...flags,actionLocks:getActionLocks(flags),nowUtcMs};
  ledger.append({worldId,eventType:'HEARTBEAT',actorType:'SYSTEM',occurredAtUtcMs:nowUtcMs,seed:String((database.db.prepare('SELECT world_seed FROM worlds WHERE id=?').get(worldId) as any).world_seed),summaryShort:'Daily station heartbeat applied',facts:{before:{water:current.water,food:current.food,power:current.power,defense:current.defense},production:{water:eco.water.prod,food:eco.food.prod,power:eco.power.prod,defense:eco.defense.prod},drain:{water:eco.water.drain,food:eco.food.drain,power:eco.power.drain},residentBonuses:eco.breakdown.residentBonuses,weather,after:result},outcome:{stasis:flags},consequences:{actionLocks:result.actionLocks}});
  return result;
 });
}
