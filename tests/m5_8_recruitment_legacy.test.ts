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
    const hire=async()=>{const pool=(await app.inject({method:'GET',url:'/api/state'})).json().recruit_pool;const candidate=pool.candidates[0];for(const [item,qty] of Object.entries(candidate.cost.items))db.db.prepare('INSERT INTO inventory_items(world_id,item_id,quantity) VALUES(?,?,?) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=excluded.quantity').run('station-09',item,Number(qty));const result=await app.inject({method:'POST',url:'/api/actions/station/recruit',payload:{candidateId:candidate.id}});expect(result.statusCode).toBe(200);return {result,candidate};};
    const first=await hire();
    expect(first.result.json().name).toBe(first.candidate.name);
    await hire();
    await hire();
    const pool=(await app.inject({method:'GET',url:'/api/state'})).json().recruit_pool;
    const fullRoster=await app.inject({method:'POST',url:'/api/actions/station/recruit',payload:{candidateId:pool.candidates[0].id}});
    expect(fullRoster.statusCode).toBe(400);
    expect(fullRoster.json().error).toContain('Living roster is full');
    const state = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(state.recruitment).toMatchObject({ max_living: 6, living_count: 6 });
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
    expect(state.recruitment).toMatchObject({ max_living: 6, living_count: 3 });
  });
});
