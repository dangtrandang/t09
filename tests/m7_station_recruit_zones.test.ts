import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';

const START = 1_800_000_000_000;
const HOUR = 3_600_000;

describe('M7 station costs, zone gates, and candidate recruitment', () => {
  let app: any;
  let db: GameDatabase;
  afterEach(async () => { if (app) await app.close(); app = undefined; db = undefined as any; });

  async function setup() {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });
  }

  it('projects next-level building costs and explains the level-2 zone gate', async () => {
    await setup();
    const stateResponse = await app.inject({ method: 'GET', url: '/api/state' });
    expect(stateResponse.statusCode).toBe(200);
    const state = stateResponse.json();
    const radio = state.station.buildings.find((b: any) => b.building_id === 'radio_station');
    expect(radio.next_level).toBe(2);
    expect(radio.upgrade_cost).toEqual({ items: { scrap_metal: 8, cloth: 4 }, power: 10 });
    expect(radio.next_effects.hidden_signal_bonus_pct.delta).toBe(5);
    const hospital = state.zones.find((z: any) => z.id === 'field_hospital');
    expect(hospital.unlock.unlocked).toBe(false);
    expect(hospital.unlock.required_radio_station_level).toBe(2);
    const risk = await app.inject({ method: 'GET', url: '/api/risk?scavengerId=scav-cautious&zoneId=field_hospital' });
    expect(risk.json().blocked).toBe(true);
    expect(risk.json().blockReasons).toContain('Cần nâng Trạm Radio lên cấp 2 (hiện cấp 1).');
    db.db.prepare("UPDATE buildings SET level=2 WHERE world_id='station-09' AND building_id='radio_station'").run();
    db.db.prepare("UPDATE inventory_items SET quantity=0 WHERE world_id='station-09' AND item_id='map_fragment'").run();
    const mapGate = await app.inject({ method: 'GET', url: '/api/risk?scavengerId=scav-cautious&zoneId=power_substation' });
    expect(mapGate.json().blockReasons.some((x: string) => x.includes('map_fragment'))).toBe(true);
    expect(mapGate.json().unlockRequirements.item.consumed).toBe(false);
    db.db.prepare("UPDATE buildings SET condition='DAMAGED' WHERE world_id='station-09' AND building_id='radio_station'").run();
    const damagedState=(await app.inject({method:'GET',url:'/api/state'})).json();
    const damagedRadio=damagedState.station.buildings.find((b:any)=>b.building_id==='radio_station');
    expect(damagedRadio.repair_cost).toEqual({items:{scrap_metal:4},power:4});
    expect(damagedState.catalogs.station_actions.fortify.cost).toEqual({items:{scrap_metal:3},power:4,defense_gain:8});
  });

  it('refreshes 4–6 deterministic candidates every 12 simulated hours and charges real costs', async () => {
    await setup();
    const first = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(first.recruit_pool.candidates.length).toBeGreaterThanOrEqual(4);
    expect(first.recruit_pool.candidates.length).toBeLessThanOrEqual(6);
    const candidate = first.recruit_pool.candidates[0];
    const cost = candidate.cost;
    for (const [itemId] of Object.entries(cost.items)) {
      db.db.prepare('INSERT INTO inventory_items(world_id,item_id,quantity) VALUES(?,?,0) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=0').run('station-09', itemId);
    }
    const before = db.db.prepare("SELECT water,food FROM base_resources WHERE world_id='station-09'").get() as any;
    const rejected = await app.inject({ method: 'POST', url: '/api/actions/station/recruit', payload: { candidateId: candidate.id } });
    expect(rejected.statusCode).not.toBe(200);
    expect(db.db.prepare("SELECT water,food FROM base_resources WHERE world_id='station-09'").get()).toEqual(before);

    for (const [itemId, quantity] of Object.entries(cost.items)) {
      db.db.prepare('INSERT INTO inventory_items(world_id,item_id,quantity) VALUES(?,?,?) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=excluded.quantity').run('station-09', itemId, Number(quantity));
    }
    const accepted = await app.inject({ method: 'POST', url: '/api/actions/station/recruit', payload: { candidateId: candidate.id } });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json().name).toBe(candidate.name);
    const after = db.db.prepare("SELECT water,food FROM base_resources WHERE world_id='station-09'").get() as any;
    expect(after.water).toBe(Number(before.water) - Number(cost.water));
    expect(after.food).toBe(Number(before.food) - Number(cost.food));
    expect((db.db.prepare('SELECT status FROM recruit_pool_candidates WHERE id=?').get(candidate.id) as any).status).toBe('RECRUITED');

    db.db.prepare("INSERT INTO scavengers(id,world_id,name,background_id,status,hp,stamina,radiation,morale,created_at_utc_ms,updated_at_utc_ms) VALUES('m7-cap','station-09','Tuyển thêm','mechanic','IDLE',100,100,0,75,?,?)").run(START, START);
    const remainingCandidate = first.recruit_pool.candidates.find((c: any) => c.id !== candidate.id);
    const full = await app.inject({ method: 'POST', url: '/api/actions/station/recruit', payload: { candidateId: remainingCandidate.id } });
    expect(full.statusCode).not.toBe(200);

    const advanced = await app.inject({ method: 'POST', url: '/api/admin/time-advance', payload: { hours: 12 } });
    expect(advanced.statusCode).toBe(200);
    const refreshed = (await app.inject({ method: 'GET', url: '/api/state' })).json().recruit_pool;
    expect(refreshed.candidates.length).toBeGreaterThanOrEqual(4);
    expect(refreshed.candidates.length).toBeLessThanOrEqual(6);
    expect(refreshed.candidates.some((c: any) => c.id === candidate.id)).toBe(false);
    expect(refreshed.next_refresh_at_sim_ms).toBeGreaterThan(first.recruit_pool.next_refresh_at_sim_ms);
  });
});
