import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { z } from 'zod';
import type { GameDatabase } from '../db/connection.js';
import { callLlmJsonDetailed, streamLlmText, type FetchLike, type LlmConfig } from './llmClient.js';
import { llmConfigFromSettings, readIngestSettings } from './ingestSettings.js';
import { getWorldLoreBase } from './narrativeEngine.js';
import { getCommanderIdentity, getCommanderPerceptions, getSurvivalDay } from '../engine/perception.js';
import { adjustUnrest } from '../engine/unrest.js';
import { addThreatPressure } from '../engine/crisis.js';
import { getEffectiveNpcOfferTerms } from '../engine/world.js';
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

const externalNpcsCfg = YAML.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'config/external_npcs_p2.yaml'), 'utf8'),
).npcs as Record<string, any>;
const itemsCfg = YAML.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'config/items.yaml'), 'utf8'),
).items as Record<string, { name?: string }>;
const threatsCfg = YAML.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'config/threats_p2.yaml'), 'utf8'),
).systems as Record<string, { name?: string }>;

const NPC_PERSONAS: Record<string, { tone: string; bargainBias: number; friendlyFallback: string; neutralFallback: string }> = {
  old_hung: {
    tone: 'Thực dụng, sành sỏi chợ đen, thích trả giá kiểu thương lái nhưng rất trọng khách sòng phẳng.',
    bargainBias: 4,
    friendlyFallback: 'Khá lắm, người Trạm 09 biết cách làm ăn đấy. Nể chỗ quen biết, lão bớt nhẹ tay cho xong kèo này.',
    neutralFallback: 'Hàng chợ đen không rẻ đâu, nhưng nếu Trạm trưởng nói có lý hoặc có món khác ngang giá thì lão vẫn nghe.',
  },
  dr_mai: {
    tone: 'Nhân hậu, điềm đạm, ưu tiên cứu người và sẵn sàng nhượng bộ nhẹ nếu thấy Trạm chăm lo dân tử tế.',
    bargainBias: 8,
    friendlyFallback: 'Nghe Trạm 09 vẫn giữ được kỷ luật và lo cho dân, tôi sẵn lòng bớt một phần để kịp mang thuốc về hầm.',
    neutralFallback: 'Thuốc men ngoài vùng dịch hiếm lắm, nhưng nếu kho Trạm đang chật vật thì cứ nói rõ, tôi xem bớt được gì.',
  },
  tuan_spark: {
    tone: 'Kỹ tính, thẳng thắn kiểu thợ điện, tôn trọng người hiểu giá trị linh kiện và nói ngắn gọn vào việc.',
    bargainBias: 3,
    friendlyFallback: 'Nói gọn và đúng chuyện kỹ thuật — được, tôi hạ bớt một phần để anh em Trạm 09 giữ lưới điện.',
    neutralFallback: 'Mấy món mạch điện này tôi gom cực lắm. Muốn bớt hay đổi món khác thì cứ đưa con số hợp lý ra.',
  },
  red_crow: {
    tone: 'Sắc lạnh, tự phụ kiểu thủ lĩnh vùng cảng, chỉ nể đối tác cứng cỏi và sòng phẳng.',
    bargainBias: -4,
    friendlyFallback: 'Trạm 09 dám nói thẳng mặt Quạ Đỏ mà vẫn giữ chữ tín — được, ta nới nhẹ kèo này một lần.',
    neutralFallback: 'Sóng ngắn không dành cho kẻ lưỡng lự. Trạm 09 muốn bớt giá thì phải cho thấy xứng đáng làm đối tác ngoài cảng.',
  },
  ba_bay_hat: {
    tone: 'Chân chất, ấm áp, quý trọng người biết giữ mầm sống và chia sẻ công bằng.',
    bargainBias: 7,
    friendlyFallback: 'Nghe Trạm trưởng nói có tình có lý, bà Bảy bớt cho một chút để trong hầm còn có cái giữ giống.',
    neutralFallback: 'Giống cây với thảo dược giờ quý như vàng, nhưng người cùng cảnh ngộ thì cứ thương lượng tử tế.',
  },
  thay_minh_xa: {
    tone: 'Trầm tĩnh, hiếu học, quý băng từ và bản đồ cổ, dễ mềm lòng trước thái độ tôn trọng tri thức.',
    bargainBias: 6,
    friendlyFallback: 'Hiếm ai còn trân trọng tư liệu cũ giữa thời loạn này. Tôi đồng ý nới giá kèo này cho Trạm 09.',
    neutralFallback: 'Mỗi cuộn băng hay mảnh bản đồ đều đổi bằng mồ hôi ngoài vùng đổ nát — nếu Trạm cần gấp thì cứ đề xuất phương án đổi.',
  },
  co_vy_shipper: {
    tone: 'Nhanh nhẹn, phóng khoáng, thích giao dịch dứt khoát và sòng phẳng.',
    bargainBias: 6,
    friendlyFallback: 'Chốt gọn thế mới thích chứ! Em giảm nhẹ một phần cho Trạm 09 để còn chạy kịp chuyến hàng trước bão.',
    neutralFallback: 'Hàng em chạy xuyên bão giá đã sát lắm rồi, nhưng khách quen Trạm 09 muốn đổi món tương đương thì cứ báo.',
  },
  ong_tu_ren: {
    tone: 'Bộc trực, trọng chữ tín thợ rèn, thích sự thẳng thắn và chất lượng.',
    bargainBias: 4,
    friendlyFallback: 'Nghe lọt tai đấy! Ông Tư bớt nhẹ tay một chút, miễn Trạm 09 giữ đúng hẹn giao hàng.',
    neutralFallback: 'Thép rèn đổ mồ hôi sôi nước mắt, không bán tháo được — nhưng anh em thiếu món này thì thử đổi món khác xem.',
  },
};

function labelItem(id: string): string {
  return itemsCfg[id]?.name || id;
}

function formatItemRecordVi(rec: Record<string, number>): string {
  return Object.entries(rec)
    .filter(([, q]) => Number(q) > 0)
    .map(([id, q]) => `${labelItem(id)} ×${q}`)
    .join(', ');
}

const MAX_EXTERNAL_NPC_MEMORIES = 8;

export function getExternalNpcMemories(db: GameDatabase, worldId: string, npcId: string): CharacterMemoryEntry[] {
  const row = db.db
    .prepare('SELECT memory_summary_json, updated_at_utc_ms FROM external_npcs WHERE world_id=? AND npc_id=?')
    .get(worldId, npcId) as { memory_summary_json?: string; updated_at_utc_ms?: number } | undefined;
  const rawList = safeJson<any[]>(row?.memory_summary_json, []);
  return rawList
    .slice(-MAX_EXTERNAL_NPC_MEMORIES)
    .map((entry, idx) => {
      if (typeof entry === 'string') {
        const dayMatch = entry.match(/Ngày #?(\d+)/i);
        return {
          id: `ext-mem-${idx}`,
          text: entry,
          core: /đuổi|hủy kèo|thù địch|xin lỗi|làm hòa/i.test(entry),
          tag: 'npc_memory',
          day: dayMatch ? Number(dayMatch[1]) : 1,
          created_at_utc_ms: Number(row?.updated_at_utc_ms ?? 0),
        };
      }
      return {
        id: String(entry?.id || `ext-mem-${idx}`),
        text: String(entry?.text || ''),
        core: Boolean(entry?.core),
        tag: String(entry?.tag || 'npc_memory'),
        day: Number(entry?.day ?? 1),
        created_at_utc_ms: Number(entry?.created_at_utc_ms ?? row?.updated_at_utc_ms ?? 0),
      };
    })
    .filter((m) => m.text.length > 0);
}

export function addExternalNpcMemory(
  db: GameDatabase,
  worldId: string,
  npcId: string,
  text: string,
  nowUtcMs: number,
): void {
  const clean = truncateMemoryText(text);
  if (!clean) return;
  const row = db.db
    .prepare('SELECT memory_summary_json FROM external_npcs WHERE world_id=? AND npc_id=?')
    .get(worldId, npcId) as { memory_summary_json?: string } | undefined;
  if (!row) return;
  const list = safeJson<string[]>(row.memory_summary_json, []).map((x) =>
    typeof x === 'string' ? x : String((x as any)?.text ?? ''),
  ).filter(Boolean);
  if (list[list.length - 1] !== clean) {
    list.push(clean);
  }
  const trimmed = list.slice(-MAX_EXTERNAL_NPC_MEMORIES);
  db.db
    .prepare('UPDATE external_npcs SET memory_summary_json=?, updated_at_utc_ms=? WHERE world_id=? AND npc_id=?')
    .run(JSON.stringify(trimmed), nowUtcMs, worldId, npcId);
}

function detectNpcWalkout(userMessage: string): boolean {
  const msg = userMessage.toLowerCase();
  return /đuổi đi|đuổi thẳng|cút đi|cút khỏi|biến đi|không mua|không đổi|không giao dịch|hủy kèo|bỏ kèo|dẹp đi|đóng sóng|khỏi đổi/.test(msg);
}

function detectNpcApology(userMessage: string): boolean {
  const msg = userMessage.toLowerCase();
  return /xin lỗi|làm hòa|nhận lỗi|bỏ qua cho|hiểu lầm/.test(msg);
}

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
export const MAX_SLIM_MEMORIES = 5;
export const MAX_PROMPT_CHARS = 2400; // M17.2 Slim Tier-3 budget (~450-650 tokens)
export const CHAT_STAT_MIN = -6;
export const CHAT_STAT_MAX = 6;

export interface ActiveNpcOfferView {
  row_id: string;
  npc_id: string;
  offer_id: string;
  status: string;
  original_give: Record<string, number>;
  effective_give: Record<string, number>;
  effective_receive: Record<string, number>;
  negotiated: boolean;
  negotiation_note: string | null;
  can_afford: boolean;
  give_text: string;
  receive_text: string;
  inventory_stock: Array<{ item_id: string; name: string; quantity: number }>;
}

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
  active_offer?: ActiveNpcOfferView | null;
  created_at_utc_ms: number;
  updated_at_utc_ms: number;
  closed_at_utc_ms: number | null;
}

const DialogueLlmSchema = z.object({
  reply: z.string().trim().min(4).max(480),
  sentiment_delta: z.number().int().min(CHAT_STAT_MIN).max(CHAT_STAT_MAX).optional().default(0),
  persuasion_delta: z.number().int().min(-15).max(20).optional().default(0),
  suggested_prompts: z.array(z.string().trim().min(4).max(120)).max(3).optional(),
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
  const npcDef = externalNpcsCfg[targetId];
  const npcLabel = npcDef?.name || targetId;
  const offerRow = resolveNpcOfferRow(db, worldId, targetId, contextRefId);
  return {
    targetType: 'EXTERNAL_NPC',
    targetName: npcLabel,
    contextRefId: offerRow?.id ?? (contextRefId || targetId),
    subtitle: `${npcDef?.role || 'Thương lượng ngoài Trạm'} (Tin cậy ${npc.trust_score ?? 0})`,
  };
}

function resolveNpcOfferRow(
  db: GameDatabase,
  worldId: string,
  npcId: string,
  contextRefId?: string | null,
): any | null {
  if (contextRefId && contextRefId !== npcId) {
    const byId = db.db
      .prepare('SELECT * FROM npc_offers WHERE id=? AND world_id=? AND npc_id=?')
      .get(contextRefId, worldId, npcId) as any;
    if (byId) return byId;
  }
  return (
    (db.db
      .prepare("SELECT * FROM npc_offers WHERE world_id=? AND npc_id=? AND status='ACTIVE' ORDER BY created_at_utc_ms DESC LIMIT 1")
      .get(worldId, npcId) as any) ?? null
  );
}

function buildActiveNpcOfferView(
  db: GameDatabase,
  worldId: string,
  npcId: string,
  contextRefId?: string | null,
): ActiveNpcOfferView | null {
  const row = resolveNpcOfferRow(db, worldId, npcId, contextRefId);
  if (!row) return null;
  const npcDef = externalNpcsCfg[npcId];
  const offerDef = npcDef?.offers?.find((o: any) => o.id === row.offer_id);
  if (!offerDef) return null;
  const effective = getEffectiveNpcOfferTerms(row, offerDef);
  const invRows = db.db
    .prepare('SELECT item_id, quantity FROM inventory_items WHERE world_id=? AND quantity>0 ORDER BY quantity DESC, item_id ASC')
    .all(worldId) as Array<{ item_id: string; quantity: number }>;
  const invMap = new Map(invRows.map((r) => [r.item_id, Number(r.quantity)]));
  const canAfford = Object.entries(effective.give).every(([id, q]) => (invMap.get(id) ?? 0) >= Number(q));
  const inventoryStock = invRows.map((r) => ({
    item_id: r.item_id,
    name: labelItem(r.item_id),
    quantity: Number(r.quantity),
  }));
  return {
    row_id: String(row.id),
    npc_id: npcId,
    offer_id: String(row.offer_id),
    status: String(row.status),
    original_give: { ...(offerDef.give ?? {}) },
    effective_give: effective.give,
    effective_receive: effective.receive,
    negotiated: effective.negotiated,
    negotiation_note: effective.negotiation_note,
    can_afford: canAfford,
    give_text: formatItemRecordVi(effective.give),
    receive_text: formatItemRecordVi(effective.receive),
    inventory_stock: inventoryStock,
  };
}

function normalizePromptKey(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function buildSuggestedPrompts(
  db: GameDatabase,
  worldId: string,
  sessionType: DialogueSessionType,
  targetId: string,
  contextRefId: string | null,
  messages: Array<{ sender: string; content: string }> = [],
  turnCount = 0,
  maxTurns = DEFAULT_MAX_TURNS,
  llmSuggestions?: string[] | null,
): string[] {
  const askedKeys = new Set(
    messages
      .filter((m) => m.sender === 'COMMANDER')
      .map((m) => normalizePromptKey(m.content))
      .filter(Boolean),
  );
  const lastCharMsg =
    [...messages]
      .reverse()
      .find((m) => m.sender === 'CHARACTER')
      ?.content?.toLowerCase() ?? '';
  const turnsRemaining = Math.max(0, maxTurns - turnCount);

  const dynamicPool: string[] = [];
  const basePool: string[] = [];

  if (sessionType === 'CASE_INTERROGATION' && contextRefId) {
    const caseRow = db.db
      .prepare('SELECT case_facts_json, revealed_evidence_ids_json FROM crime_cases WHERE id=? AND world_id=?')
      .get(contextRefId, worldId) as any;
    const facts = safeJson<CaseFacts>(caseRow?.case_facts_json, null as any);
    const revealed = new Set(safeJson<string[]>(caseRow?.revealed_evidence_ids_json, []));

    if (/nghe tiếng|hành lang|đổi ca|khoang|mượn|kiểm tra/.test(lastCharMsg)) {
      dynamicPool.push('Ai có thể xác nhận anh/chị đã ở đúng vị trí đó vào giờ đổi ca?');
      dynamicPool.push('Lúc nghe tiếng động ngoài hành lang, anh/chị có thấy bóng người hay ánh đèn nào không?');
    }
    if (/đổ lỗi|quy chụp|không phải tôi|oan|vô tội/.test(lastCharMsg)) {
      dynamicPool.push('Nếu anh/chị vô tội, tại sao lời khai lại khớp đúng khung giờ xảy ra vụ việc?');
      dynamicPool.push('Vậy theo anh/chị ai mới có động cơ và tiếp cận được hiện trường?');
    }
    for (const ev of facts?.evidence ?? []) {
      if (revealed.has(ev.id)) {
        basePool.push(`Giải thích thế nào về vật chứng "${ev.title}"?`);
      }
    }
    basePool.push(
      'Lúc sự việc xảy ra anh/chị chính xác đang ở đâu?',
      'Anh/chị có thấy ai khả nghi quanh hiện trường không?',
      'Trước khi sự việc xảy ra, anh/chị có xảy ra mâu thuẫn với ai trong hầm không?',
      'Còn chi tiết nào anh/chị đang giấu để bao che cho người khác không?',
    );
    if (turnsRemaining <= 2) {
      dynamicPool.push('Đây là cơ hội cuối để nói thật — anh/chị có muốn bổ sung lời khai trước khi tôi ra phán quyết không?');
    }
  } else if (sessionType === 'ULTIMATUM_NEGOTIATION') {
    if (/nước|lương|khẩu phần|đói|khát/.test(lastCharMsg)) {
      dynamicPool.push('Tôi sẽ ưu tiên cử đội thực địa đi gom nước và lương ngay hôm nay — mọi người cần bao nhiêu để yên tâm?');
    }
    if (/tin|thất hứa|oán|bất công|áp đặt/.test(lastCharMsg)) {
      dynamicPool.push('Tôi nhận trách nhiệm về những quyết định vừa qua — hãy cho tôi thấy điều gì sẽ khôi phục lòng tin.');
    }
    basePool.push(
      'Tôi cam kết chia lại khẩu phần minh bạch ngay hôm nay — hãy cho tôi thời gian.',
      'Chúng ta đều muốn giữ Trạm 09 sống sót, đừng để nội bộ tự hủy diệt.',
      'Các anh chị cần điều kiện cụ thể nào để hạ vũ khí quay về ca trực?',
      'Nếu tôi lập hội đồng giám sát phân phối vật tư cùng cư dân, mọi người có đồng ý đình chiến không?',
      'Vây hãm bên ngoài đang mạnh lên — lúc này chia rẽ thì tất cả cùng chết.',
    );
    if (turnsRemaining <= 2) {
      dynamicPool.push('Chốt lại: tôi cam kết điều chỉnh theo đề nghị hợp lý nhất — các anh chị đồng ý giải tán nhé?');
    }
  } else if (sessionType === 'CONFLICT_NEGOTIATION') {
    if (/ca trực|mệt|quá tải|công bằng/.test(lastCharMsg)) {
      dynamicPool.push('Tôi sẽ luân phiên ca trực nặng nhẹ đều nhau ngay từ ngày mai — hai bên đồng ý chứ?');
    }
    if (/kho|vật tư|giấu|lấy|khẩu phần/.test(lastCharMsg)) {
      dynamicPool.push('Tôi sẽ công khai sổ kiểm kê kho để cả hai bên cùng đối chiếu, không ai chịu thiệt.');
    }
    basePool.push(
      'Cả hai bên bình tĩnh trình bày điểm bất mãn lớn nhất đi.',
      'Nếu tôi điều chỉnh lại ca trực công bằng hơn, hai người có đồng ý bắt tay không?',
      'Boong-ke đang căng thẳng, tôi cần hai người đặt an toàn Trạm lên trước.',
      'Mỗi bên nhượng bộ một bước để giữ kỷ luật chung — các anh chị đề xuất phương án nào?',
      'Nếu tiếp tục xô xát, tôi buộc phải áp dụng kỷ luật Trạm — hai người có muốn giải quyết êm đẹp không?',
    );
    if (turnsRemaining <= 2) {
      dynamicPool.push('Thống nhất phương án hòa giải này nhé, cả hai quay lại vị trí trực ngay bây giờ.');
    }
  } else if (sessionType === 'NPC_NEGOTIATION') {
    const npcRow = db.db
      .prepare('SELECT trust_score, attitude FROM external_npcs WHERE world_id=? AND npc_id=?')
      .get(worldId, targetId) as any;
    const isHostile = Number(npcRow?.trust_score ?? 0) <= -25 || npcRow?.attitude === 'HOSTILE';
    const offerView = buildActiveNpcOfferView(db, worldId, targetId, contextRefId);
    const giveSummary = offerView ? offerView.give_text : 'vật tư đề nghị';
    if (isHostile) {
      basePool.push(
        'Lần trước tôi hơi nóng nảy — cho tôi xin lỗi, Trạm 09 muốn làm hòa và làm ăn sòng phẳng lại.',
        `Tôi đồng ý chốt đúng giá (${giveSummary}) để chứng minh thiện chí của Trạm 09.`,
        'Nếu không hợp nhau thì thôi, tôi hủy kèo này và đóng sóng.',
        'Trạm 09 cần đối tác lâu dài ngoài cảng — có cách nào để hai bên gỡ hiểu lầm không?',
      );
    } else {
      if (offerView?.negotiated) {
        dynamicPool.push('Cảm ơn đã nới kèo — ngoài vùng cảng dạo này có tin tức hay mối nguy nào đáng chú ý không?');
        dynamicPool.push('Lần giao dịch sau Trạm 09 nên tích trữ mặt hàng nào để dễ trao đổi với bạn nhất?');
      } else if (/giá|lỗ|không hạ|khó|thiếu/.test(lastCharMsg)) {
        dynamicPool.push('Tôi hiểu hàng hiếm — vậy nếu tôi đổi sang một món tương đương đang sẵn trong kho thì sao?');
        dynamicPool.push('Trạm 09 đang mở rộng tuyến thực địa, nếu giữ mối lâu dài bạn có thể nới nhẹ 1 chút không?');
      }
      basePool.push(
        `Trạm 09 luôn giữ lời với đối tác sòng phẳng — có thể bớt nhẹ 1 món từ kèo (${giveSummary}) không?`,
        'Kho Trạm đang thiếu đúng món này, tôi có thể đổi bằng vật tư tương đương khác trong kho không?',
        'Ngoài vùng cảng dạo này phe phái hay quái vật biến dị có động tĩnh gì mới không?',
        'Nếu không thống nhất được thì thôi, tôi hủy kèo này.',
      );
    }
  } else if (sessionType === 'SCAVENGER_CHAT') {
    const scav = db.db
      .prepare('SELECT hp, max_hp, stamina, max_stamina, radiation, morale, status FROM scavengers WHERE id=? AND world_id=?')
      .get(targetId, worldId) as any;
    if (/quạ đỏ|phiến quân|quái|biến dị|áp lực|nguy hiểm|vành đai/.test(lastCharMsg)) {
      dynamicPool.push('Theo kinh nghiệm của bạn, ra khu đó nên mang theo đối sách hay trang bị nào để an toàn nhất?');
    }
    if (/mệt|thương|xạ|nước|lương|áp lực/.test(lastCharMsg) || (scav && (Number(scav.hp) < Number(scav.max_hp) * 0.7 || Number(scav.radiation) >= 25))) {
      dynamicPool.push('Bạn cứ ưu tiên hồi phục ở Trạm trước — hiện tại cần thêm thuốc hay trang bị gì nhất?');
    }
    if (/cảm ơn|ổn|bám trụ|sẵn sàng|chỉ huy/.test(lastCharMsg)) {
      dynamicPool.push('Tốt lắm — theo bạn chuyến thám hiểm tiếp theo nên nhắm khu vực nào lời nhất?');
    }
    basePool.push(
      'Ngoài vùng đổ nát dạo này có dấu hiệu gì bất thường không?',
      'Thể lực và tinh thần của bạn hiện tại thế nào?',
      'Anh em trong đội thực địa đang đánh giá cách chỉ huy của tôi ra sao?',
      'Bộ trang bị bạn đang mang có món nào cần nâng cấp hay sửa gấp không?',
      'Bạn thấy kho vật tư của Trạm hiện tại đang thiếu thứ gì nhất cho các chuyến đi xa?',
    );
    if (turnsRemaining <= 2) {
      dynamicPool.push('Cảm ơn những thông tin đó — giữ sức khỏe nhé, chuẩn bị cho chuyến xuất phát tới.');
    }
  } else {
    // RESIDENT_CHAT
    if (/nước|lương|điện|thiếu|kho|khẩu phần/.test(lastCharMsg)) {
      dynamicPool.push('Tôi đang cân đối lại kho vật tư — khu vực của bạn đang thiếu thứ gì gấp nhất?');
    }
    if (/bàn tán|lo|sợ|căng thẳng|bất mãn|công bằng/.test(lastCharMsg)) {
      dynamicPool.push('Mọi người lo nhất chuyện gì? Nói thẳng để tôi xử lý trước khi tình hình căng lên.');
    }
    if (/ốm|bệnh|mệt|ca trực|nghỉ/.test(lastCharMsg)) {
      dynamicPool.push('Nếu quá tải cứ báo tôi điều chỉnh ca trực hoặc cấp thêm y tế ngay nhé.');
    }
    basePool.push(
      'Dạo này công việc và sức khỏe của bạn trong hầm ổn chứ?',
      'Mọi người trong boong-ke đang bàn tán điều gì nhất?',
      'Bạn có đề xuất gì để Trạm 09 vận hành tốt hơn không?',
      'Không khí giữa các cư dân ở khu làm việc của bạn dạo này ra sao?',
      'Cảm ơn bạn đã chia sẻ thẳng thắn — có việc gì cần tôi ưu tiên giải quyết hôm nay không?',
    );
    if (turnsRemaining <= 2) {
      dynamicPool.push('Cảm ơn bạn đã góp ý, giữ gìn sức khỏe trong ca trực tiếp theo nhé.');
    }
  }

  const picked: string[] = [];
  const seen = new Set<string>();
  const tryAdd = (raw: string) => {
    const clean = String(raw || '').replace(/^["'•\-\d.)\s]+|["'\s]+$/g, '').trim();
    if (clean.length < 6 || clean.length > 120) return;
    const key = normalizePromptKey(clean);
    if (!key || seen.has(key) || askedKeys.has(key)) return;
    seen.add(key);
    picked.push(clean);
  };

  for (const s of llmSuggestions ?? []) {
    if (picked.length >= 3) break;
    tryAdd(s);
  }
  for (const s of dynamicPool) {
    if (picked.length >= 3) break;
    tryAdd(s);
  }
  for (const s of basePool) {
    if (picked.length >= 3) break;
    tryAdd(s);
  }
  // If almost everything was asked in a long chat, allow unused base fallback without askedKeys restriction
  if (picked.length < 3) {
    for (const s of [...dynamicPool, ...basePool]) {
      if (picked.length >= 3) break;
      const clean = String(s || '').trim();
      const key = normalizePromptKey(clean);
      if (clean && key && !seen.has(key)) {
        seen.add(key);
        picked.push(clean);
      }
    }
  }

  return picked.slice(0, 3);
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
      : sess.target_type === 'EXTERNAL_NPC'
        ? getExternalNpcMemories(db, worldId, sess.target_id)
        : [];

  const activeOffer =
    sess.session_type === 'NPC_NEGOTIATION'
      ? buildActiveNpcOfferView(db, worldId, sess.target_id, sess.context_ref_id ?? null)
      : null;

  const storedSuggestions = safeJson<string[] | null>(sess.suggested_prompts_json, null);
  const turnCount = Number(sess.turn_count ?? 0);
  const maxTurns = Number(sess.max_turns ?? DEFAULT_MAX_TURNS);
  const suggestedPrompts =
    Array.isArray(storedSuggestions) && storedSuggestions.length > 0
      ? buildSuggestedPrompts(db, worldId, sess.session_type, sess.target_id, sess.context_ref_id ?? null, messages, turnCount, maxTurns, storedSuggestions)
      : buildSuggestedPrompts(db, worldId, sess.session_type, sess.target_id, sess.context_ref_id ?? null, messages, turnCount, maxTurns);

  return {
    id: sess.id,
    session_type: sess.session_type,
    target_type: sess.target_type,
    target_id: sess.target_id,
    target_name: sess.target_name,
    context_ref_id: sess.context_ref_id ?? null,
    status: sess.status,
    turn_count: turnCount,
    max_turns: maxTurns,
    turns_remaining: Math.max(0, maxTurns - turnCount),
    persuasion_score: Number(sess.persuasion_score ?? 0),
    effect_applied: Boolean(sess.effect_applied),
    summary_memory: sess.summary_memory ?? null,
    suggested_prompts: suggestedPrompts,
    memories,
    messages,
    active_offer: activeOffer,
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

  const activeNpcOffer =
    input.sessionType === 'NPC_NEGOTIATION'
      ? buildActiveNpcOfferView(db, worldId, input.targetId, meta.contextRefId)
      : null;

  const openingLine =
    input.sessionType === 'CASE_INTERROGATION'
      ? `Phòng thẩm vấn mở hồ sơ với ${meta.targetName}. Hãy đối chiếu vật chứng đã giám định và đặt câu hỏi trực tiếp.`
      : input.sessionType === 'ULTIMATUM_NEGOTIATION'
        ? `Đại diện phe phản kháng bước vào phòng đối thoại. Thái độ của họ chịu ảnh hưởng trực tiếp từ uy tín của Trạm trưởng.`
        : input.sessionType === 'CONFLICT_NEGOTIATION'
          ? `Hai phía xung đột đang chờ nghe lập trường trực tiếp từ Trạm trưởng.`
          : input.sessionType === 'NPC_NEGOTIATION'
            ? activeNpcOffer
              ? `Kênh sóng ngắn nối với ${meta.targetName}. Kèo hiện tại: Giao ${activeNpcOffer.give_text} → Nhận ${activeNpcOffer.receive_text}. Thương lượng hợp lý có thể giảm bớt 1 món hoặc đổi sang vật tư tương đương có trong kho.`
              : `Kênh sóng ngắn nối với ${meta.targetName}. Hãy trao đổi để cải thiện tin cậy và điều kiện giao dịch.`
            : input.sessionType === 'SCAVENGER_CHAT'
              ? `Trò chuyện với ${meta.targetName}. Động viên giúp hồi +4..6 Tinh thần và có thể nhận thêm manh mối thực địa (1 lần/ngày).`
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

function selectSlimMemories(mems: CharacterMemoryEntry[]): CharacterMemoryEntry[] {
  if (mems.length <= MAX_SLIM_MEMORIES) return mems;
  const cores = mems.filter((m) => m.core).slice(-2);
  const recents = mems.filter((m) => !m.core).slice(-(MAX_SLIM_MEMORIES - cores.length));
  return [...cores, ...recents].slice(-MAX_SLIM_MEMORIES);
}

function relevantPerceptionGroup(sessionType: DialogueSessionType): 'RESIDENTS' | 'SCAVENGERS' | 'EXTERNAL' {
  if (sessionType === 'NPC_NEGOTIATION') return 'EXTERNAL';
  if (sessionType === 'SCAVENGER_CHAT') return 'SCAVENGERS';
  return 'RESIDENTS';
}

/**
 * M17.2 Slim Tier-3 Prompt Context Builder (<= MAX_PROMPT_CHARS ~ 450-650 tokens).
 * Sends ONLY 1 relevant Commander Perception group & at most 5 memories for fast TTFT.
 */
export function buildCompactDialoguePrompt(
  db: GameDatabase,
  worldId: string,
  sess: any,
  userMessage: string,
  nowUtcMs: number,
  opts?: { streamPlainText?: boolean; lockedBargainInstruction?: string | null },
): { systemPrompt: string; userPrompt: string; totalChars: number } {
  const lore = getWorldLoreBase();
  const identity = getCommanderIdentity(db, worldId, nowUtcMs);
  const perceptions = getCommanderPerceptions(db, worldId, nowUtcMs);
  const targetGroup = relevantPerceptionGroup(sess.session_type);
  const relPerc = perceptions.find((p) => p.group_id === targetGroup) ?? perceptions[0];
  const res = db.db.prepare('SELECT water, food, power, defense FROM base_resources WHERE world_id=?').get(worldId) as any;

  const loreShort = `${lore.setting.title}: hậu tận thế Thành phố Cảng VN, thực tế u ám, ngắn gọn tự nhiên.`;
  const stationShort = `Ngày ${identity.survival_day} · Trạm trưởng: ${identity.commander_name} · Bất mãn: ${identity.unrest}% · Kho: Nước ${res?.water ?? 0}, Lương ${res?.food ?? 0}, Điện ${res?.power ?? 0}, Thủ ${res?.defense ?? 0}.`;
  const perceptionShort = relPerc
    ? `${relPerc.group_id}:${relPerc.archetype_label}(Tin${relPerc.trust}/Sợ${relPerc.fear}/Công${relPerc.fairness})`
    : '';

  // Tier-2 memories (max 5 most relevant) ONLY for this character
  let charProfile = `Nhân vật: ${sess.target_name}`;
  let memBlock = '';
  if (sess.target_type === 'RESIDENT') {
    const r = db.db
      .prepare('SELECT name, age, personality, job_role, trust, loyalty, illness_state FROM residents WHERE id=? AND world_id=?')
      .get(sess.target_id, worldId) as any;
    if (r) {
      charProfile = `${r.name} (${r.age}t, ${r.job_role}, tính cách ${r.personality}, Tin cậy ${r.trust}, Trung thành ${r.loyalty}${r.illness_state && r.illness_state !== 'NONE' ? `, đang ${r.illness_state}` : ''}).`;
    }
    const mems = selectSlimMemories(getCharacterMemories(db, worldId, 'RESIDENT', sess.target_id));
    if (mems.length > 0) {
      memBlock = `Ký ức (${mems.length}): ${mems.map((m) => `${m.core ? '[CỐT]' : '[GẦN]'} ${m.text.slice(0, 95)}`).join(' ; ')}`;
    }
  } else if (sess.target_type === 'SCAVENGER') {
    const s = db.db
      .prepare('SELECT name, background_id, traits_json, hp, max_hp, morale, status FROM scavengers WHERE id=? AND world_id=?')
      .get(sess.target_id, worldId) as any;
    if (s) {
      charProfile = `${s.name} (Scavenger ${s.background_id}, tính cách ${s.traits_json}, HP ${s.hp}/${s.max_hp}, Tinh thần ${s.morale}).`;
    }
    const mems = selectSlimMemories(getCharacterMemories(db, worldId, 'SCAVENGER', sess.target_id));
    if (mems.length > 0) {
      memBlock = `Ký ức (${mems.length}): ${mems.map((m) => `${m.core ? '[CỐT]' : '[GẦN]'} ${m.text.slice(0, 95)}`).join(' ; ')}`;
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
      .prepare('SELECT npc_id, trust_score, attitude, current_zone_id FROM external_npcs WHERE npc_id=? AND world_id=?')
      .get(sess.target_id, worldId) as any;
    const npcDef = externalNpcsCfg[sess.target_id];
    const persona = NPC_PERSONAS[sess.target_id];
    const offerView = buildActiveNpcOfferView(db, worldId, sess.target_id, sess.context_ref_id ?? null);
    const invRows = db.db
      .prepare('SELECT item_id, quantity FROM inventory_items WHERE world_id=? AND quantity>0 ORDER BY quantity DESC LIMIT 6')
      .all(worldId) as Array<{ item_id: string; quantity: number }>;
    const invSummary = invRows.map((i) => `${labelItem(i.item_id)} ×${i.quantity}`).join(', ');
    const npcMems = getExternalNpcMemories(db, worldId, sess.target_id).slice(-5);
    if (npcMems.length > 0) {
      memBlock = `Ký ức về Trạm 09 (${npcMems.length}): ${npcMems.map((m) => m.text.slice(0, 95)).join(' ; ')}`;
    }
    const attitude = String(npc?.attitude || 'NEUTRAL');
    charProfile = `${npcDef?.name || sess.target_name} (${npcDef?.role || 'Thương nhân ngoài cảng'}, Tin cậy ${npc?.trust_score ?? 0}, Thái độ ${attitude}). Tính cách: ${persona?.tone || 'Thực tế, sòng phẳng.'}`;
    contextFacts = offerView
      ? `Kèo hiện tại: Giao ${offerView.give_text} → Nhận ${offerView.receive_text}${offerView.negotiated ? ` (${offerView.negotiation_note})` : ''}. Kho Trạm có: ${invSummary || 'rất ít vật tư'}. Hãy nhớ lịch sử ký ức với Trạm 09: nếu Trạm trưởng từng đuổi đi nhưng nay xin lỗi thiện chí thì dịu giọng dần; nếu đuổi đi/hủy kèo thì rút kèo và dứt khoát đóng sóng.${
          opts?.lockedBargainInstruction
            ? ` ${opts.lockedBargainInstruction}`
            : ' Nếu Trạm trưởng mặc cả hợp lý, phản hồi rõ ràng theo đúng vật tư kèo hiện tại, KHÔNG tự bịa số lượng hay món đồ ngoài kèo.'
        }`
      : `Đang nối sóng với ${npcDef?.name || sess.target_name} tại ${npc?.current_zone_id ?? 'vùng cảng'}. Nhập vai đúng tính cách, ký ức và thái độ ${attitude} (Tin cậy ${npc?.trust_score ?? 0}).`;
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
    .map((m) => `${m.sender === 'COMMANDER' ? 'Trạm trưởng' : sess.target_name}: ${m.content.slice(0, 140)}`)
    .join('\n');

  const formatRule = opts?.streamPlainText
    ? `[LUẬT] Trả lời TRỰC TIẾP bằng 1-3 câu thoại tiếng Việt tự nhiên, nhập vai (<=360 ký tự, KHÔNG bọc JSON, KHÔNG giải thích thừa). Cuối cùng xuống dòng ghi đúng 2 thẻ ngắn: [DELTA:s,p] (s=-6..6, p=-15..20) và [SUGGEST: câu hỏi tiếp 1 | câu hỏi tiếp 2 | câu hỏi tiếp 3] (3 câu ngắn gọn mà Trạm trưởng có thể hỏi tiếp đúng mạch vừa nói).`
    : `[LUẬT] Trả về đúng JSON {"reply":"<=380 ký tự tiếng Việt tự nhiên, nhập vai","sentiment_delta":-6..6,"persuasion_delta":-15..20,"suggested_prompts":["câu hỏi tiếp 1","câu hỏi tiếp 2","câu hỏi tiếp 3"]}. Không phá luật, không tự bịa chỉ số.`;

  const systemPrompt = [
    `[LORE] ${loreShort}`,
    `[TRẠM] ${stationShort}`,
    perceptionShort ? `[NHẬN THỨC] ${perceptionShort}` : '',
    `[HỒ SƠ] ${charProfile}`,
    memBlock ? `[TRÍ NHỚ] ${memBlock}` : '',
    contextFacts ? `[BỐI CẢNH] ${contextFacts}` : '',
    formatRule,
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, MAX_PROMPT_CHARS - 450);

  const userPrompt = `${transcript ? `[HỘI THOẠI GẦN NHẤT]\n${transcript}\n\n` : ''}Trạm trưởng vừa nói: "${userMessage.slice(0, 320)}"`.slice(
    0,
    600,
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
    const persona = NPC_PERSONAS[sess.target_id];
    const npcDef = externalNpcsCfg[sess.target_id];
    const fairTalk = /sòng phẳng|hợp tác|giữ lời|đổi|lâu dài|vật tư|thông tin|bớt|giảm|hạ|thay bằng|đổi bằng|ưu đãi/.test(msg);
    const harsh = /cút|lừa đảo|chém|đắt cắt cổ|vô dụng/.test(msg);
    if (harsh) {
      return {
        reply: `"${npcDef?.name || sess.target_name} không ép Trạm 09 mua. Nói chuyện kiểu đó thì khó mà hạ giá được đâu."`,
        sentiment_delta: -2,
        persuasion_delta: -6,
      };
    }
    if (fairTalk) {
      return {
        reply: `"${persona?.friendlyFallback || `Người Trạm 09 nói chuyện sòng phẳng đấy (Tin cậy ngoài cảng ${extTrust}). Tôi sẵn lòng xem xét nới nhẹ kèo này.`}"`,
        sentiment_delta: 3,
        persuasion_delta: 12,
      };
    }
    return {
      reply: `"${persona?.neutralFallback || `Cứ nói thẳng điều kiện Trạm 09 mong muốn, ${npcDef?.name || sess.target_name} sẽ cân nhắc theo tình hình hàng hóa hiện tại.`}"`,
      sentiment_delta: 1,
      persuasion_delta: 3,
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

const SWAP_CANDIDATE_ITEMS = [
  'scrap_metal',
  'cloth',
  'clean_water',
  'canned_food',
  'electronic_parts',
  'battery_cell',
  'mutant_herb',
  'mutant_tissue',
];

interface PrecomputedNpcBargain {
  applied: boolean;
  offerRowId: string | null;
  note: string | null;
  newGive: Record<string, number> | null;
  newReceive: Record<string, number> | null;
  promptInstruction: string | null;
  fallbackReply: string | null;
}

function precomputeNpcBargain(
  db: GameDatabase,
  worldId: string,
  npcId: string,
  contextRefId: string | null,
  userMessage: string,
  currentPersuasion: number,
  nowUtcMs: number,
): PrecomputedNpcBargain {
  const empty: PrecomputedNpcBargain = {
    applied: false,
    offerRowId: null,
    note: null,
    newGive: null,
    newReceive: null,
    promptInstruction: null,
    fallbackReply: null,
  };
  const row = resolveNpcOfferRow(db, worldId, npcId, contextRefId);
  if (!row || row.status !== 'ACTIVE' || row.give_override_json || row.receive_override_json) {
    return empty;
  }
  const npcDef = externalNpcsCfg[npcId];
  const offerDef = npcDef?.offers?.find((o: any) => o.id === row.offer_id);
  if (!offerDef?.give || !offerDef?.receive) return empty;

  const msg = userMessage.toLowerCase().replace(/trạm\s*0?9/g, '');
  const origGive = { ...(offerDef.give as Record<string, number>) };
  const origReceive = { ...(offerDef.receive as Record<string, number>) };
  const origEntries = Object.entries(origGive).filter(([, q]) => Number(q) > 0);
  const origRecvEntries = Object.entries(origReceive).filter(([, q]) => Number(q) > 0);
  const origKeys = new Set(origEntries.map(([k]) => k));
  const totalOrigQty = origEntries.reduce((s, [, q]) => s + Number(q), 0);

  const wantsDiscount = /bớt|giảm|hạ giá|rẻ hơn|đắt|mắc|ít hơn|1 món|ưu đãi/.test(msg);
  const wantsSwap = /đổi bằng|thay bằng|trả bằng|không có|hết|thay thế|món khác|vật tư khác|tương đương/.test(msg);

  // Only detect demanding MORE received items when player is NOT asking for a discount
  const primaryRecv = origRecvEntries[0];
  const requestedNumMatch = msg.match(/(?:phải|đủ|lên|thêm)\s*(\d+)\b/);
  const requestedNum = requestedNumMatch ? Number(requestedNumMatch[1]) : null;
  const wantsMoreReceive =
    !wantsDiscount &&
    Boolean(primaryRecv) &&
    ((requestedNum !== null && requestedNum > Number(primaryRecv[1])) ||
      /thêm 1|tăng thêm|giao thêm|nhận thêm|nhiều hơn/.test(msg));
  if (!wantsMoreReceive && !wantsDiscount && !wantsSwap && currentPersuasion < 10) {
    return empty;
  }

  const npcRow = db.db
    .prepare('SELECT trust_score, attitude FROM external_npcs WHERE npc_id=? AND world_id=?')
    .get(npcId, worldId) as any;
  const npcTrust = Number(npcRow?.trust_score ?? 0);
  if (npcTrust <= -25 || npcRow?.attitude === 'HOSTILE' || detectNpcWalkout(userMessage)) {
    return empty;
  }
  const extPerc = getCommanderPerceptions(db, worldId, nowUtcMs).find((p) => p.group_id === 'EXTERNAL');
  const extTrust = Number(extPerc?.trust ?? 48);
  const personaBias = NPC_PERSONAS[npcId]?.bargainBias ?? 4;
  const intentBonus = wantsMoreReceive || wantsDiscount || wantsSwap ? 10 : 0;
  const bargainPower = currentPersuasion + intentBonus + Math.round(npcTrust / 4) + Math.round((extTrust - 45) / 5) + personaBias;
  if (bargainPower < 8) {
    return empty;
  }

  // Path 1: Player asks for +1 received item → fair counter-deal (+1 receive, +1 give unless high trust >= 20)
  if (wantsMoreReceive && primaryRecv) {
    const [recvId, recvQty] = primaryRecv;
    const newReceive = { ...origReceive, [recvId]: Number(recvQty) + 1 };
    const [firstGiveId, firstGiveQty] = origEntries[0];
    const extraGive = npcTrust >= 20 ? 0 : 1;
    const newGive = { ...origGive, [firstGiveId]: Number(firstGiveQty) + extraGive };
    const giveText = formatItemRecordVi(newGive);
    const recvText = formatItemRecordVi(newReceive);
    const note =
      extraGive > 0
        ? `Thương lượng tăng nhận ${labelItem(recvId)} (${recvQty} → ${Number(recvQty) + 1}), bù thêm +1 ${labelItem(firstGiveId)}`
        : `Thương lượng tăng nhận ${labelItem(recvId)} (${recvQty} → ${Number(recvQty) + 1}) nhờ tin cậy cao`;
    return {
      applied: true,
      offerRowId: String(row.id),
      note,
      newGive,
      newReceive,
      promptInstruction: `KÈO ĐÃ CHỐT BẮT BUỘC: Bạn vừa đồng ý kèo mới: Giao ${giveText} → Nhận ${recvText}. HÃY NÓI ĐÚNG CON SỐ NÀY, TUYỆT ĐỐI KHÔNG tự bịa thêm món khác.`,
      fallbackReply: `"Được thôi, ${npcDef?.name || npcId} đồng ý chốt kèo mới: Giao ${giveText} → Nhận ${recvText}. Chốt nhanh kẻo tôi nhổ trại."`,
    };
  }

  // Path 2: Swap to an equivalent item currently in player inventory
  if (wantsSwap) {
    const invRows = db.db
      .prepare('SELECT item_id, quantity FROM inventory_items WHERE world_id=? AND quantity>=2 ORDER BY quantity DESC')
      .all(worldId) as Array<{ item_id: string; quantity: number }>;

    let chosenItem: { item_id: string; quantity: number } | undefined;
    for (const inv of invRows) {
      if (origKeys.has(inv.item_id)) continue;
      const viName = labelItem(inv.item_id).toLowerCase();
      if (msg.includes(inv.item_id.toLowerCase()) || msg.includes(viName.split(' ')[0] || '')) {
        chosenItem = inv;
        break;
      }
    }
    if (!chosenItem) {
      chosenItem = invRows.find((inv) => !origKeys.has(inv.item_id) && SWAP_CANDIDATE_ITEMS.includes(inv.item_id));
    }
    if (chosenItem) {
      const swapQty = Math.max(2, Math.min(chosenItem.quantity, totalOrigQty));
      const newGive = { [chosenItem.item_id]: swapQty };
      const giveText = formatItemRecordVi(newGive);
      const recvText = formatItemRecordVi(origReceive);
      const note = `Thương lượng đổi sang trả ${giveText}`;
      return {
        applied: true,
        offerRowId: String(row.id),
        note,
        newGive,
        newReceive: origReceive,
        promptInstruction: `KÈO ĐÃ CHỐT BẮT BUỘC: Bạn vừa đồng ý đổi sang kèo mới: Giao ${giveText} → Nhận ${recvText}. HÃY NÓI ĐÚNG CON SỐ NÀY, TUYỆT ĐỐI KHÔNG bịa món khác.`,
        fallbackReply: `"Được, ${npcDef?.name || npcId} chấp nhận đổi sang kèo mới: Giao ${giveText} → Nhận ${recvText}."`,
      };
    }
  }

  // Path 3: Reduce the largest give item by 1 (never below 1)
  const reducible = [...origEntries].sort((a, b) => Number(b[1]) - Number(a[1])).find(([, q]) => Number(q) >= 2);
  if (reducible) {
    const [itemId, qty] = reducible;
    const newGive = { ...origGive, [itemId]: Number(qty) - 1 };
    const giveText = formatItemRecordVi(newGive);
    const recvText = formatItemRecordVi(origReceive);
    const note = `Thương lượng giảm 1 ${labelItem(itemId)} (${qty} → ${Number(qty) - 1})`;
    return {
      applied: true,
      offerRowId: String(row.id),
      note,
      newGive,
      newReceive: origReceive,
      promptInstruction: `KÈO ĐÃ CHỐT BẮT BUỘC: Bạn vừa đồng ý giảm giá kèo mới: Giao ${giveText} → Nhận ${recvText}. HÃY NÓI ĐÚNG CON SỐ NÀY, TUYỆT ĐỐI KHÔNG bịa thêm món hay đổi con số khác.`,
      fallbackReply: `"Nể Trạm 09 sòng phẳng, ${npcDef?.name || npcId} đồng ý kèo mới: Giao ${giveText} → Nhận ${recvText}."`,
    };
  }

  return empty;
}

function buildScavengerFieldIntel(db: GameDatabase, worldId: string): string {
  const topThreat = db.db
    .prepare('SELECT threat_system, pressure, state FROM threat_states WHERE world_id=? ORDER BY pressure DESC LIMIT 1')
    .get(worldId) as any;
  const redCrow = db.db
    .prepare("SELECT trust_score, current_zone_id FROM external_npcs WHERE world_id=? AND npc_id='red_crow'")
    .get(worldId) as any;
  if (topThreat && Number(topThreat.pressure ?? 0) >= 35) {
    const tName = threatsCfg[topThreat.threat_system]?.name || topThreat.threat_system;
    return `Manh mối thực địa: Dấu vết của ${tName} quanh vành đai đang dày lên (áp lực ${topThreat.pressure}/150) — nên chuẩn bị phòng ngừa sớm hoặc mang đối sách khi ra ngoài.`;
  }
  if (redCrow) {
    return `Manh mối thực địa: Trạm gác của Quạ Đỏ gần đây hoạt động quanh khu ${redCrow.current_zone_id || 'Cảng'} (Tin cậy hiện tại ${redCrow.trust_score ?? 0}).`;
  }
  return 'Manh mối thực địa: Các tuyến đường vành đai tạm yên ắng, thích hợp tranh thủ gom phế liệu và nước sạch.';
}

export function parseStreamDeltaMarker(rawText: string): {
  cleanReply: string;
  sentimentDelta: number | null;
  persuasionDelta: number | null;
  suggestedPrompts: string[];
} {
  let working = rawText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  let suggestedPrompts: string[] = [];
  const suggestMatch = working.match(/\[SUGGEST:\s*([^\]]+)\]/i);
  if (suggestMatch) {
    suggestedPrompts = suggestMatch[1]
      .split('|')
      .map((s) => s.replace(/^["'•\-\d.)\s]+|["'\s]+$/g, '').trim())
      .filter((s) => s.length >= 6 && s.length <= 120)
      .slice(0, 3);
    working = working.replace(suggestMatch[0], '').trim();
  }
  let sentimentDelta: number | null = null;
  let persuasionDelta: number | null = null;
  // Accept canonical and labelled variants emitted by some LLMs.
  const deltaMatch = working.match(
    /\[DELTA:\s*(?:s\s*[:=]\s*)?(-?\d+)\s*,\s*(?:p\s*[:=]\s*)?(-?\d+)\s*\]/i,
  );
  if (deltaMatch) {
    sentimentDelta = clamp(Number(deltaMatch[1]), CHAT_STAT_MIN, CHAT_STAT_MAX);
    persuasionDelta = clamp(Number(deltaMatch[2]), -15, 20);
    working = working.replace(deltaMatch[0], '').trim();
  }
  const cleanReply = working.slice(0, 460) || rawText.trim().slice(0, 460);
  return {
    cleanReply,
    sentimentDelta,
    persuasionDelta,
    suggestedPrompts,
  };
}

export interface DialogueTurnCommitResult {
  session: DialogueSessionView;
  reply: string;
  source: 'LLM' | 'FALLBACK';
  stat_effect_applied: boolean;
  stat_delta: number;
  effect_summary: string | null;
  bargain_applied: boolean;
  bargain_note: string | null;
  field_intel: string | null;
  auto_closed: boolean;
  prompt_chars: number;
}

function commitDialogueTurn(
  db: GameDatabase,
  worldId: string,
  sessionId: string,
  cleanMsg: string,
  replyText: string,
  sentimentDelta: number,
  persuasionDelta: number,
  source: 'LLM' | 'FALLBACK',
  promptChars: number,
  nowUtcMs: number,
  preBargain?: PrecomputedNpcBargain | null,
  llmSuggestedPrompts?: string[] | null,
): DialogueTurnCommitResult {
  let statEffectApplied = false;
  let appliedDelta = 0;
  let effectSummary: string | null = null;
  let bargainApplied = false;
  let bargainNote: string | null = null;
  let fieldIntel: string | null = null;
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
          effectSummary = `Tin cậy ${bounded > 0 ? `+${bounded}` : bounded}${loyaltyDelta !== 0 ? ` · Trung thành ${loyaltyDelta > 0 ? `+${loyaltyDelta}` : loyaltyDelta}` : ''}`;
          nextEffectApplied = 1;
        }
      } else if (fresh.target_type === 'SCAVENGER') {
        const s = db.db.prepare('SELECT last_chat_effect_day FROM scavengers WHERE id=? AND world_id=?').get(fresh.target_id, worldId) as any;
        if (Number(s?.last_chat_effect_day ?? -1) !== survivalDay) {
          const moraleDelta = bounded > 0 ? Math.max(4, bounded) : bounded;
          db.db
            .prepare('UPDATE scavengers SET morale=MAX(0, MIN(100, morale+?)), last_chat_effect_day=?, updated_at_utc_ms=? WHERE id=? AND world_id=?')
            .run(moraleDelta, survivalDay, nowUtcMs, fresh.target_id, worldId);
          statEffectApplied = true;
          appliedDelta = moraleDelta;
          fieldIntel = buildScavengerFieldIntel(db, worldId);
          effectSummary = `Tinh thần ${moraleDelta > 0 ? `+${moraleDelta}` : moraleDelta} · Tiết lộ manh mối thực địa`;
          db.db
            .prepare("INSERT INTO dialogue_messages(session_id, world_id, sender, content, created_at_utc_ms) VALUES(?,?,'SYSTEM',?,?)")
            .run(sessionId, worldId, fieldIntel, nowUtcMs + 2);
          nextEffectApplied = 1;
        }
      }
    } else if (fresh.session_type === 'ULTIMATUM_NEGOTIATION' && !nextEffectApplied && nextPersuasion >= 15) {
      adjustUnrest(db, worldId, -4, 'Đối thoại thương lượng trực tiếp làm dịu phần nào căng thẳng Tối hậu thư.', nowUtcMs);
      statEffectApplied = true;
      appliedDelta = -4;
      effectSummary = 'Hạ nhiệt Tối hậu thư: -4% Bất mãn';
      nextEffectApplied = 1;
    } else if (fresh.session_type === 'NPC_NEGOTIATION') {
      const isWalkout = detectNpcWalkout(cleanMsg) || nextPersuasion <= -12;
      const npcStateBefore = db.db
        .prepare('SELECT trust_score, attitude FROM external_npcs WHERE npc_id=? AND world_id=?')
        .get(fresh.target_id, worldId) as any;
      const isCurrentlyHostile = Number(npcStateBefore?.trust_score ?? 0) <= -25 || npcStateBefore?.attitude === 'HOSTILE';
      const isHostileApology = !isWalkout && isCurrentlyHostile && detectNpcApology(cleanMsg);

      if (isWalkout) {
        const activeOfferRow = resolveNpcOfferRow(db, worldId, fresh.target_id, fresh.context_ref_id ?? null);
        if (activeOfferRow && activeOfferRow.status === 'ACTIVE') {
          db.db.prepare("UPDATE npc_offers SET status='DECLINED', negotiation_note=? WHERE id=?").run(
            'Hai bên bất đồng / Trạm trưởng hủy kèo.',
            activeOfferRow.id,
          );
        }
        const trustPenalty = -8;
        db.db
          .prepare("UPDATE external_npcs SET trust_score=MAX(-100, MIN(100, trust_score+?)), attitude=CASE WHEN trust_score+? <= -25 THEN 'HOSTILE' WHEN trust_score+? >= 25 THEN 'FRIENDLY' ELSE 'NEUTRAL' END, updated_at_utc_ms=? WHERE npc_id=? AND world_id=?")
          .run(trustPenalty, trustPenalty, trustPenalty, nowUtcMs, fresh.target_id, worldId);

        let extraPressureNote = '';
        if (fresh.target_id === 'red_crow') {
          addThreatPressure(db, worldId, 'roaming_raiders', 10, nowUtcMs);
          extraPressureNote = ' · +10 Áp lực Phiến Quân';
        }

        addExternalNpcMemory(
          db,
          worldId,
          fresh.target_id,
          `Ngày #${survivalDay}: Trạm trưởng đuổi đi / hủy kèo giữa chừng (Tin cậy -8).`,
          nowUtcMs,
        );
        db.db
          .prepare("INSERT INTO dialogue_messages(session_id, world_id, sender, content, created_at_utc_ms) VALUES(?,?,'SYSTEM',?,?)")
          .run(
            sessionId,
            worldId,
            `${fresh.target_name} đã rút kèo và cắt sóng (Tin cậy -8${extraPressureNote}). Lần sau bạn có thể xin lỗi hoặc chốt kèo sòng phẳng để hàn gắn quan hệ.`,
            nowUtcMs + 2,
          );
        statEffectApplied = true;
        appliedDelta = trustPenalty;
        effectSummary = `Đổ vỡ thương lượng: Rút kèo · Tin cậy NPC -8${extraPressureNote}`;
        nextEffectApplied = 1;
        reachedMaxTurns = true;
      } else {
        const bargain =
          preBargain && preBargain.applied
            ? preBargain
            : precomputeNpcBargain(
                db,
                worldId,
                fresh.target_id,
                fresh.context_ref_id ?? null,
                cleanMsg,
                nextPersuasion,
                nowUtcMs,
              );
        if (bargain.applied && bargain.offerRowId) {
          db.db
            .prepare('UPDATE npc_offers SET give_override_json=?, receive_override_json=?, negotiation_note=? WHERE id=?')
            .run(
              bargain.newGive ? JSON.stringify(bargain.newGive) : null,
              bargain.newReceive ? JSON.stringify(bargain.newReceive) : null,
              bargain.note,
              bargain.offerRowId,
            );
          bargainApplied = true;
          bargainNote = bargain.note;
          effectSummary = `Kèo mới đã lưu: ${bargain.note} (Tin cậy sẽ cộng khi hoàn tất giao dịch)`;
          addExternalNpcMemory(
            db,
            worldId,
            fresh.target_id,
            `Ngày #${survivalDay}: Đồng ý thương lượng với Trạm 09 (${bargain.note}).`,
            nowUtcMs,
          );
          db.db
            .prepare("INSERT INTO dialogue_messages(session_id, world_id, sender, content, created_at_utc_ms) VALUES(?,?,'SYSTEM',?,?)")
            .run(sessionId, worldId, `Kèo đã được cập nhật: ${bargain.note}. Bạn có thể bấm "Chốt kèo mới" ngay bên dưới hoặc chốt ngoài Khay Việc Cần Ký.`, nowUtcMs + 2);
        }
        // Only grant dialogue trust on explicit apology when NPC is currently HOSTILE (no free trust before trade completes!)
        if (!nextEffectApplied && isHostileApology) {
          const npcDelta = 5;
          db.db
            .prepare("UPDATE external_npcs SET trust_score=MAX(-100, MIN(100, trust_score+?)), attitude=CASE WHEN trust_score+? <= -25 THEN 'HOSTILE' WHEN trust_score+? >= 25 THEN 'FRIENDLY' ELSE 'NEUTRAL' END, updated_at_utc_ms=? WHERE npc_id=? AND world_id=?")
            .run(npcDelta, npcDelta, npcDelta, nowUtcMs, fresh.target_id, worldId);
          addExternalNpcMemory(
            db,
            worldId,
            fresh.target_id,
            `Ngày #${survivalDay}: Trạm trưởng chủ động xin lỗi, quan hệ dịu lại (+${npcDelta} Tin cậy).`,
            nowUtcMs,
          );
          statEffectApplied = true;
          appliedDelta = npcDelta;
          effectSummary = `Hàn gắn quan hệ: Tin cậy NPC +${npcDelta}`;
          nextEffectApplied = 1;
        }
      }
    }

    const allMsgs = db.db
      .prepare("SELECT sender, content FROM dialogue_messages WHERE session_id=? AND sender IN ('COMMANDER','CHARACTER') ORDER BY id ASC")
      .all(sessionId) as Array<{ sender: string; content: string }>;
    const nextSuggestions = buildSuggestedPrompts(
      db,
      worldId,
      fresh.session_type,
      fresh.target_id,
      fresh.context_ref_id ?? null,
      allMsgs,
      nextTurns,
      Number(fresh.max_turns ?? DEFAULT_MAX_TURNS),
      llmSuggestedPrompts,
    );

    db.db
      .prepare('UPDATE dialogue_sessions SET turn_count=?, persuasion_score=?, effect_applied=?, suggested_prompts_json=?, updated_at_utc_ms=? WHERE id=?')
      .run(nextTurns, nextPersuasion, nextEffectApplied, JSON.stringify(nextSuggestions), nowUtcMs, sessionId);

    reachedMaxTurns = reachedMaxTurns || nextTurns >= Number(fresh.max_turns);

    // M17.2: On final turn (or walkout), summarize deterministically right away — NEVER block user with a 2nd sequential LLM call!
    if (reachedMaxTurns) {
      const msgs = db.db
        .prepare("SELECT sender, content FROM dialogue_messages WHERE session_id=? AND sender IN ('COMMANDER','CHARACTER') ORDER BY id ASC")
        .all(sessionId) as Array<{ sender: string; content: string }>;
      const summary = buildDeterministicSessionSummary(fresh.target_name, fresh.session_type, msgs, survivalDay);
      db.db
        .prepare("UPDATE dialogue_sessions SET status='CLOSED', summary_memory=?, closed_at_utc_ms=?, updated_at_utc_ms=? WHERE id=?")
        .run(summary, nowUtcMs, nowUtcMs, sessionId);
      if (fresh.target_type === 'RESIDENT' || fresh.target_type === 'SCAVENGER') {
        addCharacterMemory(db, worldId, fresh.target_type, fresh.target_id, {
          text: summary,
          core: false,
          tag: String(fresh.session_type).toLowerCase(),
          nowUtcMs,
        });
      } else if (fresh.target_type === 'EXTERNAL_NPC') {
        addExternalNpcMemory(db, worldId, fresh.target_id, summary, nowUtcMs);
      }
      new EventLedger(db).append({
        worldId,
        eventType: 'DIALOGUE_SESSION_CLOSED',
        actorType: 'COMMANDER',
        occurredAtUtcMs: nowUtcMs,
        seed: sessionId,
        summaryShort: `Khép phiên đối thoại với ${fresh.target_name}: ${summary}`.slice(0, 140),
        facts: { sessionId, sessionType: fresh.session_type, targetId: fresh.target_id, turns: nextTurns },
        outcome: { summary_memory: summary },
        consequences: {},
      });
    }
  });

  if (reachedMaxTurns) {
    compactAndPruneDialogueSessions(db, worldId, nowUtcMs);
  }

  return {
    session: getDialogueSessionView(db, worldId, sessionId)!,
    reply: replyText,
    source,
    stat_effect_applied: statEffectApplied,
    stat_delta: appliedDelta,
    effect_summary: effectSummary,
    bargain_applied: bargainApplied,
    bargain_note: bargainNote,
    field_intel: fieldIntel,
    auto_closed: reachedMaxTurns,
    prompt_chars: promptChars,
  };
}

export async function sendDialogueMessage(
  db: GameDatabase,
  worldId: string,
  sessionId: string,
  userMessage: string,
  nowUtcMs: number,
  opts?: { fetchFn?: FetchLike; llmConfig?: Partial<LlmConfig> },
): Promise<DialogueTurnCommitResult> {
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

  // M17.3: Precompute NPC bargain BEFORE calling LLM so NPC reply & "Chốt kèo mới" match 100%!
  const preBargain =
    sess.session_type === 'NPC_NEGOTIATION'
      ? precomputeNpcBargain(db, worldId, sess.target_id, sess.context_ref_id ?? null, cleanMsg, Number(sess.persuasion_score ?? 0), nowUtcMs)
      : null;

  // Build compact Tier-3 prompt BEFORE calling LLM (outside DB transaction!)
  const prompt = buildCompactDialoguePrompt(db, worldId, sess, cleanMsg, nowUtcMs, {
    lockedBargainInstruction: preBargain?.promptInstruction ?? null,
  });
  const settings = readIngestSettings(db, worldId);

  let replyText: string;
  let sentimentDelta = 0;
  let persuasionDelta = 0;
  let llmSuggestedPrompts: string[] = [];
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
      llmSuggestedPrompts = llmRes.data.suggested_prompts ?? [];
      source = 'LLM';
    } else {
      const fb = buildOfflineFallbackReply(db, worldId, sess, cleanMsg, nowUtcMs);
      replyText = preBargain?.fallbackReply || fb.reply;
      sentimentDelta = fb.sentiment_delta;
      persuasionDelta = fb.persuasion_delta;
    }
  } else {
    const fb = buildOfflineFallbackReply(db, worldId, sess, cleanMsg, nowUtcMs);
    replyText = preBargain?.fallbackReply || fb.reply;
    sentimentDelta = fb.sentiment_delta;
    persuasionDelta = fb.persuasion_delta;
  }

  return commitDialogueTurn(
    db,
    worldId,
    sessionId,
    cleanMsg,
    replyText,
    sentimentDelta,
    persuasionDelta,
    source,
    prompt.totalChars,
    nowUtcMs,
    preBargain,
    llmSuggestedPrompts,
  );
}

/**
 * M17.2: Real SSE Streaming Dialogue Turn using Slim Context.
 * Streams natural dialogue chunks immediately via `onDelta`, strips trailing `[DELTA:s,p]` marker,
 * and falls back smoothly to deterministic reply when LLM is disabled or fails.
 */
export async function streamDialogueMessage(
  db: GameDatabase,
  worldId: string,
  sessionId: string,
  userMessage: string,
  nowUtcMs: number,
  onDelta: (chunk: string) => void,
  opts?: { fetchFn?: FetchLike; llmConfig?: Partial<LlmConfig> },
): Promise<DialogueTurnCommitResult> {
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

  // M17.3: Precompute NPC bargain BEFORE streaming LLM so streamed words & "Chốt kèo mới" match 100%!
  const preBargain =
    sess.session_type === 'NPC_NEGOTIATION'
      ? precomputeNpcBargain(db, worldId, sess.target_id, sess.context_ref_id ?? null, cleanMsg, Number(sess.persuasion_score ?? 0), nowUtcMs)
      : null;

  const prompt = buildCompactDialoguePrompt(db, worldId, sess, cleanMsg, nowUtcMs, {
    streamPlainText: true,
    lockedBargainInstruction: preBargain?.promptInstruction ?? null,
  });
  const settings = readIngestSettings(db, worldId);
  const fb = buildOfflineFallbackReply(db, worldId, sess, cleanMsg, nowUtcMs);
  const fallbackText = preBargain?.fallbackReply || fb.reply;

  let replyText = fallbackText;
  let sentimentDelta = fb.sentiment_delta;
  let persuasionDelta = fb.persuasion_delta;
  let llmSuggestedPrompts: string[] = [];
  let source: 'LLM' | 'FALLBACK' = 'FALLBACK';

  if (settings.llm_enabled) {
    let emitted = '';
    let holdBuf = '';
    const streamRes = await streamLlmText(
      prompt.systemPrompt,
      prompt.userPrompt,
      (piece) => {
        holdBuf += piece;
        // Hold back if we see the start of [DELTA: or [SUGGEST: so raw markers never flash in UI
        const bracketIdx = holdBuf.indexOf('[');
        if (bracketIdx >= 0) {
          const safePart = holdBuf.slice(0, bracketIdx);
          if (safePart) {
            emitted += safePart;
            onDelta(safePart);
          }
          holdBuf = holdBuf.slice(bracketIdx);
          // If it's clearly NOT a [DELTA or [SUGGEST marker, flush it
          if (holdBuf.length > 20 && !/^\[(DELTA|SUGGEST):/i.test(holdBuf)) {
            emitted += holdBuf;
            onDelta(holdBuf);
            holdBuf = '';
          }
        } else {
          emitted += holdBuf;
          onDelta(holdBuf);
          holdBuf = '';
        }
      },
      {
        config: opts?.llmConfig ?? llmConfigFromSettings(settings),
        fetchFn: opts?.fetchFn,
        maxTokens: 340,
      },
    );

    if (!streamRes.error && streamRes.text) {
      const parsed = parseStreamDeltaMarker(streamRes.text);
      replyText = parsed.cleanReply;
      // Flush any non-marker remainder that was held back
      if (replyText.length > emitted.length && replyText.startsWith(emitted)) {
        const rem = replyText.slice(emitted.length);
        if (rem) onDelta(rem);
      }
      sentimentDelta = parsed.sentimentDelta ?? fb.sentiment_delta;
      persuasionDelta = parsed.persuasionDelta ?? fb.persuasion_delta;
      llmSuggestedPrompts = parsed.suggestedPrompts;
      source = 'LLM';
    } else {
      onDelta(fallbackText);
    }
  } else {
    onDelta(fallbackText);
  }

  return commitDialogueTurn(
    db,
    worldId,
    sessionId,
    cleanMsg,
    replyText,
    sentimentDelta,
    persuasionDelta,
    source,
    prompt.totalChars,
    nowUtcMs,
    preBargain,
    llmSuggestedPrompts,
  );
}

const BroadcastSchema = z.object({
  reactions: z
    .array(
      z.object({
        group: z.string().trim().min(2).max(60),
        response: z.string().trim().min(8).max(200),
      }),
    )
    .min(2)
    .max(3),
  trust_delta: z.number().int().min(-4).max(5).optional().default(1),
  loyalty_delta: z.number().int().min(-3).max(4).optional().default(1),
  unrest_delta: z.number().int().min(-8).max(6).optional().default(-3),
});

export interface BunkerBroadcastResult {
  survival_day: number;
  message: string;
  source: 'LLM' | 'FALLBACK';
  reactions: Array<{ group: string; response: string }>;
  trust_delta: number;
  loyalty_delta: number;
  unrest_delta: number;
  unrest_after: number;
  perception_archetype: string;
  created_at_utc_ms: number;
}

/**
 * M17.2: Bunker Intercom Broadcast (1x per survival day cooldown).
 * Commander addresses the whole station; 2-3 resident groups react based on Commander Perception,
 * applying station-wide Trust / Loyalty / Unrest deltas.
 */
export async function broadcastBunkerSpeech(
  db: GameDatabase,
  worldId: string,
  rawMessage: string,
  nowUtcMs: number,
  opts?: { fetchFn?: FetchLike; llmConfig?: Partial<LlmConfig> },
): Promise<BunkerBroadcastResult> {
  const message = String(rawMessage ?? '').trim().slice(0, 320);
  if (message.length < 4) {
    throw new Error('Nội dung phát biểu qua Loa Boong-ke quá ngắn.');
  }

  const { survivalDay } = getSurvivalDay(db, worldId, nowUtcMs);
  const wRow = db.db
    .prepare('SELECT last_bunker_broadcast_day, unrest, commander_name FROM worlds WHERE id=?')
    .get(worldId) as any;
  if (Number(wRow?.last_bunker_broadcast_day ?? -1) === survivalDay) {
    throw new Error(`Loa Boong-ke đã phát biểu trong Ngày #${survivalDay} (giới hạn 1 lần/ngày sinh tồn).`);
  }

  const perceptions = getCommanderPerceptions(db, worldId, nowUtcMs);
  const resPerc = perceptions.find((p) => p.group_id === 'RESIDENTS');
  const trustScore = Number(resPerc?.trust ?? 55);
  const fearScore = Number(resPerc?.fear ?? 15);
  const fairnessScore = Number(resPerc?.fairness ?? 55);
  const archetypeLabel = resPerc?.archetype_label || 'Người Giữ Hầm Trạm 09';

  const msgLower = message.toLowerCase();
  const isWarm = /cố lên|đoàn kết|cảm ơn|chia sẻ|công bằng|minh bạch|bảo vệ|gia đình|cùng nhau|khẩu phần|an toàn|yên tâm/.test(msgLower);
  const isHarsh = /kỷ luật|im|phạt|trừng trị|không khoan nhượng|mệnh lệnh|đuổi|giam|cấm/.test(msgLower);

  // Deterministic baseline grounded in Commander Perception
  let trustDelta = isWarm ? (trustScore >= 45 ? 3 : 1) : isHarsh ? -2 : 1;
  let loyaltyDelta = isWarm ? 2 : isHarsh ? (fearScore >= 50 ? 1 : -1) : 1;
  let unrestDelta = isWarm ? (fairnessScore >= 45 ? -5 : -2) : isHarsh ? (fearScore >= 55 ? -3 : 3) : -2;
  let reactions: Array<{ group: string; response: string }> = [
    {
      group: 'Tổ Kỹ thuật & Hậu cần',
      response: isWarm
        ? trustScore >= 45
          ? 'Anh em khoang máy gật đầu ủng hộ — nghe Trạm trưởng nói rõ ràng khiến ca trực nhẹ đầu hơn.'
          : 'Mọi người lắng nghe nhưng vẫn dè chừng: lời hứa trên loa cần đi kèm khẩu phần thực tế.'
        : isHarsh
          ? 'Không khí khoang máy trùng xuống; ai cũng cắm cúi làm việc nhưng ánh mắt đầy căng thẳng.'
          : 'Các tổ ghi nhận chỉ thị mới từ phòng chỉ huy và tiếp tục giữ nhịp vận hành.',
    },
    {
      group: 'Khu Sinh hoạt & Y tế',
      response: isWarm
        ? 'Các cư dân lớn tuổi và y tá thở phào, truyền tai nhau giữ bình tĩnh qua đợt khó khăn.'
        : isHarsh
          ? 'Nhiều tiếng xì xào lo ngại trong hành lang: cách nói cứng rắn quá dễ làm dân thêm bất an.'
          : 'Người dân bàn tán ngắn gọn rồi quay về khoang nghỉ, chờ xem tình hình ngày mai.',
    },
    {
      group: 'Đội Bảo vệ Trạm Gác',
      response: isHarsh
        ? 'Tổ gác siết chặt tuần tra quanh cửa hầm theo đúng giọng điệu kỷ luật của Trạm trưởng.'
        : 'Đội gác xác nhận nhận lệnh, giữ trật tự hành lang mà không cần gây căng thẳng.',
    },
  ];
  let source: 'LLM' | 'FALLBACK' = 'FALLBACK';

  const settings = readIngestSettings(db, worldId);
  if (settings.llm_enabled) {
    const sys = [
      'Bạn mô phỏng phản ứng của 2-3 nhóm cư dân boong-ke Trạm 09 sau bài phát biểu qua Loa Boong-ke của Trạm trưởng.',
      `Nhận thức hiện tại của dân về Trạm trưởng: "${archetypeLabel}" (Tin cậy ${trustScore}, Sợ hãi ${fearScore}, Công bằng ${fairnessScore}). Bất mãn hiện tại: ${wRow?.unrest ?? 0}%.`,
      'Nếu Tin cậy thấp (<40), dân sẽ hoài nghi lời hứa suông. Trả về đúng JSON {"reactions":[{"group":"...","response":"<=160 ký tự"}],"trust_delta":-4..5,"loyalty_delta":-3..4,"unrest_delta":-8..6}.',
    ].join('\n');
    const llmRes = await callLlmJsonDetailed(sys, `Trạm trưởng phát biểu qua loa: "${message}"`, BroadcastSchema, {
      config: opts?.llmConfig ?? llmConfigFromSettings(settings),
      fetchFn: opts?.fetchFn,
    });
    if (llmRes.data) {
      reactions = llmRes.data.reactions;
      trustDelta = clamp(llmRes.data.trust_delta ?? trustDelta, -4, 5);
      loyaltyDelta = clamp(llmRes.data.loyalty_delta ?? loyaltyDelta, -3, 4);
      unrestDelta = clamp(llmRes.data.unrest_delta ?? unrestDelta, -8, 6);
      source = 'LLM';
    }
  }

  let unrestAfter = Number(wRow?.unrest ?? 0);
  db.transaction(() => {
    db.db
      .prepare(
        "UPDATE residents SET trust=MAX(0, MIN(100, trust+?)), loyalty=MAX(0, MIN(100, loyalty+?)), updated_at_utc_ms=? WHERE world_id=? AND status IN ('ACTIVE','INJURED')",
      )
      .run(trustDelta, loyaltyDelta, nowUtcMs, worldId);

    const adj = adjustUnrest(db, worldId, unrestDelta, `Phát biểu qua Loa Boong-ke (Ngày #${survivalDay})`, nowUtcMs);
    unrestAfter = adj.unrest;

    const payload: BunkerBroadcastResult = {
      survival_day: survivalDay,
      message,
      source,
      reactions,
      trust_delta: trustDelta,
      loyalty_delta: loyaltyDelta,
      unrest_delta: unrestDelta,
      unrest_after: unrestAfter,
      perception_archetype: archetypeLabel,
      created_at_utc_ms: nowUtcMs,
    };

    db.db
      .prepare('UPDATE worlds SET last_bunker_broadcast_day=?, last_bunker_broadcast_json=? WHERE id=?')
      .run(survivalDay, JSON.stringify(payload), worldId);

    new EventLedger(db).append({
      worldId,
      eventType: 'BUNKER_INTERCOM_BROADCAST',
      actorType: 'COMMANDER',
      occurredAtUtcMs: nowUtcMs,
      seed: `broadcast-${survivalDay}`,
      summaryShort: `Phát biểu Loa Boong-ke Ngày #${survivalDay}: Tin cậy ${trustDelta >= 0 ? '+' : ''}${trustDelta}, Bất mãn ${unrestDelta >= 0 ? '+' : ''}${unrestDelta}%`.slice(0, 140),
      facts: { survivalDay, message, archetypeLabel },
      outcome: { reactions, trustDelta, loyaltyDelta, unrestDelta, unrestAfter },
      consequences: { unrestDelta },
    });
  });

  return {
    survival_day: survivalDay,
    message,
    source,
    reactions,
    trust_delta: trustDelta,
    loyalty_delta: loyaltyDelta,
    unrest_delta: unrestDelta,
    unrest_after: unrestAfter,
    perception_archetype: archetypeLabel,
    created_at_utc_ms: nowUtcMs,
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
    } else if (sess.target_type === 'EXTERNAL_NPC') {
      addExternalNpcMemory(db, worldId, sess.target_id, summary, nowUtcMs);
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
