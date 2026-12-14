import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
import { runAutonomyForExpired } from '../src/engine/autonomy.js';
import {
  advanceExpedition,
  claimExpedition,
  dispatchExpedition,
  getEncounterPreview,
  resolveEncounter,
} from '../src/engine/expedition.js';

const START = 1_800_000_000_000;
const HOUR = 3_600_000;

describe('M13.12 Carried Field Countermeasure Pack', () => {
  let db: GameDatabase;
  let app: any;

  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
    db = undefined as any;
  });

  it('deducts countermeasure pack at dispatch, consumes from backpack during encounter, and does not double-deduct storage', () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    const scrapBefore = Number((db.db.prepare("SELECT quantity FROM inventory_items WHERE world_id='station-09' AND item_id='scrap_metal'").get() as any).quantity);
    const powerBefore = Number((db.db.prepare("SELECT power FROM base_resources WHERE world_id='station-09'").get() as any).power);

    const disp = dispatchExpedition(db, 'station-09', 'scav-pragmatic', 'old_tenement', START, 'CLEAR_SIGNAL', {
      bringCountermeasure: true,
    });
    expect(disp.carriedCountermeasure).toBe(1);

    const scrapAfterDispatch = Number((db.db.prepare("SELECT quantity FROM inventory_items WHERE world_id='station-09' AND item_id='scrap_metal'").get() as any).quantity);
    const powerAfterDispatch = Number((db.db.prepare("SELECT power FROM base_resources WHERE world_id='station-09'").get() as any).power);
    expect(scrapAfterDispatch).toBe(scrapBefore - 2);
    expect(powerAfterDispatch).toBe(powerBefore - 3);

    // Force WAITING_ORDER encounter
    db.db
      .prepare("UPDATE expeditions SET phase='WAITING_ORDER',waiting_type='FIELD',paused_at_utc_ms=?,waiting_deadline_utc_ms=?,remaining_trip_ms=300000,pending_event_json=? WHERE id=?")
      .run(START + 60_000, START + 12 * HOUR, JSON.stringify({ kind: 'ENCOUNTER', leg: 'EXPLORE', resumePhase: 'RETURNING', threatId: 'mutant_beast', speciesId: 'rad_hound', enemyRank: 'COMMON', threatExposure: { mutant_beast: 10 } }), disp.expeditionId);

    const rowBefore = db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(disp.expeditionId) as any;
    const preview = getEncounterPreview(db, 'station-09', rowBefore);
    expect(preview.carriedCountermeasure).toBe(1);
    expect(preview.actions.COUNTERMEASURE.available).toBe(true);
    expect(preview.actions.COUNTERMEASURE.costRiskSummary).toContain('balo');

    // Empty base storage completely before resolving COUNTERMEASURE to prove it uses the backpack pack
    db.db.prepare("UPDATE inventory_items SET quantity=0 WHERE world_id='station-09'").run();
    db.db.prepare("UPDATE base_resources SET power=0 WHERE world_id='station-09'").run();

    const res = resolveEncounter(db, disp.expeditionId, 'COUNTERMEASURE', START + 120_000);
    expect(res.result.usedCarriedCountermeasure).toBe(true);
    const rowAfter = db.db.prepare('SELECT carried_countermeasure FROM expeditions WHERE id=?').get(disp.expeditionId) as any;
    expect(Number(rowAfter.carried_countermeasure)).toBe(0);
  });

  it('refunds unused carried countermeasure pack back to Trạm 09 storage upon safe return', () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    const scrapBefore = Number((db.db.prepare("SELECT quantity FROM inventory_items WHERE world_id='station-09' AND item_id='scrap_metal'").get() as any).quantity);
    const powerBefore = Number((db.db.prepare("SELECT power FROM base_resources WHERE world_id='station-09'").get() as any).power);

    const disp = dispatchExpedition(db, 'station-09', 'scav-cautious', 'old_tenement', START, 'CLEAR_SIGNAL', {
      bringCountermeasure: true,
    });
    expect(disp.carriedCountermeasure).toBe(1);

    // Jump straight to safe arrival without using the countermeasure pack
    db.db
      .prepare("UPDATE expeditions SET phase='RETURNING',leg_events_json=? WHERE id=?")
      .run(JSON.stringify([{ leg: 'OUTBOUND' }, { leg: 'EXPLORE' }, { leg: 'RETURN' }]), disp.expeditionId);
    const expRow = db.db.prepare('SELECT eta_return_utc_ms FROM expeditions WHERE id=?').get(disp.expeditionId) as any;
    advanceExpedition(db, disp.expeditionId, Number(expRow.eta_return_utc_ms) + 1);
    const claimed = claimExpedition(db, disp.expeditionId, Number(expRow.eta_return_utc_ms) + 2);

    const scrapAfterReturn = Number((db.db.prepare("SELECT quantity FROM inventory_items WHERE world_id='station-09' AND item_id='scrap_metal'").get() as any).quantity);
    const powerAfterReturn = Number((db.db.prepare("SELECT power FROM base_resources WHERE world_id='station-09'").get() as any).power);
    expect(scrapAfterReturn).toBeGreaterThanOrEqual(scrapBefore);
    expect(powerAfterReturn).toBe(powerBefore);
    const repRow = db.db.prepare('SELECT report_json FROM return_reports WHERE expedition_id=?').get(disp.expeditionId) as any;
    const rep = JSON.parse(repRow.report_json);
    expect(rep.journey_logs.some((l: any) => String(l.text).includes('Hoàn trả Bộ đối sách'))).toBe(true);
  });

  it('blocks manual and autonomous COUNTERMEASURE when dispatched without countermeasure pack', () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    const scrapBefore = Number((db.db.prepare("SELECT quantity FROM inventory_items WHERE world_id='station-09' AND item_id='scrap_metal'").get() as any).quantity);
    const disp = dispatchExpedition(db, 'station-09', 'scav-cautious', 'old_tenement', START, 'CLEAR_SIGNAL', {
      bringCountermeasure: false,
    });
    expect(disp.carriedCountermeasure).toBe(0);
    const scrapAfter = Number((db.db.prepare("SELECT quantity FROM inventory_items WHERE world_id='station-09' AND item_id='scrap_metal'").get() as any).quantity);
    expect(scrapAfter).toBe(scrapBefore);

    db.db
      .prepare("UPDATE expeditions SET phase='WAITING_ORDER',waiting_type='FIELD',paused_at_utc_ms=?,waiting_deadline_utc_ms=?,remaining_trip_ms=300000,pending_event_json=? WHERE id=?")
      .run(START + 60_000, START + 12 * HOUR, JSON.stringify({ kind: 'ENCOUNTER', leg: 'EXPLORE', resumePhase: 'RETURNING', threatId: 'mutant_beast', speciesId: 'rad_hound', enemyRank: 'COMMON', threatExposure: { mutant_beast: 10 } }), disp.expeditionId);

    const expRow = db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(disp.expeditionId) as any;
    const preview = getEncounterPreview(db, 'station-09', expRow);
    expect(preview.actions.COUNTERMEASURE.available).toBe(false);
    expect(preview.actions.COUNTERMEASURE.disabledReason).toContain('Không mang Bộ đối sách');
    expect(() => resolveEncounter(db, disp.expeditionId, 'COUNTERMEASURE', START + 120_000)).toThrow(/Không mang Bộ đối sách/);

    // Force high directive bias toward COUNTERMEASURE and verify autonomy still cannot pick it
    db.db.prepare("UPDATE scavengers SET directive_bias_json=? WHERE id='scav-cautious'").run(JSON.stringify({ COUNTERMEASURE: 99 }));
    const reports = runAutonomyForExpired(db, START + 13 * HOUR);
    expect(reports).toHaveLength(1);
    expect(reports[0].decision.action).not.toBe('COUNTERMEASURE');
  });
});
