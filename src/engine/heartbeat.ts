import type { GameDatabase } from '../db/connection.js';
import { EventLedger } from './ledger.js';
import { escalateDueCrises } from './crisis.js';
import { getResidentRoleBonuses } from './residents.js';
import { computeStationIdentity } from './identity.js';

export interface HeartbeatResult { water:number; food:number; power:number; defense:number; water_stasis:boolean; food_stasis:boolean; power_stasis:boolean; is_hibernating:boolean; actionLocks:string[]; nowUtcMs:number; }
export interface WeatherDelta { water_delta?:number; food_delta?:number; power_delta?:number; }
function applyFlag(current:number, old:boolean):boolean { return current <= 10 ? true : current >= 20 ? false : old; }
export function recomputeStasis(state:{water:number;food:number;power:number;water_stasis:boolean;food_stasis:boolean;power_stasis:boolean}): Pick<HeartbeatResult,'water_stasis'|'food_stasis'|'power_stasis'|'is_hibernating'> {
 const water_stasis=applyFlag(state.water,state.water_stasis), food_stasis=applyFlag(state.food,state.food_stasis), power_stasis=applyFlag(state.power,state.power_stasis);
 return {water_stasis,food_stasis,power_stasis,is_hibernating:water_stasis||food_stasis||power_stasis};
}
export function getActionLocks(s:Pick<HeartbeatResult,'water_stasis'|'food_stasis'|'power_stasis'>):string[] {
 const locks:string[]=[]; if(s.water_stasis) locks.push('water_consuming_production','water_consuming_recovery'); if(s.power_stasis) locks.push('power_consuming_buildings','building_upgrade','building_expansion'); if(s.food_stasis) locks.push('dispatch_tier_3','dispatch_tier_4'); return locks;
}
export function applyHeartbeat(database:GameDatabase,worldId:string,nowUtcMs:number,weather:WeatherDelta={}):HeartbeatResult {
 const ledger=new EventLedger(database);
 escalateDueCrises(database,worldId,nowUtcMs);
 return database.transaction(()=>{
  const current=database.db.prepare('SELECT * FROM base_resources WHERE world_id=?').get(worldId) as any;
  if(!current) throw new Error(`Unknown world ${worldId}`);
  const oldFlags=recomputeStasis({water:current.water,food:current.food,power:current.power,water_stasis:!!current.water_stasis,food_stasis:!!current.food_stasis,power_stasis:!!current.power_stasis});
  const buildings=database.db.prepare('SELECT building_id,level,status,condition FROM buildings WHERE world_id=?').all(worldId) as any[];
  let waterOut=0,foodOut=0,powerOut=0;
  for(const b of buildings){ if(b.status!=='ACTIVE') continue; const mult=b.condition==='INTACT'?1:0.5; const lv=Number(b.level);
   if(b.building_id==='water_purifier'&&!oldFlags.water_stasis&&!oldFlags.power_stasis) waterOut+=Math.floor([0,4,8,13,18][lv]! * mult);
   if(b.building_id==='hydroponic_garden'&&!oldFlags.food_stasis&&!oldFlags.power_stasis) foodOut+=Math.floor([0,4,8,12,17][lv]! * mult);
   if(b.building_id==='solar_grid') powerOut+=Math.floor([0,6,11,16,22][lv]! * mult);
  }
  const resBonuses = getResidentRoleBonuses(database, worldId);
  if (resBonuses.livingCount > 0) {
    if (!oldFlags.water_stasis && !oldFlags.power_stasis) waterOut += resBonuses.farmWaterBonus;
    if (!oldFlags.food_stasis && !oldFlags.power_stasis) foodOut += resBonuses.farmFoodBonus;
    waterOut += resBonuses.logisticsWaterSave;
    foodOut += resBonuses.logisticsFoodSave;
    powerOut += resBonuses.maintenancePowerBonus;
  }
  const waterDrain = 10 + resBonuses.extraWaterDrain;
  const foodDrain = 10 + resBonuses.extraFoodDrain;
  const water=Math.max(10,Math.min(current.water_max,current.water+waterOut+(weather.water_delta??0)-waterDrain));
  const food=Math.max(10,Math.min(current.food_max,current.food+foodOut+(weather.food_delta??0)-foodDrain));
  const power=Math.max(10,Math.min(current.power_max,current.power+powerOut+(weather.power_delta??0)-8));
  let defense = Number(current.defense);
  const defMax = Number(current.defense_max ?? 55);
  if (resBonuses.livingCount > 0 && !oldFlags.power_stasis) {
    const maintDef = resBonuses.maintenanceDefenseBonus;
    const guardDef = defense < Math.floor(defMax * 0.6) ? resBonuses.guardDefenseRecovery : 0;
    const identityDef = computeStationIdentity(database, worldId).modifiers.dailyDefenseBonus;
    defense = Math.min(defMax, defense + maintDef + guardDef + identityDef);
  }
  const flags=recomputeStasis({water,food,power,...oldFlags});
  database.db.prepare('UPDATE base_resources SET water=?,food=?,power=?,defense=?,water_stasis=?,food_stasis=?,power_stasis=?,is_hibernating=? WHERE world_id=?').run(water,food,power,defense,+flags.water_stasis,+flags.food_stasis,+flags.power_stasis,+flags.is_hibernating,worldId);
  database.db.prepare("UPDATE buildings SET status=CASE WHEN (?=1 AND building_id='water_purifier') OR (?=1 AND building_id<>'solar_grid') THEN 'PAUSED_HIBERNATION' ELSE 'ACTIVE' END WHERE world_id=?").run(+flags.water_stasis,+flags.power_stasis,worldId);
  const result={water,food,power,defense,...flags,actionLocks:getActionLocks(flags),nowUtcMs};
  ledger.append({worldId,eventType:'HEARTBEAT',actorType:'SYSTEM',occurredAtUtcMs:nowUtcMs,seed:String((database.db.prepare('SELECT world_seed FROM worlds WHERE id=?').get(worldId) as any).world_seed),summaryShort:'Daily station heartbeat applied',facts:{before:{water:current.water,food:current.food,power:current.power,defense:current.defense},production:{water:waterOut,food:foodOut,power:powerOut},residentBonuses:resBonuses,weather,after:result},outcome:{stasis:flags},consequences:{actionLocks:result.actionLocks}});
  return result;
 });
}
