import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
import { EventLedger } from '../src/engine/ledger.js';

describe('M5.8 recruitment and memorial regressions', () => {
  let app: any;
  afterEach(async () => { if (app) await app.close(); app = undefined; });

  it('recruits into a vacant living slot after a scavenger dies', async () => {
    const db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => 1_800_000_000_000, logger: false });
    db.db.prepare("UPDATE scavengers SET status='DEAD',hp=0 WHERE id='scav-cautious'").run();
    const recruited = await app.inject({ method: 'POST', url: '/api/actions/station/recruit', payload: { name: 'Mai mới', backgroundId: 'field_medic' } });
    expect(recruited.statusCode).toBe(200);
    expect(recruited.json().name).toBe('Mai mới');
    await app.inject({ method: 'POST', url: '/api/actions/station/recruit', payload: { name: 'Đội viên 5', backgroundId: 'mechanic' } });
    await app.inject({ method: 'POST', url: '/api/actions/station/recruit', payload: { name: 'Đội viên 6', backgroundId: 'courier' } });
    const fullRoster = await app.inject({ method: 'POST', url: '/api/actions/station/recruit', payload: { name: 'Đội viên 7', backgroundId: 'electrician' } });
    expect(fullRoster.statusCode).toBe(400);
    expect(fullRoster.json().error).toContain('Living roster is full');
    const state = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(state.recruitment).toMatchObject({ max_living: 6, living_count: 6, free: true });
    expect(state.roster.scavengers.filter((s: any) => s.status !== 'DEAD' && s.hp > 0)).toHaveLength(6);
  });

  it('returns the deceased location, death time, and recovered beacon state in world state', async () => {
    const db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => 1_800_000_000_000, logger: false });
    const dispatch = await app.inject({ method: 'POST', url: '/api/actions/dispatch', payload: { scavengerId: 'scav-cautious', zoneId: 'old_tenement' } });
    const expeditionId = dispatch.json().expeditionId;
    const deathAt = 1_800_000_000_123;
    db.db.prepare("UPDATE scavengers SET status='DEAD',hp=0,updated_at_utc_ms=? WHERE id='scav-cautious'").run(deathAt);
    db.db.prepare("UPDATE expeditions SET phase='FAILED_DEAD',outcome_json='{}' WHERE id=?").run(expeditionId);
    new EventLedger(db).append({ worldId:'station-09',eventType:'ENCOUNTER_RESOLVED',actorType:'COMMANDER',occurredAtUtcMs:deathAt,seed:'legacy-test',summaryShort:'FIGHT at old_tenement',facts:{expeditionId,action:'FIGHT',threat:'mutant_beast'},outcome:{},consequences:{} });
    db.db.prepare('INSERT INTO corpse_beacons(id,world_id,scavenger_id,scavenger_name,zone_id,gear_ids_json,created_at_utc_ms,active,recovered) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(`beacon-${expeditionId}`, 'station-09', 'scav-cautious', 'Mai An', 'old_tenement', '[]', deathAt, 0, 1);
    const state = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    const legacy = state.fallen.find((s: any) => s.id === 'scav-cautious');
    expect(legacy).toMatchObject({ zone_name: 'Khu Tập Thể Cũ', died_at_utc_ms: deathAt, cause: 'Đụng độ trực diện với Thú Biến Dị', last_trip: 'Thám hiểm tại Khu Tập Thể Cũ', beacon: { recovered: true }, recovered_gear: [] });
    expect(state.recruitment).toMatchObject({ max_living: 6, cost: {}, free: true });
  });
});
