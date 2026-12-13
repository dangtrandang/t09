import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
import {
  generateCrimeCase,
  inspectCaseEvidence,
  questionWitness,
  submitCaseVerdict,
} from '../src/engine/investigation.js';
import { ensureStarterResidents } from '../src/engine/residents.js';

const START = 1_800_000_000_000;

describe('M14.4 Crime Cases, Immutable Case Facts, Witness Knowledge & Wrongful Conviction', () => {
  let app: any;
  let db: GameDatabase;

  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
    db = undefined as any;
  });

  it('generates immutable Case Facts without leaking culprit to client, keeps witness dialogue grounded, and rewards correct verdict', async () => {
    db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });
    await app.inject({ method: 'GET', url: '/api/state' });

    const spawned = await app.inject({
      method: 'POST',
      url: '/api/admin/spawn-case',
      payload: { crimeType: 'THEFT' },
    });
    expect(spawned.statusCode).toBe(200);
    const clientCase = spawned.json();

    // Client projection MUST NOT leak culprit_id or is_deceptive while OPEN
    expect(clientCase.culprit_id).toBeUndefined();
    expect(clientCase.suspects.every((s: any) => s.is_deceptive === undefined)).toBe(true);
    expect(clientCase.evidence).toHaveLength(2);
    expect(clientCase.suspects).toHaveLength(3);
    expect(clientCase.evidence.every((e: any) => e.inspected === false && e.detail === null)).toBe(true);

    // Inspect an evidence item via HTTP
    const evId = clientCase.evidence[1].id;
    const insp = await app.inject({
      method: 'POST',
      url: `/api/actions/cases/${clientCase.id}/inspect`,
      payload: { evidenceId: evId },
    });
    expect(insp.statusCode).toBe(200);
    expect(insp.json().evidence.detail).toBeTruthy();

    // Read server ground-truth Case Facts to test witness knowledge boundaries
    const rawRow = db.db.prepare('SELECT case_facts_json FROM crime_cases WHERE id=?').get(clientCase.id) as any;
    const facts = JSON.parse(rawRow.case_facts_json);
    const absentWitness = facts.witness_knowledge.find((w: any) => !w.was_present);
    expect(absentWitness).toBeTruthy();

    const qAbsent = await app.inject({
      method: 'POST',
      url: `/api/actions/cases/${clientCase.id}/question`,
      payload: { residentId: absentWitness.resident_id },
    });
    expect(qAbsent.statusCode).toBe(200);
    expect(qAbsent.json().statement.was_present).toBe(false);
    expect(qAbsent.json().statement.key_observations).toHaveLength(0);
    expect(qAbsent.json().statement.statement_text).toContain('không có mặt');

    // Question culprit -> gives scripted deceptive alibi
    const qCulprit = await app.inject({
      method: 'POST',
      url: `/api/actions/cases/${clientCase.id}/question`,
      payload: { residentId: facts.culprit_id },
    });
    expect(qCulprit.statusCode).toBe(200);
    expect(qCulprit.json().statement.statement_text).toContain('ngủ liền mạch');

    // Submit correct verdict (DETAIN)
    const verdict = await app.inject({
      method: 'POST',
      url: `/api/actions/cases/${clientCase.id}/verdict`,
      payload: { accusedResidentId: facts.culprit_id, sentence: 'DETAIN' },
    });
    expect(verdict.statusCode).toBe(200);
    expect(verdict.json().status).toBe('CLOSED_CORRECT');
    expect(verdict.json().verdict.was_correct).toBe(true);

    const culpritRow = db.db.prepare('SELECT status FROM residents WHERE id=?').get(facts.culprit_id) as any;
    expect(culpritRow.status).toBe('DETAINED');
  });

  it('penalizes wrongful conviction sharply while leaving the real culprit at large', () => {
    db = new GameDatabase(':memory:');
    db.createWorld('station-09', 'm14-4-wrongful', START);
    ensureStarterResidents(db, 'station-09', START);

    const openCase = generateCrimeCase(db, 'station-09', START, { force: true, crimeType: 'ESPIONAGE' });
    expect(openCase).toBeTruthy();

    const rawRow = db.db.prepare('SELECT case_facts_json FROM crime_cases WHERE id=?').get(openCase!.id) as any;
    const facts = JSON.parse(rawRow.case_facts_json);
    const innocent = facts.witness_knowledge.find((w: any) => w.resident_id !== facts.culprit_id)!;

    inspectCaseEvidence(db, 'station-09', openCase!.id, facts.evidence[0].id, START + 100);
    questionWitness(db, 'station-09', openCase!.id, innocent.resident_id, START + 200);

    const innocentBefore = Number((db.db.prepare('SELECT trust FROM residents WHERE id=?').get(innocent.resident_id) as any).trust);
    const verdict = submitCaseVerdict(db, 'station-09', openCase!.id, innocent.resident_id, 'WARNING', START + 300);

    expect(verdict.status).toBe('CLOSED_WRONGFUL');
    expect(verdict.verdict.was_correct).toBe(false);
    expect(verdict.verdict.culprit_at_large).toBe(true);
    expect(verdict.leadershipTags).toContain('RUTHLESS');

    const innocentAfter = Number((db.db.prepare('SELECT trust FROM residents WHERE id=?').get(innocent.resident_id) as any).trust);
    expect(innocentAfter).toBe(innocentBefore - 25);

    const ledgerEntry = db.db
      .prepare("SELECT event_type FROM event_ledger WHERE world_id='station-09' AND event_type='CRIME_VERDICT_WRONGFUL'")
      .get() as any;
    expect(ledgerEntry).toBeTruthy();
  });
});
