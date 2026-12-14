import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
import { DeterministicRng } from '../src/engine/rng.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const START = 1_800_000_000_000;

describe('M6 causal expedition timeline', () => {
  let app: any;
  let db: GameDatabase;
  afterEach(async () => { if (app) await app.close(); app = undefined; db = undefined as any; });

  async function startAtWaiting() {
    db = new GameDatabase(':memory:');
    let real = START;
    app = buildServer({ db, clock: () => real, logger: false });
    db.db.prepare("UPDATE daily_weather SET weather_code='SCAVENGER_BOOM' WHERE world_id='station-09'").run();
    const dispatch = await app.inject({ method: 'POST', url: '/api/actions/dispatch', payload: { scavengerId: 'scav-cautious', zoneId: 'old_tenement' } });
    expect(dispatch.statusCode).toBe(200);
    const id = dispatch.json().expeditionId;
    const row = db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(id) as any;
    let seedIndex = 0;
    let seed = '';
    do {
      seed = `m6-forced-${seedIndex++}`;
      const r = new DeterministicRng(seed);
      const leg1 = r.int(1, 100, 'leg1-event', id, 0);
      const enc = r.next('encounter', id, 0);
      const leg3 = r.int(1, 100, 'leg3-event', id, 0);
      if (leg1 > 84 && enc < 0.40 && leg3 > 26) break;
    } while (seedIndex < 5000);
    db.db.prepare('UPDATE expeditions SET seed=? WHERE id=?').run(seed, id);
    let noVaultSeed = 0;
    while (new DeterministicRng(`m6-world-${noVaultSeed}`).next('blind-vault-discovery', id, 0) <= 0.50) noVaultSeed++;
    db.db.prepare('UPDATE worlds SET world_seed=? WHERE id=?').run(`m6-world-${noVaultSeed}`, 'station-09');
    await app.inject({ method: 'POST', url: '/api/admin/time-scale', payload: { time_scale: 100 } });
    real += 5_400; // 9 simulated minutes at 100x; Leg 2 explore encounter threshold is 8.25 minutes (55%).
    const state = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    const expedition = db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(id) as any;
    expect(expedition.phase).toBe('WAITING_ORDER');
    expect(Number(expedition.paused_at_utc_ms)).toBe(Number(row.started_at_utc_ms) + Number(row.total_duration_ms) * 0.55);
    return { id, getReal: () => real, advanceReal: (ms: number) => { real += ms; }, state };
  }

  it('freezes absolutely for three simulated hours at 100x, before the 12h timeout', async () => {
    const trip = await startAtWaiting();
    trip.advanceReal(3 * HOUR / 100);
    const state = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    const expedition = db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(trip.id) as any;
    const scavenger = db.db.prepare("SELECT status FROM scavengers WHERE id='scav-cautious'").get() as any;
    expect(expedition.phase).toBe('WAITING_ORDER');
    expect(Number(expedition.eta_return_utc_ms)).toBe(0);
    expect(Number(expedition.remaining_trip_ms)).toBeGreaterThan(0);
    expect(scavenger.status).toBe('ON_EXPEDITION');
    expect(state.priority_queue.waiting_orders.some((e: any) => e.id === trip.id)).toBe(true);
    const waitingOrder = state.priority_queue.waiting_orders.find((e: any) => e.id === trip.id);
    expect(Array.isArray(waitingOrder.field_loot_bag)).toBe(true);
    expect(waitingOrder.field_loot_bag.length).toBeGreaterThan(0);
    expect(state.expeditions.find((e: any) => e.id === trip.id).eta_utc_ms).toBeNull();
  });

  it('answers after three hours and only returns after the newly opened return ETA', async () => {
    const trip = await startAtWaiting();
    trip.advanceReal(3 * HOUR / 100);
    const before = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    const simAtAnswer = Number(before.world.sim_now_utc_ms);
    const waiting = db.db.prepare('SELECT remaining_trip_ms FROM expeditions WHERE id=?').get(trip.id) as any;
    const answer = await app.inject({ method: 'POST', url: '/api/actions/order', payload: { expeditionId: trip.id, action: 'FIGHT' } });
    expect(answer.statusCode).toBe(200);
    const resumed = db.db.prepare('SELECT phase,eta_return_utc_ms,remaining_trip_ms FROM expeditions WHERE id=?').get(trip.id) as any;
    expect(resumed.phase).toBe('RETURNING');
    expect(Number(resumed.eta_return_utc_ms)).toBeGreaterThanOrEqual(simAtAnswer + Number(waiting.remaining_trip_ms));
    expect(Number(resumed.eta_return_utc_ms)).toBeLessThanOrEqual(simAtAnswer + Number(waiting.remaining_trip_ms) + 100);
    trip.advanceReal((Number(resumed.eta_return_utc_ms) - simAtAnswer) / 100 + 2);
    const returned = await app.inject({ method: 'GET', url: '/api/state' });
    expect(returned.statusCode).toBe(200);
    expect((db.db.prepare('SELECT phase FROM expeditions WHERE id=?').get(trip.id) as any).phase).toBe('COMPLETED');
    expect((db.db.prepare('SELECT status FROM scavengers WHERE id=?').get('scav-cautious') as any).status).toBe('IDLE');
    expect((db.db.prepare('SELECT COUNT(*) n FROM return_reports WHERE expedition_id=?').get(trip.id) as any).n).toBe(1);
    const report = JSON.parse((db.db.prepare('SELECT report_json FROM return_reports WHERE expedition_id=?').get(trip.id) as any).report_json);
    const dispatchedAt = Number((db.db.prepare("SELECT json_extract(log_json, '$[0].at') AS dispatched_at FROM expeditions WHERE id=?").get(trip.id) as any).dispatched_at);
    expect(report.journey_logs.length).toBeGreaterThan(1);
    expect(report.journey_logs.every((log: any) => Number(log.at) >= dispatchedAt)).toBe(true);
    expect(report.journey_logs.map((log: any) => Number(log.at))).toEqual([...report.journey_logs].map((log: any) => Number(log.at)).sort((a: number,b: number) => a-b));
    expect(report.journey_logs.some((log: any) => log.text.includes('Bắt đầu hành trình trở về'))).toBe(true);
    expect(report.journey_logs.at(-1).text).toContain('Về tới Trạm');
    expect(returned.json().priority_queue.waiting_orders.some((e: any) => e.id === trip.id)).toBe(false);
  });

  it('runs timeout Autonomy at its deadline before returning during a +24h jump at 100x', async () => {
    const trip = await startAtWaiting();
    const waitingDeadline = Number((db.db.prepare('SELECT waiting_deadline_utc_ms FROM expeditions WHERE id=?').get(trip.id) as any).waiting_deadline_utc_ms);
    const result = await app.inject({ method: 'POST', url: '/api/admin/time-advance', payload: { hours: 24 } });
    expect(result.statusCode).toBe(200);
    const expedition = db.db.prepare('SELECT phase,waiting_deadline_utc_ms,eta_return_utc_ms FROM expeditions WHERE id=?').get(trip.id) as any;
    expect(expedition.phase).toBe('COMPLETED');
    const report = db.db.prepare('SELECT * FROM debrief_reports WHERE expedition_id=?').get(trip.id) as any;
    expect(report).toBeTruthy();
    const content = JSON.parse(report.report_json);
    expect(Object.keys(content)).toEqual(['initial_problem', 'waited_hours', 'reason_for_choice', 'action_taken', 'outcome_and_consequences']);
    expect(Number(report.created_at_utc_ms)).toBe(waitingDeadline);
    expect((db.db.prepare('SELECT COUNT(*) n FROM return_reports WHERE expedition_id=?').get(trip.id) as any).n).toBe(1);
    expect((await app.inject({ method: 'GET', url: '/api/state' })).json().priority_queue.waiting_orders).toHaveLength(0);
  });

  it('self-heals an orphan WAITING_ORDER when its scavenger is already IDLE', async () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });
    const dispatch = await app.inject({ method: 'POST', url: '/api/actions/dispatch', payload: { scavengerId: 'scav-cautious', zoneId: 'old_tenement' } });
    const id = dispatch.json().expeditionId;
    db.db.prepare("UPDATE expeditions SET phase='WAITING_ORDER',waiting_type='FIELD',paused_at_utc_ms=?,waiting_deadline_utc_ms=?,pending_event_json='{}',remaining_trip_ms=500000 WHERE id=?").run(START, START + 12 * HOUR, id);
    db.db.prepare("UPDATE scavengers SET status='IDLE' WHERE id='scav-cautious'").run();
    const state = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    const expedition = db.db.prepare('SELECT phase,waiting_deadline_utc_ms,pending_event_json FROM expeditions WHERE id=?').get(id) as any;
    expect(expedition.phase).toBe('COMPLETED');
    expect(expedition.waiting_deadline_utc_ms).toBeNull();
    expect(expedition.pending_event_json).toBeNull();
    expect(state.priority_queue.waiting_orders.some((e: any) => e.id === id)).toBe(false);
  });
});
