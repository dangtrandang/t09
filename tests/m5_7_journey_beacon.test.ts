import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';

describe('M5.7 journey log and corpse beacon regressions', () => {
  let app: any;
  afterEach(async () => { if (app) await app.close(); app = undefined; });

  it('keeps journey logs unique, Vietnamese, ordered, and short after repeated 100x polls', async () => {
    const db = new GameDatabase(':memory:'); let real = 1_800_000_000_000;
    app = buildServer({ db, clock: () => real, logger:false });
    await app.inject({ method:'POST',url:'/api/admin/time-scale',payload:{time_scale:100} });
    const dispatch = await app.inject({method:'POST',url:'/api/actions/dispatch',payload:{scavengerId:'scav-cautious',zoneId:'old_tenement'}});
    const id = dispatch.json().expeditionId;
    const start = Number(db.db.prepare('SELECT started_at_utc_ms FROM expeditions WHERE id=?').get(id).started_at_utc_ms);
    db.db.prepare("UPDATE expeditions SET phase='RETURNING',eta_return_utc_ms=?,leg_events_json=?,log_json=? WHERE id=?").run(start + 1, JSON.stringify([{ leg: 'OUTBOUND' }, { leg: 'EXPLORE' }, { leg: 'RETURN' }]), JSON.stringify([
      {at:start,type:'DISPATCH',scavenger:{hp:100,stamina:100,morale:75,radiation:0}},
      {at:start+1,type:'PHASE',phase:'EXPLORING'},
      {at:start+2,type:'PHASE',phase:'RETURNING'},
      {at:start+3,type:'PHASE',phase:'RETURNING'},
    ]),id);
    real += 10_000;
    for(let i=0;i<12;i++) await app.inject({method:'GET',url:'/api/state'});
    const finalState=await app.inject({method:'GET',url:'/api/state'}); if(finalState.statusCode!==200) throw new Error(finalState.body); const report=finalState.json().priority_queue.return_reports.find((x:any)=>x.expedition_id===id);
    expect(report).toBeTruthy();
    expect(report.journey_logs.length).toBeLessThanOrEqual(7);
    expect(new Set(report.journey_logs.map((x:any)=>x.text)).size).toBe(report.journey_logs.length);
    expect(report.journey_logs.map((x:any)=>x.at)).toEqual([...report.journey_logs].map((x:any)=>x.at).sort((a:number,b:number)=>a-b));
    expect(JSON.stringify(report.journey_logs)).not.toMatch(/TRAVELING_OUT|EXPLORING|RETURNING|COUNTERMEASURE|FIGHT|RETREAT|NEGOTIATE/);
  });

  it('shows gear on a beacon and automatically recovers it when another scavenger returns safely', async () => {
    const db = new GameDatabase(':memory:'); let real = 1_800_000_000_000;
    app=buildServer({db,clock:()=>real,logger:false});
    const a=await app.inject({method:'POST',url:'/api/actions/dispatch',payload:{scavengerId:'scav-cautious',zoneId:'old_tenement'}});
    const aid=a.json().expeditionId;
    db.db.prepare("UPDATE expeditions SET phase='WAITING_ORDER',waiting_type='FIELD',paused_at_utc_ms=?,waiting_deadline_utc_ms=?,pending_event_json=? WHERE id=?")
      .run(real,real+3600000,JSON.stringify({kind:'ENCOUNTER',zoneId:'old_tenement',threatExposure:{roaming_raiders:100}}),aid);
    db.db.prepare("UPDATE scavengers SET hp=1 WHERE id='scav-cautious'").run();
    const death=await app.inject({method:'POST',url:'/api/actions/order',payload:{expeditionId:aid,action:'FIGHT'}});
    expect(death.statusCode).toBe(200);
    let stateResponse=await app.inject({method:'GET',url:'/api/state'}); if(stateResponse.statusCode!==200) throw new Error(stateResponse.body); let state=stateResponse.json();
    const beacon=state.corpse_beacons.find((b:any)=>b.scavenger_id==='scav-cautious');
    expect(beacon?.active).toBe(1);
    expect(beacon.gear.length).toBeGreaterThan(0);
    const gearIds=beacon.gear.map((g:any)=>g.id);
    const b=await app.inject({method:'POST',url:'/api/actions/dispatch',payload:{scavengerId:'scav-pragmatic',zoneId:'old_tenement'}});
    expect(b.statusCode).toBe(200);
    const bid=b.json().expeditionId;
    db.db.prepare("UPDATE expeditions SET phase='ARRIVED_WAIT_CLAIM',staged_loot_json='[]' WHERE id=?").run(bid);
    await app.inject({method:'GET',url:'/api/state'});
    state=(await app.inject({method:'GET',url:'/api/state'})).json();
    const report=state.priority_queue.return_reports.find((r:any)=>r.expedition_id===bid);
    expect(report.recovered_from).toBe('Mai An');
    expect(report.recovered_gear.map((g:any)=>g.id).sort()).toEqual(gearIds.sort());
    expect(state.corpse_beacons.find((x:any)=>x.id===beacon.id).recovered).toBe(true);
    expect(state.corpse_beacons.find((x:any)=>x.id===beacon.id).active).toBe(0);
    expect(db.db.prepare('SELECT COUNT(*) n FROM gear_items WHERE id IN (SELECT value FROM json_each(?)) AND is_equipped_by IS NULL').get(JSON.stringify(gearIds)).n).toBe(gearIds.length);
  });
});
