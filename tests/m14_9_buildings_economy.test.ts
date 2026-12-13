import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
import { applyHeartbeat, getDailyEconomyForecast } from '../src/engine/heartbeat.js';
import {
  BROADCAST_CALL_POWER_COST,
  broadcastSurvivorCall,
  getResidentCapacity,
  resolveWandererArrival,
  spawnWandererArrival,
} from '../src/engine/residents.js';
import {
  applyPassiveBaseRecovery,
  buildOrUpgrade,
  completeStationJobs,
  getMaxLivingScavengers,
  getScavengerPassiveRecoveryInfo,
  getStationRecoveryBonuses,
  healScavenger,
  recruitScavenger,
  syncStationCaps,
} from '../src/engine/station.js';

const START = 1_800_000_000_000;
const MIN = 60_000;
const HOUR = 3_600_000;

describe('M14.9 Expanded 10 Buildings, Unlimited Population Scaling & Real Resource Economy', () => {
  let app: any;
  let db: GameDatabase;

  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
    db = undefined as any;
  });

  it('projects all 10 buildings (5 starter Lv1 + 5 constructible Lv0) and builds new buildings via timed jobs', async () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    const stateRes = await app.inject({ method: 'GET', url: '/api/state' });
    expect(stateRes.statusCode).toBe(200);
    const body = stateRes.json();

    expect(body.station.buildings).toHaveLength(10);
    const quarters = body.station.buildings.find((b: any) => b.building_id === 'living_quarters');
    expect(quarters).toMatchObject({ level: 0, status: 'NOT_BUILT', next_level: 1 });
    expect(quarters.upgrade_cost).toBeTruthy();
    expect(quarters.upgrade_duration_minutes).toBe(45);

    // Seed sufficient materials and construct storage_depot from Lv0 -> Lv1
    db.db.prepare("INSERT OR REPLACE INTO inventory_items(world_id,item_id,quantity) VALUES('station-09','scrap_metal',50),('station-09','cloth',50)").run();
    db.db.prepare("UPDATE base_resources SET power=80 WHERE world_id='station-09'").run();

    const buildRes = buildOrUpgrade(db, 'station-09', 'storage_depot', START + 1000);
    expect(buildRes.started).toBe(true);
    expect(buildRes.duration_minutes).toBe(45);

    // Complete after 46 minutes -> storage_depot Lv1 raises water/food/power caps from 100 to 130
    const completed = completeStationJobs(db, 'station-09', START + 46 * MIN);
    expect(completed).toBe(1);

    const resRow = db.db.prepare("SELECT water_max, food_max, power_max FROM base_resources WHERE world_id='station-09'").get() as any;
    expect(resRow.water_max).toBe(130);
    expect(resRow.food_max).toBe(130);
    expect(resRow.power_max).toBe(130);
  });

  it('removes hard cap on Scavengers via barracks (Lv1->Lv4 unlimited) and Residents via living_quarters (Lv1->Lv4 unlimited)', async () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    // Starter: 6 scavengers max, 4 residents max
    expect(getMaxLivingScavengers(db, 'station-09')).toMatchObject({ capacity: 6, unlimited: false });
    expect(getResidentCapacity(db, 'station-09')).toMatchObject({ capacity: 4, unlimited: false });

    // Barracks Lv1 -> 9; Lv4 -> unlimited!
    db.db.prepare("INSERT INTO buildings(world_id,building_id,level,status,condition) VALUES('station-09','barracks',1,'ACTIVE','INTACT')").run();
    expect(getMaxLivingScavengers(db, 'station-09')).toMatchObject({ capacity: 9, unlimited: false });

    db.db.prepare("UPDATE buildings SET level=4 WHERE world_id='station-09' AND building_id='barracks'").run();
    expect(getMaxLivingScavengers(db, 'station-09')).toMatchObject({ capacity: null, unlimited: true });

    // Recruit beyond 6 scavengers freely at barracks Lv4
    db.db.prepare("UPDATE base_resources SET water=90, food=90 WHERE world_id='station-09'").run();
    db.db.prepare("INSERT OR REPLACE INTO inventory_items(world_id,item_id,quantity) VALUES('station-09','battery_cell',20),('station-09','herbal_medkit',20),('station-09','canned_food',20),('station-09','scrap_metal',20),('station-09','cloth',20),('station-09','mutant_crystal',10)").run();

    // Recruit 3 candidates (4 starter + 3 = 7 > old cap 6!)
    const state1 = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(state1.recruitment.unlimited).toBe(true);
    const cands = state1.recruit_pool.candidates.slice(0, 3);
    expect(cands.length).toBeGreaterThanOrEqual(3);
    for (let i = 0; i < 3; i++) {
      recruitScavenger(db, 'station-09', cands[i].id, START + (i + 1) * 1000);
    }
    const aliveScavs = Number((db.db.prepare("SELECT COUNT(*) n FROM scavengers WHERE world_id='station-09' AND status NOT IN ('DEAD','DISCHARGED') AND hp>0").get() as any).n);
    expect(aliveScavs).toBe(7);

    // Living quarters Lv1 -> 8; Lv4 -> unlimited!
    db.db.prepare("INSERT INTO buildings(world_id,building_id,level,status,condition) VALUES('station-09','living_quarters',1,'ACTIVE','INTACT')").run();
    expect(getResidentCapacity(db, 'station-09')).toMatchObject({ capacity: 8, unlimited: false });

    db.db.prepare("UPDATE buildings SET level=4 WHERE world_id='station-09' AND building_id='living_quarters'").run();
    expect(getResidentCapacity(db, 'station-09')).toMatchObject({ capacity: null, unlimited: true });

    // Accept 10 wanderers (exceeding the 8 handcrafted wanderers -> triggers procedural survivor generation with valid gender & portrait!)
    for (let i = 0; i < 10; i++) {
      db.db.prepare("UPDATE base_resources SET water=90, food=90, power=90 WHERE world_id='station-09'").run();
      const w = spawnWandererArrival(db, 'station-09', START + (i + 1) * HOUR, { force: true });
      expect(w).toBeTruthy();
      expect(['male', 'female']).toContain(w.gender);
      expect(w.portrait_key).toBeTruthy();
      const resolved = resolveWandererArrival(db, 'station-09', w.id, 'ACCEPT', START + (i + 1) * HOUR + 1000);
      expect(resolved.status).toBe('ACCEPTED');
    }
    const capAfter = getResidentCapacity(db, 'station-09');
    expect(capAfter.livingCount).toBe(14); // 4 starter + 10 accepted
  });

  it('scales real water/food drain with population and power drain with building load, while preserving Realchill floor 10', async () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });
    await app.inject({ method: 'GET', url: '/api/state' });

    const ecoStarter = getDailyEconomyForecast(db, 'station-09');
    // 4 scavengers + 4 residents = 8 people -> water/food drain = 4 + round(8 * 1.2) = 14
    expect(ecoStarter.water.drain).toBe(14);
    expect(ecoStarter.food.drain).toBe(14);
    // Starter 4 upkeep buildings Lv1 (radio, water, hydro, workbench) -> 4 + 4 = 8 power drain
    expect(ecoStarter.power.drain).toBe(8);

    // Build bunker_fortification Lv2 (+2 power upkeep, +4 def/day, +30 def max) & medical_bay Lv2 (+2 power upkeep)
    db.db.prepare("INSERT INTO buildings(world_id,building_id,level,status,condition) VALUES('station-09','bunker_fortification',2,'ACTIVE','INTACT'),('station-09','medical_bay',2,'ACTIVE','INTACT')").run();
    syncStationCaps(db, 'station-09');
    const ecoHeavy = getDailyEconomyForecast(db, 'station-09');
    expect(ecoHeavy.power.drain).toBe(12); // +4 power upkeep
    expect(ecoHeavy.breakdown.bunkerDefenseOut).toBe(4);

    const defMax = Number((db.db.prepare("SELECT defense_max FROM base_resources WHERE world_id='station-09'").get() as any).defense_max);
    expect(defMax).toBe(85); // 40 base + 15 solar Lv1 + 30 bunker_fortification Lv2

    // 14 days offline still clamps strictly at Realchill floor 10
    for (let d = 1; d <= 14; d++) {
      const hb = applyHeartbeat(db, 'station-09', START + d * 24 * HOUR);
      expect(hb.water).toBeGreaterThanOrEqual(10);
      expect(hb.food).toBeGreaterThanOrEqual(10);
      expect(hb.power).toBeGreaterThanOrEqual(10);
    }
  });

  it('supports active Radio Broadcast Survivor Call API and applies medical_bay & barracks recovery bonuses', async () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });
    await app.inject({ method: 'GET', url: '/api/state' });
    db.db.prepare("DELETE FROM wanderer_arrivals WHERE world_id='station-09'").run();
    db.db.prepare("UPDATE base_resources SET power=50 WHERE world_id='station-09'").run();

    const callRes = await app.inject({ method: 'POST', url: '/api/actions/station/broadcast-call' });
    expect(callRes.statusCode).toBe(200);
    const callBody = callRes.json();
    expect(callBody.powerSpent).toBe(BROADCAST_CALL_POWER_COST);
    expect(callBody.arrival?.id).toBeTruthy();

    // Second immediate call blocked because a wanderer is already pending
    const dupRes = await app.inject({ method: 'POST', url: '/api/actions/station/broadcast-call' });
    expect(dupRes.statusCode).toBeGreaterThanOrEqual(400);

    // Medical bay Lv2 (+2 HP/h, +20% heal) + Barracks Lv2 (+4 Stamina/h)
    db.db.prepare("INSERT INTO buildings(world_id,building_id,level,status,condition) VALUES('station-09','medical_bay',2,'ACTIVE','INTACT'),('station-09','barracks',2,'ACTIVE','INTACT')").run();
    const bonuses = getStationRecoveryBonuses(db, 'station-09');
    expect(bonuses).toMatchObject({ hpPerHourBonus: 2, staminaPerHourBonus: 4, medHealBonusPct: 20 });

    db.db.prepare("UPDATE scavengers SET hp=50, stamina=40, last_recovery_at_utc_ms=? WHERE id='scav-loyal'").run(START);
    applyPassiveBaseRecovery(db, 'station-09', START + HOUR);
    const afterRec = db.db.prepare("SELECT hp, stamina FROM scavengers WHERE id='scav-loyal'").get() as any;
    expect(afterRec.hp).toBe(54); // +2 base +2 medical_bay Lv2
    expect(afterRec.stamina).toBe(50); // +6 base +4 barracks Lv2

    const info = getScavengerPassiveRecoveryInfo({ status: 'IDLE', hp: 50, max_hp: 100, stamina: 40, max_stamina: 100, morale: 70, radiation: 5 }, {}, bonuses);
    expect(info.rates.hp_per_hour).toBe(4);
    expect(info.rates.stamina_per_hour).toBe(10);

    // Heal item gets +20% medical_bay bonus on scav-loyal (no medic background -> pure +20%)
    db.db.prepare("INSERT OR REPLACE INTO inventory_items(world_id,item_id,quantity) VALUES('station-09','herbal_medkit',2)").run();
    const healed = healScavenger(db, 'station-09', 'scav-loyal', 'herbal_medkit', START + HOUR + 1000);
    expect(healed.medBonusPct).toBe(20);
    expect(healed.hp).toBe(54 + Math.round(30 * 1.2));
  });
});
