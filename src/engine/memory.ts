import type { GameDatabase } from '../db/connection.js';
import { getSurvivalDay } from './perception.js';

export type MemoryEntityType = 'RESIDENT' | 'SCAVENGER';

export interface CharacterMemoryEntry {
  id: string;
  text: string;
  core: boolean;
  day: number;
  created_at_utc_ms: number;
  tag?: string;
}

export const MAX_TOTAL_MEMORIES = 10;
export const MAX_CORE_MEMORIES = 4;
export const MAX_RECENT_MEMORIES = 6;
export const MAX_MEMORY_TEXT_LEN = 160;
export const SESSION_AUTO_CLOSE_MS = 24 * 3_600_000;
export const RAW_LOG_RETENTION_MS = 7 * 86_400_000;
export const MAX_RETAINED_CLOSED_RAW_SESSIONS = 2;

export function truncateMemoryText(text: string): string {
  const cleaned = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= MAX_MEMORY_TEXT_LEN) return cleaned;
  return `${cleaned.slice(0, MAX_MEMORY_TEXT_LEN - 1).trimEnd()}…`;
}

export function normalizeMemoryList(raw: unknown): CharacterMemoryEntry[] {
  let arr: unknown[] = [];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) arr = parsed;
    } catch {
      arr = [];
    }
  } else if (Array.isArray(raw)) {
    arr = raw;
  }

  const out: CharacterMemoryEntry[] = [];
  for (let i = 0; i < arr.length; i++) {
    const item = arr[i];
    if (typeof item === 'string' && item.trim()) {
      out.push({
        id: `legacy-${i}`,
        text: truncateMemoryText(item),
        core: false,
        day: 1,
        created_at_utc_ms: i,
      });
    } else if (item && typeof item === 'object' && typeof (item as any).text === 'string' && (item as any).text.trim()) {
      const obj = item as any;
      out.push({
        id: String(obj.id || `mem-${i}`),
        text: truncateMemoryText(obj.text),
        core: Boolean(obj.core),
        day: Math.max(1, Number(obj.day ?? 1)),
        created_at_utc_ms: Number(obj.created_at_utc_ms ?? i),
        ...(obj.tag ? { tag: String(obj.tag) } : {}),
      });
    }
  }
  return enforceMemoryCaps(out);
}

/**
 * Enforces Tier-2 hard limits:
 * - At most 4 core memories (never evicted by non-core memories)
 * - At most 6 recent (non-core) memories (FIFO: oldest dropped first)
 * - Total never exceeds 10 entries
 */
export function enforceMemoryCaps(entries: CharacterMemoryEntry[]): CharacterMemoryEntry[] {
  const coreEntries = entries
    .filter((e) => e.core)
    .sort((a, b) => a.created_at_utc_ms - b.created_at_utc_ms)
    .slice(-MAX_CORE_MEMORIES);

  const recentEntries = entries
    .filter((e) => !e.core)
    .sort((a, b) => a.created_at_utc_ms - b.created_at_utc_ms)
    .slice(-MAX_RECENT_MEMORIES);

  return [...coreEntries, ...recentEntries].slice(0, MAX_TOTAL_MEMORIES);
}

export function getCharacterMemories(
  db: GameDatabase,
  worldId: string,
  entityType: MemoryEntityType,
  entityId: string,
): CharacterMemoryEntry[] {
  const table = entityType === 'RESIDENT' ? 'residents' : 'scavengers';
  const row = db.db
    .prepare(`SELECT memories_json FROM ${table} WHERE id=? AND world_id=?`)
    .get(entityId, worldId) as { memories_json?: string } | undefined;
  if (!row) return [];
  return normalizeMemoryList(row.memories_json);
}

export function addCharacterMemory(
  db: GameDatabase,
  worldId: string,
  entityType: MemoryEntityType,
  entityId: string,
  input: { text: string; core?: boolean; tag?: string; nowUtcMs: number },
): CharacterMemoryEntry[] {
  const table = entityType === 'RESIDENT' ? 'residents' : 'scavengers';
  const row = db.db
    .prepare(`SELECT memories_json FROM ${table} WHERE id=? AND world_id=?`)
    .get(entityId, worldId) as { memories_json?: string } | undefined;
  if (!row) return [];

  const text = truncateMemoryText(input.text);
  if (!text) return normalizeMemoryList(row.memories_json);

  const { survivalDay } = getSurvivalDay(db, worldId, input.nowUtcMs);
  const existing = normalizeMemoryList(row.memories_json);

  // Deduplicate identical text on the same survival day
  const duplicateIdx = existing.findIndex(
    (m) => m.day === survivalDay && m.text.toLowerCase() === text.toLowerCase(),
  );
  if (duplicateIdx >= 0) {
    if (input.core && !existing[duplicateIdx]!.core) {
      existing[duplicateIdx] = { ...existing[duplicateIdx]!, core: true };
    } else {
      return existing;
    }
  } else {
    existing.push({
      id: `mem-${input.nowUtcMs.toString(36)}-${existing.length + 1}`,
      text,
      core: Boolean(input.core),
      day: survivalDay,
      created_at_utc_ms: input.nowUtcMs,
      ...(input.tag ? { tag: input.tag } : {}),
    });
  }

  const bounded = enforceMemoryCaps(existing);
  db.db
    .prepare(`UPDATE ${table} SET memories_json=?, updated_at_utc_ms=? WHERE id=? AND world_id=?`)
    .run(JSON.stringify(bounded), input.nowUtcMs, entityId, worldId);
  return bounded;
}

export function buildDeterministicSessionSummary(
  targetName: string,
  sessionType: string,
  messages: Array<{ sender: string; content: string }>,
  survivalDay: number,
): string {
  const commanderMsgs = messages.filter((m) => m.sender === 'COMMANDER').map((m) => m.content.trim());
  const charMsgs = messages.filter((m) => m.sender === 'CHARACTER').map((m) => m.content.trim());
  const lastAsk = commanderMsgs[commanderMsgs.length - 1] ?? '';
  const lastReply = charMsgs[charMsgs.length - 1] ?? '';
  const topicPrefix =
    sessionType === 'CASE_INTERROGATION'
      ? 'Bị Trạm trưởng thẩm vấn vụ án'
      : sessionType === 'ULTIMATUM_NEGOTIATION'
        ? 'Thương lượng Tối hậu thư với Trạm trưởng'
        : sessionType === 'CONFLICT_NEGOTIATION'
          ? 'Đối thoại hòa giải xung đột'
          : sessionType === 'NPC_NEGOTIATION'
            ? 'Mặc cả giao dịch ngoài Trạm'
            : 'Trò chuyện cùng Trạm trưởng';

  const snippet = (lastReply || lastAsk || targetName).replace(/["“”]/g, '').slice(0, 88);
  return truncateMemoryText(`Ngày ${survivalDay}: ${topicPrefix} — ${snippet}`);
}

/**
 * Tier-1 maintenance:
 * 1. Auto-close OPEN dialogue sessions idle for >= 24h simulated time and compress each to 1 memory line (<=160 chars).
 * 2. Delete raw dialogue_messages older than 7 days OR beyond the 2 most recent closed non-open-case sessions.
 */
export function compactAndPruneDialogueSessions(
  db: GameDatabase,
  worldId: string,
  nowUtcMs: number,
): { autoClosed: number; prunedSessions: number; deletedMessages: number } {
  return db.transaction(() => {
    let autoClosed = 0;
    let prunedSessions = 0;
    let deletedMessages = 0;

    // 1. Auto-close stale OPEN sessions (> 24h sim time)
    const staleOpen = db.db
      .prepare("SELECT * FROM dialogue_sessions WHERE world_id=? AND status='OPEN' AND (? - updated_at_utc_ms) >= ?")
      .all(worldId, nowUtcMs, SESSION_AUTO_CLOSE_MS) as any[];

    const { survivalDay } = getSurvivalDay(db, worldId, nowUtcMs);

    for (const sess of staleOpen) {
      const msgs = db.db
        .prepare('SELECT sender, content FROM dialogue_messages WHERE session_id=? ORDER BY id ASC')
        .all(sess.id) as Array<{ sender: string; content: string }>;

      const summary =
        msgs.length > 0
          ? buildDeterministicSessionSummary(sess.target_name, sess.session_type, msgs, survivalDay)
          : truncateMemoryText(`Ngày ${survivalDay}: Phiên đối thoại ngắn với Trạm trưởng đã khép lại.`);

      db.db
        .prepare(
          "UPDATE dialogue_sessions SET status='CLOSED', summary_memory=?, closed_at_utc_ms=?, updated_at_utc_ms=? WHERE id=?",
        )
        .run(summary, nowUtcMs, nowUtcMs, sess.id);

      if (sess.target_type === 'RESIDENT' || sess.target_type === 'SCAVENGER') {
        addCharacterMemory(db, worldId, sess.target_type, sess.target_id, {
          text: summary,
          core: false,
          tag: sess.session_type.toLowerCase(),
          nowUtcMs,
        });
      }
      autoClosed++;
    }

    // 2. Find open crime case IDs so we never prune raw interrogation logs of an active OPEN case
    const openCaseRows = db.db
      .prepare("SELECT id FROM crime_cases WHERE world_id=? AND status='OPEN'")
      .all(worldId) as Array<{ id: string }>;
    const openCaseIds = new Set(openCaseRows.map((r) => r.id));

    // Fetch all CLOSED sessions that still have raw messages, newest first
    const closedWithMsgs = db.db
      .prepare(
        `SELECT s.id, s.session_type, s.context_ref_id, COALESCE(s.closed_at_utc_ms, s.updated_at_utc_ms) AS closed_at
         FROM dialogue_sessions s
         WHERE s.world_id=? AND s.status='CLOSED'
           AND EXISTS (SELECT 1 FROM dialogue_messages m WHERE m.session_id = s.id)
         ORDER BY closed_at DESC, s.id DESC`,
      )
      .all(worldId) as Array<{ id: string; session_type: string; context_ref_id: string | null; closed_at: number }>;

    let keptClosedCount = 0;
    for (const s of closedWithMsgs) {
      const belongsToOpenCase = s.session_type === 'CASE_INTERROGATION' && s.context_ref_id && openCaseIds.has(s.context_ref_id);
      if (belongsToOpenCase) continue;

      const isTooOld = nowUtcMs - Number(s.closed_at) >= RAW_LOG_RETENTION_MS;
      if (isTooOld || keptClosedCount >= MAX_RETAINED_CLOSED_RAW_SESSIONS) {
        const res = db.db.prepare('DELETE FROM dialogue_messages WHERE session_id=?').run(s.id);
        deletedMessages += Number(res.changes ?? 0);
        prunedSessions++;
      } else {
        keptClosedCount++;
      }
    }

    return { autoClosed, prunedSessions, deletedMessages };
  });
}
