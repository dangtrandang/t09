import type { GameDatabase } from '../db/connection.js';
import type { LeadershipTag } from '../config/schemas.js';

export type PerceptionGroupId = 'RESIDENTS' | 'SCAVENGERS' | 'EXTERNAL';

export interface CommanderPerceptionView {
  group_id: PerceptionGroupId;
  group_name: string;
  group_subtitle: string;
  trust: number;
  fear: number;
  fairness: number;
  pragmatism: number;
  archetype_label: string;
  stance_summary: string;
  memories: string[];
  rumors: string[];
  updated_at_utc_ms: number;
}

export interface CommanderIdentity {
  commander_name: string;
  commander_portrait_key: string;
  dynasty_number: number;
  started_at_utc_ms: number;
  survival_day: number;
  station_status: 'ACTIVE' | 'FALLEN';
  unrest: number;
}

const DAY_MS = 86_400_000;

const GROUP_META: Record<PerceptionGroupId, { name: string; subtitle: string }> = {
  RESIDENTS: {
    name: 'Dân cư Trạm 09',
    subtitle: 'Những người sống và lao động bên trong boong-ke',
  },
  SCAVENGERS: {
    name: 'Đội Scavenger',
    subtitle: 'Lực lượng thực địa liều mạng ngoài vùng đổ nát',
  },
  EXTERNAL: {
    name: 'Các Phe Bên Ngoài',
    subtitle: 'Quạ Đỏ, thương lái, các trạm lân cận & người tị nạn',
  },
};

export const ALLOWED_COMMANDER_PORTRAITS = [
  'diverse_01',
  'diverse_02',
  'diverse_03',
  'diverse_04',
  'diverse_05',
  'diverse_06',
  'diverse_07',
  'diverse_08',
  'diverse_09',
  'diverse_10',
  'scav-cautious',
  'scav-pragmatic',
  'mechanic',
  'night_guard',
  'electrician',
  'field_medic',
  'courier',
] as const;

const COMMANDER_SURNAMES = ['Trần', 'Nguyễn', 'Lê', 'Phạm', 'Hoàng', 'Vũ', 'Đặng', 'Bùi', 'Đỗ', 'Phan', 'Ngô', 'Trương', 'Hồ', 'Lý'];
const COMMANDER_MIDDLES = ['Hải', 'Minh', 'Quốc', 'Thùy', 'Gia', 'Hoàng', 'Lan', 'Nhật', 'Khánh', 'Đức', 'Quang', 'Thảo', 'Thành', 'Thanh'];
const COMMANDER_GIVENS = ['Đăng', 'Khuê', 'Bảo', 'Dương', 'Huy', 'Nam', 'Anh', 'Minh', 'Linh', 'Khải', 'Vy', 'Đạt', 'Châu', 'Kiên', 'Phương', 'Tuấn'];

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function generateRandomCommanderName(seed: string): string {
  const h1 = hashStr(`${seed}:s`);
  const h2 = hashStr(`${seed}:m`);
  const h3 = hashStr(`${seed}:g`);
  const sur = COMMANDER_SURNAMES[h1 % COMMANDER_SURNAMES.length];
  const mid = COMMANDER_MIDDLES[h2 % COMMANDER_MIDDLES.length];
  let giv = COMMANDER_GIVENS[h3 % COMMANDER_GIVENS.length];
  if (giv === mid) giv = COMMANDER_GIVENS[(h3 + 1) % COMMANDER_GIVENS.length];
  return `${sur} ${mid} ${giv}`;
}

export function pickDefaultCommanderPortrait(seed: string): string {
  const h = hashStr(`${seed}:portrait`);
  return ALLOWED_COMMANDER_PORTRAITS[h % ALLOWED_COMMANDER_PORTRAITS.length];
}

function isPlaceholderCommanderName(name: string): boolean {
  const clean = name.trim();
  if (!clean) return true;
  return /^(Chỉ huy Trạm 09|Trạm trưởng Trạm 09|Trạm trưởng Kế nhiệm #\d+)$/i.test(clean);
}

function clamp(n: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, Math.round(n)));
}

function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function computePerceptionArchetype(
  groupId: PerceptionGroupId,
  stats: { trust: number; fear: number; fairness: number; pragmatism: number },
): { label: string; summary: string } {
  const { trust, fear, fairness, pragmatism } = stats;

  if (groupId === 'RESIDENTS') {
    if (fear >= 65 && trust <= 40) {
      return {
        label: 'Độc Tài Hầm Ngầm',
        summary: 'Cư dân tuân lệnh vì sợ hãi hơn là tin tưởng; chỉ cần thêm một tia lửa là bùng phát phản kháng.',
      };
    }
    if (trust >= 70 && fairness >= 65) {
      return {
        label: 'Người Bảo Hộ Công Minh',
        summary: 'Cộng đồng tin rằng Trạm trưởng đặt sinh mạng và sự công bằng lên trên mọi toan tính ngắn hạn.',
      };
    }
    if (pragmatism >= 65 && trust >= 48) {
      return {
        label: 'Người Giữ Kho Thực Dụng',
        summary: 'Dân cư thấy bạn lạnh lùng khi chia khẩu phần, nhưng thừa nhận bạn biết cách giữ Trạm sống sót.',
      };
    }
    if (trust <= 38) {
      return {
        label: 'Kẻ Bỏ Mặc Boong-ke',
        summary: 'Lòng tin trong hầm đã rạn nứt nặng; nhiều người nghi ngờ năng lực cầm lái của Trạm trưởng.',
      };
    }
    return {
      label: 'Người Giữ Nhịp Boong-ke',
      summary: 'Cư dân đang quan sát từng quyết định của bạn qua các đợt thiếu hụt và biến cố.',
    };
  }

  if (groupId === 'SCAVENGERS') {
    if (fear >= 60 && fairness <= 42) {
      return {
        label: 'Chỉ Huy Đốt Lính',
        summary: 'Đội thực địa rỉ tai nhau rằng Trạm trưởng sẵn sàng thí mạng họ để đổi lấy vật tư.',
      };
    }
    if (trust >= 70 && fairness >= 62) {
      return {
        label: 'Chủ Tín Nghĩa Thực Địa',
        summary: 'Scavenger tin bạn luôn tính đường lui và trân trọng công sức của họ ngoài vùng chết.',
      };
    }
    if (pragmatism >= 65) {
      return {
        label: 'Chiến Lược Gia Lạnh Lùng',
        summary: 'Họ đánh giá bạn hành động theo lợi ích ròng — không cảm tính, nhưng đôi khi thiếu tình người.',
      };
    }
    if (trust <= 40) {
      return {
        label: 'Chỉ Huy Xa Rời Thực Địa',
        summary: 'Anh em đi loot cảm thấy mệnh lệnh từ bàn giấy thiếu thấu hiểu hiểm nguy ngoài kia.',
      };
    }
    return {
      label: 'Người Điều Phối Thực Địa',
      summary: 'Đội thám hiểm vẫn chấp hành kỷ luật và chờ xem bạn ứng xử thế nào ở các chuyến đi khó.',
    };
  }

  // EXTERNAL
  if (fear >= 65 && pragmatism >= 55) {
    return {
      label: 'Pháo Đài Khép Kín Khó Đụng',
      summary: 'Ngoài vùng đổ nát đồn rằng Trạm 09 cứng rắn và sẵn sàng đáp trả tàn khốc mọi kẻ xâm phạm.',
    };
  }
  if (trust >= 68 && fairness >= 62) {
    return {
      label: 'Ngọn Hải Đăng Cảng Cũ',
      summary: 'Người tị nạn và thương lái truyền tai nhau Trạm 09 là nơi sòng phẳng và còn giữ nhân tính.',
    };
  }
  if (fairness <= 38 && trust <= 45) {
    return {
      label: 'Kẻ Lạnh Lùng Đóng Cửa Hầm',
      summary: 'Các nhóm ngoài trạm lan truyền tin đồn Trạm 09 chỉ biết đóng sập cửa sắt mặc kệ người ngoài.',
    };
  }
  if (pragmatism >= 64) {
    return {
      label: 'Con Buôn Hầm Ngầm',
      summary: 'Thương lái và Quạ Đỏ xem Trạm trưởng là đối tác thực dụng, chỉ nói chuyện bằng lợi ích.',
    };
  }
  return {
    label: 'Tín Hiệu Bí Ẩn 7.09 MHz',
    summary: 'Các phe ngoài vẫn đang dò xét tính cách thật của người đứng đầu Trạm 09.',
  };
}

export function ensureCommanderPerceptions(db: GameDatabase, worldId: string, nowUtcMs: number): void {
  const groups: PerceptionGroupId[] = ['RESIDENTS', 'SCAVENGERS', 'EXTERNAL'];
  const existing = db.db
    .prepare('SELECT group_id FROM commander_perceptions WHERE world_id=?')
    .all(worldId) as Array<{ group_id: string }>;
  const have = new Set(existing.map((r) => r.group_id));
  if (have.size >= 3) return;

  const defaults: Record<PerceptionGroupId, { trust: number; fear: number; fairness: number; pragmatism: number }> = {
    RESIDENTS: { trust: 58, fear: 14, fairness: 56, pragmatism: 50 },
    SCAVENGERS: { trust: 60, fear: 12, fairness: 58, pragmatism: 52 },
    EXTERNAL: { trust: 48, fear: 18, fairness: 50, pragmatism: 50 },
  };

  for (const g of groups) {
    if (have.has(g)) continue;
    const d = defaults[g];
    const arch = computePerceptionArchetype(g, d);
    db.db
      .prepare(
        `INSERT OR IGNORE INTO commander_perceptions(
          world_id, group_id, trust, fear, fairness, pragmatism,
          archetype_label, memories_json, rumors_json, updated_at_utc_ms
        ) VALUES(?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(worldId, g, d.trust, d.fear, d.fairness, d.pragmatism, arch.label, '[]', '[]', nowUtcMs);
  }
}

interface GroupDelta {
  trust?: number;
  fear?: number;
  fairness?: number;
  pragmatism?: number;
  memory?: string;
  rumor?: string;
}

function applyPerceptionDeltas(
  db: GameDatabase,
  worldId: string,
  deltas: Partial<Record<PerceptionGroupId, GroupDelta>>,
  nowUtcMs: number,
): void {
  ensureCommanderPerceptions(db, worldId, nowUtcMs);
  for (const [groupId, d] of Object.entries(deltas) as Array<[PerceptionGroupId, GroupDelta | undefined]>) {
    if (!d) continue;
    const row = db.db
      .prepare('SELECT * FROM commander_perceptions WHERE world_id=? AND group_id=?')
      .get(worldId, groupId) as any;
    if (!row) continue;

    const next = {
      trust: clamp(Number(row.trust) + Number(d.trust ?? 0)),
      fear: clamp(Number(row.fear) + Number(d.fear ?? 0)),
      fairness: clamp(Number(row.fairness) + Number(d.fairness ?? 0)),
      pragmatism: clamp(Number(row.pragmatism) + Number(d.pragmatism ?? 0)),
    };
    const memories = safeJson<string[]>(row.memories_json, []);
    if (d.memory) memories.push(d.memory);
    const rumors = safeJson<string[]>(row.rumors_json, []);
    if (d.rumor) rumors.push(d.rumor);
    const arch = computePerceptionArchetype(groupId, next);

    db.db
      .prepare(
        `UPDATE commander_perceptions
         SET trust=?, fear=?, fairness=?, pragmatism=?, archetype_label=?, memories_json=?, rumors_json=?, updated_at_utc_ms=?
         WHERE world_id=? AND group_id=?`,
      )
      .run(
        next.trust,
        next.fear,
        next.fairness,
        next.pragmatism,
        arch.label,
        JSON.stringify(memories.slice(-5)),
        JSON.stringify(rumors.slice(-3)),
        nowUtcMs,
        worldId,
        groupId,
      );
  }
}

export type PerceptionDecisionKey =
  | 'WANDERER_ACCEPT'
  | 'WANDERER_AID_DECLINE'
  | 'WANDERER_REJECT'
  | 'CONFLICT_RESOLVED'
  | 'CASE_VERDICT_CORRECT'
  | 'CASE_VERDICT_WRONGFUL'
  | 'CASE_DISMISSED'
  | 'CRISIS_RESOLVED'
  | 'AUTONOMY_FEEDBACK'
  | 'EXPEDITION_ORDER'
  | 'SCAVENGER_DISCHARGED'
  | 'ULTIMATUM_CONCEDE'
  | 'ULTIMATUM_MEDIATE'
  | 'ULTIMATUM_CRACKDOWN_SUCCESS'
  | 'ULTIMATUM_CRACKDOWN_FAILED'
  | 'STARVATION_DAY'
  | 'RESIDENT_PARDONED'
  | 'SCAVENGER_DEATH';

export function recordPerceptionDecision(
  db: GameDatabase,
  worldId: string,
  key: PerceptionDecisionKey,
  ctx: {
    subjectName?: string;
    detail?: string;
    leadershipTags?: LeadershipTag[];
    action?: string;
    outcomeTier?: string;
    sentence?: string;
  },
  nowUtcMs: number,
): void {
  const name = ctx.subjectName || 'người liên quan';
  const tags = ctx.leadershipTags ?? [];
  const isRuthless = tags.includes('RUTHLESS');
  const isHumane = tags.includes('HUMANE');
  const isAggressive = tags.includes('AGGRESSIVE');

  switch (key) {
    case 'WANDERER_ACCEPT':
      applyPerceptionDeltas(
        db,
        worldId,
        {
          RESIDENTS: {
            trust: 3,
            fairness: 4,
            pragmatism: -2,
            memory: `Mở cửa đón ${name} vào hầm; cộng đồng thêm nhân lực nhưng cũng lo chia sẻ khẩu phần.`,
          },
          SCAVENGERS: {
            trust: 2,
            pragmatism: -2,
            memory: `Trạm trưởng nhận thêm ${name}, nghĩa là đội thực địa phải kiếm thêm lương nước.`,
          },
          EXTERNAL: {
            trust: 6,
            fairness: 5,
            fear: -2,
            memory: `Tin đồn lan ra ngoài: Trạm 09 đã mở cửa cứu giúp ${name}.`,
            rumor: `Người tị nạn truyền tai nhau Trạm 09 là mái hầm nhân đạo.`,
          },
        },
        nowUtcMs,
      );
      return;

    case 'WANDERER_AID_DECLINE':
      applyPerceptionDeltas(
        db,
        worldId,
        {
          RESIDENTS: {
            trust: 3,
            fairness: 2,
            pragmatism: 4,
            memory: `Tiếp tế lương khô cho ${name} rồi giữ kín cửa hầm — vừa có tình vừa giữ kho.`,
          },
          SCAVENGERS: {
            trust: 2,
            pragmatism: 3,
            memory: `Xử lý gọn gàng vụ ${name}, không để quá tải dân số hầm.`,
          },
          EXTERNAL: {
            trust: 2,
            fairness: 2,
            pragmatism: 4,
            memory: `Trạm 09 chia nước cho ${name} nhưng không cho vào boong-ke.`,
          },
        },
        nowUtcMs,
      );
      return;

    case 'WANDERER_REJECT':
      applyPerceptionDeltas(
        db,
        worldId,
        {
          RESIDENTS: {
            trust: 2,
            fairness: -2,
            pragmatism: 6,
            memory: `Từ chối ${name} ngoài cửa hầm — nhiều dân cư đồng tình vì ưu tiên giữ lương thực cho Trạm.`,
          },
          SCAVENGERS: {
            pragmatism: 5,
            memory: `Đánh giá lệnh từ chối ${name} là quyết định thực dụng, không rước thêm gánh nặng.`,
          },
          EXTERNAL: {
            trust: -6,
            fairness: -6,
            fear: 4,
            memory: `Đóng sập cửa hầm trước mặt ${name} không một giọt nước.`,
            rumor: `Ngoài Cảng Cũ đồn Trạm trưởng là kẻ lạnh lùng, sẵn sàng để người tị nạn chết ngoài cửa sắt.`,
          },
        },
        nowUtcMs,
      );
      return;

    case 'CONFLICT_RESOLVED':
      applyPerceptionDeltas(
        db,
        worldId,
        {
          RESIDENTS: {
            trust: isRuthless ? -6 : isHumane ? 5 : 2,
            fear: isRuthless ? 8 : isHumane ? -3 : 1,
            fairness: isRuthless ? -5 : isHumane ? 5 : 2,
            pragmatism: isHumane ? -1 : 4,
            memory: `Xử lý xung đột "${name}" theo hướng ${isRuthless ? 'rắn tay' : isHumane ? 'ôn hòa' : 'thực dụng'}.`,
            rumor: isRuthless ? 'Một số cư dân bàn tán Trạm trưởng dùng kỷ luật sắt để bịt miệng bất đồng.' : undefined,
          },
          SCAVENGERS: {
            trust: isRuthless ? -2 : 2,
            fear: isRuthless ? 4 : 0,
            pragmatism: 3,
          },
          EXTERNAL: {
            fear: isRuthless || isAggressive ? 4 : 0,
            trust: isHumane ? 2 : 0,
          },
        },
        nowUtcMs,
      );
      return;

    case 'CASE_VERDICT_CORRECT':
      applyPerceptionDeltas(
        db,
        worldId,
        {
          RESIDENTS: {
            trust: 6,
            fairness: 8,
            fear: ctx.sentence === 'EXILE' ? 4 : -2,
            memory: `Phá án chính xác vụ ${name} (${ctx.sentence || 'Tuyên án'}), củng cố công lý trong hầm.`,
          },
          SCAVENGERS: {
            trust: 3,
            fairness: 4,
            memory: `An tâm đi thực địa khi biết hậu phương Trạm 09 xử án công minh.`,
          },
          EXTERNAL: {
            fear: ctx.sentence === 'EXILE' ? 4 : 1,
            pragmatism: 2,
            rumor: ctx.sentence === 'EXILE' ? `Kẻ bị trục xuất ${name} mang lời cảnh báo về kỷ luật thép của Trạm 09.` : undefined,
          },
        },
        nowUtcMs,
      );
      return;

    case 'CASE_VERDICT_WRONGFUL':
      applyPerceptionDeltas(
        db,
        worldId,
        {
          RESIDENTS: {
            trust: -10,
            fairness: -12,
            fear: 8,
            memory: `Kết án oan ${name}! Cư dân phẫn nộ và mất niềm tin vào tòa án Trạm trưởng.`,
            rumor: `Trong hầm lan truyền nỗi sợ: "Hôm nay là ${name}, ngày mai ai sẽ bị đổ oan?"`,
          },
          SCAVENGERS: {
            trust: -5,
            fairness: -6,
            fear: 4,
            memory: `Nghe tin kết án oan ${name} ở nhà, tinh thần anh em đi thực địa chùng xuống.`,
          },
          EXTERNAL: {
            trust: -4,
            fear: 3,
            rumor: `Kẻ ngoài trạm chế giễu Trạm 09 tự thanh trừng người vô tội.`,
          },
        },
        nowUtcMs,
      );
      return;

    case 'CASE_DISMISSED':
      applyPerceptionDeltas(
        db,
        worldId,
        {
          RESIDENTS: {
            trust: -3,
            fairness: -2,
            pragmatism: 2,
            memory: `Khép hồ sơ "${name}" vì thiếu chứng cứ; nhiều người vẫn bất an.`,
          },
          SCAVENGERS: { pragmatism: 1 },
        },
        nowUtcMs,
      );
      return;

    case 'CRISIS_RESOLVED':
      applyPerceptionDeltas(
        db,
        worldId,
        {
          RESIDENTS: {
            trust: ctx.outcomeTier === 'DECISIVE_HOLD' ? 5 : ctx.outcomeTier === 'BREACHED_CONTAINED' ? -4 : 2,
            fear: isAggressive || isRuthless ? 4 : -2,
            memory: `Chỉ huy thủ Trạm qua đợt khủng hoảng ${name} (${ctx.outcomeTier || 'Đẩy lùi'}).`,
          },
          SCAVENGERS: {
            trust: ctx.outcomeTier === 'DECISIVE_HOLD' ? 4 : 1,
            pragmatism: 3,
          },
          EXTERNAL: {
            fear: isAggressive || ctx.outcomeTier === 'DECISIVE_HOLD' ? 6 : 2,
            trust: ctx.outcomeTier === 'PEACEFUL_DEAL' ? 5 : -1,
            memory:
              ctx.outcomeTier === 'PEACEFUL_DEAL'
                ? `Thương lượng êm đẹp với lực lượng ngoài trong đợt ${name}.`
                : `Trạm 09 đánh bật cuộc tập kích ${name}, khiến các phe ngoài dè chừng.`,
          },
        },
        nowUtcMs,
      );
      return;

    case 'AUTONOMY_FEEDBACK': {
      const dec = ctx.action || 'DISMISS';
      applyPerceptionDeltas(
        db,
        worldId,
        {
          SCAVENGERS: {
            trust: dec === 'APPROVE' ? 4 : dec === 'REPRIMAND' ? -4 : 0,
            fear: dec === 'REPRIMAND' ? 5 : -1,
            fairness: dec === 'APPROVE' ? 3 : dec === 'REPRIMAND' ? -3 : 0,
            memory:
              dec === 'APPROVE'
                ? `Trạm trưởng khen thưởng quyết định tự chủ của ${name} ngoài hiện trường.`
                : dec === 'REPRIMAND'
                  ? `Trạm trưởng khiển trách ${name} vì tự xử lý tình huống khi mất liên lạc.`
                  : `Ghi nhận báo cáo tự chủ của ${name} không khen không phạt.`,
          },
        },
        nowUtcMs,
      );
      return;
    }

    case 'EXPEDITION_ORDER': {
      const act = ctx.action || 'FIGHT';
      applyPerceptionDeltas(
        db,
        worldId,
        {
          SCAVENGERS: {
            trust: act === 'RETREAT' ? 3 : act === 'COUNTERMEASURE' ? 2 : 0,
            fear: act === 'FIGHT' ? 3 : -1,
            pragmatism: act === 'COUNTERMEASURE' || act === 'NEGOTIATE' ? 3 : 1,
            memory:
              act === 'RETREAT'
                ? `Ưu tiên bảo toàn mạng sống cho ${name} bằng lệnh rút lui.`
                : act === 'FIGHT'
                  ? `Hạ lệnh cho ${name} giao tranh trực diện ngoài hiện trường.`
                  : undefined,
          },
          EXTERNAL:
            act === 'NEGOTIATE'
              ? { trust: 4, pragmatism: 4, memory: `Chủ động thương lượng sòng phẳng với toán Phiến quân ngoài vành đai.` }
              : act === 'FIGHT'
                ? { fear: 3 }
                : undefined,
        },
        nowUtcMs,
      );
      return;
    }

    case 'SCAVENGER_DISCHARGED':
      applyPerceptionDeltas(
        db,
        worldId,
        {
          SCAVENGERS: {
            trust: -4,
            fear: 3,
            pragmatism: 5,
            memory: `Giải ngũ ${name} khỏi đội thực địa — nhiều anh em lo mình cũng sẽ bị loại khi hết giá trị.`,
          },
          EXTERNAL: {
            rumor: `Cựu Scavenger ${name} rời Trạm 09 kể về cách dùng người thực dụng của Trạm trưởng.`,
          },
        },
        nowUtcMs,
      );
      return;

    case 'SCAVENGER_DEATH':
      applyPerceptionDeltas(
        db,
        worldId,
        {
          RESIDENTS: {
            trust: -4,
            fear: 5,
            memory: `${name} đã hy sinh ngoài thực địa — không khí boong-ke nặng nề.`,
          },
          SCAVENGERS: {
            trust: -6,
            fear: 8,
            memory: `Đồng đội ${name} không trở về từ chuyến thám hiểm.`,
          },
        },
        nowUtcMs,
      );
      return;

    case 'ULTIMATUM_CONCEDE':
      applyPerceptionDeltas(
        db,
        worldId,
        {
          RESIDENTS: {
            trust: 6,
            fairness: 7,
            fear: -6,
            memory: `Chấp nhận nhượng bộ và chia khẩu phần trước Tối hậu thư, hạ nhiệt cơn phẫn nộ.`,
          },
          SCAVENGERS: {
            pragmatism: -3,
            fairness: 2,
          },
          EXTERNAL: {
            fear: -4,
            rumor: `Tin đồn lọt ra ngoài: nội bộ Trạm 09 từng ép Trạm trưởng phải nhượng bộ.`,
          },
        },
        nowUtcMs,
      );
      return;

    case 'ULTIMATUM_MEDIATE':
      applyPerceptionDeltas(
        db,
        worldId,
        {
          RESIDENTS: {
            trust: 4,
            fairness: 5,
            fear: -3,
            memory: `Đứng ra đối thoại và hòa giải cùng nhóm cư dân trung thành để tránh đổ máu.`,
          },
          SCAVENGERS: { trust: 2, fairness: 3 },
        },
        nowUtcMs,
      );
      return;

    case 'ULTIMATUM_CRACKDOWN_SUCCESS':
      applyPerceptionDeltas(
        db,
        worldId,
        {
          RESIDENTS: {
            trust: -14,
            fear: 20,
            fairness: -14,
            memory: `Điều lực lượng Bảo vệ đàn áp đẫm máu cuộc phản kháng (${ctx.detail || 'có thương vong'}).`,
            rumor: `Cư dân gọi Trạm trưởng là "Bàn tay sắt" — không ai dám lên tiếng nhưng oán hận ngầm tích tụ.`,
          },
          SCAVENGERS: {
            trust: -5,
            fear: 10,
            pragmatism: 4,
            memory: `Chứng kiến Trạm trưởng dùng vũ lực dẹp loạn ngay trong boong-ke.`,
          },
          EXTERNAL: {
            fear: 12,
            trust: -8,
            rumor: `Cảng Cũ đồn Trạm 09 đã trở thành pháo đài thiết quân luật đẫm máu.`,
          },
        },
        nowUtcMs,
      );
      return;

    case 'ULTIMATUM_CRACKDOWN_FAILED':
      applyPerceptionDeltas(
        db,
        worldId,
        {
          RESIDENTS: {
            trust: -25,
            fear: -15,
            fairness: -20,
            memory: `Lệnh đàn áp thất bại! Đội Bảo vệ quay lưng và cư dân nổi dậy lật đổ Trạm trưởng.`,
          },
          SCAVENGERS: {
            trust: -15,
            memory: `Hậu phương Trạm 09 sụp đổ sau lệnh đàn áp sai lầm của Trạm trưởng.`,
          },
          EXTERNAL: {
            trust: -10,
            fear: -15,
            rumor: `Sóng ngắn loan tin Trạm 09 vừa nổ ra đảo chính lật đổ người đứng đầu cũ.`,
          },
        },
        nowUtcMs,
      );
      return;

    case 'STARVATION_DAY':
      applyPerceptionDeltas(
        db,
        worldId,
        {
          RESIDENTS: {
            trust: -4,
            fairness: -2,
            memory: `Trạm 09 cạn kiệt ${ctx.detail || 'nước/lương thực'}; cư dân phải chịu đói khát trong hầm.`,
          },
          SCAVENGERS: {
            trust: -2,
            memory: `Kho Trạm 09 chạm đáy 0, thể lực toàn đội sụt giảm nghiêm trọng.`,
          },
        },
        nowUtcMs,
      );
      return;

    case 'RESIDENT_PARDONED':
      applyPerceptionDeltas(
        db,
        worldId,
        {
          RESIDENTS: {
            trust: 3,
            fairness: 2,
            fear: -3,
            memory: `Ân xá phóng thích sớm ${name} khỏi khoang biệt giam, giảm bớt bầu không khí nặng nề.`,
          },
        },
        nowUtcMs,
      );
      return;
  }
}

export function getCommanderPerceptions(db: GameDatabase, worldId: string, nowUtcMs = Date.now()): CommanderPerceptionView[] {
  ensureCommanderPerceptions(db, worldId, nowUtcMs);
  const rows = db.db
    .prepare('SELECT * FROM commander_perceptions WHERE world_id=?')
    .all(worldId) as any[];
  const order: PerceptionGroupId[] = ['RESIDENTS', 'SCAVENGERS', 'EXTERNAL'];
  const byId = new Map(rows.map((r) => [String(r.group_id), r]));
  return order.map((gid) => {
    const r = byId.get(gid) ?? { trust: 55, fear: 15, fairness: 55, pragmatism: 50, memories_json: '[]', rumors_json: '[]', updated_at_utc_ms: 0 };
    const stats = {
      trust: Number(r.trust ?? 55),
      fear: Number(r.fear ?? 15),
      fairness: Number(r.fairness ?? 55),
      pragmatism: Number(r.pragmatism ?? 50),
    };
    const arch = computePerceptionArchetype(gid, stats);
    return {
      group_id: gid,
      group_name: GROUP_META[gid].name,
      group_subtitle: GROUP_META[gid].subtitle,
      ...stats,
      archetype_label: arch.label,
      stance_summary: arch.summary,
      memories: safeJson<string[]>(r.memories_json, []),
      rumors: safeJson<string[]>(r.rumors_json, []),
      updated_at_utc_ms: Number(r.updated_at_utc_ms ?? 0),
    };
  });
}

export function getSurvivalDay(db: GameDatabase, worldId: string, simNowUtcMs: number): { startedAtUtcMs: number; survivalDay: number } {
  const row = db.db
    .prepare('SELECT started_at_utc_ms, clock_anchor_sim_utc_ms, last_advanced_at_utc_ms FROM worlds WHERE id=?')
    .get(worldId) as any;
  let startedAt = Number(row?.started_at_utc_ms ?? 0);
  if (startedAt <= 0) {
    startedAt = Number(row?.clock_anchor_sim_utc_ms || row?.last_advanced_at_utc_ms || simNowUtcMs);
    if (startedAt > 0) {
      db.db.prepare('UPDATE worlds SET started_at_utc_ms=? WHERE id=?').run(startedAt, worldId);
    }
  }
  const elapsedMs = Math.max(0, simNowUtcMs - startedAt);
  const survivalDay = Math.floor(elapsedMs / DAY_MS) + 1;
  return { startedAtUtcMs: startedAt, survivalDay };
}

export function getCommanderIdentity(db: GameDatabase, worldId: string, simNowUtcMs: number): CommanderIdentity {
  const row = db.db
    .prepare('SELECT world_seed, commander_name, commander_portrait_key, dynasty_number, started_at_utc_ms, station_status, unrest FROM worlds WHERE id=?')
    .get(worldId) as any;
  const { startedAtUtcMs, survivalDay } = getSurvivalDay(db, worldId, simNowUtcMs);
  const dynastyNumber = Math.max(1, Number(row?.dynasty_number ?? 1));
  const seedKey = `${row?.world_seed || worldId}:d${dynastyNumber}`;
  let commanderName = String(row?.commander_name || '').trim();
  let portraitKey = String(row?.commander_portrait_key || '').trim();
  let dirty = false;

  if (isPlaceholderCommanderName(commanderName)) {
    commanderName = generateRandomCommanderName(seedKey);
    dirty = true;
  }
  if (!portraitKey || !(ALLOWED_COMMANDER_PORTRAITS as readonly string[]).includes(portraitKey)) {
    portraitKey = pickDefaultCommanderPortrait(seedKey);
    dirty = true;
  }
  if (dirty && row) {
    db.db
      .prepare('UPDATE worlds SET commander_name=?, commander_portrait_key=? WHERE id=?')
      .run(commanderName, portraitKey, worldId);
  }

  return {
    commander_name: commanderName,
    commander_portrait_key: portraitKey,
    dynasty_number: dynastyNumber,
    started_at_utc_ms: startedAtUtcMs,
    survival_day: survivalDay,
    station_status: row?.station_status === 'FALLEN' ? 'FALLEN' : 'ACTIVE',
    unrest: clamp(Number(row?.unrest ?? 0)),
  };
}

export function updateCommanderIdentity(
  db: GameDatabase,
  worldId: string,
  input: { commander_name?: string; commander_portrait_key?: string },
): CommanderIdentity {
  const current = db.db
    .prepare('SELECT world_seed, dynasty_number, commander_name, commander_portrait_key, last_advanced_at_utc_ms FROM worlds WHERE id=?')
    .get(worldId) as any;
  if (!current) throw new Error(`Unknown world ${worldId}`);
  const seedKey = `${current.world_seed || worldId}:d${Math.max(1, Number(current.dynasty_number ?? 1))}`;
  const fallbackName = generateRandomCommanderName(seedKey);
  const fallbackPortrait = pickDefaultCommanderPortrait(seedKey);
  const nextName =
    input.commander_name !== undefined
      ? String(input.commander_name).trim().slice(0, 48) || fallbackName
      : String(current.commander_name || fallbackName);
  const curPortrait = (ALLOWED_COMMANDER_PORTRAITS as readonly string[]).includes(String(current.commander_portrait_key || ''))
    ? String(current.commander_portrait_key)
    : fallbackPortrait;
  const nextPortrait =
    input.commander_portrait_key !== undefined &&
    (ALLOWED_COMMANDER_PORTRAITS as readonly string[]).includes(input.commander_portrait_key)
      ? input.commander_portrait_key
      : curPortrait;
  db.db
    .prepare('UPDATE worlds SET commander_name=?, commander_portrait_key=? WHERE id=?')
    .run(nextName, nextPortrait, worldId);
  return getCommanderIdentity(db, worldId, Number(current.last_advanced_at_utc_ms || Date.now()));
}
