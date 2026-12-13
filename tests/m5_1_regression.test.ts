import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';

describe('M5.1 20x regressions', () => {
  let app: any;
  afterEach(async () => { if (app) await app.close(); app = undefined; });

  it('dispatches against simulated time, auto-claims returned loot, and caps active NPC offers at four', async () => {
    let realNow = 1_800_000_000_000;
    const db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => realNow, logger: false });
    const initial = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    const simStart = initial.world.sim_now_utc_ms;
    db.db.prepare("UPDATE daily_weather SET weather_code='SCAVENGER_BOOM' WHERE world_id=?").run(initial.world.id);
    const dispatch = await app.inject({ method: 'POST', url: '/api/actions/dispatch', payload: { scavengerId: 'scav-cautious', zoneId: 'old_tenement' } });
    expect(dispatch.statusCode).toBe(200);
    const expeditionId = dispatch.json().expeditionId;
    const started = db.db.prepare('SELECT started_at_utc_ms,total_duration_ms FROM expeditions WHERE id=?').get(expeditionId) as any;
    expect(started.started_at_utc_ms).toBe(simStart);
    const remainingMinutes = Math.ceil((started.started_at_utc_ms + started.total_duration_ms - simStart) / 60_000);
    expect(remainingMinutes).toBeLessThanOrEqual(15);
    await app.inject({ method: 'POST', url: '/api/admin/time-scale', payload: { time_scale: 20 } });
    db.db.prepare("UPDATE expeditions SET phase='RETURNING', leg_events_json=? WHERE id=?").run(JSON.stringify([{ leg: 'OUTBOUND' }, { leg: 'EXPLORE' }, { leg: 'RETURN' }]), expeditionId);
    realNow += 45_000; // 15 simulated minutes at 20x
    const returned = await app.inject({ method: 'GET', url: '/api/state' });
    expect(returned.statusCode).toBe(200);
    const expedition = db.db.prepare('SELECT phase FROM expeditions WHERE id=?').get(expeditionId) as any;
    expect(expedition.phase).toBe('COMPLETED');
    expect((db.db.prepare("SELECT status FROM scavengers WHERE id='scav-cautious'").get() as any).status).toBe('IDLE');
    expect((db.db.prepare("SELECT COUNT(*) n FROM event_ledger WHERE world_id='station-09' AND event_type='EXPEDITION_DEBRIEF'").get() as any).n).toBeGreaterThan(0);
    for (let day = 0; day < 2; day++) {
      const jump = await app.inject({ method: 'POST', url: '/api/admin/time-advance', payload: { hours: 24 } });
      expect(jump.statusCode).toBe(200);
    }
    const active = db.db.prepare("SELECT COUNT(*) n FROM npc_offers WHERE world_id='station-09' AND status='ACTIVE'").get() as any;
    expect(active.n).toBeLessThanOrEqual(4);
  });
});
