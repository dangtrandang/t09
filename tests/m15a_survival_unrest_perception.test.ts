import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
import { applyHeartbeat } from '../src/engine/heartbeat.js';
import { resolveWandererArrival, spawnWandererArrival } from '../src/engine/residents.js';
import { getCommanderPerceptions } from '../src/engine/perception.js';
import { checkExpiredUltimatums, listPendingUltimatums, resolveUltimatum, spawnUltimatumIfNeeded } from '../src/engine/unrest.js';
import { getCaptainChronicle } from '../src/engine/chronicle.js';

const START = 1_800_000_000_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe('M15A: True Scarcity (Floor 0), Unrest / 24h Ultimatum / Coup FALLEN, Commander Perception & Chronicle', () => {
  let app: any;
  let db: GameDatabase | undefined;

  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
    db = undefined;
  });

  it('drops resources to 0, inflicts starvation & unrest, while preserving Anti-Softlock on Tier-1 zones', async () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });
    await app.inject({ method: 'GET', url: '/api/state' });

    // Force water & food to 0 and apply heartbeat
    db.db.prepare("UPDATE base_resources SET water=0, food=0, power=20 WHERE world_id='station-09'").run();
    const hb = applyHeartbeat(db, 'station-09', START + DAY);
    expect(hb.water).toBe(0);
    expect(hb.food).toBe(0);

    const worldRow = db.db.prepare("SELECT unrest, station_status FROM worlds WHERE id='station-09'").get() as any;
    expect(worldRow.unrest).toBeGreaterThanOrEqual(20);
    expect(worldRow.station_status).toBe('ACTIVE');

    // Anti-Softlock: Tier 1 zones (old_tenement, abandoned_market) remain dispatchable even at 0 water & 0 food
    const dispatchRes = await app.inject({
      method: 'POST',
      url: '/api/actions/dispatch',
      payload: { scavengerId: 'scav-cautious', zoneId: 'old_tenement' },
    });
    expect(dispatchRes.statusCode).toBe(200);
  });

  it('triggers 24h Ultimatum at >=70% unrest, supports CONCEDE / MEDIATE, and triggers FALLEN on failed CRACKDOWN', async () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });
    await app.inject({ method: 'GET', url: '/api/state' });

    // 1. Set unrest 75% via admin -> spawns 24h ultimatum
    const setRes = await app.inject({
      method: 'POST',
      url: '/api/admin/set-unrest',
      payload: { unrest: 75, spawnUltimatum: true },
    });
    expect(setRes.statusCode).toBe(200);
    const ult = setRes.json().ultimatum;
    expect(ult).toBeTruthy();
    expect(ult.options.map((o: any) => o.id)).toEqual(['CONCEDE', 'MEDIATE', 'CRACKDOWN']);

    // Resolve with CONCEDE -> reduces unrest by 30
    const concedeRes = await app.inject({
      method: 'POST',
      url: `/api/actions/ultimatums/${ult.id}/resolve`,
      payload: { optionId: 'CONCEDE' },
    });
    expect(concedeRes.statusCode).toBe(200);
    expect(concedeRes.json().fallen).toBe(false);
    expect(concedeRes.json().unrest).toBeLessThanOrEqual(50);

    // 2. Remove all guards -> spawn another ultimatum -> CRACKDOWN fails -> immediate Coup FALLEN!
    db.db.prepare("UPDATE residents SET job_role='RESTING', loyalty=20 WHERE world_id='station-09'").run();
    db.db.prepare("UPDATE base_resources SET defense=10 WHERE world_id='station-09'").run();
    db.db.prepare("UPDATE worlds SET unrest=80 WHERE id='station-09'").run();
    const ult2 = spawnUltimatumIfNeeded(db, 'station-09', START + HOUR, { force: true });
    expect(ult2).toBeTruthy();

    const coupRes = resolveUltimatum(db, 'station-09', ult2.id, 'CRACKDOWN', START + 2 * HOUR);
    expect(coupRes.fallen).toBe(true);

    const fallenState = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(fallenState.world.station_status).toBe('FALLEN');
    expect(fallenState.world.fallen_summary.verdicts_by_group).toHaveLength(3);

    // 3. Verify decoded Story Tapes lore is preserved across Dynasty Succession!
    db.db.prepare("INSERT INTO decoded_tapes(world_id,tape_id,decoded_at_utc_ms,lore_text,title,chapter,zone_hint) VALUES('station-09','tape_01_blackout_hour',?,'Lore preserved','Băng 01',1,'')").run(START);
    const succRes = await app.inject({
      method: 'POST',
      url: '/api/actions/station/succeed',
      payload: { commander_name: 'Trạm trưởng Kế nhiệm Minh', commander_portrait_key: 'mechanic' },
    });
    expect(succRes.statusCode).toBe(200);
    expect(succRes.json().dynasty_number).toBe(2);
    expect(succRes.json().commander_name).toBe('Trạm trưởng Kế nhiệm Minh');

    const newState = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(newState.world.station_status).toBe('ACTIVE');
    expect(newState.world.unrest).toBe(0);
    expect(newState.story_tapes.length).toBe(1);
    expect(newState.story_tapes[0].tape_id).toBe('tape_01_blackout_hour');
  });

  it('triggers FALLEN when a 24h Ultimatum expires ignored', () => {
    db = new GameDatabase(':memory:');
    db.createWorld('station-09', 'm15a-expire', START);
    db.db.prepare("UPDATE worlds SET unrest=75 WHERE id='station-09'").run();
    const ult = spawnUltimatumIfNeeded(db, 'station-09', START, { force: true });
    expect(ult).toBeTruthy();
    expect(listPendingUltimatums(db, 'station-09')).toHaveLength(1);

    // Before 24h -> not expired
    expect(checkExpiredUltimatums(db, 'station-09', START + 23 * HOUR)).toBe(false);
    // At 24h -> expired -> FALLEN
    expect(checkExpiredUltimatums(db, 'station-09', START + 24 * HOUR)).toBe(true);
    const w = db.db.prepare("SELECT station_status FROM worlds WHERE id='station-09'").get() as any;
    expect(w.station_status).toBe('FALLEN');
  });

  it('updates 3 independent Commander Perception groups differently on a single Wanderer REJECT decision', () => {
    db = new GameDatabase(':memory:');
    db.createWorld('station-09', 'm15a-perc', START);
    const before = Object.fromEntries(getCommanderPerceptions(db, 'station-09', START).map((p) => [p.group_id, p]));

    const w = spawnWandererArrival(db, 'station-09', START, { force: true });
    expect(w).toBeTruthy();
    resolveWandererArrival(db, 'station-09', w.id, 'REJECT', START + 1000);

    const after = Object.fromEntries(getCommanderPerceptions(db, 'station-09', START + 1000).map((p) => [p.group_id, p]));
    // Residents trust increases slightly (prioritizing station supplies)
    expect(after.RESIDENTS.trust).toBeGreaterThan(before.RESIDENTS.trust);
    // Scavengers pragmatism increases
    expect(after.SCAVENGERS.pragmatism).toBeGreaterThan(before.SCAVENGERS.pragmatism);
    // External groups trust drops & generates a cold rumor
    expect(after.EXTERNAL.trust).toBeLessThan(before.EXTERNAL.trust);
    expect(after.EXTERNAL.rumors.length).toBeGreaterThan(0);
  });

  it('keeps survival_day invariant across time_scale changes, edits Commander Identity, and filters noisy events from Chronicle', async () => {
    let realClock = START;
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => realClock, logger: false });

    const s1 = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(s1.world.survival_day).toBe(1);

    // Change time_scale multiple times -> survival_day must stay 1
    await app.inject({ method: 'POST', url: '/api/admin/time-scale', payload: { time_scale: 20 } });
    await app.inject({ method: 'POST', url: '/api/admin/time-scale', payload: { time_scale: 1 } });
    const s2 = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(s2.world.survival_day).toBe(1);

    // Advance 48h -> survival_day becomes 3
    await app.inject({ method: 'POST', url: '/api/admin/time-advance', payload: { hours: 24 } });
    await app.inject({ method: 'POST', url: '/api/admin/time-advance', payload: { hours: 24 } });
    const s3 = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(s3.world.survival_day).toBe(3);

    // Edit Commander Identity
    const idRes = await app.inject({
      method: 'POST',
      url: '/api/actions/commander/identity',
      payload: { commander_name: 'Đại tá Hoàng', commander_portrait_key: 'night_guard' },
    });
    expect(idRes.statusCode).toBe(200);
    expect(idRes.json().commander_name).toBe('Đại tá Hoàng');
    expect(idRes.json().commander_portrait_key).toBe('night_guard');

    // Chronicle filters out noisy HEARTBEAT / WEATHER_SELECTED / NPC_WORLD_TICK events
    const chron = getCaptainChronicle(db, 'station-09', s3.world.sim_now_utc_ms);
    const types = new Set(chron.entries.map((e) => e.event_type));
    expect(types.has('HEARTBEAT')).toBe(false);
    expect(types.has('WEATHER_SELECTED')).toBe(false);
    expect(types.has('NPC_WORLD_TICK')).toBe(false);
  });
});
