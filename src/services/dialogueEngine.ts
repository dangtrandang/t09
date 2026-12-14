import { z } from 'zod';
import type { GameDatabase } from '../db/connection.js';
import { callLlmJsonDetailed, type FetchLike, type LlmConfig } from './llmClient.js';
import { llmConfigFromSettings, readIngestSettings } from './ingestSettings.js';
import { getWorldLoreBase } from './narrativeEngine.js';
import { getCommanderIdentity, getCommanderPerceptions, getSurvivalDay } from '../engine/perception.js';
import { adjustUnrest } from '../engine/unrest.js';
import {
  addCharacterMemory,
  buildDeterministicSessionSummary,
  compactAndPruneDialogueSessions,
  getCharacterMemories,
  truncateMemoryText,
  type CharacterMemoryEntry,
} from '../engine/memory.js';
import { EventLedger } from '../engine/ledger.js';
import type { CaseFacts } from '../engine/investigation.js';

export type DialogueSessionType =
  | 'CASE_INTERROGATION'
  | 'ULTIMATUM_NEGOTIATION'
  | 'CONFLICT_NEGOTIATION'
  | 'NPC_NEGOTIATION'
  | 'RESIDENT_CHAT'
  | 'SCAVENGER_CHAT';

export type DialogueTargetType = 'RESIDENT' | 'SCAVENGER' | 'EXTERNAL_NPC' | 'ULTIMATUM' | 'CONFLICT';

export const DEFAULT_MAX_TURNS = 8;
export const MAX_CONTEXT_MESSAGES = 6;
export const MAX_PROMPT_CHARS = 3200; // Hard Tier-3 budget (~600-800 tokens)
export const CHAT_STAT_MIN = -6;
export const CHAT_STAT_MAX = 6;

export interface DialogueMessageRow {
  id: number;
  session_id: string;
  sender: 'COMMANDER' | 'CHARACTER' | 'SYSTEM';
  content: string;
  created_at_utc_ms: number;
}

export interface DialogueSessionView {
  id: string;
  session_type: DialogueSessionType;
  target_type: DialogueTargetType;
  target_id: string;
  target_name: string;
  context_ref_id: string | null;
  status: 'OPEN' | 'CLOSED';
  turn_count: number;
  max_turns: number;
  turns_remaining: number;
  persuasion_score: number;
  effect_applied: boolean;
  summary_memory: string | null;
  suggested_prompts: string[];
  memories: CharacterMemoryEntry[];
  messages: DialogueMessageRow[];
  created_at_utc_ms: number;
  updated_at_utc_ms: number;
  closed_at_utc_ms: number | null;
}

const DialogueLlmSchema = z.object({
  reply: z.string().trim().min(4).max(480),
  sentiment_delta: z.number().int().min(CHAT_STAT_MIN).max(CHAT_STAT_MAX).optional().default(0),
  persuasion_delta: z.number().int().min(-15).max(20).optional().default(0),
});

const MemorySummarySchema = z.object({
  memory: z.string().trim().min(8).max(160),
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

function resolveTargetMeta(
  db: GameDatabase,
  worldId: string,
  sessionType: DialogueSessionType,
  targetId: string,
  contextRefId?: string | null,
): { targetType: DialogueTargetType; targetName: string; contextRefId: string | null; subtitle: string } {
  if (sessionType === 'CASE_INTERROGATION') {
    const caseId = contextRefId || '';
    const caseRow = db.db
      .prepare("SELECT id, title, case_facts_json FROM crime_cases WHERE id=? AND world_id=? AND status='OPEN'")
      .get(caseId, worldId) as any;
    if (!caseRow) throw new Error('Không tìm thấy hồ sơ vụ án đang mở để thẩm vấn.');
    const facts = safeJson<CaseFacts>(caseRow.case_facts_json, null as any);
    const wk = facts?.witness_knowledge?.find((w) => w.resident_id === targetId);
    if (!wk) throw new Error('Người này không thuộc danh sách liên quan vụ án.');
    return {
      targetType: 'RESIDENT',
      targetName: wk.resident_name,
      contextRefId: caseId,
      subtitle: `${wk.role} · Thẩm vấn vụ ${caseRow.title}`,
    };
  }

  if (sessionType === 'RESIDENT_CHAT') {
    const res = db.db
      .prepare("SELECT id, name, job_role, age, life_stage FROM residents WHERE id=? AND world_id=? AND status IN ('ACTIVE','INJURED','DETAINED')")
      .get(targetId, worldId) as any;
    if (!res) throw new Error('Không tìm thấy cư dân khả dụng để trò chuyện.');
    if (Number(res.age ?? 30) < 5 || res.life_stage === 'INFANT') {
      throw new Error('Trẻ nhỏ dưới 5 tuổi chưa thể đối thoại.');
    }
    return {
      targetType: 'RESIDENT',
      targetName: String(res.name),
      contextRefId: null,
      subtitle: `Cư dân Trạm 09 (${res.job_role})`,
    };
  }

  if (sessionType === 'SCAVENGER_CHAT') {
    const scav = db.db
      .prepare("SELECT id, name, background_id FROM scavengers WHERE id=? AND world_id=? AND status NOT IN ('DEAD','DISCHARGED')")
      .get(targetId, worldId) as any;
    if (!scav) throw new Error('Không tìm thấy Scavenger khả dụng để trò chuyện.');
    return {
      targetType: 'SCAVENGER',
      targetName: String(scav.name),
      contextRefId: null,
      subtitle: `Scavenger thực địa (${scav.background_id})`,
    };
  }

  if (sessionType === 'ULTIMATUM_NEGOTIATION') {
    const ult = db.db
      .prepare("SELECT id, unrest_at_trigger FROM unrest_ultimatums WHERE id=? AND world_id=? AND status='PENDING'")
      .get(targetId, worldId) as any;
    if (!ult) throw new Error('Không tìm thấy Tối hậu thư đang mở để thương lượng.');
    return {
      targetType: 'ULTIMATUM',
      targetName: 'Đại diện Cư dân Phản kháng',
      contextRefId: ult.id,
      subtitle: `Thương lượng Tối hậu thư (Bất mãn ${ult.unrest_at_trigger}%)`,
    };
  }

  if (sessionType === 'CONFLICT_NEGOTIATION') {
    const cf = db.db
      .prepare("SELECT id, title FROM internal_conflicts WHERE id=? AND world_id=? AND status='PENDING'")
      .get(targetId, worldId) as any;
    if (!cf) throw new Error('Không tìm thấy xung đột nội bộ đang mở.');
    return {
      targetType: 'CONFLICT',
      targetName: `Đại diện hai phía · ${cf.title}`,
      contextRefId: cf.id,
      subtitle: 'Hòa giải trực tiếp xung đột boong-ke',
    };
  }

  // NPC_NEGOTIATION
  const npc = db.db
    .prepare('SELECT npc_id, trust_score, current_zone_id FROM external_npcs WHERE npc_id=? AND world_id=?')
    .get(targetId, worldId) as any;
  if (!npc) throw new Error('Không tìm thấy phe bên ngoài để thương lượng.');
  const NPC_LABELS: Record<string, string> = {
    red_crow: 'Quạ Đỏ',
    old_hung: 'Ông Hùng',
    dr_mai: 'Bác sĩ Mai',
    tuan_spark: 'Kỹ sư Toàn',
    ba_bay_hat: 'Bà Bảy Hạt',
    thay_minh_xa: 'Thầy Minh Xạ',
    co_vy_shipper: 'Cô Vy Giao Hàng',
    ong_tu_ren: 'Ông Tư Rèn',
  };
  const npcLabel = NPC_LABELS[targetId] || targetId;
  return {
    targetType: 'EXTERNAL_NPC',
    targetName: npcLabel,
    contextRefId: targetId,
    subtitle: `Thương lượng ngoài Trạm (Tin cậy ${npc.trust_score ?? 0})`,
  };
}

function buildSuggestedPrompts(
  db: GameDatabase,
  worldId: string,
  sessionType: DialogueSessionType,
  targetId: string,
  contextRefId: string | null,
): string[] {
  if (sessionType === 'CASE_INTERROGATION' && contextRefId) {
    const caseRow = db.db
      .prepare('SELECT case_facts_json, revealed_evidence_ids_json FROM crime_cases WHERE id=? AND world_id=?')
      .get(contextRefId, worldId) as any;
    const facts = safeJson<CaseFacts>(caseRow?.case_facts_json, null as any);
    const revealed = new Set(safeJson<string[]>(caseRow?.revealed_evidence_ids_json, []));
    const prompts: string[] = ['Lúc sự việc xảy ra anh/chị chính xác đang ở đâu?'];
    for (const ev of facts?.evidence ?? []) {
      if (revealed.has(ev.id)) {
        prompts.push(`Giải thích thế nào về vật chứng "${ev.title}"?`);
      }
    }
    if (prompts.length < 3) {
      prompts.push('Anh/chị có thấy ai khả nghi quanh hiện trường không?');
    }
    return prompts.slice(0, 3);
  }
  if (sessionType === 'ULTIMATUM_NEGOTIATION') {
    return [
      'Tôi cam kết chia lại khẩu phần minh bạch ngay hôm nay — hãy cho tôi thời gian.',
      'Chúng ta đều muốn giữ Trạm 09 sống sót, đừng để nội bộ tự hủy diệt.',
      'Các anh chị cần điều kiện cụ thể nào để hạ vũ khí quay về ca trực?',
    ];
  }
  if (sessionType === 'CONFLICT_NEGOTIATION') {
    return [
      'Cả hai bên bình tĩnh trình bày điểm bất mãn lớn nhất đi.',
      'Nếu tôi điều chỉnh lại ca trực công bằng hơn, hai người có đồng ý bắt tay không?',
      'Boong-ke đang căng thẳng, tôi cần hai người đặt an toàn Trạm lên trước.',
    ];
  }
  if (sessionType === 'NPC_NEGOTIATION') {
    return [
      'Trạm 09 luôn giữ lời với người sòng phẳng — có thể bớt giá kèo này không?',
      'Ngoài cảng dạo này tình hình Phiến quân thế nào?',
      'Nếu hai bên hợp tác lâu dài, chúng tôi có thể đổi thông tin và vật tư ổn định.',
    ];
  }
  if (sessionType === 'SCAVENGER_CHAT') {
    return [
      'Ngoài vùng đổ nát dạo này có dấu hiệu gì bất thường không?',
      'Thể lực và tinh thần của bạn hiện tại thế nào?',
      'Anh em trong đội thực địa đang đánh giá cách chỉ huy của tôi ra sao?',
    ];
  }
  // RESIDENT_CHAT
  return [
    'Dạo này công việc và sức khỏe của bạn trong hầm ổn chứ?',
    'Mọi người trong boong-ke đang bàn tán điều gì nhất?',
    'Bạn có đề xuất gì để Trạm 09 vận hành tốt hơn không?',
  ];
}

export function getDialogueSessionView(db: GameDatabase, worldId: string, sessionId: string): DialogueSessionView | null {
  const sess = db.db
    .prepare('SELECT * FROM dialogue_sessions WHERE id=? AND world_id=?')
    .get(sessionId, worldId) as any;
  if (!sess) return null;

  const messages = db.db
    .prepare('SELECT id, session_id, sender, content, created_at_utc_ms FROM dialogue_messages WHERE session_id=? ORDER BY id ASC')
    .all(sessionId) as unknown as DialogueMessageRow[];

  const memories =
    sess.target_type === 'RESIDENT' || sess.target_type === 'SCAVENGER'
      ? getCharacterMemories(db, worldId, sess.target_type, sess.target_id)
      : [];

  return {
    id: sess.id,
    session_type: sess.session_type,
    target_type: sess.target_type,
    target_id: sess.target_id,
    target_name: sess.target_name,
    context_ref_id: sess.context_ref_id ?? null,
    status: sess.status,
    turn_count: Number(sess.turn_count ?? 0),
    max_turns: Number(sess.max_turns ?? DEFAULT_MAX_TURNS),
    turns_remaining: Math.max(0, Number(sess.max_turns ?? DEFAULT_MAX_TURNS) - Number(sess.turn_count ?? 0)),
    persuasion_score: Number(sess.persuasion_score ?? 0),
    effect_applied: Boolean(sess.effect_applied),
    summary_memory: sess.summary_memory ?? null,
    suggested_prompts: buildSuggestedPrompts(db, worldId, sess.session_type, sess.target_id, sess.context_ref_id ?? null),
    memories,
    messages,
    created_at_utc_ms: Number(sess.created_at_utc_ms),
    updated_at_utc_ms: Number(sess.updated_at_utc_ms),
    closed_at_utc_ms: sess.closed_at_utc_ms ? Number(sess.closed_at_utc_ms) : null,
  };
}

export function openOrGetDialogueSession(
  db: GameDatabase,
  worldId: string,
  input: {
    sessionType: DialogueSessionType;
    targetId: string;
    contextRefId?: string | null;
    maxTurns?: number;
  },
  nowUtcMs: number,
): DialogueSessionView {
  compactAndPruneDialogueSessions(db, worldId, nowUtcMs);

  const meta = resolveTargetMeta(db, worldId, input.sessionType, input.targetId, input.contextRefId);

  // Reuse existing OPEN session for same (sessionType, targetId, contextRefId)
  const existing = db.db
    .prepare(
      `SELECT id FROM dialogue_sessions
       WHERE world_id=? AND session_type=? AND target_id=? AND COALESCE(context_ref_id,'')=COALESCE(?,'') AND status='OPEN'
       ORDER BY updated_at_utc_ms DESC LIMIT 1`,
    )
    .get(worldId, input.sessionType, input.targetId, meta.contextRefId) as { id: string } | undefined;

  if (existing) {
    return getDialogueSessionView(db, worldId, existing.id)!;
  }

  const maxTurns = clamp(Number(input.maxTurns ?? DEFAULT_MAX_TURNS), 6, 8);
  const sessionId = `dlg-${nowUtcMs.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

  const openingLine =
    input.sessionType === 'CASE_INTERROGATION'
      ? `Phòng thẩm vấn mở hồ sơ với ${meta.targetName}. Hãy đối chiếu vật chứng đã giám định và đặt câu hỏi trực tiếp.`
      : input.sessionType === 'ULTIMATUM_NEGOTIATION'
        ? `Đại diện phe phản kháng bước vào phòng đối thoại. Thái độ của họ chịu ảnh hưởng trực tiếp từ uy tín của Trạm trưởng.`
        : input.sessionType === 'CONFLICT_NEGOTIATION'
          ? `Hai phía xung đột đang chờ nghe lập trường trực tiếp từ Trạm trưởng.`
          : input.sessionType === 'NPC_NEGOTIATION'
            ? `Kênh sóng ngắn nối với ${meta.targetName}. Thương lượng khéo giúp tăng Tin cậy (+3) cho các kèo sau; quyết định Chấp nhận / Bỏ qua kèo vẫn thực hiện trực tiếp tại thẻ Đề nghị.`
            : `Bắt đầu cuộc trò chuyện với ${meta.targetName} (${meta.subtitle}).`;

  db.transaction(() => {
    db.db
      .prepare(
        `INSERT INTO dialogue_sessions(
          id, world_id, session_type, target_type, target_id, target_name, context_ref_id,
          status, turn_count, max_turns, persuasion_score, effect_applied, created_at_utc_ms, updated_at_utc_ms
        ) VALUES(?,?,?,?,?,?,?,'OPEN',0,?,0,0,?,?)`,
      )
      .run(
        sessionId,
        worldId,
        input.sessionType,
        meta.targetType,
        input.targetId,
        meta.targetName,
        meta.contextRefId,
        maxTurns,
        nowUtcMs,
        nowUtcMs,
      );

    db.db
      .prepare("INSERT INTO dialogue_messages(session_id, world_id, sender, content, created_at_utc_ms) VALUES(?,?,'SYSTEM',?,?)")
      .run(sessionId, worldId, openingLine, nowUtcMs);
  });

  return getDialogueSessionView(db, worldId, sessionId)!;
}

/**
 * Tier-3 Prompt Context Builder with strict hard budget (<= MAX_PROMPT_CHARS ~ 600-800 tokens).
 * NEVER dumps full DB or chronicle.
 */
export function buildCompactDialoguePrompt(
  db: GameDatabase,
  worldId: string,
  sess: any,
  userMessage: string,
  nowUtcMs: number,
): { systemPrompt: string; userPrompt: string; totalChars: number } {
  const lore = getWorldLoreBase();
  const identity = getCommanderIdentity(db, worldId, nowUtcMs);
  const perceptions = getCommanderPerceptions(db, worldId, nowUtcMs);
  const res = db.db.prepare('SELECT water, food, power, defense FROM base_resources WHERE world_id=?').get(worldId) as any;

  const loreShort = `${lore.setting.title}: ${lore.setting.catastrophe.slice(0, 120)} Giọng văn: ${lore.setting.tone.slice(0, 100)}`;
  const stationShort = `Ngày ${identity.survival_day} · Trạm trưởng: ${identity.commander_name} · Bất mãn: ${identity.unrest}% · Kho: Nước ${res?.water ?? 0}, Lương ${res?.food ?? 0}, Điện ${res?.power ?? 0}, Thủ ${res?.defense ?? 0}.`;
  const perceptionShort = perceptions
    .map((p) => `${p.group_id}:${p.archetype_label}(Tin${p.trust}/Sợ${p.fear}/Công${p.fairness})`)
    .join(' | ');

  // Tier-2 memories (max 10) ONLY for this character
  let charProfile = `Nhân vật: ${sess.target_name}`;
  let memBlock = '';
  if (sess.target_type === 'RESIDENT') {
    const r = db.db
      .prepare('SELECT name, age, personality, job_role, trust, loyalty, secrets_json FROM residents WHERE id=? AND world_id=?')
      .get(sess.target_id, worldId) as any;
    if (r) {
      charProfile = `${r.name} (${r.age}t, ${r.job_role}, tính cách ${r.personality}, Tin cậy ${r.trust}, Trung thành ${r.loyalty}).`;
    }
    const mems = getCharacterMemories(db, worldId, 'RESIDENT', sess.target_id);
    if (mems.length > 0) {
      memBlock = `Ký ức (${mems.length}/10): ${mems.map((m) => `${m.core ? '[CỐT]' : '[GẦN]'} ${m.text}`).join(' ; ')}`;
    }
  } else if (sess.target_type === 'SCAVENGER') {
    const s = db.db
      .prepare('SELECT name, background_id, traits_json, hp, max_hp, morale, status FROM scavengers WHERE id=? AND world_id=?')
      .get(sess.target_id, worldId) as any;
    if (s) {
      charProfile = `${s.name} (Scavenger ${s.background_id}, tính cách ${s.traits_json}, HP ${s.hp}/${s.max_hp}, Tinh thần ${s.morale}).`;
    }
    const mems = getCharacterMemories(db, worldId, 'SCAVENGER', sess.target_id);
    if (mems.length > 0) {
      memBlock = `Ký ức (${mems.length}/10): ${mems.map((m) => `${m.core ? '[CỐT]' : '[GẦN]'} ${m.text}`).join(' ; ')}`;
    }
  }

  // Context-locked facts block
  let contextFacts = '';
  if (sess.session_type === 'CASE_INTERROGATION' && sess.context_ref_id) {
    const caseRow = db.db
      .prepare('SELECT title, summary, case_facts_json, revealed_evidence_ids_json FROM crime_cases WHERE id=? AND world_id=?')
      .get(sess.context_ref_id, worldId) as any;
    const facts = safeJson<CaseFacts>(caseRow?.case_facts_json, null as any);
    const revealed = new Set(safeJson<string[]>(caseRow?.revealed_evidence_ids_json, []));
    const wk = facts?.witness_knowledge?.find((w) => w.resident_id === sess.target_id);
    const revealedEvText = (facts?.evidence ?? [])
      .filter((e) => revealed.has(e.id))
      .map((e) => `${e.title}: ${e.detail}`)
      .join(' | ');
    if (wk) {
      const roleRule = wk.is_deceptive
        ? `VAI TRÒ KHÓA CỨNG: NGƯƠI LÀ HUNG THỦ. Lời khai che đậy: "${wk.alibi_claim}". TUYỆT ĐỐI không tự thú ngay; chỉ bộc lộ lúng túng/sơ hở hợp lý nếu Trạm trưởng dí đúng vật chứng hoặc mâu thuẫn giờ giấc.`
        : !wk.was_present
          ? `VAI TRÒ KHÓA CỨNG: NGOẠI PHẠM, KHÔNG CÓ MẶT. Ngoại phạm: "${wk.alibi_claim}". KHÔNG được bịa chi tiết hiện trường không chứng kiến.`
          : `VAI TRÒ KHÓA CỨNG: NHÂN CHỨNG TRUNG THỰC. Điều tận mắt thấy: ${wk.knows_facts.join(' ; ')}. Ngoại phạm cá nhân: "${wk.alibi_claim}".`;
      contextFacts = `Vụ án: ${caseRow.title}. ${roleRule} Vật chứng đã giám định: ${revealedEvText || 'Chưa giám định'}.`;
    }
  } else if (sess.session_type === 'ULTIMATUM_NEGOTIATION' && sess.context_ref_id) {
    const ult = db.db
      .prepare('SELECT unrest_at_trigger, summary FROM unrest_ultimatums WHERE id=? AND world_id=?')
      .get(sess.context_ref_id, worldId) as any;
    contextFacts = `Tối hậu thư 24h (Bất mãn ${ult?.unrest_at_trigger ?? 70}%): ${ult?.summary ?? ''}. Hãy soi vào nhận thức RESIDENTS để phản hồi thật lòng, không dễ dãi nếu Trạm trưởng từng thất hứa/xử oan.`;
  } else if (sess.session_type === 'CONFLICT_NEGOTIATION' && sess.context_ref_id) {
    const cf = db.db
      .prepare('SELECT title, description, cause_summary FROM internal_conflicts WHERE id=? AND world_id=?')
      .get(sess.context_ref_id, worldId) as any;
    contextFacts = `Xung đột nội bộ: ${cf?.title ?? ''} — ${cf?.description ?? ''} (${cf?.cause_summary ?? ''}).`;
  } else if (sess.session_type === 'NPC_NEGOTIATION') {
    const npc = db.db
      .prepare('SELECT npc_id, trust_score, current_zone_id FROM external_npcs WHERE npc_id=? AND world_id=?')
      .get(sess.target_id, worldId) as any;
    const activeOffer = db.db
      .prepare("SELECT offer_id FROM npc_offers WHERE world_id=? AND npc_id=? AND status='ACTIVE' LIMIT 1")
      .get(worldId, sess.target_id) as { offer_id?: string } | undefined;
    contextFacts = `Phe bên ngoài ${sess.target_name} (Tin cậy ${npc?.trust_score ?? 0}, vị trí ${npc?.current_zone_id ?? 'cảng'}, mã kèo hiện tại: ${activeOffer?.offer_id ?? 'trao đổi vật tư'}). TUYỆT ĐỐI không tự bịa số lượng hàng hoặc đổi giá kèo trái với thẻ Đề nghị; chỉ phản hồi thái độ và tin cậy dựa trên nhận thức EXTERNAL.`;
  }

  // Last 6 messages of this session ONLY
  const recentRows = db.db
    .prepare(
      `SELECT sender, content FROM dialogue_messages
       WHERE session_id=? AND sender IN ('COMMANDER','CHARACTER')
       ORDER BY id DESC LIMIT ?`,
    )
    .all(sess.id, MAX_CONTEXT_MESSAGES) as Array<{ sender: string; content: string }>;
  recentRows.reverse();
  const transcript = recentRows
    .map((m) => `${m.sender === 'COMMANDER' ? 'Trạm trưởng' : sess.target_name}: ${m.content.slice(0, 160)}`)
    .join('\n');

  const systemPrompt = [
    `[LORE] ${loreShort}`,
    `[TRẠM] ${stationShort}`,
    `[NHẬN THỨC] ${perceptionShort}`,
    `[HỒ SƠ] ${charProfile}`,
    memBlock ? `[TRÍ NHỚ] ${memBlock}` : '',
    contextFacts ? `[BỐI CẢNH KHÓA CỨNG] ${contextFacts}` : '',
    `[LUẬT] Trả về đúng JSON {"reply":"<=420 ký tự tiếng Việt tự nhiên, nhập vai","sentiment_delta":-6..6,"persuasion_delta":-15..20}. Không phá luật, không tự bịa vật phẩm/chỉ số.`,
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, MAX_PROMPT_CHARS - 500);

  const userPrompt = `${transcript ? `[HỘI THOẠI GẦN NHẤT]\n${transcript}\n\n` : ''}Trạm trưởng vừa nói: "${userMessage.slice(0, 320)}"`.slice(
    0,
    700,
  );

  return {
    systemPrompt,
    userPrompt,
    totalChars: systemPrompt.length + userPrompt.length,
  };
}

function buildOfflineFallbackReply(
  db: GameDatabase,
  worldId: string,
  sess: any,
  userMessage: string,
  nowUtcMs: number,
): { reply: string; sentiment_delta: number; persuasion_delta: number } {
  const msg = userMessage.toLowerCase();
  const perceptions = getCommanderPerceptions(db, worldId, nowUtcMs);
  const resPerc = perceptions.find((p) => p.group_id === 'RESIDENTS');
  const extPerc = perceptions.find((p) => p.group_id === 'EXTERNAL');

  if (sess.session_type === 'CASE_INTERROGATION' && sess.context_ref_id) {
    const caseRow = db.db
      .prepare('SELECT case_facts_json, revealed_evidence_ids_json FROM crime_cases WHERE id=? AND world_id=?')
      .get(sess.context_ref_id, worldId) as any;
    const facts = safeJson<CaseFacts>(caseRow?.case_facts_json, null as any);
    const revealed = new Set(safeJson<string[]>(caseRow?.revealed_evidence_ids_json, []));
    const wk = facts?.witness_knowledge?.find((w) => w.resident_id === sess.target_id);
    if (wk) {
      const hasEvidencePress =
        /vật chứng|bằng chứng|cảm biến|sổ trực|đồ nghề|mâu thuẫn|dấu vết|thẻ|giờ|lúc|nói dối|thú nhận/.test(msg);
      const anyRevealed = revealed.size > 0;
      if (wk.is_deceptive) {
        if (hasEvidencePress && anyRevealed) {
          return {
            reply: `"Trạm trưởng đừng quy chụp vội! Đúng là tôi có nghe tiếng động ngoài hành lang gần giờ đổi ca, nhưng đồ nghề nhóm ${wk.role} ai mà chẳng mượn qua lại được... Tôi chỉ ra kiểm tra nhanh rồi về khoang ngay!"`,
            sentiment_delta: -2,
            persuasion_delta: 10,
          };
        }
        return {
          reply: `"Tôi đã khai rõ rồi: ${wk.alibi_claim} Nếu Trạm trưởng không có vật chứng cụ thể thì đừng nghi oan cho người đang giữ ca."`,
          sentiment_delta: -1,
          persuasion_delta: 2,
        };
      }
      if (!wk.was_present) {
        return {
          reply: `"Tôi khẳng định lại: ${wk.alibi_claim} Tôi không ở gần hiện trường lúc đó nên không thể chỉ đích danh ai được."`,
          sentiment_delta: 0,
          persuasion_delta: 0,
        };
      }
      return {
        reply: `"Tôi nói thật những gì mình thấy: ${wk.knows_facts[0] ?? wk.alibi_claim} Trạm trưởng cứ đối chiếu lại sổ trực và đồ nghề ở hiện trường sẽ rõ."`,
        sentiment_delta: 1,
        persuasion_delta: 6,
      };
    }
  }

  if (sess.session_type === 'ULTIMATUM_NEGOTIATION' || sess.session_type === 'CONFLICT_NEGOTIATION') {
    const trust = resPerc?.trust ?? 55;
    const fairness = resPerc?.fairness ?? 55;
    const conciliatory = /công bằng|chia|cam kết|minh bạch|hòa giải|xin lỗi|lắng nghe|giúp|khẩu phần|an toàn/.test(msg);
    const harsh = /im|bắt|trừng phạt|đàn áp|cút|đuổi|mệnh lệnh/.test(msg);
    if (harsh) {
      return {
        reply: `"Trạm trưởng lại định dùng bàn tay sắt ép chúng tôi sao? Với cách nói đó, anh em ngoài hành lang càng không chịu hạ vũ khí đâu."`,
        sentiment_delta: -4,
        persuasion_delta: -10,
      };
    }
    if (conciliatory && trust >= 45 && fairness >= 45) {
      return {
        reply: `"Nghe Trạm trưởng nói thẳng và có hướng xử lý công bằng, chúng tôi tạm nguôi giận phần nào. Nhưng lời hứa lần này phải đi kèm hành động ngay trên Bàn chỉ huy."`,
        sentiment_delta: 3,
        persuasion_delta: 15,
      };
    }
    return {
      reply: `"Dân trong hầm đã nghe quá nhiều lời hứa rồi (Uy tín hiện tại: ${resPerc?.archetype_label || 'Đang bị nghi ngờ'}). Nếu muốn hạ nhiệt, Trạm trưởng phải chứng minh bằng quyết định cụ thể."`,
      sentiment_delta: 1,
      persuasion_delta: conciliatory ? 8 : 2,
    };
  }

  if (sess.session_type === 'NPC_NEGOTIATION') {
    const extTrust = extPerc?.trust ?? 48;
    const fairTalk = /sòng phẳng|hợp tác|giữ lời|đổi|lâu dài|vật tư|thông tin/.test(msg);
    return {
      reply: fairTalk
        ? `"Người của Trạm 09 nói chuyện biết điều đấy. Ngoài cảng ai cũng biết tiếng '${extPerc?.archetype_label || 'Trạm 09'}' (Tin cậy ${extTrust}). Cứ giữ đúng hẹn thì kèo sau sẽ dễ thở hơn."`
        : `"Đừng vòng vo trên sóng ngắn nữa. Có hàng thì đổi, không thì Quạ Đỏ nhổ trại sang khu cảng khác."`,
      sentiment_delta: fairTalk ? 2 : -1,
      persuasion_delta: fairTalk ? 10 : -3,
    };
  }

  // RESIDENT_CHAT or SCAVENGER_CHAT
  const warm = /khỏe|ổn|cảm ơn|vất vả|nghỉ|đề xuất|giúp|cố lên|tin tưởng|gia đình/.test(msg);
  const harsh = /lười|phạt|kém|đuổi|im/.test(msg);
  if (harsh) {
    return {
      reply: `"Tôi vẫn đang cố làm hết ca trực của mình... Trạm trưởng nói nặng lời quá khiến mọi người càng thêm áp lực."`,
      sentiment_delta: -4,
      persuasion_delta: -5,
    };
  }
  if (warm) {
    return {
      reply: `"Cảm ơn Trạm trưởng đã hỏi thăm trực tiếp. Chỉ cần kho nước lương giữ ổn định và mọi người được đối xử công bằng (${resPerc?.archetype_label || 'Trạm 09'}), tôi vẫn sẽ bám trụ cùng boong-ke."`,
      sentiment_delta: 4,
      persuasion_delta: 5,
    };
  }
  return {
    reply: `"Mọi việc trong ca trực tạm ổn, nhưng ai trong hầm cũng để ý từng quyết định của Trạm trưởng dạo gần đây. Có chỉ thị gì mới cứ giao thẳng cho tôi."`,
    sentiment_delta: 2,
    persuasion_delta: 2,
  };
}

export async function sendDialogueMessage(
  db: GameDatabase,
  worldId: string,
  sessionId: string,
  userMessage: string,
  nowUtcMs: number,
  opts?: { fetchFn?: FetchLike; llmConfig?: Partial<LlmConfig> },
): Promise<{
  session: DialogueSessionView;
  reply: string;
  source: 'LLM' | 'FALLBACK';
  stat_effect_applied: boolean;
  stat_delta: number;
  auto_closed: boolean;
  prompt_chars: number;
}> {
  const cleanMsg = String(userMessage ?? '').trim().slice(0, 400);
  if (!cleanMsg) throw new Error('Nội dung tin nhắn không được để trống.');

  const sess = db.db
    .prepare('SELECT * FROM dialogue_sessions WHERE id=? AND world_id=?')
    .get(sessionId, worldId) as any;
  if (!sess) throw new Error('Không tìm thấy phiên đối thoại.');
  if (sess.status !== 'OPEN') throw new Error('Phiên đối thoại này đã khép lại và được nén thành ký ức.');
  if (Number(sess.turn_count) >= Number(sess.max_turns)) {
    throw new Error(`Phiên đối thoại đã đạt giới hạn ${sess.max_turns} lượt.`);
  }

  // Build compact Tier-3 prompt BEFORE calling LLM (outside DB transaction!)
  const prompt = buildCompactDialoguePrompt(db, worldId, sess, cleanMsg, nowUtcMs);
  const settings = readIngestSettings(db, worldId);

  let replyText: string;
  let sentimentDelta = 0;
  let persuasionDelta = 0;
  let source: 'LLM' | 'FALLBACK' = 'FALLBACK';

  if (settings.llm_enabled) {
    const llmRes = await callLlmJsonDetailed(prompt.systemPrompt, prompt.userPrompt, DialogueLlmSchema, {
      config: opts?.llmConfig ?? llmConfigFromSettings(settings),
      fetchFn: opts?.fetchFn,
    });
    if (llmRes.data) {
      replyText = llmRes.data.reply;
      sentimentDelta = clamp(llmRes.data.sentiment_delta ?? 0, CHAT_STAT_MIN, CHAT_STAT_MAX);
      persuasionDelta = clamp(llmRes.data.persuasion_delta ?? 0, -15, 20);
      source = 'LLM';
    } else {
      const fb = buildOfflineFallbackReply(db, worldId, sess, cleanMsg, nowUtcMs);
      replyText = fb.reply;
      sentimentDelta = fb.sentiment_delta;
      persuasionDelta = fb.persuasion_delta;
    }
  } else {
    const fb = buildOfflineFallbackReply(db, worldId, sess, cleanMsg, nowUtcMs);
    replyText = fb.reply;
    sentimentDelta = fb.sentiment_delta;
    persuasionDelta = fb.persuasion_delta;
  }

  let statEffectApplied = false;
  let appliedDelta = 0;
  let reachedMaxTurns = false;

  db.transaction(() => {
    const fresh = db.db
      .prepare('SELECT * FROM dialogue_sessions WHERE id=? AND world_id=?')
      .get(sessionId, worldId) as any;
    if (!fresh || fresh.status !== 'OPEN') throw new Error('Phiên đối thoại đã đóng.');

    db.db
      .prepare("INSERT INTO dialogue_messages(session_id, world_id, sender, content, created_at_utc_ms) VALUES(?,?,'COMMANDER',?,?)")
      .run(sessionId, worldId, cleanMsg, nowUtcMs);
    db.db
      .prepare("INSERT INTO dialogue_messages(session_id, world_id, sender, content, created_at_utc_ms) VALUES(?,?,'CHARACTER',?,?)")
      .run(sessionId, worldId, replyText, nowUtcMs + 1);

    const nextTurns = Number(fresh.turn_count) + 1;
    const nextPersuasion = clamp(Number(fresh.persuasion_score ?? 0) + persuasionDelta, -30, 30);
    let nextEffectApplied = Number(fresh.effect_applied ?? 0);

    const { survivalDay } = getSurvivalDay(db, worldId, nowUtcMs);

    // Anti-exploit: Resident/Scavenger chat stat effect applies AT MOST ONCE per survival day, clamped [-6, +6]
    if ((fresh.session_type === 'RESIDENT_CHAT' || fresh.session_type === 'SCAVENGER_CHAT') && !nextEffectApplied && sentimentDelta !== 0) {
      const bounded = clamp(sentimentDelta, CHAT_STAT_MIN, CHAT_STAT_MAX);
      if (fresh.target_type === 'RESIDENT') {
        const r = db.db.prepare('SELECT last_chat_effect_day FROM residents WHERE id=? AND world_id=?').get(fresh.target_id, worldId) as any;
        if (Number(r?.last_chat_effect_day ?? -1) !== survivalDay) {
          const loyaltyDelta = Math.round(bounded / 2);
          db.db
            .prepare(
              'UPDATE residents SET trust=MAX(0, MIN(100, trust+?)), loyalty=MAX(0, MIN(100, loyalty+?)), last_chat_effect_day=?, updated_at_utc_ms=? WHERE id=? AND world_id=?',
            )
            .run(bounded, loyaltyDelta, survivalDay, nowUtcMs, fresh.target_id, worldId);
          statEffectApplied = true;
          appliedDelta = bounded;
          nextEffectApplied = 1;
        }
      } else if (fresh.target_type === 'SCAVENGER') {
        const s = db.db.prepare('SELECT last_chat_effect_day FROM scavengers WHERE id=? AND world_id=?').get(fresh.target_id, worldId) as any;
        if (Number(s?.last_chat_effect_day ?? -1) !== survivalDay) {
          db.db
            .prepare('UPDATE scavengers SET morale=MAX(0, MIN(100, morale+?)), last_chat_effect_day=?, updated_at_utc_ms=? WHERE id=? AND world_id=?')
            .run(bounded, survivalDay, nowUtcMs, fresh.target_id, worldId);
          statEffectApplied = true;
          appliedDelta = bounded;
          nextEffectApplied = 1;
        }
      }
    } else if (fresh.session_type === 'ULTIMATUM_NEGOTIATION' && !nextEffectApplied && nextPersuasion >= 15) {
      adjustUnrest(db, worldId, -4, 'Đối thoại thương lượng trực tiếp làm dịu phần nào căng thẳng Tối hậu thư.', nowUtcMs);
      statEffectApplied = true;
      appliedDelta = -4;
      nextEffectApplied = 1;
    } else if (fresh.session_type === 'NPC_NEGOTIATION' && !nextEffectApplied && Math.abs(nextPersuasion) >= 10) {
      const npcDelta = nextPersuasion > 0 ? 3 : -3;
      db.db
        .prepare("UPDATE external_npcs SET trust_score=MAX(-100, MIN(100, trust_score+?)), attitude=CASE WHEN trust_score+? <= -25 THEN 'HOSTILE' WHEN trust_score+? >= 25 THEN 'FRIENDLY' ELSE 'NEUTRAL' END WHERE npc_id=? AND world_id=?")
        .run(npcDelta, npcDelta, npcDelta, fresh.target_id, worldId);
      statEffectApplied = true;
      appliedDelta = npcDelta;
      nextEffectApplied = 1;
    }

    db.db
      .prepare('UPDATE dialogue_sessions SET turn_count=?, persuasion_score=?, effect_applied=?, updated_at_utc_ms=? WHERE id=?')
      .run(nextTurns, nextPersuasion, nextEffectApplied, nowUtcMs, sessionId);

    reachedMaxTurns = nextTurns >= Number(fresh.max_turns);
  });

  if (reachedMaxTurns) {
    await closeDialogueSession(db, worldId, sessionId, nowUtcMs, opts);
  }

  return {
    session: getDialogueSessionView(db, worldId, sessionId)!,
    reply: replyText,
    source,
    stat_effect_applied: statEffectApplied,
    stat_delta: appliedDelta,
    auto_closed: reachedMaxTurns,
    prompt_chars: prompt.totalChars,
  };
}

export async function closeDialogueSession(
  db: GameDatabase,
  worldId: string,
  sessionId: string,
  nowUtcMs: number,
  opts?: { fetchFn?: FetchLike; llmConfig?: Partial<LlmConfig> },
): Promise<{ session: DialogueSessionView; summary_memory: string; prune_stats: { autoClosed: number; prunedSessions: number; deletedMessages: number } }> {
  const sess = db.db
    .prepare('SELECT * FROM dialogue_sessions WHERE id=? AND world_id=?')
    .get(sessionId, worldId) as any;
  if (!sess) throw new Error('Không tìm thấy phiên đối thoại.');

  if (sess.status === 'CLOSED') {
    const pruneStats = compactAndPruneDialogueSessions(db, worldId, nowUtcMs);
    return {
      session: getDialogueSessionView(db, worldId, sessionId)!,
      summary_memory: String(sess.summary_memory || ''),
      prune_stats: pruneStats,
    };
  }

  const msgs = db.db
    .prepare("SELECT sender, content FROM dialogue_messages WHERE session_id=? AND sender IN ('COMMANDER','CHARACTER') ORDER BY id ASC")
    .all(sessionId) as Array<{ sender: string; content: string }>;
  const { survivalDay } = getSurvivalDay(db, worldId, nowUtcMs);

  let summary = buildDeterministicSessionSummary(sess.target_name, sess.session_type, msgs, survivalDay);

  const settings = readIngestSettings(db, worldId);
  if (settings.llm_enabled && msgs.length > 0) {
    const transcript = msgs
      .slice(-6)
      .map((m) => `${m.sender === 'COMMANDER' ? 'Trạm trưởng' : sess.target_name}: ${m.content.slice(0, 120)}`)
      .join('\n');
    const llmSum = await callLlmJsonDetailed(
      'Nén cuộc hội thoại thành ĐÚNG 1 dòng ký ức tiếng Việt <= 150 ký tự. Trả về JSON {"memory":"..."}.',
      `Ngày ${survivalDay}, nhân vật ${sess.target_name} (${sess.session_type}):\n${transcript}`,
      MemorySummarySchema,
      { config: opts?.llmConfig ?? llmConfigFromSettings(settings), fetchFn: opts?.fetchFn },
    );
    if (llmSum.data?.memory) {
      summary = truncateMemoryText(llmSum.data.memory);
    }
  }

  db.transaction(() => {
    db.db
      .prepare("UPDATE dialogue_sessions SET status='CLOSED', summary_memory=?, closed_at_utc_ms=?, updated_at_utc_ms=? WHERE id=?")
      .run(summary, nowUtcMs, nowUtcMs, sessionId);

    if (sess.target_type === 'RESIDENT' || sess.target_type === 'SCAVENGER') {
      addCharacterMemory(db, worldId, sess.target_type, sess.target_id, {
        text: summary,
        core: false,
        tag: String(sess.session_type).toLowerCase(),
        nowUtcMs,
      });
    }

    new EventLedger(db).append({
      worldId,
      eventType: 'DIALOGUE_SESSION_CLOSED',
      actorType: 'COMMANDER',
      occurredAtUtcMs: nowUtcMs,
      seed: sessionId,
      summaryShort: `Khép phiên đối thoại với ${sess.target_name}: ${summary}`.slice(0, 140),
      facts: { sessionId, sessionType: sess.session_type, targetId: sess.target_id, turns: sess.turn_count },
      outcome: { summary_memory: summary },
      consequences: {},
    });
  });

  const pruneStats = compactAndPruneDialogueSessions(db, worldId, nowUtcMs);
  return {
    session: getDialogueSessionView(db, worldId, sessionId)!,
    summary_memory: summary,
    prune_stats: pruneStats,
  };
}
