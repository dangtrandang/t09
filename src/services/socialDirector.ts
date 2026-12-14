import { z } from 'zod';
import type { GameDatabase } from '../db/connection.js';
import type { LeadershipTag } from '../config/schemas.js';
import { callLlmJsonDetailed, type FetchLike, type LlmConfig } from './llmClient.js';
import { llmConfigFromSettings, readIngestSettings } from './ingestSettings.js';
import { getWorldLoreBase } from './narrativeEngine.js';
import { getCaptainChronicle } from '../engine/chronicle.js';
import { getCommanderIdentity, getCommanderPerceptions } from '../engine/perception.js';
import { adjustUnrest } from '../engine/unrest.js';
import { EventLedger } from '../engine/ledger.js';
import { getResourceSnapshot, makeResourceDelta, recordSupplyLedger } from '../engine/supplyLedger.js';

export type SocialBudgetTier = 'SMALL' | 'MEDIUM' | 'LARGE';

export interface SocialEventEffects {
  water?: number;
  food?: number;
  power?: number;
  defense?: number;
  trust?: number;
  unrest?: number;
}

export interface SocialDirectorOption {
  id: string;
  label: string;
  summary: string;
  budget_tier: SocialBudgetTier;
  effects: SocialEventEffects;
  leadership_tag: LeadershipTag;
}

export interface SocialDirectorEventView {
  id: string;
  day_key: string;
  source: 'LLM' | 'FALLBACK';
  title: string;
  description: string;
  featured_names: string[];
  options: SocialDirectorOption[];
  status: 'PENDING' | 'RESOLVED' | 'EXPIRED';
  chosen_option_id: string | null;
  outcome_summary: string | null;
  created_at_utc_ms: number;
  expires_at_utc_ms: number;
  resolved_at_utc_ms: number | null;
}

export const SOCIAL_BUDGET_LIMITS: Record<
  SocialBudgetTier,
  { resource: number; trust: number; unrest: number }
> = {
  SMALL: { resource: 3, trust: 4, unrest: 4 },
  MEDIUM: { resource: 6, trust: 7, unrest: 7 },
  LARGE: { resource: 10, trust: 10, unrest: 10 },
};

const LEADERSHIP_ENUM = z.enum(['HUMANE', 'PRAGMATIC', 'RUTHLESS', 'CAUTIOUS', 'AGGRESSIVE', 'DELEGATED']);
const BUDGET_ENUM = z.enum(['SMALL', 'MEDIUM', 'LARGE']);

const SocialDirectorLlmSchema = z.object({
  title: z.string().trim().min(6).max(96),
  description: z.string().trim().min(20).max(420),
  featured_names: z.array(z.string().trim().min(1).max(48)).max(4).optional().default([]),
  options: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(32).optional(),
        label: z.string().trim().min(4).max(72),
        summary: z.string().trim().min(8).max(180),
        budget_tier: BUDGET_ENUM.default('SMALL'),
        leadership_tag: LEADERSHIP_ENUM.default('PRAGMATIC'),
        effects: z
          .object({
            water: z.number().optional(),
            food: z.number().optional(),
            power: z.number().optional(),
            defense: z.number().optional(),
            trust: z.number().optional(),
            unrest: z.number().optional(),
          })
          .optional()
          .default({}),
      }),
    )
    .min(2)
    .max(3),
});

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(n)));
}

function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Hard Engine Clamp: strictly bounds every numeric effect within its budget tier (SMALL / MEDIUM / LARGE).
 * Guarantees LLM output can NEVER break game economy or balance.
 */
export function clampSocialOptionEffects(
  tier: SocialBudgetTier,
  raw: Partial<SocialEventEffects> | undefined,
): SocialEventEffects {
  const lim = SOCIAL_BUDGET_LIMITS[tier] ?? SOCIAL_BUDGET_LIMITS.SMALL;
  const out: SocialEventEffects = {};
  if (typeof raw?.water === 'number' && Number.isFinite(raw.water) && Math.round(raw.water) !== 0) {
    out.water = clamp(raw.water, -lim.resource, lim.resource);
  }
  if (typeof raw?.food === 'number' && Number.isFinite(raw.food) && Math.round(raw.food) !== 0) {
    out.food = clamp(raw.food, -lim.resource, lim.resource);
  }
  if (typeof raw?.power === 'number' && Number.isFinite(raw.power) && Math.round(raw.power) !== 0) {
    out.power = clamp(raw.power, -lim.resource, lim.resource);
  }
  if (typeof raw?.defense === 'number' && Number.isFinite(raw.defense) && Math.round(raw.defense) !== 0) {
    out.defense = clamp(raw.defense, -lim.resource, lim.resource);
  }
  if (typeof raw?.trust === 'number' && Number.isFinite(raw.trust) && Math.round(raw.trust) !== 0) {
    out.trust = clamp(raw.trust, -lim.trust, lim.trust);
  }
  if (typeof raw?.unrest === 'number' && Number.isFinite(raw.unrest) && Math.round(raw.unrest) !== 0) {
    out.unrest = clamp(raw.unrest, -lim.unrest, lim.unrest);
  }
  return out;
}

function projectSocialRow(row: any): SocialDirectorEventView {
  return {
    id: row.id,
    day_key: row.day_key,
    source: row.source === 'LLM' ? 'LLM' : 'FALLBACK',
    title: row.title,
    description: row.description,
    featured_names: safeJson<string[]>(row.featured_names_json, []),
    options: safeJson<SocialDirectorOption[]>(row.options_json, []),
    status: row.status,
    chosen_option_id: row.chosen_option_id ?? null,
    outcome_summary: row.outcome_summary ?? null,
    created_at_utc_ms: Number(row.created_at_utc_ms),
    expires_at_utc_ms: Number(row.expires_at_utc_ms),
    resolved_at_utc_ms: row.resolved_at_utc_ms ? Number(row.resolved_at_utc_ms) : null,
  };
}

export function listPendingSocialDirectorEvents(db: GameDatabase, worldId: string): SocialDirectorEventView[] {
  const rows = db.db
    .prepare("SELECT * FROM social_director_events WHERE world_id=? AND status='PENDING' ORDER BY created_at_utc_ms DESC LIMIT 2")
    .all(worldId) as any[];
  return rows.map(projectSocialRow);
}

export function expireOldSocialDirectorEvents(db: GameDatabase, worldId: string, nowUtcMs: number): number {
  const res = db.db
    .prepare("UPDATE social_director_events SET status='EXPIRED', resolved_at_utc_ms=? WHERE world_id=? AND status='PENDING' AND expires_at_utc_ms <= ?")
    .run(nowUtcMs, worldId, nowUtcMs);
  return Number(res.changes ?? 0);
}

function buildCompactSocialDirectorPrompt(db: GameDatabase, worldId: string, nowUtcMs: number) {
  const lore = getWorldLoreBase();
  const identity = getCommanderIdentity(db, worldId, nowUtcMs);
  const perceptions = getCommanderPerceptions(db, worldId, nowUtcMs);
  const chronicle = getCaptainChronicle(db, worldId, nowUtcMs, { limit: 6 });

  const recentEntries = (chronicle.entries ?? [])
    .slice(0, 5)
    .map((e) => `- ${e.incident}: ${e.decision.slice(0, 90)}`);

  const residents = db.db
    .prepare("SELECT id, name, age, life_stage, job_role, trust FROM residents WHERE world_id=? AND status IN ('ACTIVE','INJURED') LIMIT 8")
    .all(worldId) as any[];
  const nameById = new Map(residents.map((r) => [String(r.id), String(r.name)]));

  const familyBonds = db.db
    .prepare(
      "SELECT resident_a_id, resident_b_id, relation_label FROM resident_relationships WHERE world_id=? AND relation_label IN ('PARTNER','PARENT','CHILD','ALLY','RIVAL') LIMIT 6",
    )
    .all(worldId) as any[];
  const bondText = familyBonds
    .map((b) => `${nameById.get(b.resident_a_id) || b.resident_a_id} ↔ ${nameById.get(b.resident_b_id) || b.resident_b_id} (${b.relation_label})`)
    .join('; ');

  const systemPrompt = [
    `[AI SOCIAL DIRECTOR — ${lore.setting.title}]`,
    `Nhiệm vụ: Sáng tác 1 sự kiện đời sống boong-ke độc bản, nhân văn hoặc căng thẳng xã hội dựa trên Nhật ký Trạm, quan hệ gia đình và nhận thức về Trạm trưởng.`,
    `Luật: Chỉ trả về JSON {"title","description","featured_names":[...],"options":[{"id","label","summary","budget_tier":"SMALL"|"MEDIUM"|"LARGE","leadership_tag":"HUMANE"|"PRAGMATIC"|"RUTHLESS"|"CAUTIOUS"|"AGGRESSIVE"|"DELEGATED","effects":{"water"?:int,"food"?:int,"power"?:int,"defense"?:int,"trust"?:int,"unrest"?:int}}]}.`,
    `Biên độ an toàn: SMALL (±3 tài nguyên, ±4 trust/unrest), MEDIUM (±6 tài nguyên, ±7 trust/unrest), LARGE (±10 tài nguyên, ±10 trust/unrest).`,
  ].join('\n');

  const userPrompt = [
    `Ngày sinh tồn ${identity.survival_day} · Bất mãn ${identity.unrest}% · Trạm trưởng: ${identity.commander_name}.`,
    `Nhận thức: ${perceptions.map((p) => `${p.group_id}:${p.archetype_label}(Tin${p.trust}/Sợ${p.fear})`).join(' | ')}.`,
    `Cư dân tiêu biểu: ${residents.slice(0, 6).map((r) => `${r.name}(${r.age}t,${r.life_stage})`).join(', ') || 'Chưa có'}.`,
    bondText ? `Quan hệ nổi bật: ${bondText}.` : '',
    recentEntries.length ? `Nhật ký gần đây:\n${recentEntries.join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  return { systemPrompt, userPrompt, featuredFallback: residents.slice(0, 2).map((r) => String(r.name)) };
}

/**
 * Generates a unique AI Social Director event when LLM is enabled (or with force=true for testing).
 * When LLM is disabled and force is false, returns null so normal YAML pools run untouched.
 */
export async function generateSocialDirectorEvent(
  db: GameDatabase,
  worldId: string,
  nowUtcMs: number,
  opts?: { force?: boolean; fetchFn?: FetchLike; llmConfig?: Partial<LlmConfig> },
): Promise<SocialDirectorEventView | null> {
  const settings = readIngestSettings(db, worldId);
  if (!settings.llm_enabled && !opts?.force) return null;

  const pendingCount = Number(
    (db.db.prepare("SELECT COUNT(*) AS n FROM social_director_events WHERE world_id=? AND status='PENDING'").get(worldId) as any)?.n ?? 0,
  );
  if (pendingCount >= 1 && !opts?.force) return null;

  const dayKey = new Date(nowUtcMs + 3_600_000).toISOString().slice(0, 10);
  const { systemPrompt, userPrompt, featuredFallback } = buildCompactSocialDirectorPrompt(db, worldId, nowUtcMs);

  let source: 'LLM' | 'FALLBACK' = 'FALLBACK';
  let title = 'Buổi họp hành lang tự phát tại Khu Sinh Hoạt';
  let description =
    'Sau nhiều ngày sống khép kín dưới mặt đất, một nhóm cư dân tụ họp bên bóng đèn vàng hành lang, bàn về chuyện phân bổ khẩu phần và tương lai thế hệ trẻ trong boong-ke.';
  let featuredNames = featuredFallback;
  let options: SocialDirectorOption[] = [
    {
      id: 'opt-share',
      label: 'Phát thêm trà nóng & ngồi nghe dân nói',
      summary: 'Tốn ít nước sạch để xoa dịu bầu không khí và kéo gần khoảng cách.',
      budget_tier: 'SMALL',
      leadership_tag: 'HUMANE',
      effects: clampSocialOptionEffects('SMALL', { water: -2, trust: 4, unrest: -4 }),
    },
    {
      id: 'opt-brief',
      label: 'Công bố thẳng sổ kho & kêu gọi siết chặt ca trực',
      summary: 'Minh bạch số liệu thực tế, không tốn vật tư nhưng giữ kỷ luật chặt.',
      budget_tier: 'SMALL',
      leadership_tag: 'PRAGMATIC',
      effects: clampSocialOptionEffects('SMALL', { trust: 2, unrest: -2 }),
    },
  ];

  if (settings.llm_enabled) {
    const res = await callLlmJsonDetailed(systemPrompt, userPrompt, SocialDirectorLlmSchema, {
      config: opts?.llmConfig ?? llmConfigFromSettings(settings),
      fetchFn: opts?.fetchFn,
    });
    if (res.data) {
      source = 'LLM';
      title = res.data.title;
      description = res.data.description;
      const llmNames = res.data.featured_names ?? [];
      featuredNames = llmNames.length > 0 ? llmNames : featuredFallback;
      options = res.data.options.map((opt, idx) => {
        const tier: SocialBudgetTier = opt.budget_tier ?? 'SMALL';
        const tag: LeadershipTag = opt.leadership_tag ?? 'PRAGMATIC';
        return {
          id: opt.id || `opt-${idx + 1}`,
          label: opt.label,
          summary: opt.summary,
          budget_tier: tier,
          leadership_tag: tag,
          effects: clampSocialOptionEffects(tier, opt.effects),
        };
      });
    } else if (!opts?.force) {
      return null;
    }
  }

  const eventId = `sdir-${nowUtcMs.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const expiresAt = nowUtcMs + 24 * 3_600_000;

  db.transaction(() => {
    db.db
      .prepare(
        `INSERT INTO social_director_events(
          id, world_id, day_key, source, title, description, featured_names_json, options_json,
          status, created_at_utc_ms, expires_at_utc_ms
        ) VALUES(?,?,?,?,?,?,?,?,'PENDING',?,?)`,
      )
      .run(
        eventId,
        worldId,
        dayKey,
        source,
        title,
        description,
        JSON.stringify(featuredNames),
        JSON.stringify(options),
        nowUtcMs,
        expiresAt,
      );

    db.db.prepare('UPDATE worlds SET last_social_director_day_key=? WHERE id=?').run(dayKey, worldId);
  });

  const row = db.db.prepare('SELECT * FROM social_director_events WHERE id=?').get(eventId);
  return projectSocialRow(row);
}

export function resolveSocialDirectorEvent(
  db: GameDatabase,
  worldId: string,
  eventId: string,
  optionId: string,
  nowUtcMs: number,
) {
  return db.transaction(() => {
    const row = db.db
      .prepare("SELECT * FROM social_director_events WHERE id=? AND world_id=? AND status='PENDING'")
      .get(eventId, worldId) as any;
    if (!row) throw new Error('Không tìm thấy sự kiện đời sống đang chờ xử lý.');

    const options = safeJson<SocialDirectorOption[]>(row.options_json, []);
    const chosen = options.find((o) => o.id === optionId);
    if (!chosen) throw new Error('Lựa chọn phản hồi không hợp lệ.');

    // Re-clamp on resolution as defense-in-depth!
    const eff = clampSocialOptionEffects(chosen.budget_tier, chosen.effects);
    const before = getResourceSnapshot(db, worldId);
    const caps = db.db
      .prepare('SELECT water_max, food_max, power_max, defense_max FROM base_resources WHERE world_id=?')
      .get(worldId) as any;

    const gained: any[] = [];
    const spent: any[] = [];
    const applyRes = (key: 'water' | 'food' | 'power' | 'defense', maxKey: string) => {
      const delta = Number(eff[key] ?? 0);
      if (!delta) return;
      const maxVal = Number(caps?.[maxKey] ?? 100);
      const nextVal = clamp(before[key] + delta, 0, maxVal);
      const actual = nextVal - before[key];
      if (actual === 0) return;
      db.db.prepare(`UPDATE base_resources SET ${key}=? WHERE world_id=?`).run(nextVal, worldId);
      if (actual > 0) gained.push(makeResourceDelta(key, actual, before[key], nextVal));
      else spent.push(makeResourceDelta(key, actual, before[key], nextVal));
    };

    applyRes('water', 'water_max');
    applyRes('food', 'food_max');
    applyRes('power', 'power_max');
    applyRes('defense', 'defense_max');

    if (gained.length > 0 || spent.length > 0) {
      recordSupplyLedger(db, {
        worldId,
        simTimestamp: nowUtcMs,
        sourceType: 'STATION',
        sourceId: eventId,
        sourceTitle: `Đời sống Boong-ke · ${row.title}`,
        gained,
        spent,
      });
    }

    if (eff.trust) {
      db.db
        .prepare("UPDATE residents SET trust=MAX(0, MIN(100, trust+?)), updated_at_utc_ms=? WHERE world_id=? AND status IN ('ACTIVE','INJURED')")
        .run(eff.trust, nowUtcMs, worldId);
    }
    if (eff.unrest) {
      adjustUnrest(db, worldId, eff.unrest, `Phản hồi sự kiện "${row.title}": ${chosen.label}`, nowUtcMs);
    }

    const outcomeSummary = `Đã chọn "${chosen.label}" (${chosen.budget_tier}). ${chosen.summary}`;
    db.db
      .prepare("UPDATE social_director_events SET status='RESOLVED', chosen_option_id=?, outcome_summary=?, resolved_at_utc_ms=? WHERE id=?")
      .run(chosen.id, outcomeSummary, nowUtcMs, eventId);

    new EventLedger(db).append({
      worldId,
      eventType: 'SOCIAL_DIRECTOR_RESOLVED',
      actorType: 'COMMANDER',
      occurredAtUtcMs: nowUtcMs,
      seed: eventId,
      summaryShort: `Đời sống Trạm 09 · ${row.title}: ${chosen.label}`.slice(0, 140),
      facts: { eventId, title: row.title, optionId: chosen.id, budgetTier: chosen.budget_tier },
      outcome: { outcomeSummary, effects: eff },
      consequences: eff as Record<string, unknown>,
      leadershipTags: [chosen.leadership_tag],
    });

    return {
      eventId,
      status: 'RESOLVED',
      chosenOption: chosen,
      appliedEffects: eff,
      outcomeSummary,
    };
  });
}

const inFlightSocialDirectors = new Set<string>();

/**
 * Async Side-Channel: schedules at most 1 AI Social Director event per simulated day
 * when LLM is enabled, strictly outside DB transactions.
 */
export function scheduleDailySocialDirector(db: GameDatabase, worldId: string, nowUtcMs: number): boolean {
  const settings = readIngestSettings(db, worldId);
  if (!settings.llm_enabled) return false;

  const dayKey = new Date(nowUtcMs + 3_600_000).toISOString().slice(0, 10);
  const w = db.db.prepare('SELECT last_social_director_day_key FROM worlds WHERE id=?').get(worldId) as any;
  if (w?.last_social_director_day_key === dayKey) return false;

  const lockKey = `${worldId}:${dayKey}`;
  if (inFlightSocialDirectors.has(lockKey)) return false;
  inFlightSocialDirectors.add(lockKey);

  try {
    db.db.prepare('UPDATE worlds SET last_social_director_day_key=? WHERE id=?').run(dayKey, worldId);
  } catch {
    inFlightSocialDirectors.delete(lockKey);
    return false;
  }

  void generateSocialDirectorEvent(db, worldId, nowUtcMs, { force: false })
    .catch(() => {
      // Safe no-op on LLM failure; YAML pools remain unaffected
    })
    .finally(() => {
      inFlightSocialDirectors.delete(lockKey);
    });
  return true;
}
