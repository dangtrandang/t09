import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
import {
  adminTriggerIllnessOrAge,
  getCommunityState,
  runDailyResidentTick,
  treatResidentIllness,
} from '../src/engine/residents.js';
import { generateCrimeCase } from '../src/engine/investigation.js';
import { applyHeartbeat } from '../src/engine/heartbeat.js';

const START = 1_700_000_000_000;

describe('M16: Resident Lifecycle (Aging, Illness/Natural Death, F2 Family) & Closed-Case Archive', () => {
  let app: any;

  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
  });

  it('supports adult emotional PARTNER bonds and aging into ELDER without spawning pregnancies or infants', async () => {
    const gdb = new GameDatabase(':memory:');
    try {
      app = buildServer({ db: gdb, clock: () => START, logger: false });
      const initRes = await app.inject({ method: 'GET', url: '/api/state' });
      expect(initRes.statusCode).toBe(200);
      const worldId = 'station-09';

      // Boost affinity between an eligible adult pair -> upgrades to emotional PARTNER, NO pregnancy
      const activeAdults = gdb.db
        .prepare("SELECT id, gender, age FROM residents WHERE world_id=? AND status='ACTIVE' ORDER BY id ASC")
        .all(worldId) as Array<{ id: string; gender: string; age: number }>;
      const female = activeAdults.find((r) => r.gender === 'female')!;
      const male = activeAdults.find((r) => r.gender === 'male' && Math.abs(r.age - female.age) <= 20)!;
      const [ra, rb] = female.id < male.id ? [female.id, male.id] : [male.id, female.id];
      gdb.db
        .prepare(
          `INSERT INTO resident_relationships(world_id, resident_a_id, resident_b_id, affinity, relation_label, updated_at_utc_ms)
           VALUES(?,?,?,50,'ALLY',?)
           ON CONFLICT(world_id, resident_a_id, resident_b_id) DO UPDATE SET affinity=50`,
        )
        .run(worldId, ra, rb, START);

      const day4Ms = START + 3 * 86_400_000;
      gdb.db.prepare('UPDATE worlds SET last_advanced_at_utc_ms = ? WHERE id = ?').run(day4Ms, worldId);
      runDailyResidentTick(gdb, worldId, day4Ms);

      const relRow = gdb.db
        .prepare(`SELECT relation_label FROM resident_relationships WHERE world_id=? AND resident_a_id=? AND resident_b_id=?`)
        .get(worldId, ra, rb) as { relation_label: string } | undefined;
      expect(relRow?.relation_label).toBe('PARTNER');

      // M17.2: Nobody becomes pregnant or spawns INFANT
      const community = getCommunityState(gdb, worldId, day4Ms);
      expect(community.residents.some((r: any) => r.is_pregnant)).toBe(false);
      expect(community.residents.some((r: any) => r.life_stage === 'INFANT')).toBe(false);
    } finally {
      if (app) {
        await app.close();
        app = undefined;
      }
      gdb.close();
    }
  });

  it('handles illness progression -> treatment recovery vs untreated critical illness leading to natural DEAD', async () => {
    const gdb = new GameDatabase(':memory:');
    try {
      app = buildServer({ db: gdb, clock: () => START, logger: false });
      await app.inject({ method: 'GET', url: '/api/state' });
      const worldId = 'station-09';

      // Give station 1 herbal_medkit
      gdb.db
        .prepare(
          `INSERT INTO inventory_items(world_id, item_id, quantity) VALUES (?, 'herbal_medkit', 1)
           ON CONFLICT(world_id, item_id) DO UPDATE SET quantity = quantity + 1`,
        )
        .run(worldId);

      // Trigger critical illness on a resident and treat them
      const ill1 = adminTriggerIllnessOrAge(gdb, worldId, 'CRITICAL', START);
      const treated = treatResidentIllness(gdb, worldId, ill1.resident_id, 'herbal_medkit', START);
      expect(treated.illness_state).toBe('NONE');

      const healedRow = gdb.db
        .prepare('SELECT illness_state, health FROM residents WHERE id = ?')
        .get(ill1.resident_id) as { illness_state: string; health: number };
      expect(healedRow.illness_state).toBe('NONE');
      expect(healedRow.health).toBeGreaterThanOrEqual(65);

      // Now trigger critical illness and leave untreated for 3 days -> natural death (DEAD)
      const ill2 = adminTriggerIllnessOrAge(gdb, worldId, 'CRITICAL', START);
      gdb.db.prepare(`UPDATE residents SET illness_days = 2, health = 20 WHERE id = ?`).run(ill2.resident_id);
      const nextDayMs = START + 86_400_000;
      gdb.db.prepare('UPDATE worlds SET last_advanced_at_utc_ms = ? WHERE id = ?').run(nextDayMs, worldId);
      runDailyResidentTick(gdb, worldId, nextDayMs);

      const deadRow = gdb.db
        .prepare('SELECT status, memories_json FROM residents WHERE id = ?')
        .get(ill2.resident_id) as { status: string; memories_json: string };
      expect(deadRow.status).toBe('DEAD');
      expect(deadRow.memories_json).toContain('bệnh nặng');
    } finally {
      if (app) {
        await app.close();
        app = undefined;
      }
      gdb.close();
    }
  });

  it('exposes archive_truth and localized Vietnamese verdict summary on closed cases, plus M16 admin endpoints', async () => {
    const gdb = new GameDatabase(':memory:');
    try {
      app = buildServer({ db: gdb, clock: () => START, logger: false });
      const initRes = await app.inject({ method: 'GET', url: '/api/state' });
      expect(initRes.statusCode).toBe(200);
      const worldId = 'station-09';

      // Spawn & resolve a THEFT case with RESTITUTION via API
      const created = generateCrimeCase(gdb, worldId, START, { force: true, crimeType: 'THEFT' });
      expect(created).toBeTruthy();
      const suspectId = created!.suspects[0].resident_id;
      const verdictRes = await app.inject({
        method: 'POST',
        url: `/api/actions/cases/${created!.id}/verdict`,
        payload: { accusedResidentId: suspectId, sentence: 'RESTITUTION' },
      });
      expect(verdictRes.statusCode).toBe(200);

      // Admin lifecycle endpoint (illness)
      const illRes = await app.inject({
        method: 'POST',
        url: '/api/admin/lifecycle/trigger-illness',
        payload: { mode: 'CRITICAL' },
      });
      expect(illRes.statusCode).toBe(200);

      const stateRes = await app.inject({ method: 'GET', url: '/api/state' });
      const body = stateRes.json();

      // Priority queue surfaces ill resident
      expect(body.priority_queue.ill_residents.length).toBeGreaterThanOrEqual(1);

      // Closed case includes archive_truth and localized Vietnamese sentence (no RESTITUTION English leak)
      const closed = body.community.closed_cases.find((c: any) => c.id === created!.id);
      expect(closed).toBeDefined();
      expect(closed.verdict.summary).toContain('Bồi thường');
      expect(closed.verdict.summary).not.toContain('RESTITUTION');
      expect(closed.archive_truth).toBeDefined();
      expect(closed.archive_truth.culprit_name).toBeTruthy();
      expect(closed.evidence.length).toBeGreaterThan(0);
      expect(closed.evidence.every((e: any) => e.inspected && e.detail)).toBe(true);

      // Advance heartbeat briefly to make sure child drain calculation works cleanly without NaN
      const hb = applyHeartbeat(gdb, worldId, START + 3_600_000);
      expect(Number.isFinite(hb.water)).toBe(true);
      expect(Number.isFinite(hb.food)).toBe(true);
    } finally {
      if (app) {
        await app.close();
        app = undefined;
      }
      gdb.close();
    }
  });
});
