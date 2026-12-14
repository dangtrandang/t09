import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { GameDatabase } from '../src/db/connection.js';
import { bootstrapWorld, buildServer } from '../src/api/app.js';
import { generateCrimeCase, inspectCaseEvidence, submitCaseVerdict } from '../src/engine/investigation.js';
import {
  addCharacterMemory,
  compactAndPruneDialogueSessions,
  getCharacterMemories,
  MAX_CORE_MEMORIES,
  MAX_MEMORY_TEXT_LEN,
  MAX_RECENT_MEMORIES,
  MAX_TOTAL_MEMORIES,
} from '../src/engine/memory.js';
import {
  closeDialogueSession,
  MAX_PROMPT_CHARS,
  openOrGetDialogueSession,
  sendDialogueMessage,
} from '../src/services/dialogueEngine.js';
import {
  clampSocialOptionEffects,
  generateSocialDirectorEvent,
  resolveSocialDirectorEvent,
  SOCIAL_BUDGET_LIMITS,
} from '../src/services/socialDirector.js';
import { saveIngestSettings, readIngestSettings } from '../src/services/ingestSettings.js';

const BASE_TIME = Date.UTC(2026, 6, 1, 8, 0, 0);
const DAY_MS = 86_400_000;

function createMockFetch(jsonPayload: unknown) {
  return async () =>
    ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify(jsonPayload) } }],
      }),
      text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify(jsonPayload) } }] }),
    }) as any;
}

describe('M17: Spoiler-Free Investigation, 3-Tier Bounded Memory, Live Dialogue & AI Social Director', () => {
  it('1. Randomizes culprit slot across suspects, uses indirect clues (no culprit name), and removes UI spoiler labels', () => {
    const db = new GameDatabase(':memory:');
    const worldId = bootstrapWorld(db, BASE_TIME);

    const culpritSlots = new Set<number>();
    const culpritIds = new Set<string>();
    for (let i = 0; i < 8; i++) {
      const t = BASE_TIME + (i + 1) * 4 * DAY_MS + i * 7000;
      const clientCase = generateCrimeCase(db, worldId, t, { force: true });
      expect(clientCase).toBeTruthy();

      const raw = db.db.prepare('SELECT case_facts_json FROM crime_cases WHERE id=?').get(clientCase!.id) as any;
      const facts = JSON.parse(raw.case_facts_json);
      const idx = clientCase!.suspects.findIndex((s: any) => s.resident_id === facts.culprit_id);
      expect(idx).toBeGreaterThanOrEqual(0);
      culpritSlots.add(idx);
      culpritIds.add(facts.culprit_id);

      // Indirect evidence MUST NOT directly name the culprit
      for (const ev of facts.evidence) {
        expect(String(ev.detail)).not.toContain(facts.culprit_name);
      }

      // Close case so next iteration can spawn a new one
      submitCaseVerdict(db, worldId, clientCase!.id, null, 'DISMISS_CASE', t + 1000);
    }

    expect(culpritSlots.size).toBeGreaterThanOrEqual(2);
    expect(culpritIds.size).toBeGreaterThanOrEqual(2);

    // UI InvestigationPanel must not contain spoiler labels "Ngoại phạm" or "Gần hiện trường"
    const panelSrc = fs.readFileSync(path.resolve('web/src/components/InvestigationPanel.tsx'), 'utf8');
    expect(panelSrc).not.toContain('Gần hiện trường');
    expect(panelSrc).not.toContain("'Ngoại phạm'");
    db.close();
  });

  it('2. Enforces Tier-2 hard memory cap: max 10 entries (4 core preserved + 6 recent FIFO, each <= 160 chars)', () => {
    const db = new GameDatabase(':memory:');
    const worldId = bootstrapWorld(db, BASE_TIME);
    const resident = db.db.prepare('SELECT id FROM residents WHERE world_id=? LIMIT 1').get(worldId) as any;

    // Add 4 core memories
    for (let i = 1; i <= 4; i++) {
      addCharacterMemory(db, worldId, 'RESIDENT', resident.id, {
        text: `Ký ức khắc cốt #${i}: ${'A'.repeat(200)}`,
        core: true,
        nowUtcMs: BASE_TIME + i * 1000,
      });
    }

    // Add 10 recent (non-core) memories -> should keep ONLY latest 6 recent and preserve all 4 core!
    for (let i = 1; i <= 10; i++) {
      addCharacterMemory(db, worldId, 'RESIDENT', resident.id, {
        text: `Ký ức gần đây #${i}`,
        core: false,
        nowUtcMs: BASE_TIME + (10 + i) * 1000,
      });
    }

    const mems = getCharacterMemories(db, worldId, 'RESIDENT', resident.id);
    expect(mems.length).toBe(MAX_TOTAL_MEMORIES);

    const cores = mems.filter((m) => m.core);
    const recents = mems.filter((m) => !m.core);
    expect(cores.length).toBe(MAX_CORE_MEMORIES);
    expect(recents.length).toBe(MAX_RECENT_MEMORIES);
    expect(cores.every((c) => c.text.length <= MAX_MEMORY_TEXT_LEN)).toBe(true);
    // Oldest recent (#1..#4) dropped, latest (#5..#10) retained
    expect(recents.map((r) => r.text)).toEqual([
      'Ký ức gần đây #5',
      'Ký ức gần đây #6',
      'Ký ức gần đây #7',
      'Ký ức gần đây #8',
      'Ký ức gần đây #9',
      'Ký ức gần đây #10',
    ]);
    db.close();
  });

  it('3. Enforces Tier-1 8-turn limit, compresses into 1 memory <= 160 chars, and prunes old raw logs', async () => {
    const db = new GameDatabase(':memory:');
    const worldId = bootstrapWorld(db, BASE_TIME);
    const resident = db.db.prepare('SELECT id, name FROM residents WHERE world_id=? LIMIT 1').get(worldId) as any;

    const session = openOrGetDialogueSession(
      db,
      worldId,
      { sessionType: 'RESIDENT_CHAT', targetId: resident.id, maxTurns: 8 },
      BASE_TIME,
    );
    expect(session.max_turns).toBe(8);

    let lastRes: any;
    for (let i = 1; i <= 8; i++) {
      lastRes = await sendDialogueMessage(
        db,
        worldId,
        session.id,
        `Hỏi thăm lượt ${i}: sức khỏe và công việc ổn chứ?`,
        BASE_TIME + i * 60_000,
      );
      expect(lastRes.prompt_chars).toBeLessThanOrEqual(MAX_PROMPT_CHARS);
    }

    // Auto-closed at turn 8 and compressed into 1 memory line <= 160 chars
    expect(lastRes.auto_closed).toBe(true);
    expect(lastRes.session.status).toBe('CLOSED');
    expect(lastRes.session.summary_memory).toBeTruthy();
    expect(lastRes.session.summary_memory.length).toBeLessThanOrEqual(MAX_MEMORY_TEXT_LEN);

    // Sending a 9th turn must fail
    await expect(
      sendDialogueMessage(db, worldId, session.id, 'Lượt 9 vượt trần', BASE_TIME + 9 * 60_000),
    ).rejects.toThrow();

    // Create 3 more sessions and close them -> older closed sessions beyond 2 get raw messages pruned!
    const createdIds = [session.id];
    for (let k = 1; k <= 3; k++) {
      const s = openOrGetDialogueSession(
        db,
        worldId,
        { sessionType: 'RESIDENT_CHAT', targetId: resident.id },
        BASE_TIME + k * 3_600_000,
      );
      await sendDialogueMessage(db, worldId, s.id, `Phiên thêm ${k}`, BASE_TIME + k * 3_600_000 + 1000);
      await closeDialogueSession(db, worldId, s.id, BASE_TIME + k * 3_600_000 + 2000);
      createdIds.push(s.id);
    }

    const firstRawCount = Number(
      (db.db.prepare('SELECT COUNT(*) AS n FROM dialogue_messages WHERE session_id=?').get(createdIds[0]) as any).n,
    );
    expect(firstRawCount).toBe(0);

    // Advance 8 days -> even remaining closed sessions get pruned by 7-day retention
    const pruneStats = compactAndPruneDialogueSessions(db, worldId, BASE_TIME + 9 * DAY_MS);
    expect(pruneStats.prunedSessions).toBeGreaterThanOrEqual(1);
    const allRawAfter8Days = Number(
      (db.db.prepare('SELECT COUNT(*) AS n FROM dialogue_messages WHERE world_id=?').get(worldId) as any).n,
    );
    expect(allRawAfter8Days).toBe(0);
    db.close();
  });

  it('4. Anti-exploit: resident chat stat effect applies at most once per survival day and is clamped to [-6, +6]', async () => {
    const db = new GameDatabase(':memory:');
    const worldId = bootstrapWorld(db, BASE_TIME);
    const resident = db.db.prepare('SELECT id, trust FROM residents WHERE world_id=? LIMIT 1').get(worldId) as any;
    const startTrust = Number(resident.trust);

    // Enable LLM with mock returning outrageous sentiment_delta (+99 -> Zod rejects or clamped; test valid +6)
    const cur = readIngestSettings(db, worldId);
    saveIngestSettings(
      db,
      { ...cur, llm_enabled: true, llm_provider: 'openai', llm_api_key: 'sk-test-mock', llm_model: 'gpt-4o-mini' },
      BASE_TIME,
    );

    const mockFetch = createMockFetch({ reply: 'Cảm ơn Trạm trưởng đã lắng nghe.', sentiment_delta: 6, persuasion_delta: 5 });

    const s1 = openOrGetDialogueSession(db, worldId, { sessionType: 'RESIDENT_CHAT', targetId: resident.id }, BASE_TIME);
    const r1 = await sendDialogueMessage(db, worldId, s1.id, 'Bạn thấy trong hầm dạo này thế nào?', BASE_TIME + 1000, {
      fetchFn: mockFetch,
    });
    expect(r1.source).toBe('LLM');
    expect(r1.stat_effect_applied).toBe(true);
    expect(r1.stat_delta).toBe(6);

    const trustAfter1 = Number((db.db.prepare('SELECT trust FROM residents WHERE id=?').get(resident.id) as any).trust);
    expect(trustAfter1).toBe(Math.min(100, startTrust + 6));

    // Close and open a SECOND session on the SAME survival day -> NO additional stat gain!
    await closeDialogueSession(db, worldId, s1.id, BASE_TIME + 2000, {
      fetchFn: createMockFetch({ memory: 'Ngày 1: Trò chuyện ấm áp với Trạm trưởng.' }),
    });
    const s2 = openOrGetDialogueSession(db, worldId, { sessionType: 'RESIDENT_CHAT', targetId: resident.id }, BASE_TIME + 3000);
    const r2 = await sendDialogueMessage(db, worldId, s2.id, 'Tôi muốn cày thêm điểm tin cậy!', BASE_TIME + 4000, {
      fetchFn: mockFetch,
    });
    expect(r2.stat_effect_applied).toBe(false);
    expect(r2.stat_delta).toBe(0);

    const trustAfter2 = Number((db.db.prepare('SELECT trust FROM residents WHERE id=?').get(resident.id) as any).trust);
    expect(trustAfter2).toBe(trustAfter1);
    db.close();
  });

  it('5. Supports direct case interrogation confronting culprit with inspected evidence (offline & API)', async () => {
    const db = new GameDatabase(':memory:');
    const worldId = bootstrapWorld(db, BASE_TIME);
    const app = buildServer({ db, worldId, clock: () => BASE_TIME + 2 * DAY_MS });

    const c = generateCrimeCase(db, worldId, BASE_TIME + 2 * DAY_MS, { force: true })!;
    inspectCaseEvidence(db, worldId, c.id, c.evidence[0]!.id, BASE_TIME + 2 * DAY_MS + 1000);
    const raw = db.db.prepare('SELECT case_facts_json FROM crime_cases WHERE id=?').get(c.id) as any;
    const facts = JSON.parse(raw.case_facts_json);

    const openRes = await app.inject({
      method: 'POST',
      url: '/api/actions/dialogue/open',
      payload: { sessionType: 'CASE_INTERROGATION', targetId: facts.culprit_id, contextRefId: c.id },
    });
    expect(openRes.statusCode).toBe(200);
    const opened = openRes.json();
    expect(opened.suggested_prompts.length).toBeGreaterThanOrEqual(2);

    const msgRes = await app.inject({
      method: 'POST',
      url: `/api/actions/dialogue/${opened.id}/message`,
      payload: { message: 'Vật chứng và sổ trực cho thấy có mâu thuẫn với lời khai của bạn!' },
    });
    expect(msgRes.statusCode).toBe(200);
    const replied = msgRes.json();
    expect(replied.reply).toContain('đồ nghề');

    // Also verify sentencing EXECUTE on a long-title MURDER case never throws "summary_short exceeds 140 characters"
    submitCaseVerdict(db, worldId, c.id, null, 'DISMISS_CASE', BASE_TIME + 2 * DAY_MS + 2000);
    const murderCase = generateCrimeCase(db, worldId, BASE_TIME + 6 * DAY_MS, { force: true, crimeType: 'MURDER' })!;
    const rawMurder = db.db.prepare('SELECT case_facts_json FROM crime_cases WHERE id=?').get(murderCase.id) as any;
    const murderFacts = JSON.parse(rawMurder.case_facts_json);
    const execRes = await app.inject({
      method: 'POST',
      url: `/api/actions/cases/${murderCase.id}/verdict`,
      payload: { accusedResidentId: murderFacts.culprit_id, sentence: 'EXECUTE' },
    });
    expect(execRes.statusCode).toBe(200);
    expect(execRes.json().status).toBe('CLOSED_CORRECT');

    // Verify NPC_NEGOTIATION uses external_npcs.trust_score cleanly without SQL column errors
    const npcRow = db.db.prepare('SELECT npc_id FROM external_npcs WHERE world_id=? LIMIT 1').get(worldId) as any;
    const npcOpen = await app.inject({
      method: 'POST',
      url: '/api/actions/dialogue/open',
      payload: { sessionType: 'NPC_NEGOTIATION', targetId: npcRow.npc_id, contextRefId: npcRow.npc_id },
    });
    expect(npcOpen.statusCode).toBe(200);
    const npcMsg = await app.inject({
      method: 'POST',
      url: `/api/actions/dialogue/${npcOpen.json().id}/message`,
      payload: { message: 'Trạm 09 luôn giữ lời và hợp tác sòng phẳng để đổi vật tư lâu dài.' },
    });
    expect(npcMsg.statusCode).toBe(200);
    expect(npcMsg.json().reply).toBeTruthy();

    await app.close();
    db.close();
  });

  it('6. AI Social Director clamps LLM effects strictly to SMALL / MEDIUM / LARGE budgets and stays silent when LLM is off', async () => {
    // Direct clamp verification
    const clampedSmall = clampSocialOptionEffects('SMALL', { water: 999, food: -999, trust: 50, unrest: -50 });
    expect(clampedSmall).toEqual({
      water: SOCIAL_BUDGET_LIMITS.SMALL.resource,
      food: -SOCIAL_BUDGET_LIMITS.SMALL.resource,
      trust: SOCIAL_BUDGET_LIMITS.SMALL.trust,
      unrest: -SOCIAL_BUDGET_LIMITS.SMALL.unrest,
    });
    const clampedLarge = clampSocialOptionEffects('LARGE', { power: -500, defense: 500, trust: -500, unrest: 500 });
    expect(clampedLarge).toEqual({
      power: -SOCIAL_BUDGET_LIMITS.LARGE.resource,
      defense: SOCIAL_BUDGET_LIMITS.LARGE.resource,
      trust: -SOCIAL_BUDGET_LIMITS.LARGE.trust,
      unrest: SOCIAL_BUDGET_LIMITS.LARGE.unrest,
    });

    const db = new GameDatabase(':memory:');
    const worldId = bootstrapWorld(db, BASE_TIME);

    // When LLM is disabled and force=false -> returns null (normal YAML pools untouched)
    const noEvent = await generateSocialDirectorEvent(db, worldId, BASE_TIME);
    expect(noEvent).toBeNull();

    // Enable LLM with mock returning extreme effects -> Engine strictly clamps to budget_tier
    const cur = readIngestSettings(db, worldId);
    saveIngestSettings(
      db,
      { ...cur, llm_enabled: true, llm_provider: 'openai', llm_api_key: 'sk-test-mock', llm_model: 'gpt-4o-mini' },
      BASE_TIME,
    );

    const mockSocialFetch = createMockFetch({
      title: 'Đêm nhạc guitar cũ dưới hầm lọc nước',
      description: 'Một cư dân tìm thấy cây đàn cũ giữa kho đồ phế liệu và muốn tổ chức buổi sinh hoạt nhỏ để xua tan căng thẳng boong-ke.',
      featured_names: ['Minh Khôi'],
      options: [
        {
          id: 'opt-allow',
          label: 'Ủng hộ và chia thêm ít nước trà',
          summary: 'Tốn ít nước nhưng nâng cao tinh thần cộng đồng.',
          budget_tier: 'MEDIUM',
          leadership_tag: 'HUMANE',
          effects: { water: -999, trust: 999, unrest: -999 },
        },
        {
          id: 'opt-strict',
          label: 'Từ chối để tiết kiệm điện chiếu sáng',
          summary: 'Giữ kỷ luật yên tĩnh và tiết kiệm tài nguyên.',
          budget_tier: 'SMALL',
          leadership_tag: 'PRAGMATIC',
          effects: { power: 500, trust: -500, unrest: 500 },
        },
      ],
    });

    const ev = await generateSocialDirectorEvent(db, worldId, BASE_TIME + DAY_MS, { fetchFn: mockSocialFetch });
    expect(ev).toBeTruthy();
    expect(ev!.source).toBe('LLM');
    expect(ev!.options[0]!.effects).toEqual({ water: -6, trust: 7, unrest: -7 });
    expect(ev!.options[1]!.effects).toEqual({ power: 3, trust: -4, unrest: 4 });

    const resolved = resolveSocialDirectorEvent(db, worldId, ev!.id, 'opt-allow', BASE_TIME + DAY_MS + 1000);
    expect(resolved.status).toBe('RESOLVED');
    expect(resolved.appliedEffects).toEqual({ water: -6, trust: 7, unrest: -7 });
    db.close();
  });
});
