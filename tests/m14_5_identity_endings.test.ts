import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
import { computeStationIdentity, getBroadcastTowerEndingsState, triggerBroadcastEnding } from '../src/engine/identity.js';
import { EventLedger } from '../src/engine/ledger.js';
import { dispatchExpedition, resolveEncounter } from '../src/engine/expedition.js';
import { ensureStarterResidents } from '../src/engine/residents.js';

const START = 1_800_000_000_000;

describe('M14.5 Station Identity, encounter leadership_tags & Broadcast Tower endings', () => {
  let app: any;
  let db: GameDatabase;

  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
    db = undefined as any;
  });

  it('records leadership_tags on Commander resolveEncounter decisions', () => {
    db = new GameDatabase(':memory:');
    db.createWorld('station-09', 'm14-5-tags', START);
    db.db
      .prepare(
        "INSERT INTO scavengers(id,world_id,name,background_id,traits_json,status,hp,max_hp,stamina,max_stamina,radiation,morale,created_at_utc_ms,updated_at_utc_ms) VALUES('scav-1','station-09','Bình','courier','[\"LOYAL\"]','IDLE',100,100,100,100,0,75,?,?)",
      )
      .run(START, START);

    const exp = dispatchExpedition(db, 'station-09', 'scav-1', 'old_tenement', START);
    db.db
      .prepare("UPDATE expeditions SET phase='WAITING_ORDER', pending_event_json=?, paused_at_utc_ms=? WHERE id=?")
      .run(JSON.stringify({ kind: 'COMBAT', threat: 'mutant_beast' }), START + 60_000, exp.expeditionId);

    resolveEncounter(db, exp.expeditionId, 'FIGHT', START + 120_000, false);

    const row = db.db
      .prepare("SELECT leadership_tags_json FROM event_ledger WHERE world_id='station-09' AND event_type='ENCOUNTER_RESOLVED' ORDER BY seq DESC LIMIT 1")
      .get() as any;
    expect(JSON.parse(row.leadership_tags_json)).toContain('AGGRESSIVE');
  });

  it('computes dynamic Station Identity from leadership tags and resident trust', () => {
    db = new GameDatabase(':memory:');
    db.createWorld('station-09', 'm14-5-identity', START);
    ensureStarterResidents(db, 'station-09', START);

    expect(computeStationIdentity(db, 'station-09').code).toBe('EMERGING');

    const ledger = new EventLedger(db);
    for (let i = 0; i < 4; i++) {
      ledger.append({
        worldId: 'station-09',
        eventType: 'TEST_HUMANE',
        actorType: 'COMMANDER',
        occurredAtUtcMs: START + i * 1000,
        seed: 's',
        summaryShort: 'Humane choice',
        facts: {},
        outcome: {},
        consequences: {},
        leadershipTags: ['HUMANE'],
      });
    }
    const humane = computeStationIdentity(db, 'station-09');
    expect(humane.code).toBe('HUMANE_SANCTUARY');
    expect(humane.modifiers.wandererChanceDelta).toBe(15);

    // Drop average resident trust below 40 -> FRACTURED_COMMUNE
    db.db.prepare("UPDATE residents SET trust=30 WHERE world_id='station-09'").run();
    expect(computeStationIdentity(db, 'station-09').code).toBe('FRACTURED_COMMUNE');
  });

  it('unlocks and broadcasts Broadcast Tower open endings via HTTP API without deleting progress', async () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });
    await app.inject({ method: 'GET', url: '/api/state' });

    // Locked initially (Radio Lv1, 0 tapes)
    const blocked = await app.inject({
      method: 'POST',
      url: '/api/actions/station/ending-broadcast',
      payload: { endingId: 'BEACON_OF_HOPE' },
    });
    expect(blocked.statusCode).toBe(400);

    // Upgrade Radio to Lv4 and decode 6 tapes
    db.db.prepare("UPDATE buildings SET level=4 WHERE world_id='station-09' AND building_id='radio_station'").run();
    for (let ch = 1; ch <= 6; ch++) {
      db.db
        .prepare('INSERT INTO decoded_tapes(world_id,tape_id,title,chapter,lore_text,decoded_at_utc_ms) VALUES(?,?,?,?,?,?)')
        .run('station-09', `tape_0${ch}`, `Chương ${ch}`, ch, 'Nội dung giải mật', START + ch * 1000);
    }

    const readyState = getBroadcastTowerEndingsState(db, 'station-09');
    expect(readyState.ready).toBe(true);
    expect(readyState.endings.every((e) => e.unlocked)).toBe(true);

    const res = await app.inject({
      method: 'POST',
      url: '/api/actions/station/ending-broadcast',
      payload: { endingId: 'TRUTH_BROADCAST' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().ending_id).toBe('TRUTH_BROADCAST');

    const afterState = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(afterState.broadcast_endings.completed_ending.ending_id).toBe('TRUTH_BROADCAST');
    expect(afterState.station_identity).toBeTruthy();

    // Also test direct engine call for FORTRESS_DECREE
    const decree = triggerBroadcastEnding(db, 'station-09', 'FORTRESS_DECREE', START + 99_000);
    expect(decree.ending_id).toBe('FORTRESS_DECREE');
  });
});
