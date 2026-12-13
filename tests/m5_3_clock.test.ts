import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';

const zoneId = 'old_tenement';

describe('M5.3 simulation countdown', () => {
  let app: any;
  afterEach(async () => { if (app) await app.close(); app = undefined; });

  async function setup() {
    let realNow = 1_800_000_000_000;
    const db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => realNow, logger: false });
    const initial = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    const audioTracks = await app.inject({ method: 'GET', url: '/api/audio/tracks' });
    expect(audioTracks.statusCode).toBe(200);
    expect(Array.isArray(audioTracks.json().tracks)).toBe(true);
    const start = initial.world.sim_now_utc_ms;
    // Pin a 0% expedition_time_pct weather so travel clock scaling stays isolated from weather speed modifiers.
    db.db.prepare("UPDATE daily_weather SET weather_code='SCAVENGER_BOOM' WHERE world_id=?").run(initial.world.id);
    const dispatch = await app.inject({ method: 'POST', url: '/api/actions/dispatch', payload: { scavengerId: 'scav-cautious', zoneId } });
    expect(dispatch.statusCode).toBe(200);
    const id = dispatch.json().expeditionId;
    // Isolate travel clock mechanics from random 3-leg encounter outcomes.
    db.db.prepare("UPDATE expeditions SET phase='RETURNING', leg_events_json=? WHERE id=?").run(JSON.stringify([{ leg: 'OUTBOUND' }, { leg: 'EXPLORE' }, { leg: 'RETURN' }]), id);
    return { db, id, start, readState: async () => (await app.inject({ method: 'GET', url: '/api/state' })).json(), runHeartbeat: async () => app.inject({ method: 'POST', url: '/api/actions/heartbeat', payload: {} }), setScale: async (time_scale:number) => app.inject({ method: 'POST', url: '/api/admin/time-scale', payload: { time_scale } }), advanceReal: (ms:number) => { realNow += ms; } };
  }

  it('finishes a 15-minute expedition after 1 real minute at 1x then 42 seconds at 20x', async () => {
    const ctx = await setup();
    ctx.advanceReal(60_000);
    let state = await ctx.readState();
    const exp = state.expeditions.find((x:any) => x.id === ctx.id);
    expect(exp.eta_utc_ms - exp.sim_now_utc_ms).toBe(14 * 60_000);
    expect(exp.next_phase_utc_ms).toBeGreaterThan(exp.sim_now_utc_ms);
    expect(exp.sim_now_utc_ms).toBe(state.world.sim_now_utc_ms);
    expect(exp.time_scale).toBe(1);
    expect((await ctx.setScale(20)).statusCode).toBe(200);
    ctx.advanceReal(42_000);
    state = await ctx.readState();
    expect(state.expeditions.find((x:any) => x.id === ctx.id)?.phase).toBe('COMPLETED');
    expect(state.roster.scavengers.find((x:any) => x.id === 'scav-cautious').status).toBe('IDLE');
    expect(state.world.sim_now_utc_ms).toBeGreaterThanOrEqual(ctx.start + 15 * 60_000);
  });

  it('advances an expired expedition through the heartbeat endpoint', async () => {
    const ctx = await setup();
    ctx.advanceReal(15 * 60_000);
    const heartbeat = await ctx.runHeartbeat();
    expect(heartbeat.statusCode).toBe(200);
    const state = await ctx.readState();
    expect(state.expeditions.find((x:any) => x.id === ctx.id)?.phase).toBe('COMPLETED');
  });

  it('does not increase remaining simulated time when changing 20x back to 1x', async () => {
    const ctx = await setup();
    ctx.advanceReal(60_000);
    await ctx.setScale(20);
    ctx.advanceReal(10_000);
    const fast = await ctx.readState();
    const expFast = fast.expeditions.find((x:any) => x.id === ctx.id);
    const fastRemaining = expFast.eta_utc_ms - expFast.sim_now_utc_ms;
    expect(expFast.time_scale).toBe(20);
    await ctx.setScale(1);
    const slow = await ctx.readState();
    const expSlow = slow.expeditions.find((x:any) => x.id === ctx.id);
    expect(expSlow.eta_utc_ms - expSlow.sim_now_utc_ms).toBeLessThanOrEqual(fastRemaining);
    expect(slow.world.sim_now_utc_ms).toBeGreaterThanOrEqual(fast.world.sim_now_utc_ms);
    ctx.advanceReal(1_000);
    const next = await ctx.readState();
    expect(next.expeditions.find((x:any) => x.id === ctx.id).eta_utc_ms - next.world.sim_now_utc_ms).toBeLessThan(expSlow.eta_utc_ms - expSlow.sim_now_utc_ms);
  });
});
