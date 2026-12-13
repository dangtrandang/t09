import type { GameDatabase } from '../db/connection.js';
import type { LeadershipTag } from '../config/schemas.js';
import { EventLedger } from './ledger.js';
import { getStoryTapesCatalog } from './world.js';

export type StationIdentityCode =
  | 'EMERGING'
  | 'HUMANE_SANCTUARY'
  | 'MILITARY_BASTION'
  | 'PRAGMATIC_HUB'
  | 'IRON_AUTOCRACY'
  | 'FRACTURED_COMMUNE';

export type BroadcastEndingId = 'BEACON_OF_HOPE' | 'FORTRESS_DECREE' | 'TRUTH_BROADCAST';

export interface StationIdentityModifiers {
  wandererChanceDelta: number;
  dailyTrustDelta: number;
  dailyDefenseBonus: number;
  npcTradeTrustBonus: number;
  raiderDriftDelta: number;
}

export interface StationIdentityProfile {
  code: StationIdentityCode;
  name: string;
  tagline: string;
  dominant_tag: LeadershipTag | null;
  total_decisions: number;
  average_resident_trust: number;
  modifiers: StationIdentityModifiers;
  pros: string[];
  cons: string[];
}

const IDENTITY_META: Record<
  StationIdentityCode,
  {
    name: string;
    tagline: string;
    modifiers: StationIdentityModifiers;
    pros: string[];
    cons: string[];
  }
> = {
  EMERGING: {
    name: 'Trạm 09 Đang Định Hình',
    tagline: 'Các quyết định chỉ huy của bạn sẽ dần khắc họa bản sắc xã hội riêng cho boong-ke này.',
    modifiers: {
      wandererChanceDelta: 0,
      dailyTrustDelta: 0,
      dailyDefenseBonus: 0,
      npcTradeTrustBonus: 0,
      raiderDriftDelta: 0,
    },
    pros: ['Cân bằng trung tính, chưa mang định kiến phe phái'],
    cons: ['Chưa mở khóa lợi thế cộng hưởng từ bản sắc cộng đồng'],
  },
  HUMANE_SANCTUARY: {
    name: 'Cộng Đồng Nhân Đạo',
    tagline: 'Trạm 09 được biết đến như mái hầm trú ẩn công bằng, đặt mạng sống và tình người lên trước.',
    modifiers: {
      wandererChanceDelta: 15,
      dailyTrustDelta: 1,
      dailyDefenseBonus: 0,
      npcTradeTrustBonus: 1,
      raiderDriftDelta: 1,
    },
    pros: ['+15% cơ hội người xin trú tìm tới', '+1 Niềm tin cư dân/ngày', '+1 Thiện cảm khi giao dịch NPC'],
    cons: ['Cửa hầm cởi mở khiến Phiến quân dễ để ý (+1 drift áp lực)'],
  },
  MILITARY_BASTION: {
    name: 'Pháo Đài Kỷ Luật',
    tagline: 'Boong-ke vận hành theo thiết quân luật chặt chẽ, ưu tiên hỏa lực và phòng tuyến kiên cố.',
    modifiers: {
      wandererChanceDelta: -10,
      dailyTrustDelta: 0,
      dailyDefenseBonus: 2,
      npcTradeTrustBonus: 0,
      raiderDriftDelta: -2,
    },
    pros: ['+2 Phòng thủ căn cứ/ngày miễn phí', 'Giảm -2 áp lực Phiến quân nhờ răn đe'],
    cons: ['-10% tỉ lệ người xin trú ôn hòa dám gõ cửa hầm'],
  },
  PRAGMATIC_HUB: {
    name: 'Trung Tâm Thương Mại Thực Dụng',
    tagline: 'Mọi nguồn lực và thương vụ đều được cân đo khôn ngoan, giữ Trạm 09 sống khỏe qua bão giông.',
    modifiers: {
      wandererChanceDelta: 5,
      dailyTrustDelta: 0,
      dailyDefenseBonus: 0,
      npcTradeTrustBonus: 2,
      raiderDriftDelta: -1,
    },
    pros: ['+2 Tin cậy cộng thêm mỗi lần giao dịch NPC', 'Giảm -1 áp lực Phiến quân qua kênh giao thương'],
    cons: ['Không tăng mạnh Phòng thủ hoặc Niềm tin nội bộ tự nhiên'],
  },
  IRON_AUTOCRACY: {
    name: 'Chế Độ Độc Tài Kiểm Soát',
    tagline: 'Trạm 09 duy trì trật tự bằng kỷ luật sắt và nỗi sợ; không kẻ ngoài nào dám coi thường nhưng nội bộ âm ỉ bất mãn.',
    modifiers: {
      wandererChanceDelta: -20,
      dailyTrustDelta: -2,
      dailyDefenseBonus: 1,
      npcTradeTrustBonus: -1,
      raiderDriftDelta: -2,
    },
    pros: ['+1 Phòng thủ/ngày & -2 áp lực Phiến quân nhờ bàn tay sắt'],
    cons: ['-2 Niềm tin cư dân/ngày, -20% người xin trú, dễ nổ ra xung đột Quyền lực'],
  },
  FRACTURED_COMMUNE: {
    name: 'Xã Hội Chia Rẽ',
    tagline: 'Niềm tin cộng đồng đang rạn nứt sau các quyết định gây tranh cãi hoặc thiếu nhất quán.',
    modifiers: {
      wandererChanceDelta: -15,
      dailyTrustDelta: -1,
      dailyDefenseBonus: 0,
      npcTradeTrustBonus: -1,
      raiderDriftDelta: 1,
    },
    pros: ['Cơ hội cải tổ lại niềm tin qua xét xử công minh và giải quyết xung đột'],
    cons: ['Giảm sức hút người xin trú & dễ bị bên ngoài lợi dụng'],
  },
};

function jsonParse<T>(raw: string | null | undefined, fallback: T): T {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function getWorldResetFloorSeq(db: GameDatabase, worldId: string): number {
  const row = db.db
    .prepare("SELECT MAX(seq) AS seq FROM event_ledger WHERE world_id=? AND event_type='WORLD_RESET'")
    .get(worldId) as { seq: number | null } | undefined;
  return Number(row?.seq ?? 0);
}

export function computeStationIdentity(
  db: GameDatabase,
  worldId: string,
  precomputedCounts?: Record<string, number>,
): StationIdentityProfile {
  const counts: Record<LeadershipTag, number> = {
    HUMANE: Number(precomputedCounts?.HUMANE ?? 0),
    PRAGMATIC: Number(precomputedCounts?.PRAGMATIC ?? 0),
    RUTHLESS: Number(precomputedCounts?.RUTHLESS ?? 0),
    CAUTIOUS: Number(precomputedCounts?.CAUTIOUS ?? 0),
    AGGRESSIVE: Number(precomputedCounts?.AGGRESSIVE ?? 0),
    DELEGATED: Number(precomputedCounts?.DELEGATED ?? 0),
  };

  if (!precomputedCounts) {
    const floorSeq = getWorldResetFloorSeq(db, worldId);
    const rows = db.db
      .prepare('SELECT leadership_tags_json FROM event_ledger WHERE world_id=? AND seq>?')
      .all(worldId, floorSeq) as Array<{ leadership_tags_json: string }>;
    for (const row of rows) {
      for (const tag of jsonParse<string[]>(row.leadership_tags_json, [])) {
        if (tag in counts) counts[tag as LeadershipTag]++;
      }
    }
  }

  const residentRows = db.db
    .prepare("SELECT trust FROM residents WHERE world_id=? AND status IN ('ACTIVE','INJURED')")
    .all(worldId) as Array<{ trust: number }>;
  const avgTrust =
    residentRows.length > 0
      ? Math.round(residentRows.reduce((s, r) => s + Number(r.trust ?? 60), 0) / residentRows.length)
      : 60;

  const totalDecisions = Object.values(counts).reduce((a, b) => a + b, 0);
  const ranked = (Object.entries(counts) as Array<[LeadershipTag, number]>).sort((a, b) => b[1] - a[1]);
  const topTag = ranked[0] && ranked[0][1] > 0 ? ranked[0][0] : null;

  let code: StationIdentityCode = 'EMERGING';
  if (residentRows.length > 0 && avgTrust < 40) {
    code = 'FRACTURED_COMMUNE';
  } else if (totalDecisions >= 3 && topTag) {
    if (counts.RUTHLESS >= 3 && counts.RUTHLESS >= counts.HUMANE) {
      code = 'IRON_AUTOCRACY';
    } else if (topTag === 'HUMANE') {
      code = 'HUMANE_SANCTUARY';
    } else if (topTag === 'AGGRESSIVE') {
      code = 'MILITARY_BASTION';
    } else if (topTag === 'PRAGMATIC' || topTag === 'CAUTIOUS') {
      code = 'PRAGMATIC_HUB';
    } else if (topTag === 'RUTHLESS') {
      code = 'IRON_AUTOCRACY';
    } else if (topTag === 'DELEGATED') {
      code = avgTrust >= 55 ? 'PRAGMATIC_HUB' : 'FRACTURED_COMMUNE';
    }
  }

  const meta = IDENTITY_META[code];
  return {
    code,
    name: meta.name,
    tagline: meta.tagline,
    dominant_tag: topTag,
    total_decisions: totalDecisions,
    average_resident_trust: avgTrust,
    modifiers: meta.modifiers,
    pros: meta.pros,
    cons: meta.cons,
  };
}

export function getBroadcastTowerEndingsState(db: GameDatabase, worldId: string) {
  const radioLv = Number(
    (db.db.prepare("SELECT level FROM buildings WHERE world_id=? AND building_id='radio_station'").get(worldId) as any)
      ?.level ?? 1,
  );
  const decodedCount = Number(
    (db.db.prepare('SELECT COUNT(*) AS n FROM decoded_tapes WHERE world_id=?').get(worldId) as any)?.n ?? 0,
  );
  const totalTapes = getStoryTapesCatalog().tapes.length;
  const towerTrips = Number(
    (
      db.db
        .prepare("SELECT COUNT(*) AS n FROM expeditions WHERE world_id=? AND zone_id='broadcast_tower' AND phase='COMPLETED'")
        .get(worldId) as any
    )?.n ?? 0,
  );
  const savedRow = db.db
    .prepare('SELECT value FROM app_settings WHERE key=?')
    .get(`ending_broadcast:${worldId}`) as { value: string } | undefined;
  const completedEnding = savedRow ? jsonParse<any>(savedRow.value, null) : null;

  const identity = computeStationIdentity(db, worldId);
  const ready = radioLv >= 4 && (decodedCount >= 4 || towerTrips >= 1);
  const truthReady = radioLv >= 4 && (decodedCount >= 6 || towerTrips >= 1);

  const endings = [
    {
      id: 'BEACON_OF_HOPE' as BroadcastEndingId,
      title: 'Phát Tín Hiệu Cứu Trợ Liên Khu',
      recommended_for: 'HUMANE_SANCTUARY',
      summary: 'Mở tần số công cộng từ Tháp Phát Sóng, biến Trạm 09 thành ngọn hải đăng kết nối các khu trú ẩn còn sống sót sau Ngày Tắt Lưới.',
      unlocked: ready,
      requirement: 'Cần Trạm Radio cấp 4 và giải mã ít nhất 4 cuộn băng cốt truyện (hoặc hoàn tất 1 chuyến tới Tháp Phát Sóng).',
    },
    {
      id: 'FORTRESS_DECREE' as BroadcastEndingId,
      title: 'Tuyên Bố Pháo Đài Chủ Quyền Trạm 09',
      recommended_for: 'MILITARY_BASTION',
      summary: 'Phát thông điệp răn đe trên toàn dải sóng cảng: Trạm 09 là khu vực tự trị bất khả xâm phạm, chấm dứt mọi mưu đồ áp đặt từ bên ngoài.',
      unlocked: ready,
      requirement: 'Cần Trạm Radio cấp 4 và giải mã ít nhất 4 cuộn băng cốt truyện (hoặc hoàn tất 1 chuyến tới Tháp Phát Sóng).',
    },
    {
      id: 'TRUTH_BROADCAST' as BroadcastEndingId,
      title: 'Công Khai Toàn Bộ Sự Thật "Ngày Tắt Lưới"',
      recommended_for: 'PRAGMATIC_HUB',
      summary: 'Phát sóng toàn bộ hồ sơ giải mật về nguyên nhân Ngày Tắt Lưới từ Tháp Phát Sóng, khép lại bí mật lớn nhất của Thành phố Cảng Cũ.',
      unlocked: truthReady,
      requirement: 'Cần Trạm Radio cấp 4 và giải mã ít nhất 6 cuộn băng cốt truyện (hoặc hoàn tất 1 chuyến tới Tháp Phát Sóng).',
    },
  ];

  return {
    radio_level: radioLv,
    decoded_tapes: decodedCount,
    total_tapes: totalTapes,
    tower_expeditions_completed: towerTrips,
    ready,
    identity_code: identity.code,
    completed_ending: completedEnding,
    endings,
  };
}

export function triggerBroadcastEnding(
  db: GameDatabase,
  worldId: string,
  endingId: BroadcastEndingId,
  nowUtcMs: number,
) {
  return db.transaction(() => {
    const state = getBroadcastTowerEndingsState(db, worldId);
    const chosen = state.endings.find((e) => e.id === endingId);
    if (!chosen) throw new Error('Mã kết cục Tháp Phát Sóng không hợp lệ.');
    if (!chosen.unlocked) throw new Error(chosen.requirement);

    const identity = computeStationIdentity(db, worldId);
    const tags: LeadershipTag[] =
      endingId === 'BEACON_OF_HOPE'
        ? ['HUMANE']
        : endingId === 'FORTRESS_DECREE'
          ? ['AGGRESSIVE']
          : ['PRAGMATIC'];

    const record = {
      ending_id: endingId,
      title: chosen.title,
      summary: chosen.summary,
      station_identity: identity.code,
      station_identity_name: identity.name,
      decoded_tapes: state.decoded_tapes,
      total_tapes: state.total_tapes,
      broadcasted_at_utc_ms: nowUtcMs,
      epilogue:
        endingId === 'BEACON_OF_HOPE'
          ? `Tần số Trạm 09 (${identity.name}) vang xa khắp Thành phố Cảng Cũ. Các đoàn người sống sót bắt đầu gọi về, mở ra chương mới của liên minh trú ẩn.`
          : endingId === 'FORTRESS_DECREE'
            ? `Bản tuyên bố chủ quyền từ Tháp Phát Sóng khiến các nhóm vũ trang phải dè chừng. Trạm 09 (${identity.name}) đứng vững như pháo đài độc lập.`
            : `Toàn bộ băng ghi âm "Ngày Tắt Lưới" đã được phát công khai. Sự thật không còn bị chôn vùi dưới lớp bụi phóng xạ — Trạm 09 (${identity.name}) tiếp tục bước sang kỷ nguyên tái thiết.`,
    };

    db.db
      .prepare(
        'INSERT INTO app_settings(key, value, updated_at_utc_ms) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at_utc_ms=excluded.updated_at_utc_ms',
      )
      .run(`ending_broadcast:${worldId}`, JSON.stringify(record), nowUtcMs);

    const seed = String((db.db.prepare('SELECT world_seed FROM worlds WHERE id=?').get(worldId) as any)?.world_seed ?? 'seed');
    new EventLedger(db).append({
      worldId,
      eventType: 'STATION_ENDING_BROADCAST',
      actorType: 'COMMANDER',
      occurredAtUtcMs: nowUtcMs,
      seed,
      summaryShort: `Phát sóng Hồi kết Tháp Phát Sóng: ${chosen.title}`.slice(0, 140),
      facts: { endingId, identity: identity.code, decodedTapes: state.decoded_tapes },
      outcome: {
        ...record,
        telegraph_esp32: `TẦN SỐ CUỐI · THÁP PHÁT SÓNG\n${chosen.title.slice(0, 42)}\nBản sắc: ${identity.name}`,
      },
      consequences: { playablePostEnding: true },
      leadershipTags: tags,
    });

    return record;
  });
}
