import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
import { evaluateAndTriggerInternalConflict, resolveInternalConflict, type ConflictCategory } from '../src/engine/conflicts.js';
import { addThreatPressure } from '../src/engine/crisis.js';
import { ensureStarterResidents } from '../src/engine/residents.js';

const START = 1_800_000_000_000;

describe('M14.3 Internal Conflicts (5 categories) & External Linkage', () => {
  let app: any;
  let db: GameDatabase;

  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
    db = undefined as any;
  });

  it('supports triggering and resolving all 5 conflict categories with ledger & relationship updates', () => {
    db = new GameDatabase(':memory:');
    db.createWorld('station-09', 'm14-3-cats', START);
    ensureStarterResidents(db, 'station-09', START);

    const categories: ConflictCategory[] = ['RESOURCE', 'INTEREST', 'RELATIONSHIP', 'IDEOLOGY', 'POWER'];
    for (let i = 0; i < categories.length; i++) {
      const cat = categories[i]!;
      const now = START + i * 100_000;
      const conf = evaluateAndTriggerInternalConflict(db, 'station-09', now, { force: true, forceCategory: cat });
      expect(conf).toBeTruthy();
      expect(conf.category).toBe(cat);
      expect(conf.options).toHaveLength(3);

      // While PENDING, max_pending_conflicts=1 blocks creating a second one (Realchill anti-spam)
      const second = evaluateAndTriggerInternalConflict(db, 'station-09', now + 1000, { force: true, forceCategory: cat });
      expect(second).toBeNull();

      // Resolve with second option (PRAGMATIC/CAUTIOUS)
      const opt = conf.options[1];
      const res = resolveInternalConflict(db, 'station-09', conf.id, opt.id, now + 2000);
      expect(res.status).toBe('RESOLVED');
      expect(res.leadershipTags.length).toBeGreaterThan(0);
    }

    const ledgerEvents = db.db
      .prepare("SELECT COUNT(*) AS n FROM event_ledger WHERE world_id='station-09' AND event_type='INTERNAL_CONFLICT_RESOLVED'")
      .get() as any;
    expect(Number(ledgerEvents.n)).toBe(5);
  });

  it('links external raider pressure & red_crow trust directly to IDEOLOGY conflict via HTTP API', async () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });
    await app.inject({ method: 'GET', url: '/api/state' });
    db.db.prepare("UPDATE threat_states SET pressure=0, state='DORMANT' WHERE world_id='station-09'").run();

    addThreatPressure(db, 'station-09', 'roaming_raiders', 35, START);
    const beforeCrow = Number(
      (db.db.prepare("SELECT trust_score FROM external_npcs WHERE world_id='station-09' AND npc_id='red_crow'").get() as any)
        ?.trust_score ?? 0,
    );

    const spawn = await app.inject({
      method: 'POST',
      url: '/api/admin/spawn-conflict',
      payload: { category: 'IDEOLOGY' },
    });
    expect(spawn.statusCode).toBe(200);
    const conflict = spawn.json();
    expect(conflict.external_link_type).toBe('roaming_raiders');

    const state = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(state.priority_queue.internal_conflicts).toHaveLength(1);

    const resolved = await app.inject({
      method: 'POST',
      url: `/api/actions/conflicts/${conflict.id}/resolve`,
      payload: { optionId: 'backchannel_red_crow' },
    });
    expect(resolved.statusCode).toBe(200);
    expect(resolved.json().leadershipTags).toContain('PRAGMATIC');

    const afterCrow = Number(
      (db.db.prepare("SELECT trust_score FROM external_npcs WHERE world_id='station-09' AND npc_id='red_crow'").get() as any)
        ?.trust_score ?? 0,
    );
    const afterPressure = Number(
      (db.db.prepare("SELECT pressure FROM threat_states WHERE world_id='station-09' AND threat_system='roaming_raiders'").get() as any)
        ?.pressure ?? 0,
    );
    expect(afterCrow).toBe(beforeCrow + 6);
    expect(afterPressure).toBe(23); // 35 - 12
  });
});
