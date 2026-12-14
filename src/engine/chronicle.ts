import type { GameDatabase } from '../db/connection.js';
import { getWorldResetFloorSeq } from './identity.js';
import { getSurvivalDay } from './perception.js';
import { formatSupplyDeltaText, type SupplyEntryDelta } from './supplyLedger.js';

export type ChronicleCategory = 'SOCIETY' | 'CRISIS' | 'EXPEDITION' | 'JUSTICE' | 'STATION' | 'WORLD' | 'DYNASTY';

export interface ChronicleEntry {
  seq: number;
  day: number;
  occurred_at_utc_ms: number;
  category: ChronicleCategory;
  event_type: string;
  incident: string;
  decision: string;
  consequences: string[];
  leadership_tags: string[];
}

export interface DynastyStats {
  survival_days: number;
  decisions_signed: number;
  expeditions_completed: number;
  fallen_scavengers: number;
  departed_residents: number;
  crises_resolved: number;
  cases_resolved: number;
  conflicts_resolved: number;
}

const DAY_MS = 86_400_000;

// Technical / noisy events excluded from Captain's Chronicle
const EXCLUDED_EVENTS = new Set<string>([
  'HEARTBEAT',
  'NPC_WORLD_TICK',
  'WEATHER_SELECTED',
  'RESIDENT_ASSIGNED',
  'WAITING_ORDER_STARTED',
  'CRIME_EVIDENCE_INSPECTED',
  'CRIME_WITNESS_QUESTIONED',
  'WORLD_NEWS_STARTED',
  'WORLD_NEWS_SIGNAL',
  'WANDERER_ARRIVAL',
  'INTERNAL_CONFLICT_TRIGGERED',
  'CRIME_CASE_OPENED',
  'BLIND_VAULT_DISCOVERED',
  'STATION_RESUPPLIED',
  'GEAR_REPAIRED',
  'BUILDING_REPAIRED',
  'BASE_FORTIFIED',
  'CRAFT_COMPLETED',
  'WORLD_RESET',
]);

function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function classifyEvent(eventType: string): ChronicleCategory {
  if (['STATION_COUP_FALLEN', 'STATION_ENDING_BROADCAST', 'ULTIMATUM_ISSUED', 'ULTIMATUM_RESOLVED'].includes(eventType)) {
    return 'DYNASTY';
  }
  if (['CRIME_VERDICT_CORRECT', 'CRIME_VERDICT_WRONGFUL', 'CRIME_CASE_DISMISSED', 'CRIME_CASE_COLD'].includes(eventType)) {
    return 'JUSTICE';
  }
  if (['WANDERER_RESOLVED', 'INTERNAL_CONFLICT_RESOLVED', 'RESIDENT_LIFECYCLE_CHANGED', 'RADIO_BROADCAST_SURVIVOR_CALL'].includes(eventType)) {
    return 'SOCIETY';
  }
  if (['CRISIS_RESOLVED', 'THREAT_MITIGATED'].includes(eventType)) {
    return 'CRISIS';
  }
  if (['EXPEDITION_DEBRIEF', 'SCAVENGER_AUTONOMY', 'DEBRIEF_REVIEWED', 'CORPSE_BEACON_RECOVERED', 'SCAVENGER_RECRUITED', 'SCAVENGER_DISCHARGED', 'SCAVENGER_AWAKENED'].includes(eventType)) {
    return 'EXPEDITION';
  }
  if (['WORLD_NEWS_RESOLVED', 'NPC_TRADE', 'BLIND_VAULT_CLAIMED', 'STORY_TAPE_DECODED'].includes(eventType)) {
    return 'WORLD';
  }
  return 'STATION';
}

function formatChronicleEntry(row: any, startedAtUtcMs: number): ChronicleEntry | null {
  const type = String(row.event_type || '');
  if (EXCLUDED_EVENTS.has(type)) return null;

  const occurredAt = Number(row.occurred_at_utc_ms || 0);
  const day = Math.max(1, Math.floor(Math.max(0, occurredAt - startedAtUtcMs) / DAY_MS) + 1);
  const facts = safeJson<any>(row.facts_json, {});
  const outcome = safeJson<any>(row.outcome_json, {});
  const cons = safeJson<any>(row.consequences_json, {});
  const tags = safeJson<string[]>(row.leadership_tags_json, []);

  let incident = String(row.summary_short || type);
  let decision = row.actor_type === 'COMMANDER' ? 'Chỉ huy trực tiếp hạ lệnh' : 'Diễn biến tự động tại Trạm 09';
  const consequences: string[] = [];

  if (type === 'WANDERER_RESOLVED') {
    incident = `Người xin trú ${facts.name || ''} gõ cửa hầm Trạm 09`;
    decision =
      facts.decision === 'ACCEPT'
        ? `Tiếp nhận ${facts.name || ''} gia nhập cộng đồng`
        : facts.decision === 'AID_AND_DECLINE'
          ? `Tiếp tế lương khô cho ${facts.name || ''} rồi từ chối`
          : `Đóng cửa từ chối ${facts.name || ''}`;
    for (const s of (outcome.spent ?? []) as SupplyEntryDelta[]) consequences.push(formatSupplyDeltaText(s));
    for (const g of (outcome.gained ?? []) as SupplyEntryDelta[]) consequences.push(formatSupplyDeltaText(g));
    if (consequences.length === 0) consequences.push('Tác động lên lòng tin cư dân & danh tiếng ngoài trạm');
  } else if (type === 'INTERNAL_CONFLICT_RESOLVED') {
    incident = `Xung đột nội bộ (${facts.category || 'Xã hội'})`;
    decision = String(outcome.label || row.summary_short);
    if (outcome.trustDeltaInvolved) consequences.push(`Niềm tin người liên quan ${outcome.trustDeltaInvolved > 0 ? '+' : ''}${outcome.trustDeltaInvolved}`);
    if (outcome.loyaltyDelta) consequences.push(`Trung thành ${outcome.loyaltyDelta > 0 ? '+' : ''}${outcome.loyaltyDelta}`);
    for (const s of (outcome.spent ?? []) as SupplyEntryDelta[]) consequences.push(formatSupplyDeltaText(s));
  } else if (type === 'CRIME_VERDICT_CORRECT' || type === 'CRIME_VERDICT_WRONGFUL' || type === 'CRIME_CASE_DISMISSED') {
    incident = `Phiên tòa Tư pháp Trạm 09`;
    decision = String(row.summary_short);
    if (outcome.summary) consequences.push(String(outcome.summary));
  } else if (type === 'CRIME_CASE_COLD') {
    incident = String(row.summary_short);
    decision = 'Quá hạn 72 giờ — chuyển thành án treo';
    consequences.push('Niềm tin cộng đồng giảm -5, hung thủ vẫn tự do');
  } else if (type === 'CRISIS_RESOLVED') {
    incident = `Khủng hoảng đe dọa căn cứ (${facts.threatSystem || ''})`;
    decision = `Triển khai phương án ${outcome.optionId || ''} (Giai đoạn ${outcome.stage || 1})`;
    if (outcome.outcomeTier) consequences.push(`Kết quả: ${outcome.outcomeTier}`);
    if (outcome.damagedBuilding?.buildingId) consequences.push(`Công trình bị hư hại: ${outcome.damagedBuilding.buildingId}`);
    if (outcome.injuredResidentName) consequences.push(`${outcome.injuredResidentName} bị thương khi thủ hầm`);
  } else if (type === 'ULTIMATUM_ISSUED') {
    incident = `Cư dân nổi sóng gửi Tối hậu thư 24 giờ (Bất mãn ${facts.unrest ?? 70}%)`;
    decision = 'Chờ Chỉ huy phản hồi trong 24 giờ';
    consequences.push('Nếu bỏ mặc quá 24h sẽ nổ Đảo chính lật đổ');
  } else if (type === 'ULTIMATUM_RESOLVED') {
    incident = 'Đối mặt Tối hậu thư 24 giờ của phe bất mãn';
    decision =
      facts.optionId === 'CONCEDE'
        ? 'Nhượng bộ & chia khẩu phần'
        : facts.optionId === 'MEDIATE'
          ? 'Hòa giải qua phe trung thành'
          : 'Điều Bảo vệ đàn áp vũ lực';
    if (typeof cons.unrestDelta === 'number') consequences.push(`Bất mãn ${cons.unrestDelta > 0 ? '+' : ''}${cons.unrestDelta}%`);
    if (cons.casualtyName) consequences.push(`Thương vong: ${cons.casualtyName}`);
  } else if (type === 'STATION_COUP_FALLEN') {
    incident = 'ĐẢO CHÍNH LẬT ĐỔ TRẠM TRƯỞNG';
    decision = String(facts.cause || 'Mất kiểm soát trật tự Trạm 09');
    consequences.push(`Triều đại kết thúc ở Ngày thứ ${facts.survivalDays ?? day}`);
  } else if (type === 'RESIDENT_LIFECYCLE_CHANGED') {
    incident = String(row.summary_short);
    decision = row.actor_type === 'COMMANDER' ? 'Quyết định trục xuất của Trạm trưởng' : 'Biến cố sinh tử tại boong-ke';
    if (outcome.affectedBondCount > 0) consequences.push(`${outcome.affectedBondCount} người thân thiết chịu cú sốc tinh thần`);
  } else if (type === 'WORLD_NEWS_RESOLVED') {
    incident = 'Tín hiệu Sóng ngắn từ Thế giới ngoài';
    decision = String(outcome.choiceLabel || row.summary_short);
    if (outcome.summaryText) consequences.push(String(outcome.summaryText));
  } else if (type === 'STORY_TAPE_DECODED') {
    incident = `Giải mã Băng ghi âm Chương ${facts.chapter || ''}`;
    decision = `Mở hồ sơ mật: ${facts.title || ''}`;
    consequences.push('Bổ sung mảnh ghép sự thật Ngày Tắt Lưới');
  } else if (type === 'STATION_ENDING_BROADCAST') {
    incident = 'Phát sóng Hồi kết từ Tháp Phát Sóng Tầng Cao';
    decision = String(outcome.title || row.summary_short);
    consequences.push(`Định danh Trạm 09: ${outcome.station_identity_name || ''}`);
  } else if (type === 'EXPEDITION_DEBRIEF') {
    incident = `Đội thực địa trở về từ ${facts.zoneId || 'vùng đổ nát'}`;
    decision = 'Tổng kết chuyến thám hiểm & nhập kho';
    const lootCount = Array.isArray(facts.loot) ? facts.loot.length : 0;
    if (lootCount > 0) consequences.push(`Thu hồi ${lootCount} loại vật tư thực địa`);
    if (Array.isArray(facts.gained_gear) && facts.gained_gear.length > 0) consequences.push(`Thu được ${facts.gained_gear.length} trang bị mới`);
  } else if (type === 'SCAVENGER_AUTONOMY') {
    incident = `Mất liên lạc ngoài thực địa (${facts.event?.kind || 'Kỳ ngộ'})`;
    decision = `Scavenger tự quyết: ${outcome.action || ''}`;
    if (cons.hp !== undefined) consequences.push(`Còn ${cons.hp} HP · ${cons.phase || ''}`);
  } else if (type === 'DEBRIEF_REVIEWED') {
    incident = 'Phản hồi tường trình tự chủ';
    decision = `Chỉ huy chọn: ${facts.decision || ''}`;
    if (typeof outcome.moraleDelta === 'number' && outcome.moraleDelta !== 0) {
      consequences.push(`Tinh thần nhân sự ${outcome.moraleDelta > 0 ? '+' : ''}${outcome.moraleDelta}`);
    }
  } else {
    if (cons && typeof cons === 'object' && Object.keys(cons).length > 0) {
      consequences.push(String(row.summary_short));
    }
  }

  return {
    seq: Number(row.seq),
    day,
    occurred_at_utc_ms: occurredAt,
    category: classifyEvent(type),
    event_type: type,
    incident,
    decision,
    consequences,
    leadership_tags: tags,
  };
}

export function getCaptainChronicle(
  db: GameDatabase,
  worldId: string,
  simNowUtcMs: number,
  opts: { limit?: number; category?: ChronicleCategory | 'ALL' } = {},
): { entries: ChronicleEntry[]; stats: DynastyStats } {
  const limit = Math.max(1, Math.min(200, Number(opts.limit ?? 80)));
  const floorSeq = getWorldResetFloorSeq(db, worldId);
  const { startedAtUtcMs, survivalDay } = getSurvivalDay(db, worldId, simNowUtcMs);

  const rows = db.db
    .prepare('SELECT * FROM event_ledger WHERE world_id=? AND seq>? ORDER BY seq DESC LIMIT ?')
    .all(worldId, floorSeq, limit * 3) as any[];

  const entries: ChronicleEntry[] = [];
  for (const r of rows) {
    if (entries.length >= limit) break;
    const mapped = formatChronicleEntry(r, startedAtUtcMs);
    if (!mapped) continue;
    if (opts.category && opts.category !== 'ALL' && mapped.category !== opts.category) continue;
    entries.push(mapped);
  }

  const decisionsSigned = Number(
    (db.db.prepare("SELECT COUNT(*) AS n FROM event_ledger WHERE world_id=? AND seq>? AND actor_type='COMMANDER'").get(worldId, floorSeq) as any)?.n ?? 0,
  );
  const expeditionsCompleted = Number(
    (db.db.prepare("SELECT COUNT(*) AS n FROM expeditions WHERE world_id=? AND phase='COMPLETED'").get(worldId) as any)?.n ?? 0,
  );
  const fallenScavengers = Number(
    (db.db.prepare("SELECT COUNT(*) AS n FROM scavengers WHERE world_id=? AND (status='DEAD' OR hp<=0)").get(worldId) as any)?.n ?? 0,
  );
  const departedResidents = Number(
    (db.db.prepare("SELECT COUNT(*) AS n FROM residents WHERE world_id=? AND status IN ('DEAD','MURDERED','EXILED','LEFT')").get(worldId) as any)?.n ?? 0,
  );
  const crisesResolved = Number(
    (db.db.prepare("SELECT COUNT(*) AS n FROM crises WHERE world_id=? AND status='RESOLVED'").get(worldId) as any)?.n ?? 0,
  );
  const casesResolved = Number(
    (db.db.prepare("SELECT COUNT(*) AS n FROM crime_cases WHERE world_id=? AND status<>'OPEN'").get(worldId) as any)?.n ?? 0,
  );
  const conflictsResolved = Number(
    (db.db.prepare("SELECT COUNT(*) AS n FROM internal_conflicts WHERE world_id=? AND status='RESOLVED'").get(worldId) as any)?.n ?? 0,
  );

  return {
    entries,
    stats: {
      survival_days: survivalDay,
      decisions_signed: decisionsSigned,
      expeditions_completed: expeditionsCompleted,
      fallen_scavengers: fallenScavengers,
      departed_residents: departedResidents,
      crises_resolved: crisesResolved,
      cases_resolved: casesResolved,
      conflicts_resolved: conflictsResolved,
    },
  };
}
