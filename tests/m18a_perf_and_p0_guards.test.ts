import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
import { dispatchExpedition, resolveEncounter } from '../src/engine/expedition.js';
import { equipGear, healScavenger, quickEquipBestGear, repairAllGear, repairGear, restScavenger, unequipGear } from '../src/engine/station.js';

describe('M18A performance split/cache, 1-trip actions & 5 P0 data integrity guards', () => {
  let app: any;
  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
  });

  it('caches /api/catalogs with max-age=86400 + ETag (304), omits static catalogs on /api/state by default, and returns inline state on POST /api/actions/*', async () => {
    const db = new GameDatabase(':memory:');
    const real = 1_800_000_000_000;
    app = buildServer({ db, clock: () => real, logger: false });

    const catRes = await app.inject({ method: 'GET', url: '/api/catalogs' });
    expect(catRes.statusCode).toBe(200);
    expect(catRes.headers['cache-control']).toContain('max-age=86400');
    const etag = catRes.headers['etag'];
    expect(typeof etag).toBe('string');
    expect(etag.length).toBeGreaterThan(4);
    const catBody = catRes.json();
    expect(catBody.items?.clean_water).toBeTruthy();
    expect(catBody.buildings?.command_core).toBeTruthy();

    const notModRes = await app.inject({
      method: 'GET',
      url: '/api/catalogs',
      headers: { 'if-none-match': etag },
    });
    expect(notModRes.statusCode).toBe(304);

    const slimRes = await app.inject({ method: 'GET', url: '/api/state' });
    expect(slimRes.statusCode).toBe(200);
    const slimJson = slimRes.json();
    expect(slimJson.catalogs?.items).toBeUndefined();
    expect(slimJson.catalogs?.buildings).toBeUndefined();
    expect(slimJson.catalogs?.station_actions?.fortify?.cost).toBeTruthy();

    const fullRes = await app.inject({ method: 'GET', url: '/api/state?includeCatalogs=1' });
    expect(fullRes.statusCode).toBe(200);
    const fullJson = fullRes.json();
    expect(fullJson.catalogs?.items?.clean_water).toBeTruthy();
    expect(fullJson.catalogs?.buildings?.command_core).toBeTruthy();
    expect(slimRes.payload.length).toBeLessThan(fullRes.payload.length * 0.75);

    const beforeDef = Number(slimJson.station?.resources?.defense ?? 25);
    const actRes = await app.inject({
      method: 'POST',
      url: '/api/actions/station/building',
      payload: { action: 'fortify' },
    });
    expect(actRes.statusCode).toBe(200);
    const actJson = actRes.json();
    expect(actJson.defense).toBe(beforeDef + 8);
    expect(actJson.state?.station?.resources?.defense).toBe(actJson.defense);
    expect(actJson.state?.catalogs?.items).toBeUndefined();
  });

  it('A1: locks dead scavenger gear onto corpse_beacon_id until recovered, without unequipping other scavengers', async () => {
    const db = new GameDatabase(':memory:');
    const real = 1_800_000_000_000;
    app = buildServer({ db, clock: () => real, logger: false });

    const disp = dispatchExpedition(db, 'station-09', 'scav-cautious', 'old_tenement', real);
    db.db
      .prepare("UPDATE expeditions SET phase='WAITING_ORDER',waiting_type='FIELD',paused_at_utc_ms=?,waiting_deadline_utc_ms=?,pending_event_json=? WHERE id=?")
      .run(real, real + 3_600_000, JSON.stringify({ kind: 'ENCOUNTER', zoneId: 'old_tenement', threatExposure: { roaming_raiders: 100 } }), disp.expeditionId);
    db.db.prepare("UPDATE scavengers SET hp=1 WHERE id='scav-cautious'").run();

    const outcome = resolveEncounter(db, disp.expeditionId, 'FIGHT', real + 10_000);
    expect(outcome.phase).toBe('FAILED_DEAD');

    const beacon = db.db.prepare("SELECT * FROM corpse_beacons WHERE world_id='station-09' AND active=1").get() as any;
    expect(beacon).toBeTruthy();
    const deadGear = db.db.prepare("SELECT * FROM gear_items WHERE id='gear-coat'").get() as any;
    expect(deadGear.is_equipped_by).toBeNull();
    expect(deadGear.corpse_beacon_id).toBe(beacon.id);

    // Locked against equipGear, repairGear, quickEquipBestGear, repairAllGear
    expect(() => equipGear(db, 'station-09', 'scav-pragmatic', 'gear-coat', real + 20_000)).toThrow(/corpse beacon/i);
    db.db.prepare("UPDATE gear_items SET durability=10 WHERE id='gear-coat'").run();
    expect(() => repairGear(db, 'station-09', 'gear-coat', real + 20_000)).toThrow(/corpse beacon/i);
    const quick = quickEquipBestGear(db, 'station-09', 'scav-pragmatic', real + 20_000);
    expect(quick.equipped.some((x) => x.gearId === 'gear-coat')).toBe(false);
    expect(() => repairAllGear(db, 'station-09', real + 20_000)).toThrow(/maximum durability/i);

    // Ensure Trọng's own equipped knife remains untouched when beacon is recovered
    const disp2 = dispatchExpedition(db, 'station-09', 'scav-pragmatic', 'old_tenement', real + 30_000);
    db.db.prepare("UPDATE expeditions SET phase='ARRIVED_WAIT_CLAIM',staged_loot_json='[]' WHERE id=?").run(disp2.expeditionId);
    const stateRes = await app.inject({ method: 'GET', url: '/api/state' });
    expect(stateRes.statusCode).toBe(200);

    const recoveredCoat = db.db.prepare("SELECT * FROM gear_items WHERE id='gear-coat'").get() as any;
    expect(recoveredCoat.corpse_beacon_id).toBeNull();
    expect(recoveredCoat.is_equipped_by).toBeNull();
    const knife = db.db.prepare("SELECT * FROM gear_items WHERE id='gear-knife'").get() as any;
    expect(knife.is_equipped_by).toBe('scav-pragmatic');

    expect(equipGear(db, 'station-09', 'scav-pragmatic', 'gear-coat', real + 40_000).slot).toBe('armor');
    expect(repairGear(db, 'station-09', 'gear-coat', real + 41_000).durability).toBe(25);
  });

  it('A2 + G1: Autonomy uses real Red Crow negotiate cost without crashing /api/state, and corrupted expeditions are isolated', async () => {
    const db = new GameDatabase(':memory:');
    let real = 1_800_000_000_000;
    app = buildServer({ db, clock: () => real, logger: false });

    // Set hostile Red Crow (needs 2 clean_water), leave only 1 clean_water & plenty of canned_food
    db.db.prepare("UPDATE external_npcs SET trust_score=-50 WHERE world_id='station-09' AND npc_id='red_crow'").run();
    db.db.prepare("UPDATE inventory_items SET quantity=1 WHERE world_id='station-09' AND item_id='clean_water'").run();
    db.db.prepare("INSERT OR REPLACE INTO inventory_items(world_id,item_id,quantity) VALUES('station-09','canned_food',5)").run();

    const disp = dispatchExpedition(db, 'station-09', 'scav-pragmatic', 'old_tenement', real);
    db.db
      .prepare("UPDATE expeditions SET phase='WAITING_ORDER',waiting_type='FIELD',paused_at_utc_ms=?,waiting_deadline_utc_ms=?,pending_event_json=?,staged_loot_json='[]' WHERE id=?")
      .run(
        real,
        real + 3_600_000,
        JSON.stringify({ kind: 'ENCOUNTER', leg: 'EXPLORE', resumePhase: 'RETURNING', zoneId: 'old_tenement', threatId: 'roaming_raiders', threatExposure: { roaming_raiders: 100 } }),
        disp.expeditionId
      );

    // Also inject a 2nd healthy arrival AND a corrupted expedition row to verify G1 isolation
    const disp2 = dispatchExpedition(db, 'station-09', 'scav-cautious', 'old_tenement', real);
    db.db.prepare("UPDATE expeditions SET phase='ARRIVED_WAIT_CLAIM',staged_loot_json='[]' WHERE id=?").run(disp2.expeditionId);
    db.db
      .prepare("INSERT INTO expeditions(id,world_id,scavenger_id,zone_id,phase,started_at_utc_ms,total_duration_ms,seed) VALUES('exp-corrupt','station-09','scav-cautious','unknown_zone','TRAVELING_OUT',0,1000,'bad-seed')")
      .run();

    real += 4_000_000;
    const stateRes = await app.inject({ method: 'GET', url: '/api/state' });
    expect(stateRes.statusCode).toBe(200);
    const state = stateRes.json();

    const debrief = state.priority_queue.pending_debriefs.find((d: any) => d.expedition_id === disp.expeditionId);
    expect(debrief).toBeTruthy();
    expect(debrief.report.action_taken).not.toBe('NEGOTIATE');
    expect(state.expeditions.find((e: any) => e.id === disp2.expeditionId)?.phase).toBe('COMPLETED');
  });

  it('F1 + F2: blocks equipGear, unequipGear, healScavenger, and restScavenger on ON_EXPEDITION/WAITING_ORDER/DEAD scavengers and protects active gear', () => {
    const db = new GameDatabase(':memory:');
    const real = 1_800_000_000_000;
    app = buildServer({ db, clock: () => real, logger: false });

    db.db.prepare("INSERT INTO gear_items(id,world_id,slot,name,rarity,durability,max_durability,affixes_json) VALUES('g-spare','station-09','weapon','Dao dự phòng','common',20,20,'{}')").run();
    const disp = dispatchExpedition(db, 'station-09', 'scav-pragmatic', 'old_tenement', real);

    // While ON_EXPEDITION
    expect(() => equipGear(db, 'station-09', 'scav-pragmatic', 'g-spare', real + 100)).toThrow(/IDLE/i);
    expect(() => unequipGear(db, 'station-09', 'scav-pragmatic', 'gear-knife', real + 100)).toThrow(/IDLE/i);
    expect(() => healScavenger(db, 'station-09', 'scav-pragmatic', 'herbal_medkit', real + 100)).toThrow(/IDLE/i);
    expect(() => restScavenger(db, 'station-09', 'scav-pragmatic', real + 100)).toThrow(/IDLE/i);

    // IDLE scavenger cannot steal gear currently equipped by an active expedition scavenger
    expect(() => equipGear(db, 'station-09', 'scav-cautious', 'gear-knife', real + 100)).toThrow(/active Scavenger/i);

    // While WAITING_ORDER
    db.db.prepare("UPDATE expeditions SET phase='WAITING_ORDER' WHERE id=?").run(disp.expeditionId);
    expect(() => equipGear(db, 'station-09', 'scav-pragmatic', 'g-spare', real + 200)).toThrow(/IDLE/i);
    expect(() => healScavenger(db, 'station-09', 'scav-pragmatic', 'herbal_medkit', real + 200)).toThrow(/IDLE/i);
    expect(() => restScavenger(db, 'station-09', 'scav-pragmatic', real + 200)).toThrow(/IDLE/i);

    // Deceased scavenger cannot be healed or rested
    db.db.prepare("UPDATE scavengers SET status='DEAD', hp=0 WHERE id='scav-cautious'").run();
    expect(() => healScavenger(db, 'station-09', 'scav-cautious', 'herbal_medkit', real + 300)).toThrow(/deceased/i);
    expect(() => restScavenger(db, 'station-09', 'scav-cautious', real + 300)).toThrow(/deceased/i);
  });
});
