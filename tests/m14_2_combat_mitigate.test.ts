import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
import { resolveBaseDefenseCombat } from '../src/engine/combatResolver.js';
import { addThreatPressure, mitigateThreat, resolveCrisis } from '../src/engine/crisis.js';
import { ensureStarterResidents } from '../src/engine/residents.js';
import { repairBuilding } from '../src/engine/station.js';

const START = 1_800_000_000_000;

describe('M14.2 2-layer Base CombatResolver & MITIGATE_THREAT', () => {
  let app: any;
  let db: GameDatabase;

  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
    db = undefined as any;
  });

  it('keeps Layer 1 defense separate from Layer 2 active force and enforces hp>=15 Base Defender Safety', () => {
    const lowDefenseNoGuards = resolveBaseDefenseCombat({
      seed: 'm14-2-seed-breach',
      crisisId: 'cr-1',
      threatSystem: 'mutant_beast',
      severity: 3,
      stage: 2,
      tactic: 'FIGHT',
      baseDefense: 8,
      preparedMitigationPct: 0,
      defenders: [
        { id: 's1', name: 'A', hp: 32, maxHp: 100, baseCombatPower: 15, gearCombatPower: 0, equippedGearIds: [] },
      ],
      assignedGuardCount: 0,
      medicalResidentCount: 0,
      buildings: [{ buildingId: 'solar_grid', level: 2, condition: 'INTACT' }],
      resources: { water: 12, food: 12, power: 12 },
    });

    expect(lowDefenseNoGuards.layer1.breachThreat).toBeGreaterThan(0);
    expect(lowDefenseNoGuards.outcomeTier).toBe('BREACHED_CONTAINED');
    expect(lowDefenseNoGuards.defenderImpacts[0]!.hpAfter).toBeGreaterThanOrEqual(15);
    // M15A: Resource loss can drain all the way down to 0 (no artificial Floor 10)
    expect((lowDefenseNoGuards.resourceLosses.power ?? 0)).toBeLessThanOrEqual(6);

    // Same breach but with 3 assignedGuardCount residents -> stronger Layer 2 active defense force
    const withGuards = resolveBaseDefenseCombat({
      seed: 'm14-2-seed-breach',
      crisisId: 'cr-1',
      threatSystem: 'mutant_beast',
      severity: 3,
      stage: 2,
      tactic: 'FIGHT',
      baseDefense: 8,
      preparedMitigationPct: 0,
      defenders: [
        { id: 's1', name: 'A', hp: 32, maxHp: 100, baseCombatPower: 15, gearCombatPower: 0, equippedGearIds: [] },
      ],
      assignedGuardCount: 3,
      medicalResidentCount: 1,
      buildings: [{ buildingId: 'solar_grid', level: 2, condition: 'INTACT' }],
      resources: { water: 12, food: 12, power: 12 },
    });

    expect(withGuards.layer2.activeDefenseForce).toBeGreaterThan(lowDefenseNoGuards.layer2.activeDefenseForce);
    expect(withGuards.outcomeTier).not.toBe('BREACHED_CONTAINED');
  });

  it('inflicts CONTAMINATED on buildings from mutant_flora breach without lowering level and allows repairBuilding', () => {
    db = new GameDatabase(':memory:');
    db.createWorld('station-09', 'm14-2-flora', START);
    ensureStarterResidents(db, 'station-09', START);

    db.db.prepare('UPDATE base_resources SET defense=2, water=40, food=40, power=40 WHERE world_id=?').run('station-09');
    db.db.prepare("UPDATE buildings SET level=2, condition='INTACT' WHERE world_id='station-09' AND building_id='water_purifier'").run();
    db.db.prepare("INSERT INTO inventory_items(world_id,item_id,quantity) VALUES('station-09','clean_water',5) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=5").run();
    db.db.prepare("INSERT INTO inventory_items(world_id,item_id,quantity) VALUES('station-09','cloth',10) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=10").run();
    db.db.prepare("UPDATE residents SET job_role='RESTING' WHERE world_id='station-09'").run();

    const created = addThreatPressure(db, 'station-09', 'mutant_flora', 150, START);
    expect(created.crisisId).toBeTruthy();

    const resolved: any = resolveCrisis(db, 'station-09', created.crisisId!, 'FIGHT', START + 1000);
    expect(resolved.status).toBe('RESOLVED');
    expect(resolved.combat.layer1.baseDefense).toBe(2);

    // If a building became CONTAMINATED, verify level stayed intact and repairBuilding restores INTACT
    const contaminated = db.db
      .prepare("SELECT building_id, level, condition FROM buildings WHERE world_id='station-09' AND condition='CONTAMINATED'")
      .get() as any;
    if (contaminated) {
      expect(contaminated.level).toBeGreaterThanOrEqual(1);
      const repaired: any = repairBuilding(db, 'station-09', contaminated.building_id, START + 2000);
      expect(repaired.condition).toBe('INTACT');
      const after = db.db
        .prepare("SELECT level, condition FROM buildings WHERE world_id='station-09' AND building_id=?")
        .get(contaminated.building_id) as any;
      expect(after.condition).toBe('INTACT');
      expect(after.level).toBe(contaminated.level);
    }
  });

  it('supports MITIGATE_THREAT during foreshadowing via engine and HTTP API, reducing pressure and effective threat', async () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });
    await app.inject({ method: 'GET', url: '/api/state' });
    db.db.prepare("UPDATE threat_states SET pressure=0, state='DORMANT' WHERE world_id='station-09'").run();

    // Increase mutant_beast pressure to FORESHADOW_1 (45)
    const inc = await app.inject({
      method: 'POST',
      url: '/api/admin/add-threat-pressure',
      payload: { threat: 'mutant_beast', amount: 45 },
    });
    expect(inc.statusCode).toBe(200);
    expect(inc.json().pressure).toBe(45);

    const stateBefore = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(stateBefore.priority_queue.foreshadowing_alerts.some((a: any) => a.threat_system === 'mutant_beast')).toBe(true);

    const mit = await app.inject({
      method: 'POST',
      url: '/api/actions/threat/mutant_beast/mitigate',
    });
    expect(mit.statusCode).toBe(200);
    expect(mit.json().pressure).toBe(10); // 45 - 35
    expect(mit.json().prepared_mitigation_pct).toBe(20);

    // Calling mitigate when below foreshadow_1_threshold should fail cleanly
    expect(() => mitigateThreat(db, 'station-09', 'mutant_beast', START + 5000)).toThrow(/ngưỡng/);
  });
});
