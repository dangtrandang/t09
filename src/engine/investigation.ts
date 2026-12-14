import type { GameDatabase } from '../db/connection.js';
import type { LeadershipTag } from '../config/schemas.js';
import { addThreatPressure, reduceThreatPressure } from './crisis.js';
import { EventLedger } from './ledger.js';
import { DeterministicRng } from './rng.js';
import { transitionResidentStatus } from './residents.js';
import { adjustUnrest } from './unrest.js';
import { getSurvivalDay, recordPerceptionDecision } from './perception.js';
import { addCharacterMemory } from './memory.js';
import {
  buildWitnessStatement,
  type WitnessKnowledgeRecord,
  type WitnessStatement,
} from '../services/witnessDialogue.js';
import {
  getResourceSnapshot,
  makeResourceDelta,
  recordSupplyLedger,
} from './supplyLedger.js';

export type CrimeType = 'THEFT' | 'SABOTAGE' | 'BRAWL' | 'ESPIONAGE' | 'MURDER';
export type VerdictSentence = 'WARNING' | 'RESTITUTION' | 'DETAIN' | 'EXILE' | 'EXECUTE' | 'DISMISS_CASE';

export interface CaseEvidence {
  id: string;
  title: string;
  location: string;
  detail: string;
}

export interface CaseFacts {
  crime_type: CrimeType;
  scene_art_id?: string;
  scene_label?: string;
  victim_id: string | null;
  victim_name: string;
  culprit_id: string;
  culprit_name: string;
  motive: string;
  opportunity: string;
  method: string;
  timeline: Array<{ time: string; event: string }>;
  witnesses: string[];
  evidence: CaseEvidence[];
  witness_knowledge: WitnessKnowledgeRecord[];
  contradictions: Array<{
    claim_by: string;
    contradicted_by_evidence_id: string;
    explanation: string;
  }>;
}

const DAY_MS = 86_400_000;
const CASE_DEADLINE_MS = 72 * 3_600_000;
export const DETENTION_DAYS_STANDARD = 5;
export const DETENTION_DAYS_MURDER = 7;

const SENTENCE_LABEL_VI: Record<string, string> = {
  WARNING: 'Cảnh cáo',
  RESTITUTION: 'Bồi thường',
  DETAIN: 'Giam giữ',
  EXILE: 'Trục xuất',
  EXECUTE: 'Xử tử / Đuổi vào tử địa',
  DISMISS_CASE: 'Khép hồ sơ',
  EXPIRED_COLD_CASE: 'Án treo (quá hạn 72h)',
};

function localizeVerdictText(text: string | null | undefined): string {
  let out = String(text ?? '');
  for (const [k, v] of Object.entries(SENTENCE_LABEL_VI)) {
    out = out.replaceAll(`(${k})`, `(${v})`);
  }
  return out;
}

const ROLE_VI: Record<string, string> = {
  MAINTENANCE: 'Kỹ thuật bảo trì',
  MEDICAL: 'Y tế boong-ke',
  LOGISTICS: 'Kho & Hậu cần',
  FARM_WATER: 'Trồng trọt & Lọc nước',
  GUARD: 'Bảo vệ thủ Trạm',
  RESTING: 'Nghỉ ngơi / Dự bị',
};

const CRIME_META: Record<
  CrimeType,
  {
    label: string;
    title: string;
    summary: string;
    location: string;
    method: string;
    motive: string;
    ev1Title: string;
    ev2Title: string;
    ev3Title: string;
  }
> = {
  THEFT: {
    label: 'Trộm cắp kho vật tư',
    title: 'Vụ thất thoát vật tư tại Kho Trung Tâm',
    summary: 'Ổ khóa phụ kho hậu cần bị mở lúc nửa đêm; 2 khẩu phần dự trữ và 1 hộp phụ tùng biến mất không ghi sổ.',
    location: 'Kho Hậu Cần Tầng B1',
    method: 'Dùng chìa phụ sao chép và ngắt công tắc đèn hành lang trong 15 phút.',
    motive: 'Lo sợ Trạm sắp cạn nguồn, muốn tích trữ riêng phòng thân.',
    ev1Title: 'Dấu chìa khóa mới trên ổ kho phụ',
    ev2Title: 'Sổ ca trực bị gạch xóa lúc 23:05',
    ev3Title: 'Mảnh vải dính dầu máy rơi cạnh kệ đồ hộp',
  },
  SABOTAGE: {
    label: 'Phá hoại thiết bị',
    title: 'Sự cố tháo lỏng van áp suất Máy Lọc Nước',
    summary: 'Van xả khẩn cấp của phòng kỹ thuật bị nới lỏng có chủ đích vào ca đêm, suýt làm tràn bể lọc.',
    location: 'Phòng Máy Lọc Nước',
    method: 'Dùng cờ-lê chuẩn nới ốc van chính rồi khóa trái cửa thông gió.',
    motive: 'Bất mãn với phân công ca trực và muốn gây sức ép lên Trạm trưởng.',
    ev1Title: 'Vết trầy cờ-lê còn mới trên van áp suất',
    ev2Title: 'Ghi chép áp suất sụt đột ngột lúc 23:10',
    ev3Title: 'Dấu giày dính rêu ẩm dẫn về khu nghỉ ca',
  },
  ESPIONAGE: {
    label: 'Tuồn tin cho Phiến quân',
    title: 'Tín hiệu phát lén tần số Trạm 09 ra bên ngoài',
    summary: 'Bộ ghi sóng tự động phát hiện một đoạn mã Morse ngắn truyền tọa độ tuần tra từ phòng Radio lúc 23:15.',
    location: 'Phòng Máy Phát Sóng Ngắn',
    method: 'Cắm nối tay phát cầm tay vào ăng-ten phụ khi đài chính đang ở chế độ chờ.',
    motive: 'Bị đầu mối ngoài trạm uy hiếp hoặc thỏa thuận ngầm để đổi đường rút an toàn.',
    ev1Title: 'Bản ghi lưu lượng sóng ngắn phát ra lúc 23:15',
    ev2Title: 'Đầu giắc nối tự chế giấu dưới bàn phát',
    ev3Title: 'Mẩu giấy ghi tần số trùng lịch tuần tra hôm trước',
  },
  BRAWL: {
    label: 'Ẩu đả gây thương tích',
    title: 'Vụ xô xát nghiêm trọng tại hành lang sinh hoạt',
    summary: 'Một cư dân bị đẩy ngã chấn thương vai trong ca đổi trực tối qua; hiện trường bị dọn vội trước khi báo cáo.',
    location: 'Hành Lang Khu Sinh Hoạt',
    method: 'Tranh cãi lớn tiếng rồi xô đẩy khi không có người can ngăn.',
    motive: 'Mâu thuẫn âm ỉ lâu ngày bùng phát sau ca trực căng thẳng.',
    ev1Title: 'Đèn pin vỡ nằm sát góc tường hành lang',
    ev2Title: 'Vết va đập trên tủ sắt ở độ cao vai',
    ev3Title: 'Lời xác nhận chấn thương từ phòng y tế lúc 23:25',
  },
  MURDER: {
    label: 'Án mạng nội bộ',
    title: 'Án mạng tại Hành Lang Kỹ Thuật Tầng B2',
    summary: 'Một cư dân được phát hiện đã tắt thở trong ca trực đêm với dấu vết vật sắc nhọn; hung thủ đã xóa vội dấu chân trước khi còi báo động vang lên.',
    location: 'Hành Lang Kỹ Thuật Tầng B2',
    method: 'Phục kích khi đổi ca đêm bằng dụng cụ kim loại mài sắc trong góc khuất camera.',
    motive: 'Thù hận tích tụ kéo dài hoặc bị nạn nhân phát hiện hành vi phản bội Trạm 09.',
    ev1Title: 'Dấu vết dụng cụ dính máu mờ tại góc ống thông gió',
    ev2Title: 'Bảng thẻ ra vào tầng B2 bị quẹt sai giờ',
    ev3Title: 'Biên bản khám nghiệm sơ bộ từ Phòng Y tế',
  },
};

interface MurderVariant {
  scene_art_id: string;
  scene_label: string;
  location: string;
  cause_short: string;
  summary_for: (victimName: string) => string;
  method: string;
  motive: string;
  ev1Title: string;
  ev2Title: string;
  ev1Detail: (time: string, role: string) => string;
  ev2Detail: (leave: string, ret: string, role: string) => string;
}

const MURDER_VARIANTS: MurderVariant[] = [
  {
    scene_art_id: 'murder_scene',
    scene_label: 'Hiện trường Án mạng · Hành Lang Kỹ Thuật Tầng B2',
    location: 'Hành Lang Kỹ Thuật Tầng B2',
    cause_short: 'bị phục kích bằng vật sắc nhọn',
    summary_for: (v) =>
      `${v} được phát hiện đã tử vong trong ca trực đêm tại Hành Lang Kỹ Thuật Tầng B2 với vết thương do vật kim loại sắc nhọn. Toàn bộ boong-ke chấn động — cần đối chất và xét xử ngay.`,
    method: 'Phục kích khi đổi ca đêm bằng dụng cụ kim loại mài sắc trong góc khuất đường ống.',
    motive: 'Thù hận tích tụ kéo dài hoặc bị nạn nhân phát hiện hành vi phản bội Trạm 09.',
    ev1Title: 'Dấu vết dụng cụ dính vết xước tại góc ống thông gió',
    ev2Title: 'Cảm biến cửa tầng B2 bị mở trái giờ',
    ev1Detail: (t, role) =>
      `Vết mài trên thanh sắt gần ống thông gió lúc ${t} khớp chính xác với bộ dụng cụ chuyên dụng của nhóm ${role}.`,
    ev2Detail: (l, r, role) =>
      `Cảm biến hành lang tầng B2 ghi nhận 1 lượt ra vào trái giờ lúc ${l}–${r} trùng khung ca nhóm ${role}, không ký sổ trực.`,
  },
  {
    scene_art_id: 'murder_poison',
    scene_label: 'Hiện trường Án mạng · Bếp Chung & Trạm Lọc Nước',
    location: 'Bếp Chung & Trạm Lọc Nước',
    cause_short: 'bị đầu độc bằng hóa chất pha vào nước uống',
    summary_for: (v) =>
      `${v} gục chết bên bàn ăn ca đêm tại Bếp Chung; khám nghiệm y tế xác định nạn nhân bị pha hóa chất tẩy xạ liều cao vào cốc nước uống.`,
    method: 'Pha dung dịch hóa chất công nghiệp không mùi vào bình nước cá nhân của nạn nhân trước giờ đổi ca.',
    motive: 'Tranh chấp khẩu phần, mâu thuẫn ngầm hoặc sợ nạn nhân tố giác bí mật với Trạm trưởng.',
    ev1Title: 'Lọ hóa chất tẩy rửa mất niêm phong dưới gầm bàn bếp',
    ev2Title: 'Cốc nước thiếc đổ nghiêng còn cặn dung môi',
    ev1Detail: (t, role) =>
      `Lọ dung dịch bị mở nắp lúc ${t} có dấu găng tay dính dầu đặc trưng của nhóm ${role}.`,
    ev2Detail: (l, r, role) =>
      `Sổ cấp phát kho hóa chất ghi nhận 1 lượt mở tủ lúc ${l}–${r} trong ca nhóm ${role} nhưng không có chữ ký nhận.`,
  },
  {
    scene_art_id: 'murder_electrocution',
    scene_label: 'Hiện trường Án mạng · Phòng Máy Phát & Tủ Cầu Dao',
    location: 'Phòng Máy Phát & Tủ Cầu Dao',
    cause_short: 'chết do bẫy giật điện cao áp tại tủ cầu dao',
    summary_for: (v) =>
      `${v} tử vong do điện giật ngay trước tủ cầu dao Phòng Máy Phát; dây dẫn cao áp bị tuốt vỏ cố ý và nền xi măng bị đổ nước dẫn điện.`,
    method: 'Tuốt trần dây pha tủ cầu dao, cố tình làm ướt sàn và dụ nạn nhân tới kiểm tra lúc rạng sáng.',
    motive: 'Muốn ngụy tạo tai nạn lao động để loại bỏ đối thủ nội bộ mà không để lại dấu xô xát.',
    ev1Title: 'Đoạn dây đồng bị tuốt vỏ bằng kìm chuyên dụng',
    ev2Title: 'Nhật ký sụt áp cầu dao nhánh số 3',
    ev1Detail: (t, role) =>
      `Vết cắt sạch trên vỏ cáp cao áp lúc ${t} trùng khớp với loại kìm cách điện trang bị cho nhóm ${role}.`,
    ev2Detail: (l, r, role) =>
      `Đồng hồ tải điện ghi nhận ngắt/đóng cầu dao thủ công lúc ${l}–${r} khi chỉ có ca trực nhóm ${role} có chìa khóa phòng máy.`,
  },
  {
    scene_art_id: 'murder_suffocation',
    scene_label: 'Hiện trường Án mạng · Khoang Lọc Khí Tầng B3',
    location: 'Khoang Lọc Khí Tầng B3',
    cause_short: 'tử vong do bị khóa van ngạt khí trong khoang kín',
    summary_for: (v) =>
      `${v} được tìm thấy đã tắt thở trong Khoang Lọc Khí Tầng B3; cửa khoang bị chèn thanh sắt từ bên ngoài và van cấp oxy bị khóa chặt.`,
    method: 'Lừa nạn nhân vào kiểm tra màng lọc rồi chèn chốt cửa ngoài, đóng kín van lưu thông khí suốt 20 phút.',
    motive: 'Bịt đầu mối sau khi bị nạn nhân bắt gặp hành vi mờ ám trong tầng hầm sâu.',
    ev1Title: 'Thanh sắt chèn cửa & vết trầy trên bánh van cấp khí',
    ev2Title: 'Mặt nạ lọc khí bị vỡ kính dưới sàn khoang B3',
    ev1Detail: (t, role) =>
      `Dấu kẹp thép trên bánh van bị siết cứng lúc ${t} để lại vết mạt kim loại từ dụng cụ của nhóm ${role}.`,
    ev2Detail: (l, r, role) =>
      `Bộ ghi áp suất thông gió tụt về 0 lúc ${l}–${r}, đúng thời điểm ca trực nhóm ${role} báo cáo "đi kiểm tra hành lang".`,
  },
];

function jsonParse<T>(raw: string | null | undefined, fallback: T): T {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function generateCrimeCase(
  db: GameDatabase,
  worldId: string,
  nowUtcMs: number,
  options: { force?: boolean; crimeType?: CrimeType } = {},
) {
  return db.transaction(() => {
    const openCount = Number(
      (db.db.prepare("SELECT COUNT(*) AS n FROM crime_cases WHERE world_id=? AND status='OPEN'").get(worldId) as any)?.n ?? 0,
    );
    if (openCount >= 1) return null;

    const residents = db.db
      .prepare("SELECT * FROM residents WHERE world_id=? AND status IN ('ACTIVE','INJURED') ORDER BY joined_at_utc_ms ASC, id ASC")
      .all(worldId) as any[];
    if (residents.length < 3) return null;

    const seed = String((db.db.prepare('SELECT world_seed FROM worlds WHERE id=?').get(worldId) as any)?.world_seed ?? 'seed');
    const rng = new DeterministicRng(seed);
    const dayKey = new Date(nowUtcMs + 3_600_000).toISOString().slice(0, 10);

    if (!options.force) {
      const earliestJoined = Math.min(...residents.map((r) => Number(r.joined_at_utc_ms ?? nowUtcMs)));
      if (nowUtcMs - earliestJoined < DAY_MS) return null;
      const lastCase = db.db.prepare('SELECT MAX(created_at_utc_ms) AS t FROM crime_cases WHERE world_id=?').get(worldId) as any;
      if (lastCase?.t && nowUtcMs - Number(lastCase.t) < 3 * DAY_MS) return null;

      const avgTrust = residents.reduce((s, r) => s + Number(r.trust ?? 60), 0) / residents.length;
      const raiderPressure = Number(
        (db.db.prepare("SELECT pressure FROM threat_states WHERE world_id=? AND threat_system='roaming_raiders'").get(worldId) as any)
          ?.pressure ?? 0,
      );
      const tenseCount = Number(
        (db.db.prepare("SELECT COUNT(*) AS n FROM resident_relationships WHERE world_id=? AND affinity <= -15").get(worldId) as any)
          ?.n ?? 0,
      );
      const worldUnrest = Number((db.db.prepare('SELECT unrest FROM worlds WHERE id=?').get(worldId) as any)?.unrest ?? 0);
      // Only permit crime naturally when social stress exceeds threshold
      const stressed = avgTrust <= 52 || raiderPressure >= 40 || tenseCount > 0 || worldUnrest >= 35;
      if (!stressed) return null;
      const crimeChance = worldUnrest >= 35 ? 45 : 25;
      if (rng.int(1, 100, 'crime_roll', dayKey, 0) > crimeChance) return null;
    }

    const lastType = (
      db.db
        .prepare('SELECT crime_type FROM crime_cases WHERE world_id=? ORDER BY created_at_utc_ms DESC LIMIT 1')
        .get(worldId) as { crime_type: CrimeType } | undefined
    )?.crime_type;
    const worldUnrestNow = Number((db.db.prepare('SELECT unrest FROM worlds WHERE id=?').get(worldId) as any)?.unrest ?? 0);
    const hasRivalPair = Number(
      (db.db.prepare("SELECT COUNT(*) AS n FROM resident_relationships WHERE world_id=? AND affinity <= -15").get(worldId) as any)?.n ?? 0,
    ) > 0;
    const canNaturalMurder = residents.length >= 4 && (worldUnrestNow >= 35 || hasRivalPair);
    const allTypes: CrimeType[] = canNaturalMurder
      ? ['THEFT', 'SABOTAGE', 'ESPIONAGE', 'BRAWL', 'MURDER']
      : ['THEFT', 'SABOTAGE', 'ESPIONAGE', 'BRAWL'];
    const typePool = lastType ? allTypes.filter((t) => t !== lastType) : allTypes;
    const caseSeq = Number((db.db.prepare('SELECT COUNT(*) AS n FROM crime_cases WHERE world_id=?').get(worldId) as any)?.n ?? 0);
    const crimeType: CrimeType =
      options.crimeType ??
      rng.pick(typePool, 'crime_type', dayKey, caseSeq + (options.force ? Math.floor(nowUtcMs / 1000) : 0));
    const meta = CRIME_META[crimeType];

    // Pick culprit deterministically across residents (shuffled/varied, never fixed to slot 1)
    const eligibleCulprits = [...residents].sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const culpritEntropy = caseSeq + (options.force ? Math.floor(nowUtcMs / 1000) : 0);
    const culprit = rng.pick(eligibleCulprits, 'crime_culprit', dayKey, culpritEntropy);
    const others = residents.filter((r) => r.id !== culprit.id);

    // For MURDER, prefer a rival of the culprit if available, and immediately transition victim to MURDERED
    let victim: any = null;
    if (crimeType === 'MURDER') {
      const rivalRow = db.db
        .prepare(
          `SELECT resident_a_id, resident_b_id FROM resident_relationships
           WHERE world_id=? AND (resident_a_id=? OR resident_b_id=?) ORDER BY affinity ASC LIMIT 1`,
        )
        .get(worldId, culprit.id, culprit.id) as any;
      const rivalId = rivalRow ? (rivalRow.resident_a_id === culprit.id ? rivalRow.resident_b_id : rivalRow.resident_a_id) : null;
      victim = others.find((r) => r.id === rivalId) ?? rng.pick(others, 'murder_victim', dayKey, culpritEntropy);
      transitionResidentStatus(
        db,
        worldId,
        victim.id,
        'MURDERED',
        `Bị sát hại trong vụ án tại ${meta.location}`,
        nowUtcMs,
      );
    } else if (crimeType === 'BRAWL') {
      victim = rng.pick(others, 'brawl_victim', dayKey, culpritEntropy);
    }

    const livingOthers = crimeType === 'MURDER' ? others.filter((r) => r.id !== victim?.id) : others;
    const keyWitness = livingOthers.find((r) => r.id !== victim?.id) ?? livingOthers[0] ?? others[0]!;
    const alibiWitness = livingOthers.find((r) => r.id !== keyWitness.id) ?? null;
    const distantWitnesses = alibiWitness && alibiWitness.id !== keyWitness.id ? [alibiWitness] : [];

    const culpritRoleLabel = ROLE_VI[culprit.job_role] || culprit.job_role;
    const caseId = `case-${rng.uint32('case_id', `${dayKey}:${crimeType}:${culprit.id}:${caseSeq}`, options.force ? nowUtcMs : 0).toString(16)}`;
    const murderVariant =
      crimeType === 'MURDER'
        ? rng.pick(MURDER_VARIANTS, 'murder_variant', caseId, culpritEntropy)
        : null;
    const activeLocation = murderVariant?.location ?? meta.location;
    const activeMethod = murderVariant?.method ?? meta.method;
    const activeMotive = murderVariant?.motive ?? meta.motive;
    const sceneArtId =
      murderVariant?.scene_art_id ??
      (crimeType === 'ESPIONAGE' ? 'radio_station' : 'sabotage_theft');
    const sceneLabel =
      murderVariant?.scene_label ??
      (crimeType === 'ESPIONAGE'
        ? 'Hiện trường · Phòng Máy Phát Sóng Ngắn'
        : `Hiện trường · ${activeLocation}`);

    if (crimeType === 'MURDER' && victim) {
      db.db
        .prepare('UPDATE residents SET updated_at_utc_ms=? WHERE id=?')
        .run(nowUtcMs, victim.id);
    }

    const timeWindows = [
      { check: '22:45', leave: '23:00', incident: '23:10', ret: '23:20', discover: '23:25', alibiStart: '22:30' },
      { check: '23:30', leave: '23:50', incident: '00:05', ret: '00:15', discover: '00:25', alibiStart: '23:15' },
      { check: '01:00', leave: '01:15', incident: '01:25', ret: '01:40', discover: '01:50', alibiStart: '00:45' },
      { check: '02:10', leave: '02:20', incident: '02:35', ret: '02:45', discover: '02:55', alibiStart: '02:00' },
    ];
    const tw = rng.pick(timeWindows, 'crime_window', caseId, 0);

    const ev1Id = `${caseId}-ev1`;
    const ev2Id = `${caseId}-ev2`;

    // Indirect evidence ONLY — never name the culprit directly; player must cross-check role, shift & statements
    const evidence: CaseEvidence[] = [
      {
        id: ev1Id,
        title: murderVariant?.ev1Title ?? meta.ev1Title,
        location: activeLocation,
        detail: murderVariant
          ? murderVariant.ev1Detail(tw.incident, culpritRoleLabel)
          : `Dấu vết dụng cụ tại ${activeLocation} lúc ${tw.incident} khớp với đồ nghề chuyên dụng của nhóm ${culpritRoleLabel}.`,
      },
      {
        id: ev2Id,
        title: murderVariant?.ev2Title ?? meta.ev2Title,
        location: murderVariant ? activeLocation : 'Bảng trực hành lang',
        detail: murderVariant
          ? murderVariant.ev2Detail(tw.leave, tw.ret, culpritRoleLabel)
          : `Cảm biến cửa khu ngủ ghi nhận 1 lượt mở trái giờ lúc ${tw.leave}–${tw.ret} trùng khung ca nhóm ${culpritRoleLabel}, không ký sổ bàn giao.`,
      },
    ];

    const witnessKnowledge: WitnessKnowledgeRecord[] = [];
    // Culprit gives deceptive alibi that contradicts ev2 & keyWitness
    witnessKnowledge.push({
      resident_id: culprit.id,
      resident_name: culprit.name,
      role: culpritRoleLabel,
      was_present: true,
      knows_facts: [`Khoảng ${tw.leave} hành lang tắt đèn, tôi không thấy ai qua ${activeLocation}.`],
      alibi_claim: `Tôi ngủ liền mạch trong khoang từ ${tw.alibiStart} tới sáng, không bước chân ra hành lang.`,
      is_deceptive: true,
      motivation: 'Che giấu hành vi.',
    });

    // Key witness saw the culprit's role gear leaving the scene
    witnessKnowledge.push({
      resident_id: keyWitness.id,
      resident_name: keyWitness.name,
      role: ROLE_VI[keyWitness.job_role] || keyWitness.job_role,
      was_present: true,
      knows_facts: [
        `Lúc ${tw.incident} tôi thấy bóng người mang đồ nghề nhóm ${culpritRoleLabel} vội rời ${activeLocation} về hướng khoang ngủ.`,
      ],
      alibi_claim: `Tôi đi kiểm tra đường ống cuối ca tối lúc ${tw.check}, có ký sổ trực đầy đủ.`,
      is_deceptive: false,
      motivation: 'Làm rõ sự thật.',
    });

    // Alibi witness (not present — strictly bounded by witness_knowledge[])
    for (const dw of distantWitnesses) {
      witnessKnowledge.push({
        resident_id: dw.id,
        resident_name: dw.name,
        role: ROLE_VI[dw.job_role] || dw.job_role,
        was_present: false,
        knows_facts: [],
        alibi_claim:
          victim && dw.id === victim.id
            ? 'Tôi bị đẩy từ phía sau trong hành lang tối nên không thấy rõ mặt.'
            : `Tôi trực ca ở khoang đối diện suốt từ ${tw.alibiStart} đến sáng, không nghe thấy động tĩnh.`,
        is_deceptive: false,
        motivation: 'Khai báo trung thực.',
      });
    }

    // Deterministic Fisher-Yates shuffle so culprit is NEVER fixed to slot #1 and alibi witness is NEVER fixed to slot #3
    for (let i = witnessKnowledge.length - 1; i > 0; i--) {
      const j = rng.uint32('shuffle_suspects', `${caseId}:${i}`, culpritEntropy) % (i + 1);
      const tmp = witnessKnowledge[i]!;
      witnessKnowledge[i] = witnessKnowledge[j]!;
      witnessKnowledge[j] = tmp;
    }

    const facts: CaseFacts = {
      crime_type: crimeType,
      scene_art_id: sceneArtId,
      scene_label: sceneLabel,
      victim_id: victim ? victim.id : null,
      victim_name: victim ? victim.name : activeLocation,
      culprit_id: culprit.id,
      culprit_name: culprit.name,
      motive: activeMotive,
      opportunity: `Khoảng ${tw.leave}–${tw.ret} ca trực mỏng tại ${activeLocation}.`,
      method: activeMethod,
      timeline: [
        { time: tw.check, event: 'Ca trực tối hoàn tất kiểm kê lần cuối, khu vực vẫn bình thường.' },
        { time: tw.incident, event: `Sự việc xảy ra tại ${activeLocation}; xuất hiện người di chuyển vội ra hành lang.` },
        { time: tw.discover, event: 'Sự cố được phát hiện và báo khẩn lên bàn Chỉ huy Trạm 09.' },
      ],
      witnesses: witnessKnowledge.map((w) => w.resident_id),
      evidence,
      witness_knowledge: witnessKnowledge,
      contradictions: [
        {
          claim_by: culprit.id,
          contradicted_by_evidence_id: ev2Id,
          explanation: `${culprit.name} (${culpritRoleLabel}) khai ngủ liền mạch từ ${tw.alibiStart}, nhưng dấu vết hiện trường lúc ${tw.leave}–${tw.ret} và nhân chứng đều chỉ về ca trực nhóm ${culpritRoleLabel}.`,
        },
      ],
    };

    const caseTitle =
      crimeType === 'MURDER' && victim
        ? `Án mạng: ${victim.name} ${murderVariant ? murderVariant.cause_short : 'bị sát hại'} tại ${activeLocation}`
        : meta.title;
    const caseSummary =
      crimeType === 'MURDER' && victim
        ? murderVariant
          ? murderVariant.summary_for(victim.name)
          : `${victim.name} được phát hiện đã tử vong trong ca trực đêm tại ${activeLocation}. Toàn bộ boong-ke chấn động — cần điều tra vật chứng và thẩm vấn nghi phạm ngay.`
        : meta.summary;

    db.db
      .prepare(
        `INSERT INTO crime_cases(
          id, world_id, crime_type, title, summary, status, case_facts_json,
          interviewed_witnesses_json, revealed_evidence_ids_json, created_at_utc_ms, deadline_utc_ms
        ) VALUES(?,?,?,?,?,'OPEN',?,'[]','[]',?,?)`,
      )
      .run(caseId, worldId, crimeType, caseTitle, caseSummary, JSON.stringify(facts), nowUtcMs, nowUtcMs + CASE_DEADLINE_MS);

    new EventLedger(db).append({
      worldId,
      eventType: 'CRIME_CASE_OPENED',
      actorType: 'SYSTEM',
      occurredAtUtcMs: nowUtcMs,
      seed: caseId,
      summaryShort: `Mở hồ sơ điều tra: ${caseTitle}`.slice(0, 140),
      facts: { caseId, crimeType, location: meta.location, victimId: victim?.id ?? null, victimName: victim?.name ?? null, witnessCount: witnessKnowledge.length },
      outcome: { status: 'OPEN' },
      consequences: crimeType === 'MURDER' ? { victimStatus: 'MURDERED', unrestDelta: 14 } : {},
    });

    return projectCrimeCaseForClient(db.db.prepare('SELECT * FROM crime_cases WHERE id=?').get(caseId));
  });
}

export function inspectCaseEvidence(
  db: GameDatabase,
  worldId: string,
  caseId: string,
  evidenceId: string,
  nowUtcMs: number,
) {
  return db.transaction(() => {
    const row = db.db
      .prepare("SELECT * FROM crime_cases WHERE id=? AND world_id=? AND status='OPEN'")
      .get(caseId, worldId) as any;
    if (!row) throw new Error('Không tìm thấy hồ sơ điều tra đang mở.');
    const facts = jsonParse<CaseFacts>(row.case_facts_json, null as any);
    const ev = facts.evidence.find((e) => e.id === evidenceId);
    if (!ev) throw new Error('Không tìm thấy bằng chứng này trong hồ sơ.');

    const revealed = new Set(jsonParse<string[]>(row.revealed_evidence_ids_json, []));
    revealed.add(evidenceId);
    db.db
      .prepare('UPDATE crime_cases SET revealed_evidence_ids_json=? WHERE id=?')
      .run(JSON.stringify([...revealed]), caseId);

    new EventLedger(db).append({
      worldId,
      eventType: 'CRIME_EVIDENCE_INSPECTED',
      actorType: 'COMMANDER',
      occurredAtUtcMs: nowUtcMs,
      seed: caseId,
      summaryShort: `Giám định vật chứng: ${ev.title}`.slice(0, 140),
      facts: { caseId, evidenceId, title: ev.title },
      outcome: { inspected: true },
      consequences: {},
    });

    return { evidence: ev, case: projectCrimeCaseForClient(db.db.prepare('SELECT * FROM crime_cases WHERE id=?').get(caseId)) };
  });
}

export function questionWitness(
  db: GameDatabase,
  worldId: string,
  caseId: string,
  residentId: string,
  nowUtcMs: number,
) {
  return db.transaction(() => {
    const row = db.db
      .prepare("SELECT * FROM crime_cases WHERE id=? AND world_id=? AND status='OPEN'")
      .get(caseId, worldId) as any;
    if (!row) throw new Error('Không tìm thấy hồ sơ điều tra đang mở.');
    const facts = jsonParse<CaseFacts>(row.case_facts_json, null as any);
    const knowledge = facts.witness_knowledge.find((w) => w.resident_id === residentId);
    if (!knowledge) throw new Error('Cư dân này không nằm trong danh sách liên quan vụ án.');

    const interviews = jsonParse<WitnessStatement[]>(row.interviewed_witnesses_json, []);
    const existing = interviews.find((s) => s.resident_id === residentId);
    const statement = existing ?? buildWitnessStatement(knowledge, nowUtcMs);
    if (!existing) {
      interviews.push(statement);
      db.db
        .prepare('UPDATE crime_cases SET interviewed_witnesses_json=? WHERE id=?')
        .run(JSON.stringify(interviews), caseId);

      new EventLedger(db).append({
        worldId,
        eventType: 'CRIME_WITNESS_QUESTIONED',
        actorType: 'COMMANDER',
        occurredAtUtcMs: nowUtcMs,
        seed: caseId,
        summaryShort: `Lấy lời khai ${knowledge.resident_name} cho vụ án`.slice(0, 140),
        facts: { caseId, residentId, wasPresent: knowledge.was_present },
        outcome: { statementRecorded: true },
        consequences: {},
      });
    }

    return { statement, case: projectCrimeCaseForClient(db.db.prepare('SELECT * FROM crime_cases WHERE id=?').get(caseId)) };
  });
}

export function submitCaseVerdict(
  db: GameDatabase,
  worldId: string,
  caseId: string,
  accusedResidentId: string | null,
  sentence: VerdictSentence,
  nowUtcMs: number,
) {
  return db.transaction(() => {
    const row = db.db
      .prepare("SELECT * FROM crime_cases WHERE id=? AND world_id=? AND status='OPEN'")
      .get(caseId, worldId) as any;
    if (!row) throw new Error('Không tìm thấy hồ sơ điều tra đang mở.');
    const facts = jsonParse<CaseFacts>(row.case_facts_json, null as any);

    if (sentence === 'DISMISS_CASE') {
      db.db
        .prepare("UPDATE residents SET trust=MAX(0, trust-3), updated_at_utc_ms=? WHERE world_id=? AND status IN ('ACTIVE','INJURED')")
        .run(nowUtcMs, worldId);
      const verdict = {
        accused_resident_id: null,
        sentence,
        was_correct: false,
        culprit_at_large: true,
        summary: 'Khép hồ sơ do thiếu chứng cứ; không ai bị oan nhưng cộng đồng vẫn còn bất an.',
      };
      db.db
        .prepare("UPDATE crime_cases SET status='CLOSED_DISMISSED', resolved_at_utc_ms=?, verdict_json=? WHERE id=?")
        .run(nowUtcMs, JSON.stringify(verdict), caseId);
      adjustUnrest(db, worldId, 5, `Khép hồ sơ "${row.title}" chưa tìm ra hung thủ.`, nowUtcMs);
      recordPerceptionDecision(db, worldId, 'CASE_DISMISSED', { subjectName: row.title }, nowUtcMs);
      new EventLedger(db).append({
        worldId,
        eventType: 'CRIME_CASE_DISMISSED',
        actorType: 'COMMANDER',
        occurredAtUtcMs: nowUtcMs,
        seed: caseId,
        summaryShort: `Khép hồ sơ "${row.title}" do chưa đủ chứng cứ`.slice(0, 140),
        facts: { caseId, sentence },
        outcome: verdict,
        consequences: { trustDeltaAll: -3 },
        leadershipTags: ['CAUTIOUS'],
      });
      return { caseId, status: 'CLOSED_DISMISSED', verdict, leadershipTags: ['CAUTIOUS'] };
    }

    if (!accusedResidentId) throw new Error('Cần chọn nghi phạm để tuyên án.');
    const accused = db.db
      .prepare('SELECT * FROM residents WHERE id=? AND world_id=?')
      .get(accusedResidentId, worldId) as any;
    if (!accused) throw new Error('Không tìm thấy cư dân bị buộc tội.');

    const wasCorrect = accusedResidentId === facts.culprit_id;
    let status: 'CLOSED_CORRECT' | 'CLOSED_WRONGFUL' = wasCorrect ? 'CLOSED_CORRECT' : 'CLOSED_WRONGFUL';
    let tags: LeadershipTag[] =
      sentence === 'EXILE' || sentence === 'EXECUTE'
        ? ['RUTHLESS']
        : sentence === 'DETAIN'
          ? ['PRAGMATIC']
          : sentence === 'WARNING'
            ? ['HUMANE']
            : ['PRAGMATIC'];

    // Apply sentence to accused resident
    let detainedUntilDay: number | null = null;
    if (sentence === 'DETAIN') {
      const { survivalDay } = getSurvivalDay(db, worldId, nowUtcMs);
      const detainDays = facts.crime_type === 'MURDER' ? DETENTION_DAYS_MURDER : DETENTION_DAYS_STANDARD;
      detainedUntilDay = survivalDay + detainDays;
      db.db
        .prepare("UPDATE residents SET status='DETAINED', job_role='RESTING', detained_until_day=?, updated_at_utc_ms=? WHERE id=?")
        .run(detainedUntilDay, nowUtcMs, accusedResidentId);
    } else if (sentence === 'EXILE') {
      transitionResidentStatus(db, worldId, accusedResidentId, 'EXILED', `Trục xuất theo phán quyết vụ án ${row.title}`, nowUtcMs);
    } else if (sentence === 'EXECUTE') {
      transitionResidentStatus(db, worldId, accusedResidentId, 'DEAD', `Thi hành án tử / đuổi vào tử địa theo phán quyết vụ án ${row.title}`, nowUtcMs);
    }

    const consequences: Record<string, unknown> = {};
    let summary: string;

    if (wasCorrect) {
      const communityTrustGain = sentence === 'EXILE' ? 4 : 7;
      db.db
        .prepare(
          "UPDATE residents SET trust=MIN(100, trust+?), loyalty=MIN(100, loyalty+4), updated_at_utc_ms=? WHERE world_id=? AND id<>? AND status IN ('ACTIVE','INJURED')",
        )
        .run(communityTrustGain, nowUtcMs, worldId, accusedResidentId);
      if (sentence === 'RESTITUTION') {
        const beforeRes = getResourceSnapshot(db, worldId);
        const foodMax = Number((db.db.prepare('SELECT food_max FROM base_resources WHERE world_id=?').get(worldId) as any)?.food_max ?? 100);
        const gainFood = Math.min(3, Math.max(0, foodMax - beforeRes.food));
        if (gainFood > 0) {
          db.db.prepare('UPDATE base_resources SET food=food+? WHERE world_id=?').run(gainFood, worldId);
          recordSupplyLedger(db, {
            worldId,
            simTimestamp: nowUtcMs,
            sourceType: 'STATION',
            sourceId: caseId,
            sourceTitle: `Thu hồi bồi thường · ${row.title}`,
            gained: [makeResourceDelta('food', gainFood, beforeRes.food, beforeRes.food + gainFood)],
          });
        }
      }
      if (facts.crime_type === 'ESPIONAGE') {
        reduceThreatPressure(db, worldId, 'roaming_raiders', 12, nowUtcMs);
        consequences.raiderPressureDelta = -12;
      }
      consequences.communityTrustGain = communityTrustGain;
      summary = `Xét xử chính xác ${accused.name} (${SENTENCE_LABEL_VI[sentence] || sentence}). Sự thật được làm sáng tỏ, niềm tin cộng đồng Trạm 09 tăng lên.`;
      adjustUnrest(db, worldId, -8, `Phá án công minh vụ ${row.title}.`, nowUtcMs);
      recordPerceptionDecision(db, worldId, 'CASE_VERDICT_CORRECT', { subjectName: accused.name, sentence }, nowUtcMs);
    } else {
      // Wrongful conviction: heavy trust drop, allies outraged, real culprit still at large!
      tags = ['RUTHLESS'];
      db.db
        .prepare('UPDATE residents SET trust=MAX(0, trust-25), loyalty=MAX(0, loyalty-25), updated_at_utc_ms=? WHERE id=?')
        .run(nowUtcMs, accusedResidentId);
      db.db
        .prepare(
          "UPDATE residents SET trust=MAX(0, trust-9), loyalty=MAX(0, loyalty-6), updated_at_utc_ms=? WHERE world_id=? AND id<>? AND status IN ('ACTIVE','INJURED')",
        )
        .run(nowUtcMs, worldId, accusedResidentId);

      // Allies of the wrongly accused lose even more trust
      const allies = db.db
        .prepare(
          "SELECT resident_a_id, resident_b_id FROM resident_relationships WHERE world_id=? AND (resident_a_id=? OR resident_b_id=?) AND relation_label IN ('ALLY','MENTOR')",
        )
        .all(worldId, accusedResidentId, accusedResidentId) as Array<{ resident_a_id: string; resident_b_id: string }>;
      for (const rel of allies) {
        const allyId = rel.resident_a_id === accusedResidentId ? rel.resident_b_id : rel.resident_a_id;
        db.db
          .prepare('UPDATE residents SET trust=MAX(0, trust-10), updated_at_utc_ms=? WHERE id=?')
          .run(nowUtcMs, allyId);
      }

      // Real culprit remains free and keeps causing damage (clamped at Realchill Floor 10)
      if (facts.crime_type === 'ESPIONAGE') {
        addThreatPressure(db, worldId, 'roaming_raiders', 12, nowUtcMs);
        consequences.raiderPressureDelta = 12;
      } else {
        const beforeRes = getResourceSnapshot(db, worldId);
        const lostFood = Math.min(3, Math.max(0, beforeRes.food));
        if (lostFood > 0) {
          db.db.prepare('UPDATE base_resources SET food=food-? WHERE world_id=?').run(lostFood, worldId);
          recordSupplyLedger(db, {
            worldId,
            simTimestamp: nowUtcMs,
            sourceType: 'STATION',
            sourceId: caseId,
            sourceTitle: `Thất thoát tiếp diễn (kết án oan) · ${row.title}`,
            spent: [makeResourceDelta('food', -lostFood, beforeRes.food, beforeRes.food - lostFood)],
          });
          consequences.continuedSupplyLoss = lostFood;
        }
      }
      consequences.wrongfulConviction = true;
      consequences.culpritAtLarge = true;
      summary = `Kết án oan ${accused.name} (${SENTENCE_LABEL_VI[sentence] || sentence})! Uy tín Chỉ huy giảm mạnh và hung thủ thật vẫn đang tự do hoạt động ngầm trong Trạm.`;
      addCharacterMemory(db, worldId, 'RESIDENT', accusedResidentId, {
        text: `Bị Trạm trưởng kết án oan (${SENTENCE_LABEL_VI[sentence] || sentence}) trong vụ "${row.title}".`,
        core: true,
        tag: 'wrongful_conviction',
        nowUtcMs,
      });
      adjustUnrest(db, worldId, 16, `Kết án oan ${accused.name} gây phẫn nộ trong cộng đồng Trạm 09.`, nowUtcMs);
      recordPerceptionDecision(db, worldId, 'CASE_VERDICT_WRONGFUL', { subjectName: accused.name, sentence }, nowUtcMs);
    }

    const verdict = {
      accused_resident_id: accusedResidentId,
      accused_name: accused.name,
      sentence,
      ...(detainedUntilDay !== null ? { detained_until_day: detainedUntilDay } : {}),
      was_correct: wasCorrect,
      culprit_at_large: !wasCorrect,
      real_culprit_name: wasCorrect ? facts.culprit_name : null,
      summary,
      consequences,
    };

    db.db
      .prepare('UPDATE crime_cases SET status=?, resolved_at_utc_ms=?, verdict_json=? WHERE id=?')
      .run(status, nowUtcMs, JSON.stringify(verdict), caseId);

    new EventLedger(db).append({
      worldId,
      eventType: wasCorrect ? 'CRIME_VERDICT_CORRECT' : 'CRIME_VERDICT_WRONGFUL',
      actorType: 'COMMANDER',
      occurredAtUtcMs: nowUtcMs,
      seed: caseId,
      summaryShort: `${wasCorrect ? 'Phá án đúng' : 'Kết án oan'}: ${accused.name} (${SENTENCE_LABEL_VI[sentence] || sentence})`.slice(0, 140),
      facts: { caseId, accusedResidentId, sentence, wasCorrect },
      outcome: verdict,
      consequences,
      leadershipTags: tags,
    });

    return { caseId, status, verdict, leadershipTags: tags };
  });
}

export function expireOverdueCrimeCases(db: GameDatabase, worldId: string, nowUtcMs: number): number {
  return db.transaction(() => {
    const overdue = db.db
      .prepare("SELECT * FROM crime_cases WHERE world_id=? AND status='OPEN' AND COALESCE(deadline_utc_ms, created_at_utc_ms + ?) <= ?")
      .all(worldId, CASE_DEADLINE_MS, nowUtcMs) as any[];
    let closedCount = 0;
    for (const row of overdue) {
      const facts = jsonParse<CaseFacts>(row.case_facts_json, null as any);
      db.db
        .prepare("UPDATE residents SET trust=MAX(15, trust-5), updated_at_utc_ms=? WHERE world_id=? AND status IN ('ACTIVE','INJURED')")
        .run(nowUtcMs, worldId);
      const consequences: Record<string, unknown> = { trustDeltaAll: -5, expiredColdCase: true, culpritAtLarge: true };
      if (facts?.crime_type === 'ESPIONAGE') {
        addThreatPressure(db, worldId, 'roaming_raiders', 8, nowUtcMs);
        consequences.raiderPressureDelta = 8;
      } else if (facts?.crime_type === 'THEFT') {
        const beforeRes = getResourceSnapshot(db, worldId);
        const lostFood = Math.min(2, Math.max(0, beforeRes.food));
        if (lostFood > 0) {
          db.db.prepare('UPDATE base_resources SET food=food-? WHERE world_id=?').run(lostFood, worldId);
          recordSupplyLedger(db, {
            worldId,
            simTimestamp: nowUtcMs,
            sourceType: 'STATION',
            sourceId: row.id,
            sourceTitle: `Án treo quá hạn 72h · ${row.title}`,
            spent: [makeResourceDelta('food', -lostFood, beforeRes.food, beforeRes.food - lostFood)],
          });
          consequences.unsolvedSupplyLoss = lostFood;
        }
      }
      adjustUnrest(db, worldId, 8, `Vụ án "${row.title}" bị bỏ mặc quá 72 giờ.`, nowUtcMs);
      const verdict = {
        accused_resident_id: null,
        sentence: 'EXPIRED_COLD_CASE',
        was_correct: false,
        expired_cold_case: true,
        culprit_at_large: true,
        summary: 'Quá thời hạn 72 giờ điều tra — dấu vết đã nguội, vụ việc chuyển thành án treo. Niềm tin cư dân giảm nhẹ và hung thủ vẫn chưa lộ diện.',
        consequences,
      };
      db.db
        .prepare("UPDATE crime_cases SET status='CLOSED_DISMISSED', resolved_at_utc_ms=?, verdict_json=? WHERE id=?")
        .run(nowUtcMs, JSON.stringify(verdict), row.id);
      new EventLedger(db).append({
        worldId,
        eventType: 'CRIME_CASE_COLD',
        actorType: 'SYSTEM',
        occurredAtUtcMs: nowUtcMs,
        seed: row.id,
        summaryShort: `Án treo quá hạn 72h: ${row.title}`.slice(0, 140),
        facts: { caseId: row.id, crimeType: row.crime_type },
        outcome: verdict,
        consequences,
        leadershipTags: ['DELEGATED'],
      });
      closedCount++;
    }
    return closedCount;
  });
}

export function projectCrimeCaseForClient(row: any) {
  if (!row) return null;
  const facts = jsonParse<CaseFacts>(row.case_facts_json, null as any);
  const revealedIds = new Set(jsonParse<string[]>(row.revealed_evidence_ids_json, []));
  const interviews = jsonParse<WitnessStatement[]>(row.interviewed_witnesses_json, []);
  const verdict = jsonParse<any>(row.verdict_json, null);

  const isClosed = row.status !== 'OPEN';
  const normalizedVerdict = verdict
    ? {
        ...verdict,
        sentence_label: SENTENCE_LABEL_VI[String(verdict.sentence || '')] || verdict.sentence,
        summary: localizeVerdictText(verdict.summary),
      }
    : null;

  return {
    id: row.id,
    crime_type: row.crime_type,
    crime_label: CRIME_META[row.crime_type as CrimeType]?.label ?? row.crime_type,
    scene_art_id: facts?.scene_art_id ?? (row.crime_type === 'MURDER' ? 'murder_scene' : 'sabotage_theft'),
    scene_label: facts?.scene_label ?? null,
    title: row.title,
    summary: row.summary,
    status: row.status,
    created_at_utc_ms: row.created_at_utc_ms,
    deadline_utc_ms: Number(row.deadline_utc_ms || Number(row.created_at_utc_ms) + CASE_DEADLINE_MS),
    resolved_at_utc_ms: row.resolved_at_utc_ms,
    victim_id: facts?.victim_id ?? null,
    victim_name: facts?.victim_name ?? '',
    timeline: facts?.timeline ?? [],
    // Suspects/witnesses list WITHOUT revealing culprit_id or is_deceptive while OPEN!
    suspects: (facts?.witness_knowledge ?? []).map((w) => ({
      resident_id: w.resident_id,
      resident_name: w.resident_name,
      role: w.role,
      questioned: interviews.some((i) => i.resident_id === w.resident_id),
    })),
    evidence: (facts?.evidence ?? []).map((e) => ({
      id: e.id,
      title: e.title,
      location: e.location,
      inspected: isClosed || revealedIds.has(e.id),
      detail: isClosed || revealedIds.has(e.id) ? e.detail : null,
    })),
    interviews,
    verdict: normalizedVerdict,
    archive_truth: isClosed && facts
      ? {
          culprit_id: facts.culprit_id,
          culprit_name: facts.culprit_name,
          motive: facts.motive,
          method: facts.method,
          opportunity: facts.opportunity,
          contradictions: facts.contradictions ?? [],
        }
      : null,
  };
}

export function updateWitnessStatementText(
  db: GameDatabase,
  worldId: string,
  caseId: string,
  residentId: string,
  statementText: string,
) {
  return db.transaction(() => {
    const row = db.db
      .prepare("SELECT interviewed_witnesses_json FROM crime_cases WHERE id=? AND world_id=?")
      .get(caseId, worldId) as any;
    if (!row) return null;
    const interviews = jsonParse<WitnessStatement[]>(row.interviewed_witnesses_json, []);
    const target = interviews.find((s) => s.resident_id === residentId);
    if (!target) return null;
    target.statement_text = statementText;
    db.db.prepare('UPDATE crime_cases SET interviewed_witnesses_json=? WHERE id=?').run(JSON.stringify(interviews), caseId);
    return target;
  });
}

export function listOpenCrimeCases(db: GameDatabase, worldId: string) {
  return (
    db.db
      .prepare("SELECT * FROM crime_cases WHERE world_id=? AND status='OPEN' ORDER BY created_at_utc_ms DESC")
      .all(worldId) as any[]
  ).map(projectCrimeCaseForClient);
}

export function listClosedCrimeCases(db: GameDatabase, worldId: string, limit = 8) {
  return (
    db.db
      .prepare("SELECT * FROM crime_cases WHERE world_id=? AND status<>'OPEN' ORDER BY resolved_at_utc_ms DESC LIMIT ?")
      .all(worldId, limit) as any[]
  ).map(projectCrimeCaseForClient);
}
