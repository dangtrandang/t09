import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
import { applyPassiveBaseRecovery, buildOrUpgrade, completeStationJobs, fortifyBase } from '../src/engine/station.js';
import { getSketchCandidates } from '../web/src/assets/resolver.js';

const START = 1_800_000_000_000;
const HOUR = 3_600_000;

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else out.push(full);
  }
  return out;
}

describe('M11 UX, WebP assets, HTTP compression/cache, solar_grid defense_max & passive base recovery', () => {
  let app: any;
  let db: GameDatabase;

  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
    db = undefined as any;
  });

  it('stores all 76 sketches as WebP under 5.0 MB and eliminates 404 cascade in resolver', () => {
    const dir = path.resolve('web/public/assets/sketches');
    const images = walkFiles(dir).filter(f => !f.endsWith('.gitkeep'));
    expect(images.length).toBe(76);
    expect(images.every(f => f.endsWith('.webp'))).toBe(true);
    const totalBytes = images.reduce((sum, f) => sum + fs.statSync(f).size, 0);
    expect(totalBytes).toBeLessThan(5.0 * 1024 * 1024);

    expect(getSketchCandidates('residents', 'elder_male')).toEqual(['/assets/sketches/residents/elder_male.webp']);
    expect(getSketchCandidates('residents', 'elder_female')).toEqual(['/assets/sketches/residents/elder_female.webp']);
    expect(getSketchCandidates('residents', 'child_infant')).toEqual(['/assets/sketches/residents/child_infant.webp']);
    expect(getSketchCandidates('residents', 'child_older')).toEqual(['/assets/sketches/residents/child_older.webp']);
    expect(getSketchCandidates('scavengers', 'elder_male')).toEqual(['/assets/sketches/residents/elder_male.webp']);
    expect(getSketchCandidates('scavengers', 'child_infant')).toEqual(['/assets/sketches/residents/child_infant.webp']);

    expect(getSketchCandidates('events', 'sealed_vault')).toEqual(['/assets/sketches/events/sealed_vault.webp']);
    expect(getSketchCandidates('crimes', 'murder_scene')).toEqual(['/assets/sketches/crimes/murder_scene.webp']);
    expect(getSketchCandidates('crimes', 'murder_poison')).toEqual(['/assets/sketches/crimes/murder_poison.webp?v=2']);
    expect(getSketchCandidates('crimes', 'murder_electrocution')).toEqual(['/assets/sketches/crimes/murder_electrocution.webp?v=2']);
    expect(getSketchCandidates('crimes', 'murder_suffocation')).toEqual(['/assets/sketches/crimes/murder_suffocation.webp?v=2']);
    expect(getSketchCandidates('crimes', 'sabotage_theft')).toEqual(['/assets/sketches/crimes/sabotage_theft.webp']);
    expect(getSketchCandidates('events', 'ultimatum_protest')).toEqual(['/assets/sketches/events/ultimatum_protest.webp']);
    expect(getSketchCandidates('events', 'internal_conflict')).toEqual(['/assets/sketches/events/internal_conflict.webp']);
    expect(getSketchCandidates('events', 'wanderer_gate')).toEqual(['/assets/sketches/events/wanderer_gate.webp']);
    expect(getSketchCandidates('events', 'social_gathering')).toEqual(['/assets/sketches/events/social_gathering.webp']);

    expect(getSketchCandidates('buildings', 'solar_grid')).toEqual(['/assets/sketches/buildings/solar_grid.webp']);
    expect(getSketchCandidates('buildings', 'living_quarters')).toEqual(['/assets/sketches/buildings/living_quarters.webp']);
    expect(getSketchCandidates('buildings', 'bunker_fortification')).toEqual(['/assets/sketches/buildings/bunker_fortification.webp']);
    expect(getSketchCandidates('npcs', 'ba_bay_hat')).toEqual(['/assets/sketches/npcs/ba_bay_hat.webp']);
    expect(getSketchCandidates('npcs', 'ong_tu_ren')).toEqual(['/assets/sketches/npcs/ong_tu_ren.webp']);
    expect(getSketchCandidates('scavengers', 'candidate-abc', 'electrician')).toEqual(['/assets/sketches/scavengers/electrician.webp']);
    expect(getSketchCandidates('scavengers', 'candidate-xyz', 'mechanic')).toEqual(['/assets/sketches/scavengers/mechanic.webp']);
    expect(getSketchCandidates('scavengers', 'diverse_07')).toEqual(['/assets/sketches/scavengers/diverse_07.webp']);
    expect(getSketchCandidates('scavengers', 'unknown-id', 'nonexistent')).toEqual([]);
  });

  it('compresses JSON API responses and serves 7-day Cache-Control for /assets/sketches/*', async () => {
    db = new GameDatabase(':memory:');
    app = buildServer({
      db,
      clock: () => START,
      staticDir: path.resolve('web/public'),
      logger: false,
    });

    const stateRes = await app.inject({
      method: 'GET',
      url: '/api/state',
      headers: { 'accept-encoding': 'gzip' },
    });
    expect(stateRes.statusCode).toBe(200);
    expect(stateRes.headers['content-encoding']).toBe('gzip');

    const imgRes = await app.inject({
      method: 'GET',
      url: '/assets/sketches/station/command_desk.webp',
    });
    expect(imgRes.statusCode).toBe(200);
    expect(imgRes.headers['cache-control']).toBe('public, max-age=604800');
  });

  it('updates defense_max when solar_grid starts at Lv1 (55) and upgrades to Lv2 (70)', () => {
    db = new GameDatabase(':memory:');
    db.createWorld('station-09', 'm11-solar', START);
    const initial = db.db.prepare('SELECT defense_max FROM base_resources WHERE world_id=?').get('station-09') as any;
    expect(Number(initial.defense_max)).toBe(55);

    db.db.prepare("INSERT INTO inventory_items(world_id,item_id,quantity) VALUES('station-09','scrap_metal',30) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=30").run();
    db.db.prepare("INSERT INTO inventory_items(world_id,item_id,quantity) VALUES('station-09','battery_cell',10) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=10").run();
    db.db.prepare("INSERT INTO inventory_items(world_id,item_id,quantity) VALUES('station-09','electronic_parts',10) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=10").run();

    db.db.prepare("UPDATE buildings SET level=2 WHERE world_id='station-09' AND building_id='command_core'").run();
    const up = buildOrUpgrade(db, 'station-09', 'solar_grid', START);
    expect(up.started).toBe(true);
    completeStationJobs(db, 'station-09', START + 60 * 60_000);

    const afterLv2 = db.db.prepare('SELECT defense_max FROM base_resources WHERE world_id=?').get('station-09') as any;
    expect(Number(afterLv2.defense_max)).toBe(70);

    db.db.prepare('UPDATE base_resources SET defense=65,power=50 WHERE world_id=?').run('station-09');
    expect(fortifyBase(db, 'station-09', START + 61 * 60_000).defense).toBe(70);
  });

  it('recovers IDLE scavengers passively at +4h and +12h without losing fractional remainder across small ticks', async () => {
    db = new GameDatabase(':memory:');
    let realNow = START;
    app = buildServer({ db, clock: () => realNow, logger: false });

    db.db.prepare("INSERT INTO scavengers(id,world_id,name,gender,background_id,traits_json,status,hp,max_hp,stamina,max_stamina,radiation,morale,rarity,created_at_utc_ms,updated_at_utc_ms,last_recovery_at_utc_ms) VALUES('scav-loyal','station-09','Bình','male','courier','[\"LOYAL\"]','IDLE',88,92,90,112,0,90,'R',?,?,?)").run(START, START, START);
    db.db.prepare("UPDATE scavengers SET hp=60,stamina=20,morale=60,radiation=10,last_recovery_at_utc_ms=?,recovery_hp_rem=0,recovery_stamina_rem=0,recovery_morale_rem=0,recovery_rad_rem=0 WHERE id='scav-cautious'").run(START);
    db.db.prepare("UPDATE scavengers SET hp=88,stamina=90,morale=90,radiation=0,last_recovery_at_utc_ms=? WHERE id='scav-loyal'").run(START);
    db.db.prepare("UPDATE scavengers SET status='ON_EXPEDITION',hp=50,stamina=30,morale=50,radiation=10,last_recovery_at_utc_ms=? WHERE id='scav-pragmatic'").run(START);

    // Advance 4 hours in 12 small 20-minute real-clock steps through GET /api/state to prove zero fractional loss
    for (let step = 1; step <= 12; step += 1) {
      realNow = START + step * 20 * 60_000;
      const tickRes = await app.inject({ method: 'GET', url: '/api/state' });
      expect(tickRes.statusCode).toBe(200);
    }

    const after4h = db.db.prepare("SELECT hp,stamina,morale,radiation FROM scavengers WHERE id='scav-cautious'").get() as any;
    expect(after4h.stamina).toBe(44); // 20 + 6*4
    expect(after4h.hp).toBe(68);      // 60 + 2*4
    expect(after4h.morale).toBe(68);  // 60 + 2*4
    expect(after4h.radiation).toBe(8);// 10 - 0.5*4

    // High morale (90) should not be pulled down to 80; caps obey personal max_hp (92) & max_stamina (112)
    const loyal4h = db.db.prepare("SELECT hp,stamina,morale FROM scavengers WHERE id='scav-loyal'").get() as any;
    expect(loyal4h.hp).toBe(92);
    expect(loyal4h.stamina).toBe(112);
    expect(loyal4h.morale).toBe(90);

    // Non-IDLE scavenger should NOT passively recover
    const away4h = db.db.prepare("SELECT hp,stamina,morale,radiation FROM scavengers WHERE id='scav-pragmatic'").get() as any;
    expect(away4h).toEqual({ hp: 50, stamina: 30, morale: 50, radiation: 10 });

    // Advance +12h more through admin/time-advance endpoint
    const advRes = await app.inject({ method: 'POST', url: '/api/admin/time-advance', payload: { hours: 12 } });
    expect(advRes.statusCode).toBe(200);
    const after16h = db.db.prepare("SELECT hp,stamina,morale,radiation FROM scavengers WHERE id='scav-cautious'").get() as any;
    expect(after16h.stamina).toBe(108); // scav-cautious personal max_stamina = 108
    expect(after16h.hp).toBe(92);       // 68 + 2*12
    expect(after16h.morale).toBe(80);   // capped at 80
    expect(after16h.radiation).toBe(2); // 8 - 0.5*12
  });

  it('caps passive stamina at 70 during food shortage and slows HP / pauses rad clean during water shortage', () => {
    db = new GameDatabase(':memory:');
    db.createWorld('station-09', 'm11-stasis', START);
    db.db.prepare("INSERT INTO scavengers(id,world_id,name,background_id,traits_json,status,hp,stamina,radiation,morale,created_at_utc_ms,updated_at_utc_ms,last_recovery_at_utc_ms) VALUES('scav-test','station-09','Test','courier','[\"CAUTIOUS\"]','IDLE',50,40,10,60,?,?,?)").run(START, START, START);

    // Enable food shortage only -> stamina caps at 70, HP +2/h, rad -0.5/h
    db.db.prepare('UPDATE base_resources SET food=0,food_stasis=1,water=50,water_stasis=0,is_hibernating=1 WHERE world_id=?').run('station-09');
    applyPassiveBaseRecovery(db, 'station-09', START + 6 * HOUR);
    const afterFoodStasis = db.db.prepare("SELECT hp,stamina,morale,radiation FROM scavengers WHERE id='scav-test'").get() as any;
    expect(afterFoodStasis.stamina).toBe(70); // capped at 70 (would be 76 without food shortage)
    expect(afterFoodStasis.hp).toBe(62);      // 50 + 2*6
    expect(afterFoodStasis.morale).toBe(72);  // 60 + 2*6
    expect(afterFoodStasis.radiation).toBe(7);// 10 - 0.5*6

    // Enable BOTH water & food shortage -> HP halves to +1/h, radiation pauses (0/h)
    db.db.prepare('UPDATE base_resources SET water=0,water_stasis=1,food=0,food_stasis=1,is_hibernating=1 WHERE world_id=?').run('station-09');
    applyPassiveBaseRecovery(db, 'station-09', START + 10 * HOUR); // +4h
    const afterBothStasis = db.db.prepare("SELECT hp,stamina,morale,radiation FROM scavengers WHERE id='scav-test'").get() as any;
    expect(afterBothStasis.stamina).toBe(70);  // still capped at 70
    expect(afterBothStasis.hp).toBe(66);       // 62 + 1*4
    expect(afterBothStasis.morale).toBe(80);   // 72 + 2*4
    expect(afterBothStasis.radiation).toBe(7); // paused under water_stasis
  });
});
