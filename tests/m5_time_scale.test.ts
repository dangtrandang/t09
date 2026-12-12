import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';

describe('M5 simulation time scale', () => {
  let app: any;
  afterEach(async () => { if (app) await app.close(); app = undefined; });

  it('preserves continuous simulated time when switching from 1x to 100x and advancing time', async () => {
    let realNow = 1_800_000_000_000;
    const db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => realNow, logger: false });
    const initial = (await app.inject({ method: 'GET', url: '/api/state' })).json().world;
    expect(initial.time_scale).toBe(1);
    const changed = await app.inject({ method: 'POST', url: '/api/admin/time-scale', payload: { time_scale: 100 } });
    expect(changed.statusCode).toBe(200);
    realNow += 1_000;
    const fast = (await app.inject({ method: 'GET', url: '/api/state' })).json().world;
    expect(fast.time_scale).toBe(100);
    expect(fast.sim_now_utc_ms).toBeGreaterThanOrEqual(initial.sim_now_utc_ms + 100_000);
    const advanced = await app.inject({ method: 'POST', url: '/api/admin/time-advance', payload: { hours: 1 } });
    expect(advanced.statusCode).toBe(200);
    const after = (await app.inject({ method: 'GET', url: '/api/state' })).json().world;
    expect(after.sim_now_utc_ms).toBeGreaterThanOrEqual(fast.sim_now_utc_ms + 3_600_000);
  });
});
