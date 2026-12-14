import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
import { runAutonomyForExpired } from '../src/engine/autonomy.js';
import {
  dispatchExpedition,
  getEncounterPreview,
  resolveEncounter,
} from '../src/engine/expedition.js';

const START = 1_800_000_000_000;
const HOUR = 3_600_000;

describe('M13.14 Direct Balo Countermeasure Stake', () => {
  let db: GameDatabase;
  let app: any;

  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
    db = undefined as any;
  });

  it('does not deduct base storage at dispatch or during COUNTERMEASURE; uses ~35% of balo directly', () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    const scrapBefore = Number((db.db.prepare("SELECT quantity FROM inventory_items WHERE world_id='station-09' AND item_id='scrap_metal'").get() as any).quantity);
    const powerBefore = Number((db.db.prepare("SELECT power FROM base_resources WHERE world_id='station-09'").get() as any).power);

    const disp = dispatchExpedition(db, 'station-09', 'scav-pragmatic', 'old_tenement', START, 'CLEAR_SIGNAL');

    const scrapAfterDispatch = Number((db.db.prepare("SELECT quantity FROM inventory_items WHERE world_id='station-09' AND item_id='scrap_metal'").get() as any).quantity);
    const powerAfterDispatch = Number((db.db.prepare("SELECT power FROM base_resources WHERE world_id='station-09'").get() as any).power);
    expect(scrapAfterDispatch).toBe(scrapBefore);
    expect(powerAfterDispatch).toBe(powerBefore);

    const bag = [
      { item_id: 'scrap_metal', qty: 3, source: 'zone_loot' },
      { item_id: 'cloth', qty: 2, source: 'zone_loot' },
    ];
    db.db
      .prepare("UPDATE expeditions SET phase='WAITING_ORDER',waiting_type='FIELD',paused_at_utc_ms=?,waiting_deadline_utc_ms=?,remaining_trip_ms=300000,staged_loot_json=?,pending_event_json=? WHERE id=?")
      .run(
        START + 60_000,
        START + 12 * HOUR,
        JSON.stringify(bag),
        JSON.stringify({ kind: 'ENCOUNTER', leg: 'EXPLORE', resumePhase: 'RETURNING', threatId: 'mutant_beast', speciesId: 'rad_hound', enemyRank: 'COMMON', threatExposure: { mutant_beast: 10 } }),
        disp.expeditionId
      );

    const rowBefore = db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(disp.expeditionId) as any;
    const preview = getEncounterPreview(db, 'station-09', rowBefore);
    expect(preview.bagTotalQty).toBe(5);
    expect(preview.actions.COUNTERMEASURE.available).toBe(true);

    const res = resolveEncounter(db, disp.expeditionId, 'COUNTERMEASURE', START + 120_000);
    expect(res.result.usedBaloCountermeasure).toBe(true);
    expect(res.result.threatDelta).toBe(-10);

    // Base storage remains untouched
    expect(Number((db.db.prepare("SELECT quantity FROM inventory_items WHERE world_id='station-09' AND item_id='scrap_metal'").get() as any).quantity)).toBe(scrapBefore);
    expect(Number((db.db.prepare("SELECT power FROM base_resources WHERE world_id='station-09'").get() as any).power)).toBe(powerBefore);
  });

  it('blocks manual and autonomous COUNTERMEASURE when balo is empty', () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    const disp = dispatchExpedition(db, 'station-09', 'scav-cautious', 'old_tenement', START, 'CLEAR_SIGNAL');

    db.db
      .prepare("UPDATE expeditions SET phase='WAITING_ORDER',waiting_type='FIELD',paused_at_utc_ms=?,waiting_deadline_utc_ms=?,remaining_trip_ms=300000,staged_loot_json='[]',pending_event_json=? WHERE id=?")
      .run(
        START + 60_000,
        START + 12 * HOUR,
        JSON.stringify({ kind: 'ENCOUNTER', leg: 'EXPLORE', resumePhase: 'RETURNING', threatId: 'mutant_beast', speciesId: 'rad_hound', enemyRank: 'COMMON', threatExposure: { mutant_beast: 10 } }),
        disp.expeditionId
      );

    const expRow = db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(disp.expeditionId) as any;
    const preview = getEncounterPreview(db, 'station-09', expRow);
    expect(preview.actions.COUNTERMEASURE.available).toBe(false);
    expect(preview.actions.COUNTERMEASURE.disabledReason).toContain('Balo đang trống');
    expect(() => resolveEncounter(db, disp.expeditionId, 'COUNTERMEASURE', START + 120_000)).toThrow(/Balo đang trống/);

    db.db.prepare("UPDATE scavengers SET directive_bias_json=? WHERE id='scav-cautious'").run(JSON.stringify({ COUNTERMEASURE: 99 }));
    const reports = runAutonomyForExpired(db, START + 13 * HOUR);
    expect(reports).toHaveLength(1);
    expect(reports[0].decision.action).not.toBe('COUNTERMEASURE');
  });
});
