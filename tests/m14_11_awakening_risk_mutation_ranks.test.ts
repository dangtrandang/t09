import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
import { DeterministicRng } from '../src/engine/rng.js';
import {
  ENEMY_MUTATION_RANKS,
  advanceExpedition,
  dispatchExpedition,
  getEncounterPreview,
  resolveEncounter,
  rollEnemyMutationRank,
} from '../src/engine/expedition.js';
import {
  awakenScavenger,
  computeAwakeningSuccessChance,
  getAwakeningFailStreak,
  getAwakeningPreview,
} from '../src/engine/station.js';

const START = 1_800_000_000_000;

describe('M14.11 Awakening Breakthrough Fail Risk + Pity & Enemy Mutation Rank Crystal Drops', () => {
  let app: any;
  let db: GameDatabase;

  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
    db = undefined as any;
  });

  it('can fail Awakening deterministically, applies Realchill-safe backlash, and grants +10% pity + medical_bay bonus', () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    // Find a deterministic seed that fails Stage 1 (70% base chance => roll > 70)
    let failSeed = '';
    for (let i = 0; i < 200; i++) {
      const candidate = `awaken-fail-seed-${i}`;
      const roll = new DeterministicRng(candidate).int(1, 100, 'awaken-roll', 'scav-reckless:s1', 0);
      if (roll > 70) {
        failSeed = candidate;
        break;
      }
    }
    expect(failSeed).toBeTruthy();
    db.db.prepare("UPDATE worlds SET world_seed=? WHERE id='station-09'").run(failSeed);
    db.db.prepare("INSERT OR REPLACE INTO inventory_items(world_id,item_id,quantity) VALUES('station-09','mutant_crystal',20),('station-09','mutant_tissue',20)").run();
    db.db.prepare("UPDATE base_resources SET power=80 WHERE world_id='station-09'").run();

    // Base preview: 70% (R rarity, medical_bay Lv0, 0 fail streak)
    const scav0 = db.db.prepare("SELECT * FROM scavengers WHERE id='scav-reckless'").get() as any;
    const prev0 = getAwakeningPreview(db, 'station-09', scav0);
    expect(prev0.success_chance_pct).toBe(70);

    // Attempt 1 -> FAILS with backlash (-18 HP, +12 rad, -6 morale) and consumes 3 crystals
    const attempt1 = awakenScavenger(db, 'station-09', 'scav-reckless', START + 1000);
    expect(attempt1.succeeded).toBe(false);
    expect(attempt1.awakening_stage).toBe(0);
    expect(attempt1.hp).toBe(Number(scav0.hp) - 18);
    expect(attempt1.radiation).toBe(12);
    expect(attempt1.next_chance_pct).toBe(80);
    expect(getAwakeningFailStreak(db, 'station-09', 'scav-reckless')).toBe(1);

    const crystalsAfter = Number((db.db.prepare("SELECT quantity FROM inventory_items WHERE world_id='station-09' AND item_id='mutant_crystal'").get() as any).quantity);
    expect(crystalsAfter).toBe(17);

    // Adding medical_bay Lv2 (+10%) + 1 fail streak (+10%) => 70 + 10 + 10 = 90%
    db.db.prepare("INSERT INTO buildings(world_id,building_id,level,status,condition) VALUES('station-09','medical_bay',2,'ACTIVE','INTACT')").run();
    const scav1 = db.db.prepare("SELECT * FROM scavengers WHERE id='scav-reckless'").get() as any;
    const chanceNext = computeAwakeningSuccessChance(db, 'station-09', scav1, 1);
    expect(chanceNext).toMatchObject({ totalPct: 90, basePct: 70, medicalBayBonusPct: 10, pityBonusPct: 10 });

    // Realchill base safety floor: even at 20 HP, backlash never drops below 15 HP
    db.db.prepare("UPDATE scavengers SET hp=20 WHERE id='scav-loyal'").run();
    let loyalFailSeed = '';
    for (let i = 0; i < 200; i++) {
      const cand = `loyal-fail-${i}`;
      const r = new DeterministicRng(cand).int(1, 100, 'awaken-roll', 'scav-loyal:s1', 0);
      if (r > 80) {
        loyalFailSeed = cand;
        break;
      }
    }
    db.db.prepare("UPDATE worlds SET world_seed=? WHERE id='station-09'").run(loyalFailSeed);
    const loyalFail = awakenScavenger(db, 'station-09', 'scav-loyal', START + 2000);
    expect(loyalFail.succeeded).toBe(false);
    expect(loyalFail.hp).toBe(15);
  });

  it('rolls COMMON/ELITE/ALPHA mutation ranks across all zones (including Tier 1) and bases crystal drops on enemy rank', () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    // Even in Tier 1 (low pollution), ELITE and ALPHA mutants can appear
    const rng = new DeterministicRng('rank-distribution-seed');
    const counts = { COMMON: 0, ELITE: 0, ALPHA: 0 };
    for (let i = 0; i < 300; i++) {
      counts[rollEnemyMutationRank(1, rng, `exp-${i}`)]++;
    }
    expect(counts.COMMON).toBeGreaterThan(150);
    expect(counts.ELITE).toBeGreaterThan(30);
    expect(counts.ALPHA).toBeGreaterThan(3);

    // Compare COMMON vs ALPHA preview rating and crystal chance at the EXACT SAME zone (Tier 1 old_tenement)
    const d1 = dispatchExpedition(db, 'station-09', 'scav-reckless', 'old_tenement', START);
    const d2 = dispatchExpedition(db, 'station-09', 'scav-pragmatic', 'old_tenement', START + 10);
    db.db
      .prepare("UPDATE expeditions SET phase='WAITING_ORDER',waiting_type='FIELD',pending_event_json=? WHERE id=?")
      .run(JSON.stringify({ kind: 'ENCOUNTER', zoneId: 'old_tenement', threatId: 'mutant_beast', enemyRank: 'COMMON' }), d1.expeditionId);
    db.db
      .prepare("UPDATE expeditions SET phase='WAITING_ORDER',waiting_type='FIELD',pending_event_json=? WHERE id=?")
      .run(JSON.stringify({ kind: 'ENCOUNTER', zoneId: 'old_tenement', threatId: 'mutant_beast', enemyRank: 'ALPHA' }), d2.expeditionId);

    const prevCommon = getEncounterPreview(db, 'station-09', db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(d1.expeditionId));
    const prevAlpha = getEncounterPreview(db, 'station-09', db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(d2.expeditionId));

    expect(prevCommon.enemyRank).toBe('COMMON');
    expect(prevAlpha.enemyRank).toBe('ALPHA');
    expect(prevAlpha.threatRating).toBeGreaterThan(prevCommon.threatRating);
    expect(prevAlpha.enemyCrystalChancePct).toBeGreaterThan(prevCommon.enemyCrystalChancePct);
    expect(ENEMY_MUTATION_RANKS.COMMON.crystalChance).toBe(0.15);
    expect(ENEMY_MUTATION_RANKS.ELITE.crystalChance).toBe(0.45);
    expect(ENEMY_MUTATION_RANKS.ALPHA.crystalChance).toBe(0.85);

    // Raiders NEVER drop mutant_crystal even at ALPHA rank
    const d3 = dispatchExpedition(db, 'station-09', 'scav-loyal', 'old_tenement', START + 20);
    db.db
      .prepare("UPDATE expeditions SET phase='WAITING_ORDER',waiting_type='FIELD',pending_event_json=? WHERE id=?")
      .run(JSON.stringify({ kind: 'ENCOUNTER', zoneId: 'old_tenement', threatId: 'roaming_raiders', enemyRank: 'ALPHA' }), d3.expeditionId);
    const prevRaider = getEncounterPreview(db, 'station-09', db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(d3.expeditionId));
    expect(prevRaider.enemyCrystalChancePct).toBe(0);
    const raiderFight = resolveEncounter(db, d3.expeditionId, 'FIGHT', START + 5000);
    expect(raiderFight.result.bonusLoot.some((x: any) => x.item_id === 'mutant_crystal')).toBe(false);
    // Ensure advanceExpedition works cleanly too
    expect(advanceExpedition(db, d3.expeditionId, START + 6000)).toBeTruthy();
  });
});
