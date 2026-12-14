import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
import { evaluateAndTriggerInternalConflict } from '../src/engine/conflicts.js';
import { generateCrimeCase } from '../src/engine/investigation.js';
import {
  ensureStarterResidents,
  getCommunityState,
  spawnWandererArrival,
  transitionResidentStatus,
} from '../src/engine/residents.js';
import { capturePushSnapshot, collectNewPushNotifications } from '../src/push/pushService.js';

const START = 1_800_000_000_000;

describe('M14 Resident 5-State Lifecycle, Bond Reactions & Push Alerts', () => {
  let db: GameDatabase;
  let app: any;

  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
    db = undefined as any;
  });

  it('supports ACTIVE, DEAD, MURDERED, EXILED, LEFT lifecycle transitions, archives departed residents, and triggers close-bond reactions', () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });
    ensureStarterResidents(db, 'station-09', START);

    const before = getCommunityState(db, 'station-09', START);
    expect(before.residents.length).toBeGreaterThanOrEqual(4);
    expect(before.departed_residents).toHaveLength(0);

    const [r0, r1, r2, r3] = before.residents;
    // Create an explicit ALLY bond between r0 and r1 to verify reaction
    const [a, b] = r0.id < r1.id ? [r0.id, r1.id] : [r1.id, r0.id];
    db.db
      .prepare("INSERT OR REPLACE INTO resident_relationships(world_id, resident_a_id, resident_b_id, affinity, relation_label, updated_at_utc_ms) VALUES('station-09', ?, ?, 35, 'ALLY', ?)")
      .run(a, b, START);
    const r1TrustBefore = Number((db.db.prepare('SELECT trust FROM residents WHERE id=?').get(r1.id) as any).trust);

    const resExile = transitionResidentStatus(db, 'station-09', r0.id, 'EXILED', 'Phán quyết trục xuất', START + 1000);
    expect(resExile.status).toBe('EXILED');
    expect(resExile.affectedBonds).toContain(r1.id);

    const r1TrustAfter = Number((db.db.prepare('SELECT trust FROM residents WHERE id=?').get(r1.id) as any).trust);
    expect(r1TrustAfter).toBe(Math.max(0, r1TrustBefore - 6));

    transitionResidentStatus(db, 'station-09', r1.id, 'DEAD', 'Dịch bệnh mùa mưa axit', START + 2000);
    transitionResidentStatus(db, 'station-09', r2.id, 'MURDERED', 'Án mạng nội bộ tại kho', START + 3000);
    transitionResidentStatus(db, 'station-09', r3.id, 'LEFT', 'Bỏ đi do bất mãn kéo dài', START + 4000);

    const after = getCommunityState(db, 'station-09', START + 5000);
    expect(after.living_count).toBe(before.living_count - 4);
    expect(after.departed_residents.map((x: any) => x.status).sort()).toEqual(['DEAD', 'EXILED', 'LEFT', 'MURDERED']);
  });

  it('emits Push notification candidates for new wanderer arrivals, internal conflicts, and crime cases', () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });
    ensureStarterResidents(db, 'station-09', START);

    db.db.prepare("DELETE FROM wanderer_arrivals WHERE world_id='station-09'").run();
    const snapBefore = capturePushSnapshot(db, 'station-09');
    spawnWandererArrival(db, 'station-09', START + 1000, { force: true });
    evaluateAndTriggerInternalConflict(db, 'station-09', START + 2000, { force: true, category: 'IDEOLOGY' });
    generateCrimeCase(db, 'station-09', START + 3000, { force: true, crimeType: 'THEFT' });

    const candidates = collectNewPushNotifications(db, 'station-09', snapBefore, {}, START + 4000);
    const keys = candidates.map((c) => c.eventKey);
    expect(keys.some((k) => k.startsWith('wanderer_new:'))).toBe(true);
    expect(keys.some((k) => k.startsWith('conflict_new:'))).toBe(true);
    expect(keys.some((k) => k.startsWith('crime_new:'))).toBe(true);
  });
});
