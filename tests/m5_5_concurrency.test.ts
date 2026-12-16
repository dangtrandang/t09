import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';

describe('M5.5 serialized high-speed requests', () => {
  let app: any;
  afterEach(async () => { if (app) await app.close(); app = undefined; });

  it('serializes concurrent polls, dispatch, encounter orders, and report acknowledgements at 100x', async () => {
    const db = new GameDatabase(':memory:');
    let realNow = 1_800_000_000_000;
    app = buildServer({ db, clock: () => realNow, logger: false });
    const speed = await app.inject({ method:'POST', url:'/api/admin/time-scale', payload:{ time_scale:100 } });
    expect(speed.statusCode).toBe(200);

    // Add a 3rd idle scavenger (within Lv0 cap of 3) to test 3-way concurrent dispatch alongside 2 active trips
    db.db.prepare("INSERT INTO scavengers(id,world_id,name,gender,background_id,traits_json,status,hp,max_hp,stamina,max_stamina,radiation,morale,rarity,created_at_utc_ms,updated_at_utc_ms,last_recovery_at_utc_ms) VALUES('scav-loyal','station-09','Bình','male','courier','[\"LOYAL\"]','IDLE',92,92,112,112,0,75,'R',?,?,?)").run(realNow, realNow, realNow);

    const dispatchA = await app.inject({ method:'POST', url:'/api/actions/dispatch', payload:{ scavengerId:'scav-cautious', zoneId:'old_tenement' } });
    expect(dispatchA.statusCode).toBe(200);
    const expeditionId = dispatchA.json().expeditionId;
    db.db.prepare("UPDATE expeditions SET phase='WAITING_ORDER',waiting_type='FIELD',paused_at_utc_ms=?,waiting_deadline_utc_ms=?,pending_event_json=? WHERE id=?")
      .run(realNow, realNow + 60 * 60_000, JSON.stringify({ kind:'ENCOUNTER', zoneId:'old_tenement', threatExposure:{ roaming_raiders:30 } }), expeditionId);

    const dispatchB = await app.inject({ method:'POST', url:'/api/actions/dispatch', payload:{ scavengerId:'scav-pragmatic', zoneId:'old_tenement' } });
    expect(dispatchB.statusCode).toBe(200);
    const returningId = dispatchB.json().expeditionId;
    db.db.prepare("UPDATE expeditions SET phase='ARRIVED_WAIT_CLAIM',staged_loot_json=? WHERE id=?")
      .run(JSON.stringify([{ item_id:'scrap_metal', qty:2 }]), returningId);

    const requests = [
      ...Array.from({ length: 12 }, () => app.inject({ method:'GET', url:'/api/state' })),
      app.inject({ method:'POST', url:'/api/actions/order', payload:{ expeditionId, action:'RETREAT' } }),
      app.inject({ method:'POST', url:'/api/actions/expedition-report/return-' + returningId + '/ack', payload:{} }),
      app.inject({ method:'POST', url:'/api/actions/dispatch', payload:{ scavengerId:'scav-loyal', zoneId:'old_tenement' } }),
    ];
    const responses = await Promise.all(requests);
    expect(responses.every(r => r.statusCode === 200)).toBe(true);
    const states = responses.slice(0,12).map(r => r.json());
    expect(states.every(s => s.world?.time_scale === 100 && Array.isArray(s.expeditions))).toBe(true);

    const order = responses[12].json();
    expect(order.expeditionId).toBe(expeditionId);
    expect(order.phase).toBe('RETURNING');
    expect(responses[13].json()).toMatchObject({ id:`return-${returningId}`, acknowledged:true });
    expect(db.db.prepare('SELECT COUNT(*) AS n FROM return_reports WHERE expedition_id=?').get(returningId).n).toBe(1);
    expect(db.db.prepare("SELECT phase FROM expeditions WHERE id=?").get(expeditionId).phase).toBe('RETURNING');
    expect((await app.inject({ method:'GET', url:'/api/state' })).json().priority_queue.return_reports.find((r:any)=>r.expedition_id===returningId).acknowledged).toBe(true);
  });
});
