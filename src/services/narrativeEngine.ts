import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { z, type ZodType } from 'zod';
import type { GameDatabase } from '../db/connection.js';
import { callLlmJsonDetailed, type FetchLike, type LlmConfig } from './llmClient.js';
import { llmConfigFromSettings, readIngestSettings } from './ingestSettings.js';
import { getCommanderIdentity, getCommanderPerceptions } from '../engine/perception.js';
import { buildWitnessStatement, type WitnessKnowledgeRecord, type WitnessStatement } from './witnessDialogue.js';
import { ingestRealWeather } from './weatherIngest.js';

const worldLoreBase = YAML.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'config/world_lore_base.yaml'), 'utf8'),
) as {
  setting: { title: string; tone: string; catastrophe: string; location: string; bunker_network: string[] };
  factions_and_phenomena: Array<{ id: string; name: string; summary: string }>;
  open_mysteries: string[];
  guardrails: string[];
};

export function getWorldLoreBase() {
  return worldLoreBase;
}

export function makeNarrationCacheKey(scope: string, ...parts: Array<string | number | null | undefined>): string {
  const raw = `${scope}:${parts.map((p) => String(p ?? '')).join('|')}`;
  const hash = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 24);
  return `${scope}:${hash}`;
}

export function getCachedNarration<T>(db: GameDatabase, worldId: string, cacheKey: string): T | null {
  const row = db.db
    .prepare('SELECT payload_json FROM narration_cache WHERE cache_key=? AND world_id=?')
    .get(cacheKey, worldId) as { payload_json: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.payload_json) as T;
  } catch {
    return null;
  }
}

export function saveCachedNarration(
  db: GameDatabase,
  worldId: string,
  cacheKey: string,
  scope: string,
  payload: unknown,
  nowUtcMs: number,
): void {
  db.db
    .prepare(
      `INSERT INTO narration_cache(cache_key, world_id, scope, payload_json, created_at_utc_ms)
       VALUES(?,?,?,?,?)
       ON CONFLICT(cache_key) DO UPDATE SET payload_json=excluded.payload_json, created_at_utc_ms=excluded.created_at_utc_ms`,
    )
    .run(cacheKey, worldId, scope, JSON.stringify(payload), nowUtcMs);
}

export function buildWorldLoreContextBlock(db: GameDatabase, worldId: string, simNowUtcMs: number): string {
  const identity = getCommanderIdentity(db, worldId, simNowUtcMs);
  const perceptions = getCommanderPerceptions(db, worldId, simNowUtcMs);
  const res = db.db.prepare('SELECT water, food, power, defense FROM base_resources WHERE world_id=?').get(worldId) as any;

  const loreLines = [
    `[WORLD LORE BASE — ${worldLoreBase.setting.title}]`,
    `Bối cảnh: ${worldLoreBase.setting.catastrophe} Địa điểm: ${worldLoreBase.setting.location}`,
    `Văn phong: ${worldLoreBase.setting.tone}`,
    `Các phe & hiện tượng: ${worldLoreBase.factions_and_phenomena.map((f) => `${f.name} (${f.summary})`).join(' | ')}`,
    `Bí ẩn mở ngoài kia: ${worldLoreBase.open_mysteries.join(' ; ')}`,
    `[TRẠNG THÁI HIỆN TẠI — NGÀY ${identity.survival_day}]`,
    `Trạm trưởng: ${identity.commander_name} (Triều đại #${identity.dynasty_number}) · Bất mãn: ${identity.unrest}% · Kho: Nước ${res?.water ?? 0}, Lương ${res?.food ?? 0}, Điện ${res?.power ?? 0}, Thủ ${res?.defense ?? 0}.`,
    `[NHẬN THỨC VỀ TRẠM TRƯỞNG (3 GÓC NHÌN)]`,
    ...perceptions.map(
      (p) =>
        `- ${p.group_name}: "${p.archetype_label}" (Tin cậy ${p.trust}, Sợ hãi ${p.fear}, Công bằng ${p.fairness}, Thực dụng ${p.pragmatism})${
          p.memories.length ? ` · Ký ức gần: ${p.memories[p.memories.length - 1]}` : ''
        }`,
    ),
    `[RÀNG BUỘC BẮT BUỘC]`,
    ...worldLoreBase.guardrails,
  ];
  return loreLines.join('\n');
}

export async function generateOrFallbackNarration<T>(params: {
  db: GameDatabase;
  worldId: string;
  scope: string;
  cacheKey: string;
  systemPromptExtra: string;
  userPrompt: string;
  schema: ZodType<T>;
  fallback: T;
  nowUtcMs: number;
  fetchFn?: FetchLike;
  llmConfig?: Partial<LlmConfig>;
}): Promise<{ data: T; source: 'CACHE' | 'LLM' | 'FALLBACK' }> {
  const cached = getCachedNarration<T>(params.db, params.worldId, params.cacheKey);
  if (cached) return { data: cached, source: 'CACHE' };

  const settings = readIngestSettings(params.db, params.worldId);
  if (!settings.llm_enabled) {
    return { data: params.fallback, source: 'FALLBACK' };
  }

  const loreContext = buildWorldLoreContextBlock(params.db, params.worldId, params.nowUtcMs);
  const fullSystemPrompt = `${settings.llm_system_prompt}\n\n${loreContext}\n\n${params.systemPromptExtra}`;
  const res = await callLlmJsonDetailed(fullSystemPrompt, params.userPrompt, params.schema, {
    config: params.llmConfig ?? llmConfigFromSettings(settings),
    fetchFn: params.fetchFn,
  });

  if (res.data) {
    saveCachedNarration(params.db, params.worldId, params.cacheKey, params.scope, res.data, params.nowUtcMs);
    return { data: res.data, source: 'LLM' };
  }
  return { data: params.fallback, source: 'FALLBACK' };
}

const WitnessLlmSchema = z.object({
  statement_text: z.string().trim().min(10).max(360),
});

export async function narrateWitnessStatement(
  db: GameDatabase,
  worldId: string,
  caseId: string,
  knowledge: WitnessKnowledgeRecord,
  residentPersonality: string,
  nowUtcMs: number,
  opts?: { fetchFn?: FetchLike; llmConfig?: Partial<LlmConfig> },
): Promise<{ statement: WitnessStatement; source: 'CACHE' | 'LLM' | 'FALLBACK' }> {
  const base = buildWitnessStatement(knowledge, nowUtcMs);
  const cacheKey = makeNarrationCacheKey('witness', caseId, knowledge.resident_id);

  const factsSummary = knowledge.is_deceptive
    ? `NHÂN VẬT ĐANG NÓI DỐI (HUNG THỦ). CHỈ được trình bày lời khai ngoại phạm sau, TUYỆT ĐỐI KHÔNG tự nhận tội: "${knowledge.alibi_claim}".`
    : !knowledge.was_present
      ? `NHÂN VẬT KHÔNG CÓ MẶT TẠI HIỆN TRƯỜNG. CHỈ được nói theo ngoại phạm "${knowledge.alibi_claim}" và khẳng định không tận mắt chứng kiến, TUYỆT ĐỐI KHÔNG bịa chi tiết hiện trường.`
      : `NHÂN VẬT CÓ MẶT VÀ TRUNG THỰC. PHẢI giữ nguyên manh mối sự thật sau: ${knowledge.knows_facts.join(' ; ')}. Ngoại phạm cá nhân: "${knowledge.alibi_claim}".`;

  const result = await generateOrFallbackNarration({
    db,
    worldId,
    scope: 'witness',
    cacheKey,
    systemPromptExtra:
      '[KHÓA SCHEMA BẮT BUỘC — FACTS-FIRST]: Trả về đúng JSON {"statement_text":"<=340 ký tự"}. Nhập vai lời khai tự nhiên tiếng Việt, phản ánh tính cách nhân vật và thái độ với Trạm trưởng nhưng KHÔNG ĐƯỢC sai lệch manh mối sự thật.',
    userPrompt: `Nhân chứng: ${knowledge.resident_name} (${knowledge.role}, tính cách: ${residentPersonality}).\nSự thật giới hạn:\n${factsSummary}`,
    schema: WitnessLlmSchema,
    fallback: { statement_text: base.statement_text },
    nowUtcMs,
    fetchFn: opts?.fetchFn,
    llmConfig: opts?.llmConfig,
  });

  return {
    statement: {
      ...base,
      statement_text: result.data.statement_text,
    },
    source: result.source,
  };
}

const NarrativeTextSchema = z.object({
  narrative: z.string().trim().min(10).max(420),
});

export async function narrateConflictBrief(
  db: GameDatabase,
  worldId: string,
  conflict: { id: string; category: string; title: string; description: string; cause_summary: string },
  nowUtcMs: number,
  opts?: { fetchFn?: FetchLike; llmConfig?: Partial<LlmConfig> },
) {
  return generateOrFallbackNarration({
    db,
    worldId,
    scope: 'conflict',
    cacheKey: makeNarrationCacheKey('conflict', conflict.id),
    systemPromptExtra:
      '[KHÓA SCHEMA]: Trả về JSON {"narrative":"<=380 ký tự"}. Viết lời tường thuật xung đột nội bộ chân thực theo bối cảnh Trạm 09 và nhận thức cư dân về Trạm trưởng.',
    userPrompt: `Xung đột (${conflict.category}): ${conflict.title}\nMô tả gốc: ${conflict.description}\nNguyên nhân: ${conflict.cause_summary}`,
    schema: NarrativeTextSchema,
    fallback: { narrative: conflict.description },
    nowUtcMs,
    fetchFn: opts?.fetchFn,
    llmConfig: opts?.llmConfig,
  });
}

export async function narrateUltimatumVoice(
  db: GameDatabase,
  worldId: string,
  ultimatum: { id: string; unrest_at_trigger: number; summary: string },
  nowUtcMs: number,
  opts?: { fetchFn?: FetchLike; llmConfig?: Partial<LlmConfig> },
) {
  return generateOrFallbackNarration({
    db,
    worldId,
    scope: 'ultimatum',
    cacheKey: makeNarrationCacheKey('ultimatum', ultimatum.id),
    systemPromptExtra:
      '[KHÓA SCHEMA]: Trả về JSON {"narrative":"<=380 ký tự"}. Viết lời tối hậu thư 24 giờ đầy căng thẳng của đại diện phe bất mãn gửi Trạm trưởng.',
    userPrompt: `Bất mãn hiện tại: ${ultimatum.unrest_at_trigger}%. Nguyên nhân gốc: ${ultimatum.summary}`,
    schema: NarrativeTextSchema,
    fallback: { narrative: ultimatum.summary },
    nowUtcMs,
    fetchFn: opts?.fetchFn,
    llmConfig: opts?.llmConfig,
  });
}

export async function narrateAutonomyDebrief(
  db: GameDatabase,
  worldId: string,
  debriefId: string,
  scavName: string,
  report: { initial_problem: string; action_taken: string; reason_for_choice: string },
  nowUtcMs: number,
  opts?: { fetchFn?: FetchLike; llmConfig?: Partial<LlmConfig> },
) {
  return generateOrFallbackNarration({
    db,
    worldId,
    scope: 'autonomy',
    cacheKey: makeNarrationCacheKey('autonomy', debriefId),
    systemPromptExtra:
      '[KHÓA SCHEMA]: Trả về JSON {"narrative":"<=320 ký tự"}. Viết lời tường trình bộ đàm ngắn gọn của Scavenger giải thích quyết định tự chủ ngoài hiện trường.',
    userPrompt: `Scavenger: ${scavName}. Tình huống: ${report.initial_problem}. Hành động đã tự chọn: ${report.action_taken}. Lý do kỹ thuật: ${report.reason_for_choice}.`,
    schema: NarrativeTextSchema,
    fallback: { narrative: `${scavName} tự xử lý (${report.action_taken}) do quá hạn chờ lệnh: ${report.reason_for_choice}.` },
    nowUtcMs,
    fetchFn: opts?.fetchFn,
    llmConfig: opts?.llmConfig,
  });
}

export async function narrateBlindVaultFlavor(
  db: GameDatabase,
  worldId: string,
  entryId: string,
  payload: { id?: string; pages?: string[] },
  nowUtcMs: number,
  opts?: { fetchFn?: FetchLike; llmConfig?: Partial<LlmConfig> },
) {
  const baseText = (payload.pages ?? []).join(' ');
  return generateOrFallbackNarration({
    db,
    worldId,
    scope: 'blind_vault',
    cacheKey: makeNarrationCacheKey('blind_vault', entryId),
    systemPromptExtra:
      '[KHÓA SCHEMA]: Trả về JSON {"narrative":"<=380 ký tự"}. Viết lại đoạn mô tả Kho Bí Mật giàu không khí hậu tận thế Thành phố Cảng (không đổi lựa chọn hay bịa phần thưởng).',
    userPrompt: `Nội dung kho bí mật gốc:\n${baseText}`,
    schema: NarrativeTextSchema,
    fallback: { narrative: baseText },
    nowUtcMs,
    fetchFn: opts?.fetchFn,
    llmConfig: opts?.llmConfig,
  });
}

const inFlightWeatherIngests = new Set<string>();

/**
 * Async Side-Channel: When rss_enabled is on, refreshes real Open-Meteo / RSS weather
 * (and LLM bulletin if llm_enabled) at most once per simulated day, strictly outside DB transactions.
 */
export function scheduleMorningWeatherIngest(db: GameDatabase, worldId: string, nowUtcMs: number): boolean {
  const settings = readIngestSettings(db, worldId);
  if (!settings.rss_enabled) return false;
  const dayKey = new Date(nowUtcMs + 3_600_000).toISOString().slice(0, 10);
  const row = db.db.prepare('SELECT last_weather_ingest_day_key FROM worlds WHERE id=?').get(worldId) as any;
  if (row?.last_weather_ingest_day_key === dayKey) return false;

  const lockKey = `${worldId}:${dayKey}`;
  if (inFlightWeatherIngests.has(lockKey)) return false;
  inFlightWeatherIngests.add(lockKey);

  // Mark day key first to prevent duplicate concurrent fetches
  try {
    db.db.prepare('UPDATE worlds SET last_weather_ingest_day_key=? WHERE id=?').run(dayKey, worldId);
  } catch {
    inFlightWeatherIngests.delete(lockKey);
    return false;
  }

  void ingestRealWeather(db, worldId, nowUtcMs, { force: false })
    .catch(() => {
      // Fallback already handled inside ingestRealWeather / getDeterministicWeather
    })
    .finally(() => {
      inFlightWeatherIngests.delete(lockKey);
    });
  return true;
}
