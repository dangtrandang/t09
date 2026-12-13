import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';

const START = 1_800_000_000_000;

describe('M8 simulated-time station jobs', () => {
  let app: any;
  let db: GameDatabase;
  afterEach(async () => { if (app) await app.close(); app = undefined; db = undefined as any; });

  it('applies migration 008 after legacy migrations and preserves existing world rows', () => {
    db = new GameDatabase(':memory:');
    db.createWorld('legacy-m8', 'm8-seed', START);
    const version = Number((db.db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as any).v);
    expect(version).toBeGreaterThanOrEqual(8);
    expect(db.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='station_jobs'").get()).toEqual({ name: 'station_jobs' });
    expect(db.db.prepare('SELECT world_seed FROM worlds WHERE id=?').get('legacy-m8')).toEqual({ world_seed: 'm8-seed' });
  });

  it('charges upgrade materials at start, serializes upgrades, and completes at 20x through state sync', async () => {
    db = new GameDatabase(':memory:');
    let realNow = START;
    app = buildServer({ db, clock: () => realNow, logger: false });
    db.db.prepare("UPDATE buildings SET level=2 WHERE world_id='station-09' AND building_id='command_core'").run();
    db.db.prepare("UPDATE inventory_items SET quantity=30 WHERE world_id='station-09' AND item_id='scrap_metal'").run();
    db.db.prepare("UPDATE inventory_items SET quantity=20 WHERE world_id='station-09' AND item_id='cloth'").run();

    await app.inject({ method: 'POST', url: '/api/admin/time-scale', payload: { time_scale: 20 } });
    const before = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    const startSim = Number(before.world.sim_now_utc_ms);
    const response = await app.inject({ method: 'POST', url: '/api/actions/station/building', payload: { action: 'upgrade', buildingId: 'radio_station' } });
    expect(response.statusCode).toBe(200);
    expect(response.json().started).toBe(true);

    const during = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(during.station.buildings.find((b: any) => b.building_id === 'radio_station').level).toBe(1);
    expect(during.station.active_upgrade.target_id).toBe('radio_station');
    expect(during.station.active_upgrade.duration_minutes).toBe(60);
    expect(Number(during.inventory.find((i: any) => i.item_id === 'scrap_metal').quantity)).toBe(22);
    expect(Number(during.inventory.find((i: any) => i.item_id === 'cloth').quantity)).toBe(16);

    const second = await app.inject({ method: 'POST', url: '/api/actions/station/building', payload: { action: 'upgrade', buildingId: 'water_purifier' } });
    expect(second.statusCode).toBe(409);
    expect(second.json().message).toContain('Đang có một công trình khác');
    expect(Number((db.db.prepare("SELECT level FROM buildings WHERE world_id='station-09' AND building_id='water_purifier'").get() as any).level)).toBe(1);

    realNow += 180_000; // 60 simulated minutes at 20x
    const finished = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(finished.world.sim_now_utc_ms).toBeGreaterThanOrEqual(startSim + 60 * 60_000);
    expect(finished.station.active_upgrade).toBeNull();
    expect(finished.station.buildings.find((b: any) => b.building_id === 'radio_station').level).toBe(2);
    expect(finished.zones.find((z: any) => z.id === 'field_hospital').unlock.unlocked).toBe(true);
    expect(finished.station.telegraph_esp32).toContain('Hoàn tất nâng cấp Trạm Radio lên cấp 2');
    expect(Number((db.db.prepare("SELECT COUNT(*) AS n FROM event_ledger WHERE world_id='station-09' AND event_type='BUILDING_UPGRADE_COMPLETED'").get() as any).n)).toBe(1);
  });

  it('reserves craft ingredients immediately, allows one recipe at a time, then adds output on completion', async () => {
    db = new GameDatabase(':memory:');
    let realNow = START;
    app = buildServer({ db, clock: () => realNow, logger: false });
    db.db.prepare("UPDATE inventory_items SET quantity=10 WHERE world_id='station-09' AND item_id='scrap_metal'").run();
    db.db.prepare("UPDATE inventory_items SET quantity=10 WHERE world_id='station-09' AND item_id='cloth'").run();
    db.db.prepare("UPDATE inventory_items SET quantity=0 WHERE world_id='station-09' AND item_id='repair_kit'").run();

    const start = await app.inject({ method: 'POST', url: '/api/actions/station/craft', payload: { recipeId: 'craft_repair_kit' } });
    expect(start.statusCode).toBe(200);
    const during = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(during.station.active_craft.target_id).toBe('craft_repair_kit');
    expect(during.station.active_craft.duration_minutes).toBe(30);
    expect(Number(during.inventory.find((i: any) => i.item_id === 'repair_kit').quantity)).toBe(0);
    expect(Number(during.inventory.find((i: any) => i.item_id === 'scrap_metal').quantity)).toBe(7);
    const parallel = await app.inject({ method: 'POST', url: '/api/actions/station/craft', payload: { recipeId: 'craft_stim_coffee' } });
    expect(parallel.statusCode).toBe(409);
    expect(parallel.json().message).toContain('Xưởng đang bận');

    await app.inject({ method: 'POST', url: '/api/admin/time-advance', payload: { hours: 1 } });
    const finished = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(finished.station.active_craft).toBeNull();
    expect(Number(finished.inventory.find((i: any) => i.item_id === 'repair_kit').quantity)).toBe(1);
    expect(finished.station.telegraph_esp32).toContain('Xưởng đã chế tạo xong Bộ đồ nghề sửa trang bị');
    expect(Number((db.db.prepare("SELECT COUNT(*) AS n FROM event_ledger WHERE world_id='station-09' AND event_type='CRAFT_COMPLETED'").get() as any).n)).toBe(1);
  });
});
