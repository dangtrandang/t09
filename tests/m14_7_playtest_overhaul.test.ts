import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
import { dispatchExpedition, resolveEncounter } from '../src/engine/expedition.js';
import { equipGear, repairAllGear } from '../src/engine/station.js';

const START = 1_800_000_000_000;

describe('M14.7 Playtest Overhaul: 5 gear slots, perk stats, lethal combat, drops, repair-all & zero spoilers', () => {
  let app: any;
  let db: GameDatabase;

  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
    db = undefined as any;
  });

  it('enforces 1 item per canonical slot across 5 slots (weapon, helmet, armor, boots, accessory) even with legacy uppercase slots', () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    // Insert a legacy uppercase ARMOR and a lowercase armor + helmet + boots
    db.db
      .prepare("INSERT INTO gear_items(id,world_id,slot,name,rarity,durability,max_durability,affixes_json,is_equipped_by) VALUES('g-old-armor','station-09','ARMOR','Áo cũ','COMMON',20,28,'{\"evasion\":5}','scav-cautious')")
      .run();
    db.db
      .prepare("INSERT INTO gear_items(id,world_id,slot,name,rarity,durability,max_durability,affixes_json) VALUES('g-new-armor','station-09','armor','Giáp mới','RARE',30,46,'{\"evasion\":12}')")
      .run();
    db.db
      .prepare("INSERT INTO gear_items(id,world_id,slot,name,rarity,durability,max_durability,affixes_json) VALUES('g-helmet','station-09','helmet','Mũ giáp','UNCOMMON',30,36,'{\"rad_resist\":12}')")
      .run();
    db.db
      .prepare("INSERT INTO gear_items(id,world_id,slot,name,rarity,durability,max_durability,affixes_json) VALUES('g-boots','station-09','boots','Ủng chống axit','UNCOMMON',30,36,'{\"speed_boost\":-8}')")
      .run();

    equipGear(db, 'station-09', 'scav-cautious', 'g-new-armor', START + 100);
    equipGear(db, 'station-09', 'scav-cautious', 'g-helmet', START + 200);
    equipGear(db, 'station-09', 'scav-cautious', 'g-boots', START + 300);

    const equipped = db.db
      .prepare("SELECT id, slot FROM gear_items WHERE world_id='station-09' AND is_equipped_by='scav-cautious'")
      .all() as Array<{ id: string; slot: string }>;
    const armors = equipped.filter((g) => g.slot.toLowerCase() === 'armor');
    expect(armors).toHaveLength(1);
    expect(armors[0]!.id).toBe('g-new-armor');
    expect(equipped.some((g) => g.slot === 'helmet')).toBe(true);
    expect(equipped.some((g) => g.slot === 'boots')).toBe(true);
  });

  it('exposes real perk-boosted effective_stats (including crystal_resonance +6 combat power) in /api/state', async () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    // Give scav-cautious crystal_resonance perk
    db.db
      .prepare("UPDATE scavengers SET passive_perks_json='[\"field_triage\",\"crystal_resonance\"]' WHERE id='scav-cautious'")
      .run();

    const state = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    const maiAn = state.roster.scavengers.find((s: any) => s.id === 'scav-cautious');
    expect(maiAn.effective_stats.perk_combat_power).toBe(6);
    expect(maiAn.effective_stats.combat_power).toBe(maiAn.base_combat_power + 6);
    expect(maiAn.effective_stats.crystal_drop_bonus_pct).toBe(25);
    expect(maiAn.effective_stats.safe_trip_hp_regen).toBe(11); // 5 (field_medic) + 6 (field_triage)
  });

  it('supports one-click repair-all-gear via API and skips gear on away scavengers', async () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    db.db.prepare("UPDATE gear_items SET durability=10 WHERE id='gear-knife'").run();
    db.db.prepare("UPDATE gear_items SET durability=12 WHERE id='gear-radio'").run();
    db.db.prepare("UPDATE gear_items SET durability=14 WHERE id='gear-coat'").run();
    db.db.prepare("UPDATE inventory_items SET quantity=5 WHERE world_id='station-09' AND item_id='repair_kit'").run();
    // Send scav-cautious (wearing gear-coat) away
    await app.inject({ method: 'POST', url: '/api/actions/dispatch', payload: { scavengerId: 'scav-cautious', zoneId: 'old_tenement' } });

    const res = await app.inject({ method: 'POST', url: '/api/actions/station/repair-all-gear' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.repairedCount).toBe(2);
    expect(body.kitsUsed).toBe(1); // 56-pt Mechanic smart pool repairs both knife (18) and radio (16) = 34 <= 56

    const coat = db.db.prepare("SELECT durability FROM gear_items WHERE id='gear-coat'").get() as any;
    expect(coat.durability).toBe(14); // untouched while away
    const knife = db.db.prepare("SELECT durability, max_durability FROM gear_items WHERE id='gear-knife'").get() as any;
    expect(knife.durability).toBe(knife.max_durability);
  });

  it('makes Tier 4 reckless combat genuinely lethal, causes real durability wear, and drops Raider resources', () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    // Unlock radio Lv4 + rad_suit to enter research_lab (Tier 4) with a wounded 40-HP unarmored scavenger
    db.db.prepare("UPDATE buildings SET level=4 WHERE world_id='station-09' AND building_id='radio_station'").run();
    db.db.prepare("INSERT INTO inventory_items(world_id,item_id,quantity) VALUES('station-09','rad_suit',1) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=1").run();
    db.db.prepare("UPDATE gear_items SET is_equipped_by=NULL WHERE id='gear-coat'").run();
    db.db.prepare("UPDATE scavengers SET hp=40, stamina=100 WHERE id='scav-cautious'").run();

    const exp = dispatchExpedition(db, 'station-09', 'scav-cautious', 'research_lab', START);
    db.db
      .prepare("UPDATE expeditions SET phase='WAITING_ORDER', pending_event_json=?, paused_at_utc_ms=? WHERE id=?")
      .run(JSON.stringify({ kind: 'COMBAT', threatId: 'roaming_raiders', enemyRank: 'ELITE' }), START + 60_000, exp.expeditionId);

    const fight = resolveEncounter(db, exp.expeditionId, 'FIGHT', START + 120_000, false);
    // Tier 4 raiders hit hard enough to kill a reckless 40-HP unarmored courier (dead trips award 0 bonus victory loot)
    expect(Math.abs(fight.result.hpDelta)).toBeGreaterThanOrEqual(40);
    expect(fight.phase).toBe('FAILED_DEAD');
    expect(fight.result.gearWear).toBeGreaterThanOrEqual(8);
    expect(fight.result.bonusLoot).toEqual([]);

    // Healthy high-power scavenger defeating ELITE roaming_raiders DOES receive Raider salvage/food drops
    db.db.prepare("UPDATE scavengers SET status='IDLE', hp=250, max_hp=250, stamina=100, base_combat_power=120 WHERE id='scav-pragmatic'").run();
    const expWin = dispatchExpedition(db, 'station-09', 'scav-pragmatic', 'research_lab', START + 200_000);
    db.db
      .prepare("UPDATE expeditions SET phase='WAITING_ORDER', pending_event_json=?, paused_at_utc_ms=? WHERE id=?")
      .run(JSON.stringify({ kind: 'COMBAT', threatId: 'roaming_raiders', enemyRank: 'ELITE' }), START + 260_000, expWin.expeditionId);
    const winFight = resolveEncounter(db, expWin.expeditionId, 'FIGHT', START + 300_000, false);
    expect(winFight.result.fightOutcome).toBe('VICTORY');
    const dropIds = winFight.result.bonusLoot.map((b: any) => b.item_id);
    expect(dropIds).toContain('scrap_metal');
    expect(dropIds).toContain('canned_food');
  });
});
