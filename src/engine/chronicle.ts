import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { GameDatabase } from '../db/connection.js';
import { getWorldResetFloorSeq } from './identity.js';
import { getSurvivalDay } from './perception.js';
import { formatSupplyDeltaText, supplyItemLabel, type SupplyEntryDelta } from './supplyLedger.js';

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

const buildingCatalog = (YAML.parse(fs.readFileSync(path.resolve(process.cwd(), 'config/buildings.yaml'), 'utf8')).buildings ?? {}) as Record<string, { name?: string }>;
const zoneCatalog = (YAML.parse(fs.readFileSync(path.resolve(process.cwd(), 'config/zones.yaml'), 'utf8')).zones ?? {}) as Record<string, { name?: string }>;
const threatCatalog = (YAML.parse(fs.readFileSync(path.resolve(process.cwd(), 'config/threats_p2.yaml'), 'utf8')).systems ?? {}) as Record<string, { name?: string }>;
const npcCatalog = (YAML.parse(fs.readFileSync(path.resolve(process.cwd(), 'config/external_npcs_p2.yaml'), 'utf8')).npcs ?? {}) as Record<string, { name?: string }>;

// Strict allowlist: ONLY real Commander decisions & major turning points (no routine dispatch/encounter/heartbeat noise)
const ALLOWED_CHRONICLE_EVENTS = new Set<string>([
  'STATION_COUP_FALLEN',
  'STATION_ENDING_BROADCAST',
  'ULTIMATUM_ISSUED',
  'ULTIMATUM_RESOLVED',
  'CRIME_VERDICT_CORRECT',
  'CRIME_VERDICT_WRONGFUL',
  'CRIME_CASE_DISMISSED',
  'CRIME_CASE_COLD',
  'CRIME_CASE_OPENED',
  'WANDERER_RESOLVED',
  'INTERNAL_CONFLICT_RESOLVED',
  'RESIDENT_LIFECYCLE_CHANGED',
  'RESIDENT_F2_BORN',
  'RESIDENT_F2_MATURED',
  'RESIDENT_ILLNESS_CRITICAL',
  'RESIDENT_TREATED',
  'CRISIS_RESOLVED',
  'SCAVENGER_DISCHARGED',
  'SCAVENGER_AWAKENED',
  'SCAVENGER_AWAKEN_FAILED',
  'SCAVENGER_RECRUITED',
  'CORPSE_BEACON_RECOVERED',
  'BUILDING_BUILT',
  'BUILDING_UPGRADE_COMPLETED',
  'BLIND_VAULT_CLAIMED',
  'WORLD_NEWS_RESOLVED',
  'STORY_TAPE_DECODED',
  'NPC_TRADE',
]);

const CONFLICT_CAT_VI: Record<string, string> = {
  RESOURCE: 'Tài nguyên',
  INTEREST: 'Lợi ích',
  RELATIONSHIP: 'Quan hệ',
  IDEOLOGY: 'Tư tưởng',
  POWER: 'Quyền lực',
};

const SENTENCE_VI: Record<string, string> = {
  WARNING: 'Cảnh cáo',
  RESTITUTION: 'Bồi thường',
  DETAIN: 'Giam giữ',
  EXILE: 'Trục xuất',
  EXECUTE: 'Xử tử / Đuổi vào tử địa',
  DISMISS_CASE: 'Khép hồ sơ',
};

const OUTCOME_TIER_VI: Record<string, string> = {
  DECISIVE_HOLD: 'Giữ vững phòng tuyến',
  CONTESTED_HOLD: 'Đẩy lùi sau giằng co',
  BREACHED_CONTAINED: 'Vòng ngoài bị chọc thủng, chặn đứng trong hầm',
  PEACEFUL_DEAL: 'Thương lượng thành công',
};

const CRISIS_OPT_VI: Record<string, string> = {
  FIGHT: 'Giao tranh trực diện',
  COUNTERMEASURE: 'Triển khai đối sách khắc chế',
  RETREAT: 'Rút vào hầm cố thủ',
  RETREAT_STAGE2: 'Rút sâu vào boong-ke cố thủ',
  NEGOTIATE: 'Thương lượng nhượng bộ',
  PAY_TRIBUTE: 'Nộp cống vật đổi bình yên',
};

function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function buildingName(id: string): string {
  return buildingCatalog[id]?.name || id;
}

function zoneName(id: string): string {
  return zoneCatalog[id]?.name || 'Vùng đổ nát';
}

function threatName(id: string): string {
  return threatCatalog[id]?.name || id;
}

function npcName(id: string): string {
  return npcCatalog[id]?.name || 'Thương lái ngoài trạm';
}

function classifyEvent(eventType: string): ChronicleCategory {
  if (['STATION_COUP_FALLEN', 'STATION_ENDING_BROADCAST', 'ULTIMATUM_ISSUED', 'ULTIMATUM_RESOLVED'].includes(eventType)) {
    return 'DYNASTY';
  }
  if (['CRIME_VERDICT_CORRECT', 'CRIME_VERDICT_WRONGFUL', 'CRIME_CASE_DISMISSED', 'CRIME_CASE_COLD', 'CRIME_CASE_OPENED'].includes(eventType)) {
    return 'JUSTICE';
  }
  if (['WANDERER_RESOLVED', 'INTERNAL_CONFLICT_RESOLVED', 'RESIDENT_LIFECYCLE_CHANGED', 'RESIDENT_F2_BORN', 'RESIDENT_F2_MATURED', 'RESIDENT_ILLNESS_CRITICAL', 'RESIDENT_TREATED'].includes(eventType)) {
    return 'SOCIETY';
  }
  if (['CRISIS_RESOLVED'].includes(eventType)) {
    return 'CRISIS';
  }
  if (['CORPSE_BEACON_RECOVERED', 'SCAVENGER_RECRUITED', 'SCAVENGER_DISCHARGED', 'SCAVENGER_AWAKENED', 'SCAVENGER_AWAKEN_FAILED'].includes(eventType)) {
    return 'EXPEDITION';
  }
  if (['WORLD_NEWS_RESOLVED', 'NPC_TRADE', 'BLIND_VAULT_CLAIMED', 'STORY_TAPE_DECODED'].includes(eventType)) {
    return 'WORLD';
  }
  return 'STATION';
}

function formatChronicleEntry(row: any, startedAtUtcMs: number): ChronicleEntry | null {
  const type = String(row.event_type || '');
  if (!ALLOWED_CHRONICLE_EVENTS.has(type)) return null;

  const occurredAt = Number(row.occurred_at_utc_ms || 0);
  const day = Math.max(1, Math.floor(Math.max(0, occurredAt - startedAtUtcMs) / DAY_MS) + 1);
  const facts = safeJson<any>(row.facts_json, {});
  const outcome = safeJson<any>(row.outcome_json, {});
  const cons = safeJson<any>(row.consequences_json, {});
  const tags = safeJson<string[]>(row.leadership_tags_json, []);

  // Only include CRIME_CASE_OPENED when it's a MURDER (major turning point)
  if (type === 'CRIME_CASE_OPENED' && facts.crimeType !== 'MURDER') return null;

  let incident = '';
  let decision = '';
  const consequences: string[] = [];

  if (type === 'WANDERER_RESOLVED') {
    incident = `Người xin trú ${facts.name || 'lạ mặt'} tìm tới cửa hầm Trạm 09`;
    decision =
      facts.decision === 'ACCEPT'
        ? `Tiếp nhận ${facts.name || ''} gia nhập cộng đồng`
        : facts.decision === 'AID_AND_DECLINE'
          ? `Tiếp tế lương khô cho ${facts.name || ''} rồi từ chối`
          : `Đóng cửa từ chối ${facts.name || ''}`;
    for (const s of (outcome.spent ?? []) as SupplyEntryDelta[]) consequences.push(formatSupplyDeltaText(s));
    for (const g of (outcome.gained ?? []) as SupplyEntryDelta[]) consequences.push(formatSupplyDeltaText(g));
    if (facts.decision === 'ACCEPT') consequences.push('Bất mãn -3%, mở rộng nhân lực Trạm');
    else if (facts.decision === 'REJECT') consequences.push('Dân cư an tâm giữ kho, phe ngoài đồn lạnh lùng');
    else consequences.push('Cộng đồng ghi nhận nhân đạo (+2 Niềm tin)');
  } else if (type === 'INTERNAL_CONFLICT_RESOLVED') {
    const catVi = CONFLICT_CAT_VI[String(facts.category || '')] || 'Nội bộ';
    incident = `Xung đột nội bộ nhóm ${catVi}`;
    decision = String(outcome.label || 'Chỉ huy đứng ra phân xử');
    if (outcome.trustDeltaInvolved) {
      consequences.push(`Niềm tin nhóm liên quan ${outcome.trustDeltaInvolved > 0 ? '+' : ''}${outcome.trustDeltaInvolved}`);
    }
    if (outcome.loyaltyDelta) {
      consequences.push(`Trung thành ${outcome.loyaltyDelta > 0 ? '+' : ''}${outcome.loyaltyDelta}`);
    }
    for (const s of (outcome.spent ?? []) as SupplyEntryDelta[]) consequences.push(formatSupplyDeltaText(s));
  } else if (type === 'CRIME_CASE_OPENED') {
    incident = `ÁN MẠNG TRONG BOONG-KE: ${facts.victimName || 'Một cư dân'} bị sát hại tại ${facts.location || 'Trạm 09'}`;
    decision = 'Khởi tố khẩn cấp và phong tỏa hiện trường';
    consequences.push('Nạn nhân tử vong (Bị sát hại), Bất mãn tăng mạnh (+14%)');
  } else if (type === 'CRIME_VERDICT_CORRECT' || type === 'CRIME_VERDICT_WRONGFUL' || type === 'CRIME_CASE_DISMISSED') {
    const sentVi = SENTENCE_VI[String(facts.sentence || '')] || String(facts.sentence || '');
    incident = 'Phiên tòa Tư pháp Trạm 09';
    decision =
      type === 'CRIME_CASE_DISMISSED'
        ? 'Khép hồ sơ do chưa đủ chứng cứ'
        : `${type === 'CRIME_VERDICT_CORRECT' ? 'Phá án chính xác' : 'Kết án oan'} · Bản án: ${sentVi}`;
    if (type === 'CRIME_VERDICT_CORRECT') {
      consequences.push(`Bất mãn -8%`, `Niềm tin cộng đồng +${cons.communityTrustGain ?? 6}`);
    } else if (type === 'CRIME_VERDICT_WRONGFUL') {
      consequences.push('Bất mãn +16%', 'Niềm tin cư dân giảm mạnh, hung thủ thật còn tự do');
    } else {
      consequences.push('Bất mãn +5%', 'Niềm tin cư dân -3');
    }
  } else if (type === 'CRIME_CASE_COLD') {
    incident = 'Hồ sơ điều tra quá hạn 72 giờ';
    decision = 'Chuyển thành án treo vì dấu vết đã nguội';
    consequences.push('Bất mãn +8%', 'Niềm tin cư dân -5');
  } else if (type === 'CRISIS_RESOLVED') {
    const tName = threatName(String(facts.threatSystem || ''));
    incident = `Khủng hoảng tập kích căn cứ: ${tName}`;
    decision = `${CRISIS_OPT_VI[String(outcome.optionId || '')] || 'Chỉ huy thủ hầm'} (Giai đoạn ${outcome.stage || 1})`;
    if (outcome.outcomeTier) consequences.push(OUTCOME_TIER_VI[outcome.outcomeTier] || outcome.outcomeTier);
    if (outcome.damagedBuilding?.buildingId) {
      consequences.push(`Hư hại công trình: ${buildingName(String(outcome.damagedBuilding.buildingId))}`);
    }
    if (outcome.injuredResidentName) consequences.push(`${outcome.injuredResidentName} bị thương khi thủ hầm`);
    const resLoss = cons.resourceLosses ?? {};
    for (const [k, v] of Object.entries(resLoss)) {
      if (Number(v) > 0) consequences.push(`${k === 'water' ? 'Nước' : k === 'food' ? 'Lương thực' : 'Điện'} -${v}`);
    }
  } else if (type === 'ULTIMATUM_ISSUED') {
    incident = `Phe bất mãn đình công gửi Tối hậu thư 24 giờ (Bất mãn ${facts.unrest ?? 70}%)`;
    decision = 'Đang chờ quyết định khẩn từ Trạm trưởng';
    consequences.push('Bỏ mặc quá 24 giờ sẽ nổ Đảo chính lật đổ');
  } else if (type === 'ULTIMATUM_RESOLVED') {
    incident = 'Đối mặt Tối hậu thư 24 giờ của phe bất mãn';
    decision =
      facts.optionId === 'CONCEDE'
        ? 'Nhượng bộ & chia khẩu phần dự trữ'
        : facts.optionId === 'MEDIATE'
          ? 'Hòa giải thông qua phe trung thành'
          : 'Điều Bảo vệ đàn áp vũ lực';
    if (typeof cons.unrestDelta === 'number') {
      consequences.push(`Bất mãn ${cons.unrestDelta > 0 ? '+' : ''}${cons.unrestDelta}%`);
    }
    if (cons.casualtyName) consequences.push(`Thương vong: ${cons.casualtyName}`);
  } else if (type === 'STATION_COUP_FALLEN') {
    incident = 'ĐẢO CHÍNH LẬT ĐỔ TRẠM TRƯỞNG';
    decision = String(facts.cause || 'Mất kiểm soát trật tự Trạm 09');
    consequences.push(`Triều đại chấm dứt tại Ngày thứ ${facts.survivalDays ?? day}`);
  } else if (type === 'RESIDENT_LIFECYCLE_CHANGED') {
    incident = `Biến cố nhân sự nội bộ: ${facts.name || 'Cư dân'}`;
    decision =
      facts.nextStatus === 'EXILED'
        ? `Trục xuất ${facts.name || ''} khỏi Trạm 09`
        : facts.nextStatus === 'MURDERED'
          ? `${facts.name || ''} bị sát hại trong hầm`
          : facts.nextStatus === 'DEAD'
            ? `${facts.name || ''} tử vong`
            : `${facts.name || ''} rời khỏi Trạm 09`;
    if (outcome.affectedBondCount > 0) {
      consequences.push(`${outcome.affectedBondCount} người thân thiết suy sụp (-6 Niềm tin, -4 Trung thành)`);
    }
    if (facts.nextStatus === 'MURDERED') consequences.push('Bất mãn +14%');
    else if (facts.nextStatus === 'DEAD') consequences.push('Bất mãn +10%');
  } else if (type === 'RESIDENT_F2_BORN') {
    incident = `Thế hệ F2 chào đời tại Trạm 09: ${facts.babyName || 'Em bé mới'}`;
    decision = `Đón nhận thành viên mới (con của ${facts.motherName || 'cư dân'})`;
    consequences.push('Bất mãn -5%', `Trẻ sẽ trưởng thành vào Ngày thứ ${outcome.maturesAtDay ?? day + 5}`);
  } else if (type === 'RESIDENT_F2_MATURED') {
    incident = `Thế hệ F2 trưởng thành: ${facts.name || 'Cư dân trẻ'}`;
    decision = 'Gia nhập lực lượng lao động Trạm 09 với nội tại Sinh trong Boong-ke';
    consequences.push('Có thể phân công sản xuất & kháng xạ tự nhiên');
  } else if (type === 'RESIDENT_ILLNESS_CRITICAL') {
    incident = `Cảnh báo y tế: ${facts.name || 'Cư dân'} trở bệnh nguy kịch`;
    decision = 'Đang chờ Trạm trưởng cấp thuốc điều trị';
    consequences.push(`Sức khỏe còn ${facts.health ?? 30}/100 — nguy cơ tử vong nếu bỏ mặc`);
  } else if (type === 'RESIDENT_TREATED') {
    incident = `Điều trị y tế cho ${facts.name || 'Cư dân'}`;
    decision = `Cấp ${supplyItemLabel(String(facts.itemId || 'herbal_medkit'))} cứu chữa kịp thời`;
    consequences.push(`Hồi phục sức khỏe (${outcome.health ?? 85}/100), Niềm tin +6`);
  } else if (type === 'BUILDING_BUILT' || type === 'BUILDING_UPGRADE_COMPLETED') {
    const bName = buildingName(String(facts.buildingId || ''));
    incident = type === 'BUILDING_BUILT' ? `Khởi công công trình mới: ${bName}` : `Hoàn tất nâng cấp ${bName}`;
    decision = `Đưa ${bName} lên Cấp ${facts.level ?? 1}`;
    consequences.push(`Nâng cao năng lực vận hành của Trạm 09`);
  } else if (type === 'SCAVENGER_AWAKENED' || type === 'SCAVENGER_AWAKEN_FAILED') {
    incident = `Nghi thức Đột phá Thức Tỉnh Bậc ${facts.stage ?? 1}`;
    decision = type === 'SCAVENGER_AWAKENED' ? 'Đột phá thành công' : 'Đột phá thất bại, chịu phản phệ';
    if (type === 'SCAVENGER_AWAKENED') {
      consequences.push(`Tăng trần Máu (${outcome.max_hp}), Thể lực (${outcome.max_stamina}) & Chiến lực (${outcome.base_combat_power})`);
    } else {
      consequences.push(`Phản phệ sinh học (-18 HP, +12 Xạ, -6 Tinh thần)`, `Tỉ lệ lần sau +8% (${outcome.next_chance_pct}%)`);
    }
  } else if (type === 'SCAVENGER_DISCHARGED') {
    incident = `Quyết định nhân sự với ${facts.name || 'Scavenger'}`;
    decision = `Giải ngũ ${facts.name || ''} khỏi đội thực địa`;
    consequences.push('Thu hồi trang bị về kho, giảm -4 Tin cậy từ Đội Scavenger');
  } else if (type === 'SCAVENGER_RECRUITED') {
    incident = 'Tuyển mộ nhân sự thực địa mới';
    decision = `Chiêu mộ thành viên hạng ${facts.rarity || 'R'} gia nhập đội Scavenger`;
    consequences.push('Tăng cường lực lượng thám hiểm & thủ hầm');
  } else if (type === 'CORPSE_BEACON_RECOVERED') {
    incident = `Thu hồi di vật tại ${zoneName(String(facts.zoneId || ''))}`;
    decision = 'Cử đội quay lại tìm đèn hiệu tử sĩ';
    const cnt = Array.isArray(outcome.recoveredGearIds) ? outcome.recoveredGearIds.length : 0;
    consequences.push(cnt > 0 ? `Thu hồi thành công ${cnt} trang bị di vật` : 'Khép lại hành trình người đã khuất');
  } else if (type === 'BLIND_VAULT_CLAIMED') {
    incident = 'Phát hiện Kho Bí Mật niêm phong ngoài thực địa';
    decision = String(facts.label || 'Mở niêm phong kho bí mật');
    const items = Object.entries(outcome.items ?? {})
      .filter(([, q]) => Number(q) > 0)
      .map(([id, q]) => `${supplyItemLabel(id)} +${q}`);
    if (items.length) consequences.push(`Thu được: ${items.join(', ')}`);
    if (outcome.gainedGear?.name) consequences.push(`Trang bị: ${outcome.gainedGear.name}`);
    if (Number(outcome.hpDelta ?? 0) < 0) consequences.push(`Máu ${outcome.hpDelta}`);
    if (Number(outcome.radiationDelta ?? 0) > 0) consequences.push(`Nhiễm xạ +${outcome.radiationDelta}`);
  } else if (type === 'WORLD_NEWS_RESOLVED') {
    incident = 'Tín hiệu Sóng ngắn từ Thế giới bên ngoài';
    decision = String(outcome.choiceLabel || 'Phản hồi tín hiệu sóng ngắn');
    for (const d of (outcome.deltas ?? []) as Array<{ text?: string }>) {
      if (d.text) consequences.push(d.text);
    }
  } else if (type === 'STORY_TAPE_DECODED') {
    incident = `Giải mã Băng ghi âm Chương ${facts.chapter || ''}`;
    decision = `Mở hồ sơ mật: ${facts.title || 'Băng ghi âm Trạm 09'}`;
    consequences.push('Hé lộ mảnh ghép sự thật Ngày Tắt Lưới');
  } else if (type === 'NPC_TRADE') {
    incident = `Giao dịch với ${npcName(String(facts.npcId || ''))}`;
    const recv = Object.entries(outcome.receive ?? {})
      .filter(([, q]) => Number(q) > 0)
      .map(([id, q]) => `${supplyItemLabel(id)} +${q}`);
    decision = 'Ký kết trao đổi vật tư ngoài vành đai';
    if (recv.length) consequences.push(`Nhận: ${recv.join(', ')}`);
    if (outcome.trust !== undefined) consequences.push(`Thiện cảm đạt ${outcome.trust}`);
  } else if (type === 'STATION_ENDING_BROADCAST') {
    incident = 'Phát sóng Hồi kết từ Tháp Phát Sóng Tầng Cao';
    decision = String(outcome.title || 'Kích hoạt Tần Số Cuối');
    consequences.push(`Định danh Trạm 09: ${outcome.station_identity_name || 'Trạm 09'}`);
  } else {
    return null;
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
    .all(worldId, floorSeq, limit * 5) as any[];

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
