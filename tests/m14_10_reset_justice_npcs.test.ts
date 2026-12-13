import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
import { submitCaseVerdict } from '../src/engine/investigation.js';

const START = 1_800_000_000_000;

describe('M14.10 Clean World Reset, Starter R-Only Roster, Streamlined Justice, Admin Telemetry & 8 External NPCs', () => {
  let app: any;
  let db: GameDatabase;

  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
    db = undefined as any;
  });

  it('starts newbies with 2 R-rarity scavengers (1:3 with 6 residents) and 8 roaming external NPCs', async () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    const state = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(state.roster.scavengers).toHaveLength(2);
    expect(state.roster.scavengers.every((s: any) => s.rarity === 'R')).toBe(true);
    expect(state.community.residents).toHaveLength(6);
    expect(state.external_npcs).toHaveLength(8);
    const npcIds = state.external_npcs.map((n: any) => n.npc_id);
    expect(npcIds).toEqual(expect.arrayContaining(['ba_bay_hat', 'thay_minh_xa', 'co_vy_shipper', 'ong_tu_ren']));
  });

  it('wipes supply_ledger, leadership_profile, station_identity, telegraph, and simulated clock completely on /api/admin/reset', async () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    // Mutate world state heavily before reset: advance time, change speed, resupply, make decisions
    await app.inject({ method: 'POST', url: '/api/admin/time-scale', payload: { time_scale: 100 } });
    await app.inject({ method: 'POST', url: '/api/admin/time-advance', payload: { hours: 36 } });
    await app.inject({ method: 'POST', url: '/api/actions/station/resupply', payload: { itemId: 'clean_water', quantity: 1 } });
    await app.inject({ method: 'POST', url: '/api/actions/residents/res-tu-hien/assign', payload: { jobRole: 'FARM_WATER' } });

    const beforeReset = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(beforeReset.supply_history.length).toBeGreaterThan(0);
    expect(beforeReset.station_identity.total_decisions).toBeGreaterThan(0);
    expect(beforeReset.world.time_scale).toBe(100);

    // Execute full world reset
    const resetRes = await app.inject({ method: 'POST', url: '/api/admin/reset', payload: { confirm: 'RESET' } });
    expect(resetRes.statusCode).toBe(200);

    const afterReset = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(afterReset.supply_history).toHaveLength(0);
    expect(afterReset.station_identity.total_decisions).toBe(0);
    expect(afterReset.station_identity.code).toBe('EMERGING');
    expect(afterReset.station.telegraph_esp32).toBeNull();
    expect(afterReset.world.time_scale).toBe(1);
    expect(afterReset.station.resources).toMatchObject({
      water: 50,
      food: 50,
      power: 55,
      defense: 25,
      water_max: 100,
      food_max: 100,
      power_max: 100,
      defense_max: 55,
    });
    expect(afterReset.roster.scavengers.every((s: any) => s.rarity === 'R')).toBe(true);
    expect(afterReset.external_npcs).toHaveLength(8);
  });

  it('rotates crime types instead of repeating THEFT and keeps cases concise (2 clues, 3 suspects)', async () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });
    await app.inject({ method: 'GET', url: '/api/state' });

    const c1 = (await app.inject({ method: 'POST', url: '/api/admin/spawn-case', payload: {} })).json();
    expect(c1.evidence).toHaveLength(2);
    expect(c1.suspects).toHaveLength(3);

    submitCaseVerdict(db, 'station-09', c1.id, null, 'DISMISS_CASE', START + 10_000);

    const c2 = (await app.inject({ method: 'POST', url: '/api/admin/spawn-case', payload: {} })).json();
    expect(c2.crime_type).not.toBe(c1.crime_type);
    expect(c2.evidence).toHaveLength(2);
    expect(c2.suspects).toHaveLength(3);
  });

  it('exposes live world telemetry and game balance rates at GET /api/admin/telemetry', async () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });
    await app.inject({ method: 'GET', url: '/api/state' });

    const res = await app.inject({ method: 'GET', url: '/api/admin/telemetry' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.live.scavengers_living).toBe(2);
    expect(body.live.scavengers_by_rarity.R).toBe(2);
    expect(body.live.residents_living).toBe(6);
    expect(body.live.external_npcs_count).toBe(8);
    expect(body.live.buildings_total).toBe(11);
    expect(body.live.world_tier).toBe(1);
    expect(body.live.bestiary_total).toBe(12);
    expect(body.balance.recruit_rates.R).toBe(84);
    expect(body.balance.enemy_mutation_ranks.COMMON.crystal_fight_pct).toBe(12);
    expect(body.balance.enemy_mutation_ranks.ELITE.crystal_fight_pct).toBe(35);
    expect(body.balance.enemy_mutation_ranks.ALPHA.crystal_fight_pct).toBe(70);
    expect(body.balance.enemy_mutation_ranks.APEX.crystal_fight_pct).toBe(100);
    expect(body.balance.awakening_rates.stage_1_pct).toBe(75);
    expect(body.balance.awakening_rates.stage_10_pct).toBe(15);
  });
});
