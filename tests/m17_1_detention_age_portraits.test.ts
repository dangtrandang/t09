import { describe, expect, it } from 'vitest';
import { GameDatabase } from '../src/db/connection.js';
import { bootstrapWorld, buildServer } from '../src/api/app.js';
import { DETENTION_DAYS_STANDARD, generateCrimeCase, submitCaseVerdict } from '../src/engine/investigation.js';
import {
  adminAdvanceBirthOrMature,
  adminPairAndPregnant,
  adminTriggerIllnessOrAge,
  assignResidentRole,
  getCommunityState,
  isEligibleCouple,
  pardonDetainedResident,
  pickAgeGenderPortrait,
  releaseExpiredDetainees,
  transitionResidentStatus,
} from '../src/engine/residents.js';
import { openOrGetDialogueSession } from '../src/services/dialogueEngine.js';

const BASE_TIME = Date.UTC(2026, 6, 1, 8, 0, 0);
const DAY_MS = 86_400_000;

describe('M17.1: Timed Detention & Pardon, Age-Gated Reproduction, Infant Chat Lock & Age/Gender Portraits', () => {
  it('1. Enforces timed detention (detained_until_day), blocks work/suspects, supports early pardon & auto-release on expiry', async () => {
    const db = new GameDatabase(':memory:');
    const worldId = bootstrapWorld(db, BASE_TIME);
    const app = buildServer({ db, worldId, clock: () => BASE_TIME + 2 * DAY_MS });

    // Open a standard case and sentence suspect to DETAIN
    const c1 = generateCrimeCase(db, worldId, BASE_TIME + 2 * DAY_MS, { force: true, crimeType: 'THEFT' })!;
    const targetId = c1.suspects[0]!.resident_id;
    const verdict = submitCaseVerdict(db, worldId, c1.id, targetId, 'DETAIN', BASE_TIME + 2 * DAY_MS + 1000);
    expect((verdict.verdict as any).detained_until_day).toBe(3 + DETENTION_DAYS_STANDARD);

    // Detained resident CANNOT be assigned to work/guard
    expect(() => assignResidentRole(db, worldId, targetId, 'GUARD', BASE_TIME + 2 * DAY_MS + 2000)).toThrow(/giam giữ/i);

    // Detained resident is excluded from new crime case suspects
    const c2 = generateCrimeCase(db, worldId, BASE_TIME + 3 * DAY_MS, { force: true, crimeType: 'SABOTAGE' })!;
    expect(c2.suspects.some((s: any) => s.resident_id === targetId)).toBe(false);
    submitCaseVerdict(db, worldId, c2.id, null, 'DISMISS_CASE', BASE_TIME + 3 * DAY_MS + 1000);

    // Community state exposes detained_until_day and remaining days
    const comm = getCommunityState(db, worldId, BASE_TIME + 3 * DAY_MS);
    const detainedRes = comm.residents.find((r: any) => r.id === targetId)!;
    expect(detainedRes.status).toBe('DETAINED');
    expect(detainedRes.detained_until_day).toBe(8);
    expect(detainedRes.detained_days_remaining).toBe(4);

    // Early pardon via API releases resident immediately
    const pardonRes = await app.inject({
      method: 'POST',
      url: `/api/actions/residents/${targetId}/pardon`,
      payload: {},
    });
    expect(pardonRes.statusCode).toBe(200);
    expect(pardonRes.json().status).toBe('ACTIVE');

    // Now test auto-release on sentence expiry
    const c3 = generateCrimeCase(db, worldId, BASE_TIME + 4 * DAY_MS, { force: true, crimeType: 'THEFT' })!;
    const target2 = c3.suspects[0]!.resident_id;
    submitCaseVerdict(db, worldId, c3.id, target2, 'DETAIN', BASE_TIME + 4 * DAY_MS + 1000);
    const released = releaseExpiredDetainees(db, worldId, 12, BASE_TIME + 11 * DAY_MS);
    expect(released).toBe(1);
    const afterRow = db.db.prepare('SELECT status, detained_until_day FROM residents WHERE id=?').get(target2) as any;
    expect(afterRow.status).toBe('ACTIVE');
    expect(afterRow.detained_until_day).toBeNull();

    await app.close();
    db.close();
  });

  it('2. Rejects elders (>=60), CRITICAL ill, DETAINED, same-gender or >20y gap from coupling & pregnancy', () => {
    const emptyBlood = new Set<string>();
    const youngWoman = { id: 'f1', gender: 'female', age: 28, status: 'ACTIVE', illness_state: 'NONE' };
    const youngMan = { id: 'm1', gender: 'male', age: 32, status: 'ACTIVE', illness_state: 'NONE' };
    const elderCritical = { id: 'm2', gender: 'male', age: 79, status: 'ACTIVE', illness_state: 'CRITICAL' };
    const detainedMan = { id: 'm3', gender: 'male', age: 30, status: 'DETAINED', illness_state: 'NONE' };
    const oldWoman = { id: 'f2', gender: 'female', age: 55, status: 'ACTIVE', illness_state: 'NONE' };
    const tooWideGap = { id: 'm4', gender: 'male', age: 52, status: 'ACTIVE', illness_state: 'NONE' };

    expect(isEligibleCouple(youngWoman, youngMan, emptyBlood)).toBe(true);
    expect(isEligibleCouple(youngWoman, elderCritical, emptyBlood)).toBe(false);
    expect(isEligibleCouple(youngWoman, detainedMan, emptyBlood)).toBe(false);
    expect(isEligibleCouple(oldWoman, youngMan, emptyBlood)).toBe(false);
    expect(isEligibleCouple(youngWoman, tooWideGap, emptyBlood)).toBe(false); // 24y gap > 20
    expect(isEligibleCouple(youngWoman, { ...youngWoman, id: 'f3' }, emptyBlood)).toBe(false);

    // Also verify adminPairAndPregnant refuses when all residents are elders or detained
    const db = new GameDatabase(':memory:');
    const worldId = bootstrapWorld(db, BASE_TIME);
    db.db.prepare("UPDATE residents SET age=75, life_stage='ELDER' WHERE world_id=?").run(worldId);
    expect(() => adminPairAndPregnant(db, worldId, BASE_TIME)).toThrow(/độ tuổi sinh sản/i);
    db.close();
  });

  it('3. Assigns age/gender-matched portraits (elder_male, elder_female, child_infant, child_older) and locks infant chat (<5y)', () => {
    expect(pickAgeGenderPortrait('male', 79, 'ELDER')).toBe('elder_male');
    expect(pickAgeGenderPortrait('female', 68, 'ELDER')).toBe('elder_female');
    expect(pickAgeGenderPortrait('female', 0, 'INFANT')).toBe('child_infant');
    expect(pickAgeGenderPortrait('male', 11, 'CHILD')).toBe('child_older');

    const db = new GameDatabase(':memory:');
    const worldId = bootstrapWorld(db, BASE_TIME);

    // Age oldest resident into ELDER -> portrait_key becomes elder_male / elder_female
    const aged = adminTriggerIllnessOrAge(db, worldId, 'AGE', BASE_TIME);
    expect(['elder_male', 'elder_female']).toContain(aged.portrait_key);

    // Birth an F2 infant -> portrait_key MUST be child_infant, and RESIDENT_CHAT must be rejected
    const born = adminAdvanceBirthOrMature(db, worldId, BASE_TIME + 1000);
    expect(born.action).toBe('BORN');
    const babyRow = db.db.prepare('SELECT age, life_stage, portrait_key FROM residents WHERE id=?').get(born.resident_id) as any;
    expect(babyRow.age).toBe(0);
    expect(babyRow.portrait_key).toBe('child_infant');

    expect(() =>
      openOrGetDialogueSession(db, worldId, { sessionType: 'RESIDENT_CHAT', targetId: born.resident_id }, BASE_TIME + 2000),
    ).toThrow(/Trẻ nhỏ dưới 5 tuổi/i);
    db.close();
  });

  it('4. Resolves departed resident names cleanly in relationships without leaking raw res-... IDs', () => {
    const db = new GameDatabase(':memory:');
    const worldId = bootstrapWorld(db, BASE_TIME);

    const relRow = db.db
      .prepare('SELECT resident_a_id, resident_b_id FROM resident_relationships WHERE world_id=? LIMIT 1')
      .get(worldId) as any;
    const victim = db.db.prepare('SELECT id, name FROM residents WHERE id=?').get(relRow.resident_a_id) as any;

    transitionResidentStatus(db, worldId, victim.id, 'DEAD', 'Qua đời thử nghiệm', BASE_TIME + 1000);
    const comm = getCommunityState(db, worldId, BASE_TIME + 2000);

    expect(comm.resident_name_map[victim.id]).toBe(`${victim.name} (Đã mất)`);
    const matchedRel = comm.relationships.find(
      (r: any) => r.resident_a_id === victim.id || r.resident_b_id === victim.id,
    );
    expect(matchedRel).toBeTruthy();
    const displayName = matchedRel.resident_a_id === victim.id ? matchedRel.resident_a_name : matchedRel.resident_b_name;
    expect(displayName).toContain(victim.name);
    expect(displayName).toContain('(Đã mất)');
    expect(displayName).not.toMatch(/^res-/);
    db.close();
  });
});
