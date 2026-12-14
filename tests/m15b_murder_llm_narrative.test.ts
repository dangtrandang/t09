import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
import { generateCrimeCase, submitCaseVerdict } from '../src/engine/investigation.js';
import { getCaptainChronicle } from '../src/engine/chronicle.js';
import { EventLedger } from '../src/engine/ledger.js';
import { saveIngestSettings, readIngestSettings } from '../src/services/ingestSettings.js';
import {
  buildWorldLoreContextBlock,
  narrateAutonomyDebrief,
  narrateBlindVaultFlavor,
  narrateConflictBrief,
  narrateUltimatumVoice,
  narrateWitnessStatement,
} from '../src/services/narrativeEngine.js';

const START = 1_800_000_000_000;

describe('M15B: MURDER Crime Type, World Lore Base, LLM Narrative Engine + Cache, Clean Chronicle & Admin QA', () => {
  let app: any;

  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
  });

  it('spawns a real MURDER case that transitions victim to MURDERED immediately and supports verdict', async () => {
    const db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });
    await app.inject({ method: 'GET', url: '/api/state' });

    const beforeLiving = Number(
      (db.db.prepare("SELECT COUNT(*) AS n FROM residents WHERE world_id='station-09' AND status IN ('ACTIVE','INJURED')").get() as any).n,
    );

    const caseRes = await app.inject({
      method: 'POST',
      url: '/api/admin/spawn-case',
      payload: { crimeType: 'MURDER' },
    });
    expect(caseRes.statusCode).toBe(200);
    const created = caseRes.json();
    expect(created.crime_type).toBe('MURDER');
    expect(created.title).toContain('Án mạng');

    // Victim must immediately be transitioned to MURDERED in residents table
    const murdered = db.db
      .prepare("SELECT id, name, status FROM residents WHERE world_id='station-09' AND status='MURDERED'")
      .all() as any[];
    expect(murdered).toHaveLength(1);

    const afterLiving = Number(
      (db.db.prepare("SELECT COUNT(*) AS n FROM residents WHERE world_id='station-09' AND status IN ('ACTIVE','INJURED')").get() as any).n,
    );
    expect(afterLiving).toBe(beforeLiving - 1);

    // Dead victim must NOT be listed as a living witness
    expect(created.suspects.some((s: any) => s.resident_id === murdered[0].id)).toBe(false);

    // Unrest increased due to murder
    const w = db.db.prepare("SELECT unrest FROM worlds WHERE id='station-09'").get() as any;
    expect(w.unrest).toBeGreaterThanOrEqual(14);

    // Verdict works cleanly on the murder case
    const rawCase = db.db.prepare('SELECT case_facts_json FROM crime_cases WHERE id=?').get(created.id) as any;
    const culpritId = JSON.parse(rawCase.case_facts_json).culprit_id;
    const verdict = submitCaseVerdict(db, 'station-09', created.id, culpritId, 'EXILE', START + 3600_000);
    expect(verdict.status).toBe('CLOSED_CORRECT');
  });

  it('uses World Lore Base + Commander Perception + narration_cache (calls mock LLM only once per event)', async () => {
    const db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });
    await app.inject({ method: 'GET', url: '/api/state' });

    // Enable LLM in settings
    const current = readIngestSettings(db, 'station-09');
    saveIngestSettings(
      db,
      {
        ...current,
        llm_enabled: true,
        llm_provider: 'openai',
        llm_api_key: 'sk-test-offline',
        llm_model: 'gpt-4o-mini',
      },
      START,
    );

    const loreBlock = buildWorldLoreContextBlock(db, 'station-09', START);
    expect(loreBlock).toContain('Ngày Tắt Lưới');
    expect(loreBlock).toContain('7.09 MHz');
    expect(loreBlock).toContain('Dân cư Trạm 09');
    expect(loreBlock).toContain('Đội Scavenger');
    expect(loreBlock).toContain('Các Phe Bên Ngoài');

    let llmCalls = 0;
    let lastUserPrompt = '';
    const mockFetch: any = async (_url: string, init?: RequestInit) => {
      llmCalls++;
      const parsed = JSON.parse(String(init?.body || '{}'));
      lastUserPrompt = String(parsed?.messages?.[1]?.content || '');
      const sysPrompt = String(parsed?.messages?.[0]?.content || '');
      const isWitness = sysPrompt.includes('statement_text');
      const content = isWitness
        ? JSON.stringify({ statement_text: '"Tôi thề lúc 23:10 tôi chỉ ngủ yên trong khoang, đừng đổ tội cho tôi!"' })
        : JSON.stringify({ narrative: 'Đài 09 ghi nhận bầu không khí căng thẳng bao trùm boong-ke dưới lớp sương đỏ.' });
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ choices: [{ message: { content } }] }),
      };
    };

    const knowledge = {
      resident_id: 'res-minh-khoi',
      resident_name: 'Minh Khôi',
      role: 'Kho & Hậu cần',
      was_present: true,
      knows_facts: ['Khoảng 23:00 hành lang tối.'],
      alibi_claim: 'Tôi ngủ liền mạch từ 22:30 tới sáng.',
      is_deceptive: true,
      motivation: 'Che giấu hành vi.',
    };

    // 1st call hits LLM
    const first = await narrateWitnessStatement(db, 'station-09', 'case-1', knowledge, 'PRAGMATIC', START, { fetchFn: mockFetch });
    expect(first.source).toBe('LLM');
    expect(first.statement.statement_text).toContain('23:10');
    expect(lastUserPrompt).toContain('NHÂN VẬT ĐANG NÓI DỐI');
    expect(llmCalls).toBe(1);

    // 2nd identical call hits narration_cache (0 extra LLM calls!)
    const second = await narrateWitnessStatement(db, 'station-09', 'case-1', knowledge, 'PRAGMATIC', START + 1000, { fetchFn: mockFetch });
    expect(second.source).toBe('CACHE');
    expect(second.statement.statement_text).toBe(first.statement.statement_text);
    expect(llmCalls).toBe(1);

    // Other narrative scopes also cache cleanly
    const c1 = await narrateConflictBrief(db, 'station-09', { id: 'cf-1', category: 'POWER', title: 'Tranh quyền', description: 'Mô tả gốc', cause_summary: 'Bất mãn' }, START, { fetchFn: mockFetch });
    expect(c1.source).toBe('LLM');
    const c2 = await narrateConflictBrief(db, 'station-09', { id: 'cf-1', category: 'POWER', title: 'Tranh quyền', description: 'Mô tả gốc', cause_summary: 'Bất mãn' }, START, { fetchFn: mockFetch });
    expect(c2.source).toBe('CACHE');

    const u1 = await narrateUltimatumVoice(db, 'station-09', { id: 'ult-1', unrest_at_trigger: 75, summary: 'Đình công' }, START, { fetchFn: mockFetch });
    expect(u1.source).toBe('LLM');
    const a1 = await narrateAutonomyDebrief(db, 'station-09', 'deb-1', 'Mai An', { initial_problem: 'ENCOUNTER', action_taken: 'RETREAT', reason_for_choice: 'HP thấp' }, START, { fetchFn: mockFetch });
    expect(a1.source).toBe('LLM');
    const v1 = await narrateBlindVaultFlavor(db, 'station-09', 'vault-1', { id: 'v1', pages: ['Cánh cửa sắt rỉ sét'] }, START, { fetchFn: mockFetch });
    expect(v1.source).toBe('LLM');
  });

  it('filters routine expedition/encounter spam from Captain Chronicle and outputs 100% Vietnamese without duplicated consequences', async () => {
    const db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });
    await app.inject({ method: 'GET', url: '/api/state' });

    const ledger = new EventLedger(db);
    // Insert noisy routine expedition events that MUST NOT appear in Chronicle
    ledger.append({
      worldId: 'station-09',
      eventType: 'EXPEDITION_DISPATCHED',
      actorType: 'COMMANDER',
      occurredAtUtcMs: START + 1000,
      seed: 's1',
      summaryShort: 'Dispatched to old_tenement',
      facts: { zoneId: 'old_tenement' },
      outcome: {},
    });
    ledger.append({
      worldId: 'station-09',
      eventType: 'ENCOUNTER_RESOLVED',
      actorType: 'COMMANDER',
      occurredAtUtcMs: START + 2000,
      seed: 's2',
      summaryShort: 'RETREAT vs mutant_flora at old_tenement',
      facts: { zoneId: 'old_tenement', action: 'RETREAT', threat: 'mutant_flora' },
      outcome: {},
    });

    // Trigger a real turning point (MURDER case)
    generateCrimeCase(db, 'station-09', START + 3000, { force: true, crimeType: 'MURDER' });

    const chron = getCaptainChronicle(db, 'station-09', START + 4000);
    const serialized = JSON.stringify(chron.entries);
    expect(serialized).not.toContain('old_tenement');
    expect(serialized).not.toContain('RETREAT vs');
    expect(serialized).not.toContain('Dispatched to');
    expect(chron.entries.some((e) => e.event_type === 'CRIME_CASE_OPENED')).toBe(true);
    for (const e of chron.entries) {
      for (const c of e.consequences) {
        expect(c).not.toBe(e.incident);
      }
    }
  });

  it('supports Admin QA social endpoints: 5-category conflict, +25% unrest delta, and resident trust/loyalty override', async () => {
    const db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false });
    await app.inject({ method: 'GET', url: '/api/state' });

    const confRes = await app.inject({
      method: 'POST',
      url: '/api/admin/spawn-conflict',
      payload: { category: 'POWER' },
    });
    expect(confRes.statusCode).toBe(200);
    expect(confRes.json().category).toBe('POWER');

    const deltaRes = await app.inject({
      method: 'POST',
      url: '/api/admin/set-unrest',
      payload: { delta: 25 },
    });
    expect(deltaRes.statusCode).toBe(200);
    expect(deltaRes.json().unrest).toBe(25);

    const trustRes = await app.inject({
      method: 'POST',
      url: '/api/admin/resident-trust',
      payload: { trust: 25, loyalty: 25 },
    });
    expect(trustRes.statusCode).toBe(200);
    expect(trustRes.json().updated).toBeGreaterThanOrEqual(4);
  });
});
