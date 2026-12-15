import type { GameDatabase } from '../db/connection.js';
import { EventLedger } from './ledger.js';
import { DeterministicRng } from './rng.js';
import { getResidentRoleBonuses, transitionResidentStatus } from './residents.js';
import {
  ALLOWED_COMMANDER_PORTRAITS,
  getCommanderIdentity,
  getCommanderPerceptions,
  recordPerceptionDecision,
} from './perception.js';
import {
  getInventoryQty,
  getResourceSnapshot,
  makeItemDelta,
  makeResourceDelta,
  recordSupplyLedger,
  type SupplyEntryDelta,
} from './supplyLedger.js';
import { getCaptainChronicle } from './chronicle.js';

export type UltimatumOptionId = 'CONCEDE' | 'MEDIATE' | 'CRACKDOWN';

const ULTIMATUM_DURATION_MS = 24 * 3_600_000;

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

export function getUnrestState(db: GameDatabase, worldId: string) {
  const w = db.db
    .prepare('SELECT unrest, station_status, fallen_at_utc_ms, fallen_summary_json, dynasty_number FROM worlds WHERE id=?')
    .get(worldId) as any;
  const unrest = clamp(Number(w?.unrest ?? 0));
  const tier: 'CALM' | 'UNREST_WARNING' | 'ULTIMATUM' | 'FALLEN' =
    w?.station_status === 'FALLEN'
      ? 'FALLEN'
      : unrest >= 70
        ? 'ULTIMATUM'
        : unrest >= 35
          ? 'UNREST_WARNING'
          : 'CALM';
  return {
    unrest,
    tier,
    station_status: (w?.station_status === 'FALLEN' ? 'FALLEN' : 'ACTIVE') as 'ACTIVE' | 'FALLEN',
    fallen_at_utc_ms: w?.fallen_at_utc_ms ? Number(w.fallen_at_utc_ms) : null,
    fallen_summary: safeJson<any>(w?.fallen_summary_json, null),
    dynasty_number: Math.max(1, Number(w?.dynasty_number ?? 1)),
  };
}

export function getUltimatumOptionsPreview(db: GameDatabase, worldId: string) {
  const res = getResourceSnapshot(db, worldId);
  const bonuses = getResidentRoleBonuses(db, worldId);
  const residents = db.db
    .prepare("SELECT id, name, job_role, status, trust, loyalty FROM residents WHERE world_id=? AND status IN ('ACTIVE','INJURED')")
    .all(worldId) as any[];
  const loyalCount = residents.filter((r) => Number(r.loyalty) >= 58 || Number(r.trust) >= 60).length;
  const activeGuards = residents.filter((r) => r.job_role === 'GUARD' && r.status === 'ACTIVE');
  const loyalGuards = activeGuards.filter((g) => Number(g.loyalty ?? 50) >= 60);
  const disloyalGuards = activeGuards.filter((g) => Number(g.loyalty ?? 50) < 60);
  const guardAvgLoyalty =
    activeGuards.length > 0 ? Math.round(activeGuards.reduce((s, g) => s + Number(g.loyalty ?? 50), 0) / activeGuards.length) : 0;

  const scavs = db.db
    .prepare("SELECT id, name, status, hp, morale FROM scavengers WHERE world_id=? AND status NOT IN ('DEAD','DISCHARGED')")
    .all(worldId) as any[];
  const idleScavGuards = scavs.filter((s) => s.status === 'IDLE' && Number(s.hp ?? 0) > 0 && Number(s.morale ?? 50) >= 55);
  const awayScavCount = scavs.filter((s) => s.status !== 'IDLE').length;

  const dissatisfiedPool = residents.filter(
    (r) => !(r.job_role === 'GUARD' && r.status === 'ACTIVE' && Number(r.loyalty ?? 50) >= 60) && (Number(r.trust ?? 50) < 62 || Number(r.loyalty ?? 50) < 60),
  );
  const dissatisfiedCount = Math.max(1, dissatisfiedPool.length || Math.max(1, residents.length - loyalGuards.length));

  const defenseScore = Number(res.defense ?? 0);
  const guardForce = loyalGuards.length * 24 + idleScavGuards.length * 18 + Math.floor(defenseScore * 0.5);
  const requiredForce = Math.max(35, dissatisfiedCount * 12);
  const crackdownLikelySuccess = loyalGuards.length + idleScavGuards.length >= 1 && guardForce >= requiredForce;

  const canPayResources = res.water >= 6 || res.food >= 6;
  const haveWaterItem = getInventoryQty(db, worldId, 'clean_water');
  const haveFoodItem = getInventoryQty(db, worldId, 'canned_food');

  const crackdownForces = {
    loyal_guards: loyalGuards.length,
    disloyal_guards: disloyalGuards.length,
    idle_scavenger_guards: idleScavGuards.length,
    away_scavengers: awayScavCount,
    defense: defenseScore,
    dissatisfied_residents: dissatisfiedCount,
    crackdown_force: guardForce,
    required_force: requiredForce,
    likely_success: crackdownLikelySuccess,
  };

  return {
    loyal_count: loyalCount,
    assigned_guards: bonuses.assignedGuardCount,
    guard_avg_loyalty: guardAvgLoyalty,
    guard_force: guardForce,
    crackdown_forces: crackdownForces,
    crackdown_risk_label: crackdownLikelySuccess ? 'Đủ sức áp đảo (nhưng có thương vong)' : 'NGUY CƠ PHẢN THÙNG / ĐẢO CHÍNH CAO',
    options: [
      {
        id: 'CONCEDE' as UltimatumOptionId,
        label: 'Nhượng bộ & Chia khẩu phần',
        summary: canPayResources
          ? 'Trích 6 Nước & 6 Lương (hoặc phần còn lại) để xoa dịu cộng đồng. Giảm mạnh -30% Bất mãn.'
          : haveWaterItem > 0 || haveFoodItem > 0
            ? 'Mở kho trích 1 Nước sạch / Đồ hộp chia cho dân. Giảm mạnh -30% Bất mãn.'
            : 'Cam kết cải thiện khẩu phần & cắt giảm ca trực. Giảm -25% Bất mãn.',
        expected_unrest_delta: canPayResources || haveWaterItem > 0 || haveFoodItem > 0 ? -30 : -25,
      },
      {
        id: 'MEDIATE' as UltimatumOptionId,
        label: 'Hòa giải qua phe trung thành',
        summary: `Dựa vào ${loyalCount} cư dân trung thành đứng ra đối thoại. Giảm -${loyalCount >= 2 ? 24 : loyalCount === 1 ? 16 : 10}% Bất mãn, không đổ máu.`,
        expected_unrest_delta: loyalCount >= 2 ? -24 : loyalCount === 1 ? -16 : -10,
      },
      {
        id: 'CRACKDOWN' as UltimatumOptionId,
        label: 'Đàn áp vũ lực tại Trạm',
        summary: `Tại Trạm: ${loyalGuards.length} Bảo vệ trung thành${disloyalGuards.length > 0 ? ` (${disloyalGuards.length} từ chối)` : ''} + ${idleScavGuards.length} Scavenger cận vệ · Thủ ${defenseScore} vs ${dissatisfiedCount} người bất mãn — ${
          crackdownLikelySuccess
            ? 'Đủ sức áp đảo (-32% Bất mãn nhưng gây thương vong & tăng oán hận).'
            : 'Nguy cơ phản thùng Đảo chính!'
        }`,
        expected_unrest_delta: -32,
        high_coup_risk: !crackdownLikelySuccess,
        crackdown_forces: crackdownForces,
      },
    ],
  };
}

export function spawnUltimatumIfNeeded(
  db: GameDatabase,
  worldId: string,
  nowUtcMs: number,
  options: { force?: boolean; reason?: string } = {},
) {
  return db.transaction(() => {
    const w = db.db.prepare('SELECT unrest, station_status, world_seed FROM worlds WHERE id=?').get(worldId) as any;
    if (!w || w.station_status === 'FALLEN') return null;

    const existing = db.db
      .prepare("SELECT * FROM unrest_ultimatums WHERE world_id=? AND status='PENDING' ORDER BY created_at_utc_ms DESC LIMIT 1")
      .get(worldId) as any;
    if (existing) return normalizeUltimatumRow(db, worldId, existing);

    const unrest = clamp(Number(w.unrest ?? 0));
    if (!options.force && unrest < 70) return null;

    const rng = new DeterministicRng(String(w.world_seed ?? 'seed'));
    const id = `ult-${rng.uint32('ultimatum', `${worldId}:${nowUtcMs}`, options.force ? 1 : 0).toString(16)}`;
    const title = 'TỐI HẬU THƯ 24 GIỜ · PHE BẤT MÃN ĐÌNH CÔNG';
    const summary =
      options.reason ||
      'Áp lực đói khát và bất mãn trong boong-ke đã chạm ngưỡng đỏ. Một nhóm cư dân ngừng ca trực, tập trung trước cửa phòng Chỉ huy đòi câu trả lời trong 24 giờ tới.';

    db.db
      .prepare(
        `INSERT INTO unrest_ultimatums(
          id, world_id, title, summary, demands_json, unrest_at_trigger, status, created_at_utc_ms, deadline_utc_ms
        ) VALUES(?,?,?,?,?,?,'PENDING',?,?)`,
      )
      .run(id, worldId, title, summary, JSON.stringify({ water: 6, food: 6 }), Math.max(unrest, 70), nowUtcMs, nowUtcMs + ULTIMATUM_DURATION_MS);

    new EventLedger(db).append({
      worldId,
      eventType: 'ULTIMATUM_ISSUED',
      actorType: 'SYSTEM',
      occurredAtUtcMs: nowUtcMs,
      seed: id,
      summaryShort: `Phe bất mãn gửi Tối hậu thư 24h (Bất mãn ${Math.max(unrest, 70)}%)`.slice(0, 140),
      facts: { ultimatumId: id, unrest: Math.max(unrest, 70), deadlineUtcMs: nowUtcMs + ULTIMATUM_DURATION_MS },
      outcome: {
        status: 'PENDING',
        telegraph_esp32: `KHẨN CẤP · TỐI HẬU THƯ 24H\nBất mãn ${Math.max(unrest, 70)}% — dân đình công\nPhản hồi ngay trước khi nổ đảo chính`,
      },
      consequences: { ultimatumDeadlineHours: 24 },
    });

    const row = db.db.prepare('SELECT * FROM unrest_ultimatums WHERE id=?').get(id);
    return normalizeUltimatumRow(db, worldId, row);
  });
}

export function adjustUnrest(
  db: GameDatabase,
  worldId: string,
  delta: number,
  reason: string,
  nowUtcMs: number,
): { unrest: number; ultimatum: any | null } {
  return db.transaction(() => {
    const w = db.db.prepare('SELECT unrest, station_status FROM worlds WHERE id=?').get(worldId) as any;
    if (!w || w.station_status === 'FALLEN') {
      return { unrest: clamp(Number(w?.unrest ?? 0)), ultimatum: null };
    }
    const prev = clamp(Number(w.unrest ?? 0));
    // Never silently insta-gameover offline without giving a 24h Ultimatum first:
    // Cap passive unrest at 95 if there isn't an active ultimatum yet (ultimatum opens at >= 70).
    const hasPendingUlt = Boolean(
      db.db.prepare("SELECT 1 FROM unrest_ultimatums WHERE world_id=? AND status='PENDING' LIMIT 1").get(worldId),
    );
    const rawNext = clamp(prev + delta, 0, 100);
    const next = !hasPendingUlt && rawNext >= 100 ? 95 : rawNext;

    db.db.prepare('UPDATE worlds SET unrest=? WHERE id=?').run(next, worldId);

    let ultimatum: any = null;
    if (next >= 70) {
      ultimatum = spawnUltimatumIfNeeded(db, worldId, nowUtcMs, { reason });
    }
    return { unrest: next, ultimatum };
  });
}

export function triggerCoupFallen(
  db: GameDatabase,
  worldId: string,
  cause: string,
  nowUtcMs: number,
) {
  return db.transaction(() => {
    const w = db.db.prepare('SELECT * FROM worlds WHERE id=?').get(worldId) as any;
    if (!w) throw new Error(`Unknown world ${worldId}`);
    if (w.station_status === 'FALLEN') {
      return safeJson<any>(w.fallen_summary_json, null);
    }

    const identity = getCommanderIdentity(db, worldId, nowUtcMs);
    const perceptions = getCommanderPerceptions(db, worldId, nowUtcMs);
    const chronicle = getCaptainChronicle(db, worldId, nowUtcMs, { limit: 25 });
    const keyMistakes = chronicle.entries
      .filter((e) =>
        ['CRIME_VERDICT_WRONGFUL', 'ULTIMATUM_ISSUED', 'ULTIMATUM_RESOLVED', 'RESIDENT_LIFECYCLE_CHANGED', 'INTERNAL_CONFLICT_RESOLVED', 'CRISIS_RESOLVED'].includes(
          e.event_type,
        ),
      )
      .slice(0, 5)
      .map((e) => `Ngày ${e.day}: ${e.incident}${e.decision ? ` → ${e.decision}` : ''}`);

    const summary = {
      commander_name: identity.commander_name,
      commander_portrait_key: identity.commander_portrait_key,
      dynasty_number: identity.dynasty_number,
      survival_days: identity.survival_day,
      fallen_at_utc_ms: nowUtcMs,
      unrest: 100,
      cause,
      verdicts_by_group: perceptions.map((p) => ({
        group_id: p.group_id,
        group_name: p.group_name,
        archetype_label: p.archetype_label,
        verdict: p.memories[p.memories.length - 1] || p.rumors[p.rumors.length - 1] || p.stance_summary,
        trust: p.trust,
        fear: p.fear,
      })),
      key_mistakes: keyMistakes.length ? keyMistakes : [cause],
      stats: chronicle.stats,
    };

    db.db
      .prepare("UPDATE worlds SET unrest=100, station_status='FALLEN', fallen_at_utc_ms=?, fallen_summary_json=? WHERE id=?")
      .run(nowUtcMs, JSON.stringify(summary), worldId);

    db.db
      .prepare("UPDATE unrest_ultimatums SET status='EXPIRED_COUP', resolved_at_utc_ms=? WHERE world_id=? AND status='PENDING'")
      .run(nowUtcMs, worldId);

    new EventLedger(db).append({
      worldId,
      eventType: 'STATION_COUP_FALLEN',
      actorType: 'SYSTEM',
      occurredAtUtcMs: nowUtcMs,
      seed: String(w.world_seed ?? 'seed'),
      summaryShort: `Đảo chính lật đổ ${identity.commander_name} sau ${identity.survival_day} ngày trụ vững`.slice(0, 140),
      facts: { commanderName: identity.commander_name, survivalDays: identity.survival_day, cause },
      outcome: {
        stationStatus: 'FALLEN',
        telegraph_esp32: `ĐẢO CHÍNH · TRẠM 09 THẤT THỦ\n${identity.commander_name} bị phế truất (Ngày ${identity.survival_day})\nChờ bàn giao Chỉ huy kế nhiệm`,
      },
      consequences: { fallen: true, cause },
    });

    return summary;
  });
}

export function checkExpiredUltimatums(db: GameDatabase, worldId: string, nowUtcMs: number): boolean {
  const overdue = db.db
    .prepare("SELECT * FROM unrest_ultimatums WHERE world_id=? AND status='PENDING' AND deadline_utc_ms<=? LIMIT 1")
    .get(worldId, nowUtcMs) as any;
  if (!overdue) return false;
  triggerCoupFallen(db, worldId, 'Bỏ mặc Tối hậu thư 24 giờ của phe bất mãn khiến toàn Trạm nổi dậy.', nowUtcMs);
  return true;
}

export function resolveUltimatum(
  db: GameDatabase,
  worldId: string,
  ultimatumId: string,
  optionId: UltimatumOptionId,
  nowUtcMs: number,
) {
  return db.transaction(() => {
    const row = db.db
      .prepare("SELECT * FROM unrest_ultimatums WHERE id=? AND world_id=? AND status='PENDING'")
      .get(ultimatumId, worldId) as any;
    if (!row) throw new Error('Không tìm thấy Tối hậu thư đang chờ xử lý.');

    const w = db.db.prepare('SELECT unrest, world_seed FROM worlds WHERE id=?').get(worldId) as any;
    const beforeUnrest = clamp(Number(w?.unrest ?? 70));
    const preview = getUltimatumOptionsPreview(db, worldId);
    const spent: SupplyEntryDelta[] = [];
    let nextUnrest = beforeUnrest;
    let fallen = false;
    let casualtyName: string | null = null;
    let summary = '';
    let tags: ('HUMANE' | 'PRAGMATIC' | 'RUTHLESS')[] = ['PRAGMATIC'];

    if (optionId === 'CONCEDE') {
      const beforeRes = getResourceSnapshot(db, worldId);
      const spendWater = Math.min(6, beforeRes.water);
      const spendFood = Math.min(6, beforeRes.food);
      if (spendWater > 0) {
        db.db.prepare('UPDATE base_resources SET water=water-? WHERE world_id=?').run(spendWater, worldId);
        spent.push(makeResourceDelta('water', -spendWater, beforeRes.water, beforeRes.water - spendWater));
      }
      if (spendFood > 0) {
        db.db.prepare('UPDATE base_resources SET food=food-? WHERE world_id=?').run(spendFood, worldId);
        spent.push(makeResourceDelta('food', -spendFood, beforeRes.food, beforeRes.food - spendFood));
      }
      if (spendWater === 0 && spendFood === 0) {
        const wItem = getInventoryQty(db, worldId, 'clean_water');
        if (wItem > 0) {
          db.db.prepare("UPDATE inventory_items SET quantity=quantity-1 WHERE world_id=? AND item_id='clean_water'").run(worldId);
          spent.push(makeItemDelta('clean_water', -1, wItem, wItem - 1));
        }
        const fItem = getInventoryQty(db, worldId, 'canned_food');
        if (fItem > 0) {
          db.db.prepare("UPDATE inventory_items SET quantity=quantity-1 WHERE world_id=? AND item_id='canned_food'").run(worldId);
          spent.push(makeItemDelta('canned_food', -1, fItem, fItem - 1));
        }
      }
      const reduction = spent.length > 0 ? 30 : 25;
      nextUnrest = clamp(beforeUnrest - reduction, 0, 100);
      db.db
        .prepare("UPDATE residents SET trust=MIN(100, trust+6), loyalty=MIN(100, loyalty+4), updated_at_utc_ms=? WHERE world_id=? AND status IN ('ACTIVE','INJURED')")
        .run(nowUtcMs, worldId);
      db.db.prepare('UPDATE worlds SET unrest=? WHERE id=?').run(nextUnrest, worldId);
      tags = ['HUMANE'];
      summary = `Nhượng bộ & chia khẩu phần thành công: Bất mãn hạ ${beforeUnrest}% → ${nextUnrest}%.`;
      recordPerceptionDecision(db, worldId, 'ULTIMATUM_CONCEDE', {}, nowUtcMs);
    } else if (optionId === 'MEDIATE') {
      const reduction = preview.loyal_count >= 2 ? 24 : preview.loyal_count === 1 ? 16 : 10;
      nextUnrest = clamp(beforeUnrest - reduction, 0, 100);
      db.db
        .prepare("UPDATE residents SET trust=MIN(100, trust+4), updated_at_utc_ms=? WHERE world_id=? AND status IN ('ACTIVE','INJURED')")
        .run(nowUtcMs, worldId);
      db.db.prepare('UPDATE worlds SET unrest=? WHERE id=?').run(nextUnrest, worldId);
      tags = ['PRAGMATIC'];
      summary = `Hòa giải qua ${preview.loyal_count} cư dân trung thành: Bất mãn hạ ${beforeUnrest}% → ${nextUnrest}%.`;
      recordPerceptionDecision(db, worldId, 'ULTIMATUM_MEDIATE', {}, nowUtcMs);
    } else {
      // CRACKDOWN
      tags = ['RUTHLESS'];
      const guardStrong = Boolean(preview.crackdown_forces?.likely_success);
      if (!guardStrong) {
        fallen = true;
        summary = 'Đàn áp vũ lực THẤT BẠI! Lực lượng Bảo vệ quá mỏng hoặc bất mãn đã quay lưng — Đảo chính nổ ra ngay lập tức!';
        db.db
          .prepare("UPDATE unrest_ultimatums SET status='EXPIRED_COUP', chosen_option_id=?, outcome_json=?, resolved_at_utc_ms=? WHERE id=?")
          .run(optionId, JSON.stringify({ optionId, fallen: true, summary }), nowUtcMs, ultimatumId);
        recordPerceptionDecision(db, worldId, 'ULTIMATUM_CRACKDOWN_FAILED', {}, nowUtcMs);
        const fallenSummary = triggerCoupFallen(db, worldId, summary, nowUtcMs);
        return { ultimatumId, optionId, fallen: true, unrest: 100, summary, fallen_summary: fallenSummary };
      }

      nextUnrest = clamp(beforeUnrest - 32, 0, 100);
      db.db.prepare('UPDATE worlds SET unrest=? WHERE id=?').run(nextUnrest, worldId);
      db.db
        .prepare("UPDATE residents SET trust=MAX(0, trust-14), loyalty=MAX(0, loyalty-10), updated_at_utc_ms=? WHERE world_id=? AND status IN ('ACTIVE','INJURED')")
        .run(nowUtcMs, worldId);

      // Casualty among lowest-trust non-guard resident (or any resident)
      const target = db.db
        .prepare("SELECT id, name FROM residents WHERE world_id=? AND status IN ('ACTIVE','INJURED') ORDER BY CASE WHEN job_role='GUARD' THEN 1 ELSE 0 END ASC, trust ASC LIMIT 1")
        .get(worldId) as any;
      if (target) {
        casualtyName = String(target.name);
        const rng = new DeterministicRng(String(w?.world_seed ?? 'seed'));
        const lethal = rng.int(1, 100, 'crackdown_casualty', ultimatumId, 0) <= 55;
        if (lethal) {
          transitionResidentStatus(db, worldId, target.id, 'DEAD', 'Tử vong trong cuộc đàn áp nổi loạn tại Trạm 09', nowUtcMs);
        } else {
          db.db
            .prepare("UPDATE residents SET status='INJURED', job_role='RESTING', updated_at_utc_ms=? WHERE id=?")
            .run(nowUtcMs, target.id);
        }
      }
      summary = `Đàn áp vũ lực dập tắt đình công (Bất mãn ${beforeUnrest}% → ${nextUnrest}%)${casualtyName ? `, nhưng ${casualtyName} chịu thương vong và oán hận lan rộng.` : '.'}`;
      recordPerceptionDecision(db, worldId, 'ULTIMATUM_CRACKDOWN_SUCCESS', { detail: casualtyName ? `${casualtyName} thương vong` : 'đàn áp bằng vũ lực' }, nowUtcMs);
    }

    if (spent.length > 0) {
      recordSupplyLedger(db, {
        worldId,
        simTimestamp: nowUtcMs,
        sourceType: 'STATION',
        sourceId: ultimatumId,
        sourceTitle: `Xử lý Tối hậu thư · Nhượng bộ chia khẩu phần`,
        spent,
      });
    }

    const outcome = { optionId, beforeUnrest, nextUnrest, fallen, casualtyName, spent, summary };
    db.db
      .prepare("UPDATE unrest_ultimatums SET status='RESOLVED', chosen_option_id=?, outcome_json=?, resolved_at_utc_ms=? WHERE id=?")
      .run(optionId, JSON.stringify(outcome), nowUtcMs, ultimatumId);

    new EventLedger(db).append({
      worldId,
      eventType: 'ULTIMATUM_RESOLVED',
      actorType: 'COMMANDER',
      occurredAtUtcMs: nowUtcMs,
      seed: ultimatumId,
      summaryShort: summary.slice(0, 140),
      facts: { ultimatumId, optionId, beforeUnrest },
      outcome,
      consequences: { unrestDelta: nextUnrest - beforeUnrest, casualtyName },
      leadershipTags: tags,
    });

    return { ultimatumId, optionId, fallen: false, unrest: nextUnrest, casualtyName, summary, leadershipTags: tags };
  });
}

export function normalizeUltimatumRow(db: GameDatabase, worldId: string, row: any) {
  if (!row) return null;
  const preview = getUltimatumOptionsPreview(db, worldId);
  return {
    ...row,
    demands: safeJson<any>(row.demands_json, {}),
    outcome: safeJson<any>(row.outcome_json, null),
    options: preview.options,
    preview,
  };
}

export function listPendingUltimatums(db: GameDatabase, worldId: string) {
  return (
    db.db
      .prepare("SELECT * FROM unrest_ultimatums WHERE world_id=? AND status='PENDING' ORDER BY created_at_utc_ms DESC")
      .all(worldId) as any[]
  ).map((r) => normalizeUltimatumRow(db, worldId, r));
}

export function succeedDynastyAfterCoup(
  db: GameDatabase,
  worldId: string,
  input: { commanderName: string; commanderPortraitKey?: string },
  nowUtcMs: number,
  reseedWorldContent: (db: GameDatabase, worldId: string, nowUtcMs: number) => void,
) {
  return db.transaction(() => {
    const w = db.db.prepare('SELECT * FROM worlds WHERE id=?').get(worldId) as any;
    if (!w) throw new Error(`Unknown world ${worldId}`);
    if (w.station_status !== 'FALLEN') {
      throw new Error('Trạm 09 chưa ở trạng thái bị lật đổ.');
    }
    const nextDynasty = Math.max(1, Number(w.dynasty_number ?? 1)) + 1;
    const nextName = String(input.commanderName || '').trim().slice(0, 48) || `Chỉ huy Kế nhiệm #${nextDynasty}`;
    const nextPortrait =
      input.commanderPortraitKey && (ALLOWED_COMMANDER_PORTRAITS as readonly string[]).includes(input.commanderPortraitKey)
        ? input.commanderPortraitKey
        : 'command_desk';
    const nextSeed = `station-09-d${nextDynasty}-${nowUtcMs.toString(36)}`;
    const dayKey = new Date(nowUtcMs + 3_600_000).toISOString().slice(0, 10);

    // Clear operational tables, PRESERVING decoded_tapes & bestiary_discoveries (Lore Legacy!)
    for (const table of [
      'return_reports',
      'debrief_reports',
      'npc_offers',
      'blind_vault_entries',
      'expeditions',
      'corpse_beacons',
      'gear_items',
      'scavenger_candidates',
      'daily_weather',
      'external_npcs',
      'inventory_items',
      'buildings',
      'scavengers',
      'threat_cooldowns',
      'foreshadowing_clues',
      'crises',
      'threat_states',
      'narration_cache',
      'command_idempotency',
      'recruit_pool_candidates',
      'recruit_pool_state',
      'station_jobs',
      'push_dispatched_keys',
      'world_news_signals',
      'supply_ledger',
      'resident_relationships',
      'residents',
      'wanderer_arrivals',
      'internal_conflicts',
      'crime_cases',
      'unrest_ultimatums',
      'commander_perceptions',
    ]) {
      db.db.prepare(`DELETE FROM ${table} WHERE world_id=?`).run(worldId);
    }

    db.db
      .prepare('UPDATE base_resources SET water=50,food=50,power=55,defense=25,water_max=100,food_max=100,power_max=100,defense_max=55,water_stasis=0,power_stasis=0,food_stasis=0,is_hibernating=0 WHERE world_id=?')
      .run(worldId);

    db.db
      .prepare(
        `UPDATE worlds
         SET world_seed=?, time_scale=1, clock_anchor_real_utc_ms=?, clock_anchor_sim_utc_ms=?,
             last_advanced_at_utc_ms=?, last_heartbeat_day_key=?, started_at_utc_ms=?,
             unrest=0, station_status='ACTIVE', fallen_at_utc_ms=NULL, fallen_summary_json=NULL,
             commander_name=?, commander_portrait_key=?, dynasty_number=?, state_rev=state_rev+1
         WHERE id=?`,
      )
      .run(nextSeed, nowUtcMs, nowUtcMs, nowUtcMs, dayKey, nowUtcMs, nextName, nextPortrait, nextDynasty, worldId);

    reseedWorldContent(db, worldId, nowUtcMs);

    new EventLedger(db).append({
      worldId,
      eventType: 'WORLD_RESET',
      actorType: 'COMMANDER',
      occurredAtUtcMs: nowUtcMs,
      seed: nextSeed,
      summaryShort: `Bàn giao Triều đại #${nextDynasty} cho ${nextName} (bảo toàn Lore & Băng ghi âm)`.slice(0, 140),
      facts: { dynastyNumber: nextDynasty, commanderName: nextName, preservedLore: true },
      outcome: { status: 'ACTIVE' },
      consequences: {},
    });

    return {
      worldId,
      dynasty_number: nextDynasty,
      commander_name: nextName,
      commander_portrait_key: nextPortrait,
      station_status: 'ACTIVE',
    };
  });
}
