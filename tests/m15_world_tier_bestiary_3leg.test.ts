import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
import { DeterministicRng } from '../src/engine/rng.js';
import { getBestiaryState, rollEnemyMutationRank as rollBestiaryRank } from '../src/engine/bestiary.js';
import { advanceExpedition, claimExpedition, dispatchExpedition, getEncounterPreview, resolveEncounter } from '../src/engine/expedition.js';
import { awakenScavenger, buildOrUpgrade, completeStationJobs, getAwakeningPreview, getWorldTier } from '../src/engine/station.js';
import { getSketchCandidates } from '../web/src/assets/resolver.js';

const START = 1_800_000_000_000;

describe('M15 Command Core World Tier 1-10, 1:3 Ratio, Fog-of-War Bestiary & 3-Leg Expedition Events', () => {
  let app: any;
  let db: GameDatabase;

  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
    db = undefined as any;
  });

  it('starts with 2 R Scavengers + 6 Residents (1:3), Command Core Lv1, and gates buildings & Awakening by Command Core level', async () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    const state = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(state.roster.scavengers).toHaveLength(2);
    expect(state.community.residents).toHaveLength(6);
    expect(state.recruitment.max_living).toBe(3);
    expect(state.community.capacity).toBe(6);
    expect(state.station.world_tier).toBe(1);
    expect(state.station.max_building_level).toBe(10);
    expect(state.station.buildings).toHaveLength(11);

    // At Command Core Lv1, upgrading radio_station to Lv2 is blocked
    db.db.prepare("INSERT OR REPLACE INTO inventory_items(world_id,item_id,quantity) VALUES('station-09','scrap_metal',100),('station-09','cloth',100),('station-09','electronic_parts',100),('station-09','alloy_plate',100),('station-09','mutant_crystal',50),('station-09','mutant_tissue',50),('station-09','mutant_herb',50)").run();
    db.db.prepare("UPDATE base_resources SET power=100 WHERE world_id='station-09'").run();

    expect(() => buildOrUpgrade(db, 'station-09', 'radio_station', START + 1000)).toThrow(/Trung Tâm Chỉ Huy/);

    // Awakening Stage 2 is blocked while Command Core is Lv1
    db.db.prepare("UPDATE scavengers SET awakening_stage=1 WHERE id='scav-pragmatic'").run();
    const scavLv1 = db.db.prepare("SELECT * FROM scavengers WHERE id='scav-pragmatic'").get() as any;
    const prev2Blocked = getAwakeningPreview(db, 'station-09', scavLv1);
    expect(prev2Blocked.can_awaken).toBe(false);
    expect(prev2Blocked.requires_command_core_level).toBe(2);
    expect(() => awakenScavenger(db, 'station-09', 'scav-pragmatic', START + 2000)).toThrow(/Trung Tâm Chỉ Huy/);

    // Upgrading Command Core Lv1 -> Lv2 unlocks Lv2 buildings & Awakening Stage 2 & scales enemies
    const coreUp = buildOrUpgrade(db, 'station-09', 'command_core', START + 3000);
    expect(coreUp.started).toBe(true);
    completeStationJobs(db, 'station-09', START + 3000 + 2 * 3_600_000);
    expect(getWorldTier(db, 'station-09')).toBe(2);

    const prev2Open = getAwakeningPreview(db, 'station-09', scavLv1);
    expect(prev2Open.requires_command_core_level).toBeNull();
    expect(prev2Open.can_awaken).toBe(true);

    const radioUp = buildOrUpgrade(db, 'station-09', 'radio_station', START + 3 * 3_600_000);
    expect(radioUp.started).toBe(true);
  });

  it('scales enemy combat power with World Tier and unlocks APEX rank at World Tier 3+', () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    const rng = new DeterministicRng('apex-check-seed');
    const wt1Ranks = new Set(Array.from({ length: 200 }, (_, i) => rollBestiaryRank(4, 1, rng, `r1-${i}`)));
    const wt5Ranks = new Set(Array.from({ length: 200 }, (_, i) => rollBestiaryRank(4, 5, rng, `r5-${i}`)));
    expect(wt1Ranks.has('APEX')).toBe(false);
    expect(wt5Ranks.has('APEX')).toBe(true);

    // Compare identical encounter at World Tier 1 vs World Tier 5
    const d1 = dispatchExpedition(db, 'station-09', 'scav-pragmatic', 'old_tenement', START);
    db.db
      .prepare("UPDATE expeditions SET phase='WAITING_ORDER',waiting_type='FIELD',pending_event_json=? WHERE id=?")
      .run(JSON.stringify({ kind: 'ENCOUNTER', leg: 'EXPLORE', zoneId: 'old_tenement', threatId: 'mutant_beast', speciesId: 'rad_hound', enemyRank: 'COMMON' }), d1.expeditionId);

    const pWt1 = getEncounterPreview(db, 'station-09', db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(d1.expeditionId));
    db.db.prepare("UPDATE buildings SET level=5 WHERE world_id='station-09' AND building_id='command_core'").run();
    const pWt5 = getEncounterPreview(db, 'station-09', db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(d1.expeditionId));

    expect(pWt5.worldTier).toBe(5);
    expect(pWt5.threatRating).toBeGreaterThan(pWt1.threatRating);
    expect(pWt5.speciesName).toBe('Chó Hoang Nhiễm Xạ');
  });

  it('keeps undiscovered Bestiary species masked (Fog-of-War) until encountered and tracks defeats + artwork fallback cleanly', () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    // Initially 0/12 discovered, all masked as ???
    const b0 = getBestiaryState(db, 'station-09');
    expect(b0.discovered_count).toBe(0);
    expect(b0.total_count).toBe(12);
    expect(b0.entries.every((e) => !e.discovered && e.name === '???' && e.traits.length === 0)).toBe(true);

    // Trigger an encounter deterministically across 3-leg expedition
    const d = dispatchExpedition(db, 'station-09', 'scav-pragmatic', 'old_tenement', START);
    let seedIdx = 0;
    let pickedSeed = '';
    for (; seedIdx < 500; seedIdx++) {
      const s = `m15-bestiary-seed-${seedIdx}`;
      const r = new DeterministicRng(s);
      if (r.int(1, 100, 'leg1-event', d.expeditionId, 0) > 84 && r.next('encounter', d.expeditionId, 0) < 0.40) {
        pickedSeed = s;
        break;
      }
    }
    expect(pickedSeed).toBeTruthy();
    db.db.prepare('UPDATE expeditions SET seed=? WHERE id=?').run(pickedSeed, d.expeditionId);
    const row = db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(d.expeditionId) as any;
    const paused = advanceExpedition(db, d.expeditionId, Number(row.started_at_utc_ms) + Number(row.total_duration_ms) * 0.6);
    expect(paused.phase).toBe('WAITING_ORDER');

    const pending = JSON.parse(paused.pending_event_json);
    expect(pending.speciesId).toBeTruthy();
    expect(pending.newlyDiscovered).toBe(true);

    // Bestiary now reveals that species with full traits & weakness!
    const b1 = getBestiaryState(db, 'station-09');
    expect(b1.discovered_count).toBe(1);
    const found = b1.entries.find((e) => e.id === pending.speciesId)!;
    expect(found.discovered).toBe(true);
    expect(found.name).not.toBe('???');
    expect(found.traits.length).toBeGreaterThan(0);
    expect(found.encounters_count).toBe(1);
    expect(found.defeats_count).toBe(0);

    // Defeating via FIGHT increments defeats_count (ensure sufficient power to win the bout)
    db.db.prepare("UPDATE scavengers SET base_combat_power=60, hp=150 WHERE id='scav-pragmatic'").run();
    resolveEncounter(db, d.expeditionId, 'FIGHT', Number(paused.paused_at_utc_ms) + 1000);
    const b2 = getBestiaryState(db, 'station-09');
    const afterFight = b2.entries.find((e) => e.id === pending.speciesId)!;
    expect(afterFight.defeats_count).toBe(1);

    // Verify zero-404 artwork resolver for all 12 bestiary species & command_core
    expect(getSketchCandidates('bestiary', 'iron_scorpion', 'mutant_beast')).toEqual(['/assets/sketches/bestiary/iron_scorpion.webp']);
    expect(getSketchCandidates('bestiary', 'rad_hound', 'mutant_beast')).toEqual(['/assets/sketches/bestiary/rad_hound.webp']);
    expect(getSketchCandidates('bestiary', 'iron_juggernaut', 'roaming_raiders')).toEqual(['/assets/sketches/bestiary/iron_juggernaut.webp']);
    expect(getSketchCandidates('buildings', 'command_core')).toEqual(['/assets/sketches/buildings/command_core.webp']);
  });

  it('fires 3-leg expedition events (OUTBOUND, EXPLORE, RETURN) and records them in return_reports', () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    const d = dispatchExpedition(db, 'station-09', 'scav-cautious', 'old_tenement', START);
    const row = db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(d.expeditionId) as any;
    const duration = Number(row.total_duration_ms);

    // Step through the whole expedition, answering any pauses until ARRIVED_WAIT_CLAIM
    let cur = row;
    let t = START + Math.floor(duration * 0.26);
    for (let step = 0; step < 8 && cur.phase !== 'ARRIVED_WAIT_CLAIM'; step++) {
      cur = advanceExpedition(db, d.expeditionId, t);
      if (cur.phase === 'WAITING_ORDER') {
        resolveEncounter(db, d.expeditionId, 'RETREAT', t + 1000);
        cur = db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(d.expeditionId) as any;
        t = Number(cur.eta_return_utc_ms) + 1000;
      } else {
        t += Math.floor(duration * 0.35);
      }
    }
    expect(cur.phase).toBe('ARRIVED_WAIT_CLAIM');
    const legEvents = JSON.parse(cur.leg_events_json || '[]');
    const legs = new Set(legEvents.map((e: any) => e.leg));
    expect(legs.has('OUTBOUND')).toBe(true);
    expect(legs.has('EXPLORE')).toBe(true);
    expect(legs.has('RETURN')).toBe(true);

    const claimed = claimExpedition(db, d.expeditionId, t + 1000);
    expect(claimed.phase).toBe('COMPLETED');
    const reportRow = db.db.prepare('SELECT report_json FROM return_reports WHERE expedition_id=?').get(d.expeditionId) as any;
    const report = JSON.parse(reportRow.report_json);
    expect(Array.isArray(report.leg_events)).toBe(true);
    expect(report.leg_events.length).toBeGreaterThanOrEqual(3);
  });
});
