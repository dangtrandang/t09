import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
import { expireOverdueCrimeCases, generateCrimeCase } from '../src/engine/investigation.js';
import { ensureStarterResidents } from '../src/engine/residents.js';
import { PORTRAIT_POOL_FEMALE, PORTRAIT_POOL_MALE } from '../src/engine/station.js';

const START = 1_800_000_000_000;
const HOUR = 3_600_000;

describe('M14.8 Gender-matched portraits, Scavenger/Resident genders & 72h Cold Case expiry', () => {
  let app: any;
  let db: GameDatabase;

  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
    db = undefined as any;
  });

  it('keeps portrait gender pools strictly verified (electrician=female, field_medic=male) and matches every resident & scavenger', async () => {
    const femaleKeys = new Set(PORTRAIT_POOL_FEMALE.map((p) => p.key));
    const maleKeys = new Set(PORTRAIT_POOL_MALE.map((p) => p.key));
    expect(femaleKeys.has('electrician')).toBe(true);
    expect(femaleKeys.has('field_medic')).toBe(false);
    expect(maleKeys.has('field_medic')).toBe(true);
    expect(maleKeys.has('electrician')).toBe(false);

    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });
    const state = (await app.inject({ method: 'GET', url: '/api/state' })).json();

    // Starter Scavengers have accurate genders
    const maiAn = state.roster.scavengers.find((s: any) => s.id === 'scav-cautious');
    expect(maiAn.gender).toBe('female');
    const trong = state.roster.scavengers.find((s: any) => s.id === 'scav-pragmatic');
    expect(trong.gender).toBe('male');

    // Starter Residents have accurate genders & visually matched portraits
    const coLan = state.community.residents.find((r: any) => r.id === 'res-lan-yta');
    expect(coLan.gender).toBe('female');
    expect(femaleKeys.has(coLan.portrait_key)).toBe(true);

    const minhKhoi = state.community.residents.find((r: any) => r.id === 'res-minh-khoi');
    expect(minhKhoi.gender).toBe('male');
    expect(maleKeys.has(minhKhoi.portrait_key)).toBe(true);

    // Every recruit candidate's portrait_key strictly matches their gender
    for (const cand of state.recruit_pool.candidates) {
      expect(['male', 'female']).toContain(cand.gender);
      if (cand.gender === 'female') expect(femaleKeys.has(cand.portrait_key)).toBe(true);
      else expect(maleKeys.has(cand.portrait_key)).toBe(true);
    }
  });

  it('automatically closes overdue crime cases as cold cases after 72h with Realchill consequences', () => {
    db = new GameDatabase(':memory:');
    db.createWorld('station-09', 'm14-8-cold-case', START);
    ensureStarterResidents(db, 'station-09', START);

    const opened = generateCrimeCase(db, 'station-09', START, { force: true, crimeType: 'THEFT' });
    expect(opened).toBeTruthy();
    expect(opened!.deadline_utc_ms).toBe(START + 72 * HOUR);

    // At +48h -> still OPEN
    expect(expireOverdueCrimeCases(db, 'station-09', START + 48 * HOUR)).toBe(0);
    const trustBefore = Number((db.db.prepare("SELECT trust FROM residents WHERE id='res-tu-hien'").get() as any).trust);

    // At +72h -> auto-closed as cold case (CLOSED_DISMISSED with expired_cold_case=true)
    expect(expireOverdueCrimeCases(db, 'station-09', START + 72 * HOUR + 1000)).toBe(1);
    const row = db.db.prepare('SELECT status, verdict_json FROM crime_cases WHERE id=?').get(opened!.id) as any;
    expect(row.status).toBe('CLOSED_DISMISSED');
    const verdict = JSON.parse(row.verdict_json);
    expect(verdict.expired_cold_case).toBe(true);

    const trustAfter = Number((db.db.prepare("SELECT trust FROM residents WHERE id='res-tu-hien'").get() as any).trust);
    expect(trustAfter).toBe(trustBefore - 5);
  });
});
