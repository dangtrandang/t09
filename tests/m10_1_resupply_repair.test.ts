import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';

const START = 1_800_000_000_000;

describe('M10.1 station resupply anti-soft-lock & repair_kit gear durability', () => {
  let app: any;

  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
  });

  it('allows Tier-1 dispatch at triple zero shortage (0/0/0) and recovers cleanly via resupply', async () => {
    const db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    // Force triple zero shortage
    const drop = await app.inject({
      method: 'POST',
      url: '/api/admin/resources',
      payload: { water: 0, food: 0, power: 0 },
    });
    expect(drop.statusCode).toBe(200);

    const stasisState = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(stasisState.station.resources).toMatchObject({
      water: 0,
      food: 0,
      power: 0,
      water_stasis: 1,
      food_stasis: 1,
      power_stasis: 1,
      is_hibernating: 1,
    });
    const purifierPaused = stasisState.station.buildings.find((b: any) => b.building_id === 'water_purifier');
    const gardenPaused = stasisState.station.buildings.find((b: any) => b.building_id === 'hydroponic_garden');
    expect(purifierPaused.status).toBe('PAUSED_HIBERNATION');
    expect(gardenPaused.status).toBe('PAUSED_HIBERNATION');

    // Anti-soft-lock: Tier 1 zones remain dispatchable even under triple zero shortage
    const dispatchT1 = await app.inject({
      method: 'POST',
      url: '/api/actions/dispatch',
      payload: { scavengerId: 'scav-cautious', zoneId: 'old_tenement' },
    });
    expect(dispatchT1.statusCode).toBe(200);
    const dispatchMarket = await app.inject({
      method: 'POST',
      url: '/api/actions/dispatch',
      payload: { scavengerId: 'scav-pragmatic', zoneId: 'abandoned_market' },
    });
    expect(dispatchMarket.statusCode).toBe(200);

    // Seed resupply items in inventory
    for (const [id, qty] of Object.entries({ clean_water: 2, canned_food: 2, battery_cell: 2, energy_core: 1 })) {
      db.db
        .prepare(
          'INSERT INTO inventory_items(world_id,item_id,quantity) VALUES(?,?,?) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=excluded.quantity'
        )
        .run('station-09', id, qty);
    }

    // 1. Resupply water: 0 + 12 = 12 -> clears water shortage
    const resWater = await app.inject({
      method: 'POST',
      url: '/api/actions/station/resupply',
      payload: { itemId: 'clean_water', quantity: 1 },
    });
    expect(resWater.statusCode).toBe(200);
    expect(resWater.json()).toMatchObject({
      itemId: 'clean_water',
      quantity: 1,
      gained: { water: 12, food: 0, power: 0 },
      clearedStasis: ['Nước'],
    });
    expect(resWater.json().resources.water).toBe(12);
    expect(resWater.json().resources.water_stasis).toBe(false);

    // 2. Resupply food: 0 + 12 = 12 -> clears food shortage
    const resFood = await app.inject({
      method: 'POST',
      url: '/api/actions/station/resupply',
      payload: { itemId: 'canned_food', quantity: 1 },
    });
    expect(resFood.statusCode).toBe(200);
    expect(resFood.json()).toMatchObject({
      gained: { water: 0, food: 12, power: 0 },
      clearedStasis: ['Lương thực'],
    });
    expect(resFood.json().resources.food).toBe(12);
    expect(resFood.json().resources.food_stasis).toBe(false);

    // 3. Resupply power via battery_cell: 0 + 15 = 15 -> clears power blackout & wakes buildings
    const resPower = await app.inject({
      method: 'POST',
      url: '/api/actions/station/resupply',
      payload: { itemId: 'battery_cell', quantity: 1 },
    });
    expect(resPower.statusCode).toBe(200);
    expect(resPower.json()).toMatchObject({
      gained: { water: 0, food: 0, power: 15 },
      clearedStasis: ['Điện'],
    });
    expect(resPower.json().resources.power).toBe(15);
    expect(resPower.json().resources.power_stasis).toBe(false);

    const recovered = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(recovered.station.resources.is_hibernating).toBe(0);
    expect(recovered.station.buildings.filter((b: any) => b.level > 0).every((b: any) => b.status === 'ACTIVE')).toBe(true);

    // 4. Resupply power via energy_core: 15 + 40 = 55
    const resCore = await app.inject({
      method: 'POST',
      url: '/api/actions/station/resupply',
      payload: { itemId: 'energy_core', quantity: 1 },
    });
    expect(resCore.statusCode).toBe(200);
    expect(resCore.json().gained.power).toBe(40);
    expect(resCore.json().resources.power).toBe(55);
    expect(
      Number(
        (
          db.db
            .prepare("SELECT COUNT(*) AS n FROM event_ledger WHERE world_id='station-09' AND event_type='STATION_RESUPPLIED'")
            .get() as any
        ).n
      )
    ).toBe(4);

    // Non-resupply item rejected & battery_cell rejected from healScavenger
    const badResupply = await app.inject({
      method: 'POST',
      url: '/api/actions/station/resupply',
      payload: { itemId: 'scrap_metal', quantity: 1 },
    });
    expect(badResupply.statusCode).toBe(400);

    const badHeal = await app.inject({
      method: 'POST',
      url: '/api/actions/station/heal',
      payload: { scavengerId: 'scav-cautious', itemId: 'battery_cell' },
    });
    expect(badHeal.statusCode).toBe(400);
  });

  it('repairs equipped and stored gear durability by +12 (capped at 100) using repair_kit and blocks away gear', async () => {
    const db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    // Set gear durability below max (starter max_durability=28) & give 2 repair kits
    db.db.prepare("UPDATE gear_items SET durability=10 WHERE id='gear-knife'").run(); // equipped on IDLE scav-pragmatic
    db.db.prepare("UPDATE gear_items SET durability=23 WHERE id='gear-radio'").run(); // stored in warehouse
    db.db.prepare("UPDATE gear_items SET durability=12 WHERE id='gear-coat'").run(); // equipped on scav-cautious
    db.db.prepare("UPDATE inventory_items SET quantity=2 WHERE world_id='station-09' AND item_id='repair_kit'").run();

    // Send scav-cautious out -> repairing their equipped gear-coat must be blocked
    const dispatched = await app.inject({
      method: 'POST',
      url: '/api/actions/dispatch',
      payload: { scavengerId: 'scav-cautious', zoneId: 'old_tenement' },
    });
    expect(dispatched.statusCode).toBe(200);

    const repairAway = await app.inject({
      method: 'POST',
      url: '/api/actions/station/repair-gear',
      payload: { gearId: 'gear-coat' },
    });
    expect(repairAway.statusCode).toBe(400);
    expect(repairAway.json().message).toContain('ngoài hiện trường');

    // Repair equipped gear on IDLE mechanic (scav-pragmatic, +25% repair_bonus_pct -> 56 pool, capped at missing 18): 10 -> 28
    const repairEquipped = await app.inject({
      method: 'POST',
      url: '/api/actions/station/repair-gear',
      payload: { gearId: 'gear-knife' },
    });
    expect(repairEquipped.statusCode).toBe(200);
    expect(repairEquipped.json()).toMatchObject({
      gearId: 'gear-knife',
      durability: 28,
      max_durability: 28,
      repaired: 18,
    });

    // Repair stored gear: 23 -> 28 (capped at 28)
    const repairStored = await app.inject({
      method: 'POST',
      url: '/api/actions/station/repair-gear',
      payload: { gearId: 'gear-radio' },
    });
    expect(repairStored.statusCode).toBe(200);
    expect(repairStored.json()).toMatchObject({
      gearId: 'gear-radio',
      durability: 28,
      max_durability: 28,
      repaired: 5,
    });

    // Already at 100 -> rejected
    const repairMax = await app.inject({
      method: 'POST',
      url: '/api/actions/station/repair-gear',
      payload: { gearId: 'gear-radio' },
    });
    expect(repairMax.statusCode).toBe(400);
    expect(repairMax.json().message).toContain('tối đa');

    // Out of repair_kit -> rejected
    db.db.prepare("UPDATE gear_items SET durability=20 WHERE id='gear-knife'").run();
    const repairNoKit = await app.inject({
      method: 'POST',
      url: '/api/actions/station/repair-gear',
      payload: { gearId: 'gear-knife' },
    });
    expect(repairNoKit.statusCode).toBe(400);
    expect(repairNoKit.json().message).toContain('Không đủ vật tư');
  });

  it('escapes triple stasis in a single 1-click batch resupply call', async () => {
    const db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    await app.inject({
      method: 'POST',
      url: '/api/admin/resources',
      payload: { water: 0, food: 0, power: 0 },
    });
    for (const [id, qty] of Object.entries({ clean_water: 2, canned_food: 2, battery_cell: 2 })) {
      db.db
        .prepare(
          'INSERT INTO inventory_items(world_id,item_id,quantity) VALUES(?,?,?) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=excluded.quantity'
        )
        .run('station-09', id, qty);
    }

    const batch = await app.inject({
      method: 'POST',
      url: '/api/actions/station/resupply',
      payload: {
        items: [
          { itemId: 'clean_water', quantity: 1 },
          { itemId: 'canned_food', quantity: 1 },
          { itemId: 'battery_cell', quantity: 1 },
        ],
      },
    });
    expect(batch.statusCode).toBe(200);
    expect(batch.json().clearedStasis).toEqual(['Nước', 'Lương thực', 'Điện']);
    expect(batch.json().resources).toMatchObject({
      water: 12,
      food: 12,
      power: 15,
      water_stasis: false,
      food_stasis: false,
      power_stasis: false,
      is_hibernating: false,
    });
    const state = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(state.station.buildings.filter((b: any) => b.level > 0).every((b: any) => b.status === 'ACTIVE')).toBe(true);
  });
});
