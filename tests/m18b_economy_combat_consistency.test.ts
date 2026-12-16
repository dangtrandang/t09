import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
import {
  applyPassiveBaseRecovery,
  craftItem,
  getDirectRepairCost,
  repairGear,
  repairGearDirect,
  restScavenger,
  salvageGear,
  setScavengerRepairPriority,
  healScavenger,
} from '../src/engine/station.js';
import {
  advanceExpedition,
  calcScavengerProfile,
  claimExpedition,
  dispatchExpedition,
  getEncounterPreview,
  getNegotiateCost,
  previewExpedition,
  resolveEncounter,
} from '../src/engine/expedition.js';
import { applyHeartbeat } from '../src/engine/heartbeat.js';
import { claimBlindVault } from '../src/engine/world.js';
import { getBaseDefensePreview, resolveCrisis } from '../src/engine/crisis.js';
import { getCachedConfigs } from '../src/config/loader.js';

const START = 1_800_000_000_000;

describe('M18B: Repair/Salvage Economy, Progression Fixes & Consistent Expedition Simulation', () => {
  let app: any;
  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
  });

  it('activates workbench repair_discount_pct, direct workbench repair, 45-pt smart repair_kit pool, auto-maintenance priority, salvage, and <25% durability penalty', async () => {
    const db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    // Workbench discount at Lv3 (15%) vs Lv10 (60%)
    db.db.prepare("UPDATE gear_items SET durability=10, max_durability=40 WHERE id='gear-knife'").run();
    db.db.prepare("UPDATE buildings SET level=3 WHERE world_id='station-09' AND building_id='workbench'").run();
    const knifeRow = db.db.prepare("SELECT * FROM gear_items WHERE id='gear-knife'").get() as any;
    const lv3Cost = getDirectRepairCost(db, 'station-09', knifeRow);
    expect(lv3Cost.discountPct).toBe(15);

    db.db.prepare("UPDATE buildings SET level=10 WHERE world_id='station-09' AND building_id='workbench'").run();
    const lv10Cost = getDirectRepairCost(db, 'station-09', knifeRow);
    expect(lv10Cost.discountPct).toBe(60);
    expect(lv10Cost.items.scrap_metal).toBeLessThanOrEqual(lv3Cost.items.scrap_metal);

    // Direct repair at workbench works with raw materials & blocks at 0 durability
    db.db.prepare("UPDATE gear_items SET durability=0 WHERE id='gear-radio'").run();
    expect(() => repairGearDirect(db, 'station-09', 'gear-radio', START + 50)).toThrow(/Broken gear requires a repair kit/i);
    db.db.prepare("UPDATE gear_items SET durability=12 WHERE id='gear-radio'").run();
    db.db.prepare("INSERT INTO inventory_items(world_id,item_id,quantity) VALUES('station-09','scrap_metal',10),('station-09','cloth',10) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=10").run();
    const directRes = await app.inject({
      method: 'POST',
      url: '/api/actions/station/repair-gear-direct',
      payload: { gearId: 'gear-knife' },
    });
    expect(directRes.statusCode).toBe(200);
    expect(directRes.json().durability).toBe(40);

    // 45-pt repair_kit smart pool spills over across worn equipped gear on the same Scavenger
    db.db.prepare("INSERT INTO gear_items(id,world_id,name,slot,rarity,affixes_json,durability,max_durability,is_equipped_by) VALUES('gear-hat','station-09','Mũ test','helmet','COMMON','{\"evasion\":2}',10,30,'scav-cautious')").run();
    db.db.prepare("UPDATE gear_items SET durability=10, max_durability=30 WHERE id='gear-coat'").run();
    db.db.prepare("UPDATE inventory_items SET quantity=1 WHERE world_id='station-09' AND item_id='repair_kit'").run();
    const kitRes = repairGear(db, 'station-09', 'gear-coat', START + 100);
    expect(kitRes.poolBudget).toBe(56); // 45 base * 1.25 (IDLE Mechanic present at Station)
    expect(kitRes.totalRepaired).toBe(40); // 20 on gear-coat + 20 spillover on gear-hat
    const hatAfter = db.db.prepare("SELECT durability FROM gear_items WHERE id='gear-hat'").get() as any;
    expect(hatAfter.durability).toBe(30);

    // <25% durability applies -25% stat penalty on gear affixes
    db.db.prepare("UPDATE gear_items SET durability=28, max_durability=28, affixes_json='{\"combat_power\":12}' WHERE id='gear-knife'").run();
    const fullProf = calcScavengerProfile(db, 'station-09', db.db.prepare("SELECT * FROM scavengers WHERE id='scav-pragmatic'").get() as any);
    db.db.prepare("UPDATE gear_items SET durability=5, max_durability=28 WHERE id='gear-knife'").run(); // 5/28 = 17.8% < 25%
    const wornProf = calcScavengerProfile(db, 'station-09', db.db.prepare("SELECT * FROM scavengers WHERE id='scav-pragmatic'").get() as any);
    expect(wornProf.gearCombatPower).toBe(Math.max(1, Math.round(12 * 0.75)));
    expect(wornProf.combatPower).toBeLessThan(fullProf.combatPower);

    // Light wear (missing <= 6) only costs 1 primary material (no overcharge)
    const lightWearCost = getDirectRepairCost(db, 'station-09', { rarity: 'common', durability: 25, max_durability: 28 });
    expect(lightWearCost.items).toEqual({ scrap_metal: 1 });

    // Auto-maintenance preserves 5-scrap reserve, skips broken (0 durability) gear, and repairs worn (>0) gear
    db.db.prepare("UPDATE residents SET job_role='MAINTENANCE' WHERE world_id='station-09' AND id IN ('res-1','res-2')").run();
    db.db.prepare("UPDATE gear_items SET durability=10, max_durability=30 WHERE id='gear-coat'").run(); // scav-cautious
    db.db.prepare("UPDATE gear_items SET durability=0, max_durability=30 WHERE id='gear-hat'").run(); // broken must NOT auto-revive
    setScavengerRepairPriority(db, 'station-09', 'scav-cautious', true, START + 200);
    db.db.prepare("UPDATE inventory_items SET quantity=5 WHERE world_id='station-09' AND item_id='scrap_metal'").run();
    db.db.prepare("UPDATE scavengers SET last_recovery_at_utc_ms=? WHERE id IN ('scav-cautious','scav-pragmatic')").run(START);
    applyPassiveBaseRecovery(db, 'station-09', START + 6 * 3_600_000);
    expect(Number((db.db.prepare("SELECT durability FROM gear_items WHERE id='gear-coat'").get() as any).durability)).toBe(10); // reserve 5 respected
    expect(Number((db.db.prepare("SELECT quantity FROM inventory_items WHERE world_id='station-09' AND item_id='scrap_metal'").get() as any).quantity)).toBe(5);

    db.db.prepare("UPDATE inventory_items SET quantity=10 WHERE world_id='station-09' AND item_id='scrap_metal'").run();
    db.db.prepare("UPDATE scavengers SET last_recovery_at_utc_ms=? WHERE id IN ('scav-cautious','scav-pragmatic')").run(START);
    const rec = applyPassiveBaseRecovery(db, 'station-09', START + 6 * 3_600_000);
    expect(rec).toBeGreaterThanOrEqual(1);
    const coatMaint = db.db.prepare("SELECT durability FROM gear_items WHERE id='gear-coat'").get() as any;
    expect(coatMaint.durability).toBeGreaterThan(10);
    expect(Number((db.db.prepare("SELECT durability FROM gear_items WHERE id='gear-hat'").get() as any).durability)).toBe(0); // broken stays broken
    expect(Number((db.db.prepare("SELECT quantity FROM inventory_items WHERE world_id='station-09' AND item_id='scrap_metal'").get() as any).quantity)).toBeGreaterThanOrEqual(5);

    // Salvage unequipped warehouse gear yields raw materials & destroys item; blocks equipped gear
    const blockedSalvage = await app.inject({
      method: 'POST',
      url: '/api/actions/station/salvage',
      payload: { gearId: 'gear-knife' },
    });
    expect(blockedSalvage.statusCode).toBe(400);

    const scrapBefore = Number((db.db.prepare("SELECT quantity FROM inventory_items WHERE world_id='station-09' AND item_id='scrap_metal'").get() as any)?.quantity ?? 0);
    const salvRes = await app.inject({
      method: 'POST',
      url: '/api/actions/station/salvage',
      payload: { gearId: 'gear-radio' },
    });
    expect(salvRes.statusCode).toBe(200);
    expect(salvRes.json().yields.scrap_metal).toBeGreaterThanOrEqual(1);
    expect(db.db.prepare("SELECT id FROM gear_items WHERE id='gear-radio'").get()).toBeUndefined();
    const scrapAfter = Number((db.db.prepare("SELECT quantity FROM inventory_items WHERE world_id='station-09' AND item_id='scrap_metal'").get() as any).quantity);
    expect(scrapAfter).toBe(scrapBefore + salvRes.json().yields.scrap_metal);
  });

  it('resolves E3-E6, A4-A7, C2/C5 progression & survival contradictions cleanly', () => {
    const db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });
    const cfg = getCachedConfigs() as any;

    // E6: stim_coffee buffed to +45 stamina, +15 morale, -5 radiation
    expect(cfg.items.items.stim_coffee.effects.stamina).toBe(45);
    expect(cfg.items.items.stim_coffee.effects.morale).toBe(15);
    expect(cfg.items.items.stim_coffee.effects.radiation).toBe(-5);

    // E3: broadcast_tower unlocks via decoded_tapes >= 3 (even with 0 undecoded story_tape in inventory)
    db.db.prepare("UPDATE buildings SET level=4 WHERE world_id='station-09' AND building_id='radio_station'").run();
    db.db.prepare("DELETE FROM inventory_items WHERE world_id='station-09' AND item_id='story_tape'").run();
    for (let i = 1; i <= 3; i += 1) {
      db.db.prepare("INSERT INTO decoded_tapes(world_id,tape_id,decoded_at_utc_ms,lore_text,title,chapter,zone_hint) VALUES(?,?,?,?,?,?,?)").run('station-09', `tape_0${i}`, START, 'txt', `Tape ${i}`, i, 'z');
    }
    const btPrev = previewExpedition(db, 'station-09', 'scav-pragmatic', 'broadcast_tower');
    expect(btPrev.unlockRequirements.unlocked).toBe(true);

    // E4: flooded_metro accepts rad_suit instead of filter_mask
    db.db.prepare("DELETE FROM inventory_items WHERE world_id='station-09' AND item_id='filter_mask'").run();
    db.db.prepare("INSERT INTO inventory_items(world_id,item_id,quantity) VALUES('station-09','rad_suit',1) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=1").run();
    const fmPrev = previewExpedition(db, 'station-09', 'scav-pragmatic', 'flooded_metro');
    expect(fmPrev.unlockRequirements.unlocked).toBe(true);

    // A4 + Batch Craft: craft_herbal_medkit (power_cost: 0) succeeds in power_stasis with batch count=3, while power_cost > 0 still fails
    db.db.prepare("UPDATE base_resources SET power=0, power_stasis=1 WHERE world_id='station-09'").run();
    db.db.prepare("INSERT INTO inventory_items(world_id,item_id,quantity) VALUES('station-09','electronic_parts',3),('station-09','clean_water',4),('station-09','scrap_metal',10),('station-09','cloth',12) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=excluded.quantity").run();
    expect(() => craftItem(db, 'station-09', 'craft_filter_mask', START + 10)).toThrow(/Power stasis/i);
    const medJob = craftItem(db, 'station-09', 'craft_herbal_medkit', START + 20, 3);
    expect(medJob.recipeId).toBe('craft_herbal_medkit');
    expect(medJob.batch_count).toBe(3);
    expect(medJob.output_qty).toBe(3);
    expect(medJob.duration_minutes).toBe(60);

    // A5: restScavenger blocks in water_stasis
    db.db.prepare("UPDATE base_resources SET water=0, water_stasis=1 WHERE world_id='station-09'").run();
    expect(() => restScavenger(db, 'station-09', 'scav-pragmatic', START + 30)).toThrow(/Insufficient water/);

    // A6 + C2 + C5: radStamMult + hpCapPenaltyPct + injury_state clears on heal
    db.db.prepare("UPDATE base_resources SET power=60,power_stasis=0,water=60,water_stasis=0,food=60,food_stasis=0 WHERE world_id='station-09'").run();
    db.db.prepare("UPDATE scavengers SET hp=30, max_hp=100, stamina=10, max_stamina=100, radiation=75, injury_state='CRITICAL_INJURY', last_recovery_at_utc_ms=? WHERE id='scav-cautious'").run(START);
    const woundedProf = calcScavengerProfile(db, 'station-09', db.db.prepare("SELECT * FROM scavengers WHERE id='scav-cautious'").get() as any);
    expect(woundedProf.injuryPowerPenaltyPct).toBe(30);

    applyPassiveBaseRecovery(db, 'station-09', START + 3 * 3_600_000);
    const afterRec = db.db.prepare("SELECT hp, stamina FROM scavengers WHERE id='scav-cautious'").get() as any;
    expect(afterRec.hp).toBeLessThanOrEqual(Math.round(100 * (1 - woundedProf.radiationStatus.hpCapPenaltyPct / 100)));

    db.db.prepare("INSERT INTO inventory_items(world_id,item_id,quantity) VALUES('station-09','herbal_medkit',5) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=5").run();
    db.db.prepare("UPDATE scavengers SET radiation=0 WHERE id='scav-cautious'").run();
    healScavenger(db, 'station-09', 'scav-cautious', 'herbal_medkit', START + 4_000_000);
    healScavenger(db, 'station-09', 'scav-cautious', 'herbal_medkit', START + 4_000_100);
    const healedScav = db.db.prepare("SELECT hp, injury_state FROM scavengers WHERE id='scav-cautious'").get() as any;
    expect(healedScav.hp).toBeGreaterThanOrEqual(80);
    expect(healedScav.injury_state).toBe('NONE');

    // A7: Crisis uses durability_save & <25% penalty
    db.db.prepare("UPDATE gear_items SET durability=4, max_durability=28, affixes_json='{\"combat_power\":10,\"durability_save\":25}' WHERE id='gear-knife'").run();
    const defLow = getBaseDefensePreview(db, 'station-09');
    db.db.prepare("UPDATE gear_items SET durability=28, max_durability=28 WHERE id='gear-knife'").run();
    const defFull = getBaseDefensePreview(db, 'station-09');
    expect(defFull.activeForceBase).toBeGreaterThan(defLow.activeForceBase);
    db.db.prepare("INSERT INTO crises(id,world_id,threat_system,cause_chain_key,severity,status,stage,soft_deadline_hours,soft_deadline_utc_ms,stage_options_json,created_at_utc_ms) VALUES('cr-1','station-09','mutant_beast','chain-1',1,'CRISIS_PENDING',1,24,?,?,?)").run(
      START + 24 * 3_600_000,
      JSON.stringify({ 1: { options: [{ id: 'FIGHT', label: 'Fight', cost: {} }] } }),
      START
    );
    const crRes: any = resolveCrisis(db, 'station-09', 'cr-1', 'FIGHT', START + 1000);
    expect(crRes.status).toBe('RESOLVED');
  });

  it('fixes B1-B10, A3, A8, A9, C1-C8: delayed loot timing, Blind Vault 1HP death + Unrest, defeat/weakness combat, non-farming countermeasure, real retreat, backpack negotiate, LEG 3 cap & map_fragment boost', () => {
    const db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });
    db.db.prepare("UPDATE worlds SET world_seed='m18b-consistency-seed' WHERE id='station-09'").run();

    // Give map_fragment and dispatch with useMapBoost = true
    db.db.prepare("INSERT INTO inventory_items(world_id,item_id,quantity) VALUES('station-09','map_fragment',2) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=2").run();
    const disp = dispatchExpedition(db, 'station-09', 'scav-pragmatic', 'old_tenement', START, 'CLEAR_SIGNAL', { useMapBoost: true });
    const dispRow = db.db.prepare('SELECT map_boost_used FROM expeditions WHERE id=?').get(disp.expeditionId) as any;
    expect(Number(dispRow.map_boost_used)).toBe(1);
    const mapsLeft = Number((db.db.prepare("SELECT quantity FROM inventory_items WHERE world_id='station-09' AND item_id='map_fragment'").get() as any).quantity);
    expect(mapsLeft).toBe(1);

    // B3: Advancing to OUTBOUND (25%) does NOT roll full zone loot yet
    const leg1At = START + Math.round(disp.risk.durationMin * 60_000 * 0.25) + 500;
    const leg1 = advanceExpedition(db, disp.expeditionId, leg1At);
    expect(['WAITING_ORDER', 'EXPLORING']).toContain(leg1.phase);
    const bagAfterLeg1 = JSON.parse((db.db.prepare('SELECT staged_loot_json FROM expeditions WHERE id=?').get(disp.expeditionId) as any).staged_loot_json);
    expect(bagAfterLeg1.length).toBeLessThanOrEqual(1); // small roadside find max, never full zone table

    // COUNTERMEASURE (B2, A8): 0 mutant_crystal / gear / bestiary kill, keeps high-value item & drops low-value common item
    db.db.prepare("UPDATE expeditions SET phase='WAITING_ORDER', paused_at_utc_ms=?, waiting_deadline_utc_ms=?, pending_event_json=?, staged_loot_json=? WHERE id=?")
      .run(
        leg1At,
        leg1At + 12 * 3_600_000,
        JSON.stringify({ kind: 'ENCOUNTER', leg: 'EXPLORING', pauseCount: 1, threatId: 'mutant_beast', speciesId: 'spore_crawler', enemyRank: 'COMMON', enemyRankLabel: 'Thường', threatRating: 22 }),
        JSON.stringify([
          { item_id: 'scrap_metal', qty: 2, source: 'zone_loot' },
          { item_id: 'mutant_crystal', qty: 1, source: 'zone_loot' },
        ]),
        disp.expeditionId
      );
    const cmRes = resolveEncounter(db, disp.expeditionId, 'COUNTERMEASURE', leg1At + 1000);
    expect(cmRes.result.bonusLoot).toEqual([]);
    const bagAfterCm: any[] = JSON.parse((db.db.prepare('SELECT staged_loot_json FROM expeditions WHERE id=?').get(disp.expeditionId) as any).staged_loot_json);
    expect(bagAfterCm.some(x => x.item_id === 'mutant_crystal')).toBe(true); // preserved highest value
    expect(Number((db.db.prepare("SELECT defeats_count FROM bestiary_discoveries WHERE world_id='station-09' AND species_id='spore_crawler'").get() as any)?.defeats_count ?? 0)).toBe(0);

    // Weakness counter active when equipping rad_suit/filter_mask helmet vs spore_shroom
    db.db.prepare("INSERT INTO gear_items(id,world_id,name,slot,rarity,affixes_json,durability,max_durability,is_equipped_by) VALUES('gear-mask','station-09','Mặt nạ lọc khí độc','helmet','RARE','{\"rad_resist\":20}',40,40,'scav-pragmatic')").run();
    db.db.prepare("UPDATE expeditions SET phase='WAITING_ORDER', pending_event_json=? WHERE id=?")
      .run(JSON.stringify({ kind: 'ENCOUNTER', leg: 'EXPLORING', pauseCount: 1, threatId: 'mutant_flora', speciesId: 'spore_shroom', enemyRank: 'COMMON', threatRating: 22 }), disp.expeditionId);
    const weakPrev = getEncounterPreview(db, 'station-09', db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(disp.expeditionId));
    expect(weakPrev.weaknessCounterActive).toBe(true);

    // A3: LEG 3 (RETURN) with pauseCount >= 2 cleanly evades without granting free zone loot
    db.db.prepare("UPDATE expeditions SET phase='RETURNING', leg_events_json=?, staged_loot_json='[]', eta_return_utc_ms=? WHERE id=?")
      .run(JSON.stringify([{ leg: 'OUTBOUND' }, { leg: 'EXPLORE' }]), leg1At + 10_000_000, disp.expeditionId);
    // Simulate RETURN mid-leg check by testing at 83% duration directly
    const midReturnAt = START + Math.round(disp.risk.durationMin * 60_000 * 0.83) + 500;
    db.db.prepare("UPDATE expeditions SET started_at_utc_ms=?, eta_return_utc_ms=? WHERE id=?")
      .run(START, START + disp.risk.durationMin * 60_000, disp.expeditionId);
    advanceExpedition(db, disp.expeditionId, midReturnAt);
    const bagAfterLeg3: any[] = JSON.parse((db.db.prepare('SELECT staged_loot_json FROM expeditions WHERE id=?').get(disp.expeditionId) as any).staged_loot_json);
    expect(bagAfterLeg3.length).toBe(0);

    // B1 (FIGHT defeat branch) + C3 (RETREAT urban_ghost) + B4 (NEGOTIATE backpack & Red Crow trust)
    const exp2 = dispatchExpedition(db, 'station-09', 'scav-cautious', 'old_tenement', START + 500_000);
    db.db.prepare("UPDATE scavengers SET hp=100, base_combat_power=10, morale=75 WHERE id='scav-cautious'").run();
    db.db.prepare("UPDATE expeditions SET phase='WAITING_ORDER', paused_at_utc_ms=?, pending_event_json=?, staged_loot_json=? WHERE id=?")
      .run(
        START + 510_000,
        JSON.stringify({ kind: 'COMBAT', leg: 'OUTBOUND', pauseCount: 1, threatId: 'roaming_raiders', speciesId: 'scrap_raider', enemyRank: 'ELITE', threatRating: 100 }),
        JSON.stringify([{ item_id: 'scrap_metal', qty: 4, source: 'zone_loot' }]),
        exp2.expeditionId
      );
    const defeatRes = resolveEncounter(db, exp2.expeditionId, 'FIGHT', START + 515_000, false);
    expect(defeatRes.result.fightOutcome).toBe('DEFEATED');
    expect(defeatRes.phase).toBe('RETURNING');
    expect(defeatRes.result.bonusLoot).toEqual([]);
    const bagAfterDefeat: any[] = JSON.parse((db.db.prepare('SELECT staged_loot_json FROM expeditions WHERE id=?').get(exp2.expeditionId) as any).staged_loot_json);
    expect(bagAfterDefeat.reduce((a, x) => a + x.qty, 0)).toBeLessThan(4);

    // Red Crow free pass NEGOTIATE when trust >= 25
    db.db.prepare("UPDATE external_npcs SET trust_score=30 WHERE world_id='station-09' AND npc_id='red_crow'").run();
    expect(getNegotiateCost(db, 'station-09', 0).freePass).toBe(true);

    // urban_ghost keeps ~25% bag on RETREAT
    db.db.prepare("UPDATE scavengers SET status='IDLE', stamina=100, passive_perks_json='[\"urban_ghost\"]' WHERE id='scav-cautious'").run();
    const expGhost = dispatchExpedition(db, 'station-09', 'scav-cautious', 'old_tenement', START + 600_000);
    db.db.prepare("UPDATE expeditions SET phase='WAITING_ORDER', paused_at_utc_ms=?, pending_event_json=?, staged_loot_json=? WHERE id=?")
      .run(
        START + 610_000,
        JSON.stringify({ kind: 'ENCOUNTER', leg: 'OUTBOUND', pauseCount: 1, threatId: 'mutant_beast', enemyRank: 'COMMON', threatRating: 20 }),
        JSON.stringify([{ item_id: 'scrap_metal', qty: 4, source: 'zone_loot' }]),
        expGhost.expeditionId
      );
    const retGhost = resolveEncounter(db, expGhost.expeditionId, 'RETREAT', START + 615_000, false);
    expect(retGhost.phase).toBe('RETURNING');
    const ghostBag: any[] = JSON.parse((db.db.prepare('SELECT staged_loot_json FROM expeditions WHERE id=?').get(expGhost.expeditionId) as any).staged_loot_json);
    expect(ghostBag.reduce((a, x) => a + x.qty, 0)).toBe(1); // 25% of 4 = 1

    // B6 + D2 + D3: Blind Vault at 5 HP with -12 HP kills scavenger (no 1 HP clamp), locks gear on corpse & hits Unrest +10
    db.db.prepare("INSERT INTO blind_vault_entries(id,world_id,kind,source,status,min_tier,max_tier,discovered_in_exp_id,payload_json,created_at_utc_ms) VALUES('bv-fatal','station-09','MINI_EVENT','TEST','DISCOVERED',1,4,?,?,?)").run(
      expGhost.expeditionId,
      JSON.stringify({
        id: 'bv-fatal',
        pages: ['Bẫy chết người'],
        choices: [{ id: 'risk', label: 'Phá khóa', outcome: { hp_delta: -12, radiation_delta: 4, items: { scrap_metal: 3 } } }],
      }),
      START
    );
    db.db.prepare("UPDATE scavengers SET hp=5, morale=75 WHERE id='scav-cautious'").run();
    db.db.prepare("UPDATE expeditions SET phase='WAITING_ORDER', waiting_type='BLIND_VAULT', paused_at_utc_ms=?, pending_event_json=? WHERE id=?")
      .run(START + 620_000, JSON.stringify({ kind: 'BLIND_VAULT', entryId: 'bv-fatal' }), expGhost.expeditionId);
    const unrestBefore = Number((db.db.prepare("SELECT unrest FROM worlds WHERE id='station-09'").get() as any).unrest ?? 0);
    const pragmaMoraleBefore = Number((db.db.prepare("SELECT morale FROM scavengers WHERE id='scav-pragmatic'").get() as any).morale ?? 75);

    const fatalVault = claimBlindVault(db, 'station-09', 'bv-fatal', 'risk', START + 625_000);
    expect(fatalVault.diedInVault).toBe(true);
    const deadScav = db.db.prepare("SELECT status, hp FROM scavengers WHERE id='scav-cautious'").get() as any;
    expect(deadScav.status).toBe('DEAD');
    expect(deadScav.hp).toBe(0);
    expect(db.db.prepare("SELECT id FROM corpse_beacons WHERE world_id='station-09' AND scavenger_id='scav-cautious'").get()).toBeTruthy();
    const unrestAfter = Number((db.db.prepare("SELECT unrest FROM worlds WHERE id='station-09'").get() as any).unrest ?? 0);
    expect(unrestAfter).toBe(Math.min(100, unrestBefore + 10));
    const pragmaMoraleAfter = Number((db.db.prepare("SELECT morale FROM scavengers WHERE id='scav-pragmatic'").get() as any).morale ?? 75);
    expect(pragmaMoraleAfter).toBeLessThan(pragmaMoraleBefore);

    // B9: applyHeartbeat applies food/water starvation penalties even while Scavenger is ON_EXPEDITION
    db.db.prepare("UPDATE base_resources SET water=0, food=0, water_stasis=1, food_stasis=1 WHERE world_id='station-09'").run();
    const awayScav = db.db.prepare("SELECT status, hp FROM scavengers WHERE id='scav-pragmatic'").get() as any;
    expect(awayScav.status).toBe('ON_EXPEDITION');
    const hpBeforeStarve = Number(awayScav.hp);
    applyHeartbeat(db, 'station-09', START + 700_000 + 24 * 3_600_000);
    const hpAfterStarve = Number((db.db.prepare("SELECT hp FROM scavengers WHERE id='scav-pragmatic'").get() as any).hp);
    expect(hpAfterStarve).toBeLessThan(hpBeforeStarve);
  });
});
