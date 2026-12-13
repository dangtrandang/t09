import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
import { applyHeartbeat } from '../src/engine/heartbeat.js';
import {
  assignResidentRole,
  ensureStarterResidents,
  getResidentCapacity,
  getResidentRoleBonuses,
  resolveWandererArrival,
  runDailyResidentTick,
  spawnWandererArrival,
} from '../src/engine/residents.js';

const START = 1_800_000_000_000;
const DAY = 86_400_000;

describe('M14.1 Bunker residents, job assignments, capacity 4->8 & wanderer arrivals', () => {
  let app: any;
  let db: GameDatabase;

  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
    db = undefined as any;
  });

  it('bootstraps 4 starter residents separate from scavengers and computes real role bonuses', async () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    const res = await app.inject({ method: 'GET', url: '/api/state' });
    expect(res.statusCode).toBe(200);
    const body = res.json();

    expect(body.roster.scavengers).toHaveLength(4);
    expect(body.community.residents).toHaveLength(4);
    expect(body.community.capacity).toBe(4);
    expect(body.community.unlimited_capacity).toBe(false);
    expect(body.community.assigned_guard_count).toBe(1);
    expect(body.community.relationships.length).toBeGreaterThanOrEqual(4);

    // Reassign a resident to FARM_WATER and verify heartbeat production increases
    const assignRes = await app.inject({
      method: 'POST',
      url: '/api/actions/residents/res-tu-hien/assign',
      payload: { jobRole: 'FARM_WATER' },
    });
    expect(assignRes.statusCode).toBe(200);
    expect(assignRes.json().bonuses.farmWaterBonus).toBe(2);
    expect(assignRes.json().bonuses.farmFoodBonus).toBe(2);

    // Reassign another resident to GUARD and verify assignedGuardCount becomes 2
    const assignGuard = await app.inject({
      method: 'POST',
      url: '/api/actions/residents/res-minh-khoi/assign',
      payload: { jobRole: 'GUARD' },
    });
    expect(assignGuard.statusCode).toBe(200);
    expect(assignGuard.json().bonuses.assignedGuardCount).toBe(2);
  });

  it('expands capacity from 4 to 8 via water_purifier + hydroponic_garden and resolves wanderer arrival', async () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    const spawned = await app.inject({ method: 'POST', url: '/api/admin/spawn-wanderer' });
    expect(spawned.statusCode).toBe(200);
    const arrivalId = spawned.json().id;
    expect(arrivalId).toBeTruthy();

    // At capacity 4/4, ACCEPT should be rejected cleanly
    const blocked = await app.inject({
      method: 'POST',
      url: `/api/actions/wanderers/${arrivalId}/resolve`,
      payload: { decision: 'ACCEPT' },
    });
    expect(blocked.statusCode).toBe(400);

    // Upgrade water_purifier and hydroponic_garden to Lv3 -> capacity = 4 + 2 + 2 = 8
    db.db.prepare("UPDATE buildings SET level=3 WHERE world_id='station-09' AND building_id IN ('water_purifier','hydroponic_garden')").run();
    expect(getResidentCapacity(db, 'station-09').capacity).toBe(8);

    const accepted = await app.inject({
      method: 'POST',
      url: `/api/actions/wanderers/${arrivalId}/resolve`,
      payload: { decision: 'ACCEPT' },
    });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json().status).toBe('ACCEPTED');
    expect(accepted.json().newResidentId).toBeTruthy();

    const stateAfter = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(stateAfter.community.living_count).toBe(5);
    expect(stateAfter.community.role_bonuses.extraWaterDrain).toBe(1);
    expect(stateAfter.community.role_bonuses.extraFoodDrain).toBe(1);
    expect(stateAfter.priority_queue.wanderer_arrivals).toHaveLength(0);
  });

  it('supports AID_AND_DECLINE and REJECT decisions with trust & ledger effects', () => {
    db = new GameDatabase(':memory:');
    db.createWorld('station-09', 'm14-wan-test', START);
    ensureStarterResidents(db, 'station-09', START);

    const w1 = spawnWandererArrival(db, 'station-09', START, { force: true });
    expect(w1).toBeTruthy();
    const trustBefore = Number((db.db.prepare("SELECT trust FROM residents WHERE id='res-tu-hien'").get() as any).trust);
    const aided = resolveWandererArrival(db, 'station-09', w1.id, 'AID_AND_DECLINE', START + 1000);
    expect(aided.status).toBe('AIDED_DECLINED');
    expect(aided.leadershipTags).toContain('CAUTIOUS');
    const trustAfter = Number((db.db.prepare("SELECT trust FROM residents WHERE id='res-tu-hien'").get() as any).trust);
    expect(trustAfter).toBe(trustBefore + 2);

    const w2 = spawnWandererArrival(db, 'station-09', START + DAY, { force: true });
    expect(w2).toBeTruthy();
    const rejected = resolveWandererArrival(db, 'station-09', w2.id, 'REJECT', START + DAY + 1000);
    expect(rejected.status).toBe('REJECTED');
    expect(rejected.leadershipTags).toContain('PRAGMATIC');
  });

  it('obeys Realchill invariant: 30 offline days never kill any resident and clamp resources at floor 10', () => {
    db = new GameDatabase(':memory:');
    db.createWorld('station-09', 'm14-realchill-30d', START);
    ensureStarterResidents(db, 'station-09', START);
    // Assign injured resident to RESTING to verify recovery too
    db.db.prepare("UPDATE residents SET status='INJURED', job_role='RESTING' WHERE id='res-sau-tuong'").run();

    for (let day = 1; day <= 30; day++) {
      const now = START + day * DAY;
      const hb = applyHeartbeat(db, 'station-09', now);
      runDailyResidentTick(db, 'station-09', now, hb);
    }

    const res = db.db.prepare('SELECT * FROM base_resources WHERE world_id=?').get('station-09') as any;
    expect(res.water).toBeGreaterThanOrEqual(10);
    expect(res.food).toBeGreaterThanOrEqual(10);
    expect(res.power).toBeGreaterThanOrEqual(10);

    const residents = db.db.prepare('SELECT * FROM residents WHERE world_id=?').all('station-09') as any[];
    expect(residents).toHaveLength(4);
    expect(residents.every((r) => r.status === 'ACTIVE')).toBe(true);
    expect(residents.every((r) => Number(r.trust) >= 15)).toBe(true);
    expect(getResidentRoleBonuses(db, 'station-09').livingCount).toBe(4);
  });

  it('prevents assigning an INJURED resident to active labor roles until recovered', () => {
    db = new GameDatabase(':memory:');
    db.createWorld('station-09', 'm14-injured', START);
    ensureStarterResidents(db, 'station-09', START);
    db.db.prepare("UPDATE residents SET status='INJURED' WHERE id='res-sau-tuong'").run();
    expect(() => assignResidentRole(db, 'station-09', 'res-sau-tuong', 'GUARD', START + 100)).toThrow(/bị thương/);
    expect(assignResidentRole(db, 'station-09', 'res-sau-tuong', 'RESTING', START + 100).jobRole).toBe('RESTING');
  });
});
