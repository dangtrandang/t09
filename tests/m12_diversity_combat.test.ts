import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
import { advanceExpedition, claimExpedition, dispatchExpedition, getEncounterPreview, previewExpedition, resolveEncounter } from '../src/engine/expedition.js';
import { awakenScavenger, ensureRecruitPool, healScavenger, recruitScavenger, repairGear, restScavenger } from '../src/engine/station.js';
import { runBalanceSimulation } from '../src/sim/balance.js';

const START = 1_800_000_000_000;

describe('M12 Scavenger R/SR/SSR diversity, background perks, Awakening & balanced combat rewards', () => {
  let app: any;
  let db: GameDatabase;

  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
    db = undefined as any;
  });

  function forceEncounter(worldId: string, scavengerId: string, zoneId: string, threatId: string, now = START) {
    const d = dispatchExpedition(db, worldId, scavengerId, zoneId, now);
    const row = db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(d.expeditionId) as any;
    const encounterAt = Number(row.started_at_utc_ms) + Number(row.total_duration_ms) * 0.3;
    const remaining = Number(row.total_duration_ms) * 0.7;
    db.db
      .prepare("UPDATE expeditions SET phase='WAITING_ORDER',waiting_type='FIELD',paused_at_utc_ms=?,waiting_deadline_utc_ms=?,remaining_trip_ms=?,eta_return_utc_ms=0,pending_event_json=? WHERE id=?")
      .run(encounterAt, encounterAt + 12 * 3_600_000, remaining, JSON.stringify({ kind: 'ENCOUNTER', zoneId, threatId, threatExposure: { [threatId]: 15 } }), d.expeditionId);
    return { expeditionId: d.expeditionId, encounterAt, remaining };
  }

  it('gives distinct R/SR/SSR stats, perks & dynamic max_hp/max_stamina to starters and recruits', async () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    const state = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    const scavs = state.roster.scavengers;
    const maxHps = new Set(scavs.map((s: any) => s.max_hp));
    const powers = new Set(scavs.map((s: any) => s.base_combat_power));
    expect(maxHps.size).toBeGreaterThanOrEqual(2);
    expect(powers.size).toBeGreaterThanOrEqual(2);
    expect(scavs.every((s: any) => ['R', 'SR', 'SSR'].includes(s.rarity))).toBe(true);
    expect(scavs.every((s: any) => Array.isArray(s.perks) && s.perks.length >= 1)).toBe(true);

    const pool = ensureRecruitPool(db, 'station-09', START);
    expect(pool.candidates.length).toBeGreaterThanOrEqual(4);
    const picked = pool.candidates[0];
    expect(['R', 'SR', 'SSR']).toContain(picked.rarity);
    expect(picked.perks.length).toBeGreaterThanOrEqual(1);
    expect(picked.stats.max_hp).toBeGreaterThan(0);

    for (const [item, qty] of Object.entries(picked.cost.items)) {
      db.db.prepare('INSERT INTO inventory_items(world_id,item_id,quantity) VALUES(?,?,?) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=excluded.quantity').run('station-09', item, Number(qty) + 5);
    }
    const recruited = recruitScavenger(db, 'station-09', picked.id, START + 10);
    expect(recruited.rarity).toBe(picked.rarity);
    expect(recruited.perks).toEqual(picked.perks);
    const saved = db.db.prepare('SELECT max_hp,max_stamina,rarity,base_combat_power FROM scavengers WHERE id=?').get(recruited.id) as any;
    expect(saved.max_hp).toBe(picked.stats.max_hp);
    expect(saved.max_stamina).toBe(picked.stats.max_stamina);
    expect(saved.base_combat_power).toBe(picked.stats.base_combat_power);
  });

  it('wires profession modifiers (courier speed, night_guard climb, field_medic heal, mechanic rest/repair)', async () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });

    // Seed courier & night_guard test scavengers to verify all 4 profession modifiers
    db.db.prepare("INSERT INTO scavengers(id,world_id,name,gender,background_id,traits_json,status,hp,max_hp,stamina,max_stamina,radiation,morale,rarity,speed_pct,base_combat_power,loot_bonus_pct,passive_perks_json,created_at_utc_ms,updated_at_utc_ms,last_recovery_at_utc_ms) VALUES('scav-loyal','station-09','Bình','male','courier','[\"LOYAL\"]','IDLE',92,92,112,112,0,75,'R',-8,18,10,'[\"swift_runner\"]',?,?,?),('scav-reckless','station-09','Hải Đăng','male','night_guard','[\"RECKLESS\"]','IDLE',108,108,95,95,0,75,'R',0,26,4,'[\"predator_instinct\"]',?,?,?)").run(START, START, START, START, START, START);

    // Courier (scav-loyal) has -15% bg + -8% personal + -10% swift_runner -> faster than 15m
    const courierPrev = previewExpedition(db, 'station-09', 'scav-loyal', 'old_tenement');
    expect(courierPrev.durationMin).toBeLessThan(15);

    // Night guard (scav-reckless) has +10% climbing time at container_port (55m -> 61m)
    db.db.prepare("UPDATE buildings SET level=3 WHERE world_id='station-09' AND building_id='radio_station'").run();
    db.db.prepare("INSERT INTO inventory_items(world_id,item_id,quantity) VALUES('station-09','map_fragment',2) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=2").run();
    const guardPrev = previewExpedition(db, 'station-09', 'scav-reckless', 'container_port');
    expect(guardPrev.durationMin).toBeGreaterThan(55);

    // Field medic (scav-cautious) heals with +30% bg + 25% field_triage = +55% on herbal_medkit (+30 -> +47)
    db.db.prepare("UPDATE scavengers SET hp=30 WHERE id='scav-cautious'").run();
    db.db.prepare("INSERT INTO inventory_items(world_id,item_id,quantity) VALUES('station-09','herbal_medkit',3) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=3").run();
    const healed = healScavenger(db, 'station-09', 'scav-cautious', 'herbal_medkit', START + 5);
    expect(healed.hp).toBe(77); // 30 + round(30 * 1.55) = 77

    // Mechanic (scav-pragmatic) spends 3 water on rest and boosts repair_kit +25% (45 -> 56, capped to missing 18)
    db.db.prepare("UPDATE scavengers SET stamina=40 WHERE id='scav-pragmatic'").run();
    const restRes = restScavenger(db, 'station-09', 'scav-pragmatic', START + 6);
    expect(restRes.cost.water).toBe(3);

    db.db.prepare("UPDATE gear_items SET durability=10 WHERE id='gear-knife'").run();
    const repRes = repairGear(db, 'station-09', 'gear-knife', START + 7);
    expect(repRes.repaired).toBe(18);
    expect(repRes.poolBudget).toBe(56);
  });

  it('awakens a Scavenger with mutant_crystal, boosting max stats, power and unlocking a perk', async () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });
    db.db.prepare("UPDATE worlds SET world_seed='m12-awaken-success-seed-v2' WHERE id='station-09'").run();
    // Build medical_bay Lv7 (+21% -> capped 95% chance) so breakthrough succeeds deterministically
    db.db.prepare("INSERT INTO buildings(world_id,building_id,level,status,condition) VALUES('station-09','medical_bay',7,'ACTIVE','INTACT')").run();

    // Without crystals -> blocked
    const failRes = await app.inject({ method: 'POST', url: '/api/actions/station/awaken', payload: { scavengerId: 'scav-pragmatic' } });
    expect(failRes.statusCode).toBe(400);

    db.db.prepare("INSERT INTO inventory_items(world_id,item_id,quantity) VALUES('station-09','mutant_crystal',5) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=5").run();
    db.db.prepare("INSERT INTO inventory_items(world_id,item_id,quantity) VALUES('station-09','mutant_tissue',3) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=3").run();

    const before = db.db.prepare("SELECT max_hp,max_stamina,base_combat_power,loot_bonus_pct,awakening_stage FROM scavengers WHERE id='scav-pragmatic'").get() as any;
    const res = await app.inject({ method: 'POST', url: '/api/actions/station/awaken', payload: { scavengerId: 'scav-pragmatic' } });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.awakening_stage).toBe(1);
    expect(body.max_hp).toBe(before.max_hp + 12);
    expect(body.max_stamina).toBe(before.max_stamina + 10);
    expect(body.base_combat_power).toBe(before.base_combat_power + 6);
    expect(body.perks).toContain('crystal_resonance');

    const crystalsLeft = Number((db.db.prepare("SELECT quantity FROM inventory_items WHERE world_id='station-09' AND item_id='mutant_crystal'").get() as any).quantity);
    expect(crystalsLeft).toBe(2); // 5 - 3 (M14.7 scarce awakening balance)
  });

  it('rewards FIGHT with exclusive bio/crystals, makes RETREAT pay a real cost, and applies real COUNTERMEASURE/NEGOTIATE DB effects', async () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });
    db.db.prepare("UPDATE worlds SET world_seed='m12-deterministic-combat-seed' WHERE id='station-09'").run();

    db.db.prepare("INSERT INTO scavengers(id,world_id,name,gender,background_id,traits_json,status,hp,max_hp,stamina,max_stamina,radiation,morale,rarity,speed_pct,base_combat_power,loot_bonus_pct,passive_perks_json,created_at_utc_ms,updated_at_utc_ms,last_recovery_at_utc_ms) VALUES('scav-loyal','station-09','Bình','male','courier','[\"LOYAL\"]','IDLE',92,92,112,112,0,75,'R',-8,18,10,'[\"swift_runner\"]',?,?,?),('scav-reckless','station-09','Hải Đăng','male','night_guard','[\"RECKLESS\"]','IDLE',108,108,95,95,0,75,'R',0,26,4,'[\"predator_instinct\"]',?,?,?)").run(START, START, START, START, START, START);

    // 1) FIGHT vs mutant_beast -> exclusive mutant_tissue + scrap_metal + threat +5 (mutant_crystal is scarce by tier)
    const fExp = forceEncounter('station-09', 'scav-reckless', 'old_tenement', 'mutant_beast', START);
    const preview = getEncounterPreview(db, 'station-09', db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(fExp.expeditionId));
    expect(preview.threatId).toBe('mutant_beast');
    expect(preview.actions.FIGHT.rewardSummary).toContain('balo');
    expect(preview.actions.RETREAT.costRiskSummary).toContain('Mất');

    const beastPressureBeforeFight = Number((db.db.prepare("SELECT pressure FROM threat_states WHERE world_id='station-09' AND threat_system='mutant_beast'").get() as any)?.pressure ?? 0);
    const fightRes = resolveEncounter(db, fExp.expeditionId, 'FIGHT', fExp.encounterAt + 1000);
    const bonusIds = fightRes.result.bonusLoot.map((x: any) => x.item_id);
    expect(bonusIds).toContain('mutant_tissue');
    expect(fightRes.result.threatDelta).toBe(5);
    const beastPressureAfterFight = Number((db.db.prepare("SELECT pressure FROM threat_states WHERE world_id='station-09' AND threat_system='mutant_beast'").get() as any)?.pressure ?? 0);
    expect(beastPressureAfterFight).toBe(beastPressureBeforeFight + 5);

    // 2) COUNTERMEASURE vs mutant_beast -> actually reduces threat pressure in DB (using balo bait)
    db.db.prepare("UPDATE threat_states SET pressure=25 WHERE world_id='station-09' AND threat_system='mutant_beast'").run();
    const cmExp = forceEncounter('station-09', 'scav-pragmatic', 'old_tenement', 'mutant_beast', START + 5000);
    db.db.prepare("UPDATE expeditions SET staged_loot_json=? WHERE id=?").run(JSON.stringify([{ item_id: 'scrap_metal', qty: 2, source: 'zone_loot' }]), cmExp.expeditionId);
    resolveEncounter(db, cmExp.expeditionId, 'COUNTERMEASURE', cmExp.encounterAt + 1000);
    const beastPressureAfterCm = Number((db.db.prepare("SELECT pressure FROM threat_states WHERE world_id='station-09' AND threat_system='mutant_beast'").get() as any).pressure);
    expect(beastPressureAfterCm).toBe(15); // 25 - 10

    // 3) RETREAT vs mutant_beast -> no 50% speed shortcut, drains -10 stamina, +3 pursuit threat, 0 exclusive drops
    const retExp = forceEncounter('station-09', 'scav-cautious', 'old_tenement', 'mutant_beast', START + 10_000);
    const stamBeforeRetreat = Number((db.db.prepare("SELECT stamina FROM scavengers WHERE id='scav-cautious'").get() as any).stamina);
    const retRes = resolveEncounter(db, retExp.expeditionId, 'RETREAT', retExp.encounterAt + 1000);
    expect(retRes.result.bonusLoot).toHaveLength(0);
    expect(retRes.result.lootMultiplier).toBeLessThanOrEqual(0.5);
    const stamAfterRetreat = Number((db.db.prepare("SELECT stamina FROM scavengers WHERE id='scav-cautious'").get() as any).stamina);
    expect(stamAfterRetreat).toBe(Math.max(0, stamBeforeRetreat - 10));
    const expRowAfterRetreat = db.db.prepare('SELECT remaining_trip_ms FROM expeditions WHERE id=?').get(retExp.expeditionId) as any;
    expect(Number(expRowAfterRetreat.remaining_trip_ms)).toBe(retExp.remaining); // no 50% shortcut

    // 4) NEGOTIATE vs roaming_raiders -> spends backpack tribute (NOT station warehouse), increases red_crow trust (+3), lowers raider pressure (-8)
    db.db.prepare("INSERT INTO threat_states(world_id,threat_system,pressure,state,updated_at_utc_ms) VALUES('station-09','roaming_raiders',20,'BUILDING_PRESSURE',?) ON CONFLICT(world_id,threat_system) DO UPDATE SET pressure=20").run(START);
    const crowBefore = Number((db.db.prepare("SELECT trust_score FROM external_npcs WHERE world_id='station-09' AND npc_id='red_crow'").get() as any).trust_score);
    const negExp = forceEncounter('station-09', 'scav-loyal', 'abandoned_market', 'roaming_raiders', START + 20_000);
    db.db.prepare("UPDATE expeditions SET staged_loot_json=? WHERE id=?").run(JSON.stringify([{ item_id: 'scrap_metal', qty: 3, source: 'zone_loot' }]), negExp.expeditionId);
    const negRes = resolveEncounter(db, negExp.expeditionId, 'NEGOTIATE', negExp.encounterAt + 1000);
    expect(negRes.result.hpDelta).toBe(0);
    expect(negRes.result.itemsSpent).toEqual({ scrap_metal: 1 });
    const crowAfter = Number((db.db.prepare("SELECT trust_score FROM external_npcs WHERE world_id='station-09' AND npc_id='red_crow'").get() as any).trust_score);
    expect(crowAfter).toBe(crowBefore + 3);
    const raiderPressure = Number((db.db.prepare("SELECT pressure FROM threat_states WHERE world_id='station-09' AND threat_system='roaming_raiders'").get() as any).pressure);
    expect(raiderPressure).toBe(12); // 20 - 8

    // Claim FIGHT expedition and verify exclusive bio loot lands in inventory
    db.db.prepare("UPDATE expeditions SET phase='RETURNING', leg_events_json=? WHERE id=?").run(JSON.stringify([{ leg: 'OUTBOUND' }, { leg: 'EXPLORE' }, { leg: 'RETURN' }]), fExp.expeditionId);
    const fRow = db.db.prepare('SELECT eta_return_utc_ms FROM expeditions WHERE id=?').get(fExp.expeditionId) as any;
    advanceExpedition(db, fExp.expeditionId, Number(fRow.eta_return_utc_ms) + 1);
    const claimed = claimExpedition(db, fExp.expeditionId, Number(fRow.eta_return_utc_ms) + 2);
    expect(claimed.loot.some((x: any) => x.item_id === 'mutant_tissue')).toBe(true);
    expect(Number((db.db.prepare("SELECT quantity FROM inventory_items WHERE world_id='station-09' AND item_id='mutant_tissue'").get() as any).quantity)).toBeGreaterThanOrEqual(1);
  });

  it('enforces M13.13 3-tier balo stake: FIGHT keeps 100% + bonus, COUNTERMEASURE drops ~35%, RETREAT drops 100%', () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });
    db.db.prepare("INSERT INTO inventory_items(world_id,item_id,quantity) VALUES('station-09','scrap_metal',20) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=20").run();

    const seedBag = [
      { item_id: 'scrap_metal', qty: 2, source: 'zone_loot' },
      { item_id: 'cloth', qty: 2, source: 'zone_loot' },
      { item_id: 'map_fragment', qty: 1, source: 'zone_loot' },
    ];
    const seedLog = [{ at: START + 1000, type: 'FIELD_LOOT_ROLLED', items: seedBag }];

    // 1) FIGHT keeps 100% bag + exclusive bonus
    const fExp = forceEncounter('station-09', 'scav-pragmatic', 'old_tenement', 'mutant_beast', START);
    db.db.prepare('UPDATE expeditions SET staged_loot_json=?, log_json=? WHERE id=?').run(JSON.stringify(seedBag), JSON.stringify(seedLog), fExp.expeditionId);
    resolveEncounter(db, fExp.expeditionId, 'FIGHT', fExp.encounterAt + 1000);
    const fBag = JSON.parse((db.db.prepare('SELECT staged_loot_json FROM expeditions WHERE id=?').get(fExp.expeditionId) as any).staged_loot_json);
    expect(fBag.find((x: any) => x.item_id === 'map_fragment')?.qty).toBe(1);
    expect(fBag.find((x: any) => x.item_id === 'cloth')?.qty).toBe(2);
    expect(fBag.some((x: any) => x.item_id === 'mutant_tissue')).toBe(true);

    // 2) COUNTERMEASURE drops ~35% (2 of 5 units) and keeps ~65%
    const cmExp = forceEncounter('station-09', 'scav-cautious', 'old_tenement', 'mutant_beast', START + 5000);
    db.db.prepare('UPDATE expeditions SET staged_loot_json=?, log_json=? WHERE id=?').run(JSON.stringify(seedBag), JSON.stringify(seedLog), cmExp.expeditionId);
    const cmRes = resolveEncounter(db, cmExp.expeditionId, 'COUNTERMEASURE', cmExp.encounterAt + 1000);
    const droppedQty = (cmRes.result.droppedFromBag ?? []).reduce((s: number, x: any) => s + Number(x.qty), 0);
    expect(droppedQty).toBe(2); // round(5 * 0.35) = 2
    const cmBag = JSON.parse((db.db.prepare('SELECT staged_loot_json FROM expeditions WHERE id=?').get(cmExp.expeditionId) as any).staged_loot_json);
    const cmKeptBase = cmBag.filter((x: any) => x.source === 'zone_loot').reduce((s: number, x: any) => s + Number(x.qty), 0);
    expect(cmKeptBase).toBe(3);

    // 3) RETREAT drops 100% of balo
    db.db.prepare("UPDATE scavengers SET status='IDLE', hp=90, stamina=100 WHERE id='scav-pragmatic'").run();
    const rExp = forceEncounter('station-09', 'scav-pragmatic', 'old_tenement', 'mutant_beast', START + 10_000);
    db.db.prepare('UPDATE expeditions SET staged_loot_json=?, log_json=? WHERE id=?').run(JSON.stringify(seedBag), JSON.stringify(seedLog), rExp.expeditionId);
    const rRes = resolveEncounter(db, rExp.expeditionId, 'RETREAT', rExp.encounterAt + 1000);
    expect(rRes.result.lootMultiplier).toBe(0);
    const rBag = JSON.parse((db.db.prepare('SELECT staged_loot_json FROM expeditions WHERE id=?').get(rExp.expeditionId) as any).staged_loot_json);
    expect(rBag).toHaveLength(0);
  });

  it('proves Anti-Dominant Choice in M12 balance simulator across 1,000 scenarios', () => {
    const out = runBalanceSimulation(1000);
    expect(out).toContain('no strategy is dominant across all tracked axes');
    expect(out).toContain('Exclusive');
  });
});
