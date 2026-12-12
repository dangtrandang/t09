import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';

const START = 1_800_000_000_000;

function extractCookiePair(setCookieHeader: string | string[] | undefined): string {
  const first = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  return String(first ?? '').split(';')[0];
}

describe('M9 commander auth & scavenger discharge', () => {
  let app: any;
  const savedPassword = process.env.COMMANDER_PASSWORD;
  const savedOwnerPassword = process.env.OWNER_PASSWORD;

  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
    if (savedPassword === undefined) delete process.env.COMMANDER_PASSWORD;
    else process.env.COMMANDER_PASSWORD = savedPassword;
    if (savedOwnerPassword === undefined) delete process.env.OWNER_PASSWORD;
    else process.env.OWNER_PASSWORD = savedOwnerPassword;
  });

  it('enforces COMMANDER_PASSWORD 401 gate, handles wrong/right login and logout with HttpOnly cookie', async () => {
    delete process.env.OWNER_PASSWORD;
    process.env.COMMANDER_PASSWORD = 'tram09-secret-pass';
    const db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);

    const statusBefore = await app.inject({ method: 'GET', url: '/api/auth/status' });
    expect(statusBefore.statusCode).toBe(200);
    expect(statusBefore.json()).toEqual({ required: true, authenticated: false });

    const blockedState = await app.inject({ method: 'GET', url: '/api/state' });
    expect(blockedState.statusCode).toBe(401);

    const blockedRisk = await app.inject({ method: 'GET', url: '/api/risk?scavengerId=scav-cautious&zoneId=old_tenement' });
    expect(blockedRisk.statusCode).toBe(401);

    const blockedAudio = await app.inject({ method: 'GET', url: '/api/audio/tracks' });
    expect(blockedAudio.statusCode).toBe(401);

    const blockedAction = await app.inject({
      method: 'POST',
      url: '/api/actions/station/discharge',
      payload: { scavengerId: 'scav-pragmatic' },
    });
    expect(blockedAction.statusCode).toBe(401);

    const wrongLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { password: 'wrong-password' },
    });
    expect(wrongLogin.statusCode).toBe(401);
    expect(wrongLogin.headers['set-cookie']).toBeUndefined();

    const rightLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { password: 'tram09-secret-pass' },
    });
    expect(rightLogin.statusCode).toBe(200);
    expect(rightLogin.json()).toEqual({ required: true, authenticated: true });
    const rawSetCookie = String(rightLogin.headers['set-cookie'] ?? '');
    expect(rawSetCookie).toContain('t09_commander=');
    expect(rawSetCookie).toContain('HttpOnly');
    expect(rawSetCookie).toContain('SameSite=Strict');

    const cookie = extractCookiePair(rightLogin.headers['set-cookie']);
    const statusAuthed = await app.inject({
      method: 'GET',
      url: '/api/auth/status',
      headers: { cookie },
    });
    expect(statusAuthed.statusCode).toBe(200);
    expect(statusAuthed.json()).toEqual({ required: true, authenticated: true });

    const stateAuthed = await app.inject({
      method: 'GET',
      url: '/api/state',
      headers: { cookie },
    });
    expect(stateAuthed.statusCode).toBe(200);
    expect(stateAuthed.json().world.id).toBe('station-09');

    const audioAuthed = await app.inject({
      method: 'GET',
      url: '/api/audio/tracks',
      headers: { cookie },
    });
    expect(audioAuthed.statusCode).toBe(200);
    expect(audioAuthed.json().tracks.length).toBeGreaterThan(0);

    const logout = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie },
      payload: {},
    });
    expect(logout.statusCode).toBe(200);
    expect(logout.json()).toEqual({ required: true, authenticated: false });
    expect(String(logout.headers['set-cookie'] ?? '')).toContain('Max-Age=0');

    const clearedCookie = extractCookiePair(logout.headers['set-cookie']);
    const stateAfterLogout = await app.inject({
      method: 'GET',
      url: '/api/state',
      headers: { cookie: clearedCookie },
    });
    expect(stateAfterLogout.statusCode).toBe(401);
  });

  it('discharges an IDLE scavenger, returns gear to storage, excludes from fallen legacy, enforces minimum 1 living, and reopens recruitment slot', async () => {
    delete process.env.COMMANDER_PASSWORD;
    delete process.env.OWNER_PASSWORD;
    const db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    const initialState = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(initialState.recruitment).toMatchObject({ max_living: 6, living_count: 4 });
    expect(initialState.gear.find((g: any) => g.id === 'gear-knife')?.is_equipped_by).toBe('scav-pragmatic');

    // Discharging an away scavenger must fail
    const dispatched = await app.inject({
      method: 'POST',
      url: '/api/actions/dispatch',
      payload: { scavengerId: 'scav-loyal', zoneId: 'old_tenement' },
    });
    expect(dispatched.statusCode).toBe(200);
    const dischargeAway = await app.inject({
      method: 'POST',
      url: '/api/actions/station/discharge',
      payload: { scavengerId: 'scav-loyal' },
    });
    expect(dischargeAway.statusCode).toBe(400);
    expect(dischargeAway.json().message).toContain('đang ở Trạm');
    // Return scav-loyal to IDLE for remaining checks
    db.db.prepare("UPDATE scavengers SET status='IDLE' WHERE id='scav-loyal'").run();
    db.db.prepare("UPDATE expeditions SET phase='COMPLETED' WHERE scavenger_id='scav-loyal'").run();

    // Discharge scav-pragmatic (who has gear-knife equipped)
    const discharged = await app.inject({
      method: 'POST',
      url: '/api/actions/station/discharge',
      payload: { scavengerId: 'scav-pragmatic' },
    });
    expect(discharged.statusCode).toBe(200);
    expect(discharged.json()).toMatchObject({
      scavengerId: 'scav-pragmatic',
      name: 'Trọng',
      status: 'DISCHARGED',
    });
    expect(discharged.json().returnedGear.map((g: any) => g.id)).toEqual(['gear-knife']);

    const afterDischarge = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(afterDischarge.recruitment).toMatchObject({ max_living: 6, living_count: 3 });
    expect(afterDischarge.gear.find((g: any) => g.id === 'gear-knife')?.is_equipped_by).toBeNull();
    expect(afterDischarge.fallen.some((f: any) => f.id === 'scav-pragmatic')).toBe(false);
    expect(afterDischarge.leadership_profile.PRAGMATIC).toBeGreaterThanOrEqual(1);

    // Fill roster to 6/6, verify cap blocks recruit, then discharge 1 to reopen slot and recruit again
    const hireNext = async () => {
      const state = (await app.inject({ method: 'GET', url: '/api/state' })).json();
      const candidate = state.recruit_pool.candidates[0];
      for (const [item, qty] of Object.entries(candidate.cost.items)) {
        db.db.prepare(
          'INSERT INTO inventory_items(world_id,item_id,quantity) VALUES(?,?,?) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=quantity+excluded.quantity'
        ).run('station-09', item, Number(qty));
      }
      db.db.prepare("UPDATE base_resources SET water=80, food=80 WHERE world_id='station-09'").run();
      return app.inject({
        method: 'POST',
        url: '/api/actions/station/recruit',
        payload: { candidateId: candidate.id },
      });
    };

    expect((await hireNext()).statusCode).toBe(200); // 4/6
    expect((await hireNext()).statusCode).toBe(200); // 5/6
    expect((await hireNext()).statusCode).toBe(200); // 6/6

    // Advance 12h so recruit pool refreshes with fresh candidates
    await app.inject({ method: 'POST', url: '/api/admin/time-advance', payload: { hours: 12 } });
    const fullRecruit = await hireNext();
    expect(fullRecruit.statusCode).toBe(400);
    expect(fullRecruit.json().error).toContain('Living roster is full');

    // Discharge one living scavenger -> opens a slot -> recruit succeeds
    const freeSlot = await app.inject({
      method: 'POST',
      url: '/api/actions/station/discharge',
      payload: { scavengerId: 'scav-cautious' },
    });
    expect(freeSlot.statusCode).toBe(200);
    expect(freeSlot.json().returnedGear.map((g: any) => g.id)).toEqual(['gear-coat']);
    const afterReopen = await hireNext();
    expect(afterReopen.statusCode).toBe(200);

    // Discharge down to 1 living scavenger, then verify last living scavenger cannot be discharged
    const currentLiving = (await app.inject({ method: 'GET', url: '/api/state' }))
      .json()
      .roster.scavengers.filter((s: any) => !['DEAD', 'DISCHARGED'].includes(s.status) && s.hp > 0);
    for (const s of currentLiving.slice(1)) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/actions/station/discharge',
        payload: { scavengerId: s.id },
      });
      expect(res.statusCode).toBe(200);
    }
    const lastOne = currentLiving[0];
    const blockLast = await app.inject({
      method: 'POST',
      url: '/api/actions/station/discharge',
      payload: { scavengerId: lastOne.id },
    });
    expect(blockLast.statusCode).toBe(400);
    expect(blockLast.json().message).toContain('người sống cuối cùng');
  });
});
