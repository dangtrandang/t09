import * as webpushMod from 'web-push';
import type { GameDatabase } from '../db/connection.js';

const webpush = ((webpushMod as any).default ?? webpushMod) as typeof import('web-push');

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export interface PushSubscriptionRecord {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushPayload {
  title: string;
  body: string;
  tag: string;
  url?: string;
}

export interface QueuedPushNotification {
  eventKey: string;
  payload: PushPayload;
}

export interface PushSendResult {
  total: number;
  sent: number;
  failed: number;
  removed: number;
}

export type PushSender = (
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
  options: { vapidDetails: VapidConfig; TTL: number }
) => Promise<unknown>;

export interface PushSnapshot {
  waitingOrderKeys: Set<string>;
  debriefIds: Set<string>;
  returnReportIds: Set<string>;
  deadExpIds: Set<string>;
  crisisStages: Map<string, number>;
  completedJobIds: Set<string>;
  resolvedNewsSignalIds: Set<string>;
  pendingWandererIds: Set<string>;
  pendingConflictIds: Set<string>;
  openCrimeCaseIds: Set<string>;
  pendingUltimatumIds: Set<string>;
  criticalIllResidentIds: Set<string>;
  f2BabyIds: Set<string>;
  deadResidentIds: Set<string>;
  stasis: { water: boolean; food: boolean; power: boolean };
}

function defaultSubject(): string {
  const envSub = String(process.env.VAPID_SUBJECT ?? '').trim();
  if (envSub) return envSub;
  const pubUrl = String(process.env.PUBLIC_URL ?? '').trim();
  if (pubUrl.startsWith('https://')) return pubUrl;
  return 'mailto:commander@tram09.local';
}

export function ensureVapidKeys(db: GameDatabase, now = Date.now()): VapidConfig {
  const envPublic = String(process.env.VAPID_PUBLIC_KEY ?? '').trim();
  const envPrivate = String(process.env.VAPID_PRIVATE_KEY ?? '').trim();
  const subject = defaultSubject();
  if (envPublic && envPrivate) {
    return { publicKey: envPublic, privateKey: envPrivate, subject };
  }

  return db.transaction(() => {
    const read = (key: string) =>
      String((db.db.prepare('SELECT value FROM app_settings WHERE key=?').get(key) as any)?.value ?? '').trim();
    const existingPublic = read('vapid_public_key');
    const existingPrivate = read('vapid_private_key');
    const existingSubject = read('vapid_subject') || subject;
    if (existingPublic && existingPrivate) {
      return { publicKey: existingPublic, privateKey: existingPrivate, subject: existingSubject };
    }

    const generated = webpush.generateVAPIDKeys();
    const upsert = db.db.prepare(
      'INSERT OR IGNORE INTO app_settings(key, value, updated_at_utc_ms) VALUES(?, ?, ?)'
    );
    upsert.run('vapid_public_key', generated.publicKey, now);
    upsert.run('vapid_private_key', generated.privateKey, now);
    upsert.run('vapid_subject', subject, now);

    return {
      publicKey: read('vapid_public_key') || generated.publicKey,
      privateKey: read('vapid_private_key') || generated.privateKey,
      subject: read('vapid_subject') || subject,
    };
  });
}

export function capturePushSnapshot(db: GameDatabase, worldId: string): PushSnapshot {
  const waitingRows = db.db
    .prepare("SELECT id, waiting_deadline_utc_ms FROM expeditions WHERE world_id=? AND phase='WAITING_ORDER'")
    .all(worldId) as any[];
  const debriefRows = db.db
    .prepare('SELECT id FROM debrief_reports WHERE world_id=?')
    .all(worldId) as any[];
  const returnRows = db.db
    .prepare('SELECT id FROM return_reports WHERE world_id=?')
    .all(worldId) as any[];
  const deadRows = db.db
    .prepare("SELECT id FROM expeditions WHERE world_id=? AND phase='FAILED_DEAD'")
    .all(worldId) as any[];
  const crisisRows = db.db
    .prepare("SELECT id, stage FROM crises WHERE world_id=? AND status='CRISIS_PENDING'")
    .all(worldId) as any[];
  const jobRows = db.db
    .prepare("SELECT id FROM station_jobs WHERE world_id=? AND status='COMPLETED'")
    .all(worldId) as any[];
  const resolvedNewsRows = db.db
    .prepare("SELECT id FROM world_news_signals WHERE world_id=? AND status='RESOLVED'")
    .all(worldId) as any[];
  const wandererRows = db.db
    .prepare("SELECT id FROM wanderer_arrivals WHERE world_id=? AND status='PENDING'")
    .all(worldId) as any[];
  const conflictRows = db.db
    .prepare("SELECT id FROM internal_conflicts WHERE world_id=? AND status='PENDING'")
    .all(worldId) as any[];
  const crimeRows = db.db
    .prepare("SELECT id FROM crime_cases WHERE world_id=? AND status='OPEN'")
    .all(worldId) as any[];
  const ultimatumRows = db.db
    .prepare("SELECT id FROM unrest_ultimatums WHERE world_id=? AND status='PENDING'")
    .all(worldId) as any[];
  const critIllRows = db.db
    .prepare("SELECT id FROM residents WHERE world_id=? AND status IN ('ACTIVE','INJURED') AND illness_state='CRITICAL'")
    .all(worldId) as any[];
  const f2BabyRows = db.db
    .prepare("SELECT id FROM residents WHERE world_id=? AND life_stage='INFANT'")
    .all(worldId) as any[];
  const deadResRows = db.db
    .prepare("SELECT id FROM residents WHERE world_id=? AND status='DEAD'")
    .all(worldId) as any[];
  const res = db.db
    .prepare('SELECT water, food, power, water_stasis, food_stasis, power_stasis FROM base_resources WHERE world_id=?')
    .get(worldId) as any;

  return {
    waitingOrderKeys: new Set(waitingRows.map(r => `${r.id}:${r.waiting_deadline_utc_ms ?? 0}`)),
    debriefIds: new Set(debriefRows.map(r => String(r.id))),
    returnReportIds: new Set(returnRows.map(r => String(r.id))),
    deadExpIds: new Set(deadRows.map(r => String(r.id))),
    crisisStages: new Map(crisisRows.map(r => [String(r.id), Number(r.stage)])),
    completedJobIds: new Set(jobRows.map(r => String(r.id))),
    resolvedNewsSignalIds: new Set(resolvedNewsRows.map(r => String(r.id))),
    pendingWandererIds: new Set(wandererRows.map(r => String(r.id))),
    pendingConflictIds: new Set(conflictRows.map(r => String(r.id))),
    openCrimeCaseIds: new Set(crimeRows.map(r => String(r.id))),
    pendingUltimatumIds: new Set(ultimatumRows.map(r => String(r.id))),
    criticalIllResidentIds: new Set(critIllRows.map(r => String(r.id))),
    f2BabyIds: new Set(f2BabyRows.map(r => String(r.id))),
    deadResidentIds: new Set(deadResRows.map(r => String(r.id))),
    stasis: {
      water: Boolean(res?.water_stasis) || Number(res?.water ?? 100) <= 0,
      food: Boolean(res?.food_stasis) || Number(res?.food ?? 100) <= 0,
      power: Boolean(res?.power_stasis) || Number(res?.power ?? 100) <= 0,
    },
  };
}

function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function collectNewPushNotifications(
  db: GameDatabase,
  worldId: string,
  before: PushSnapshot,
  configs: any,
  nowMs: number
): QueuedPushNotification[] {
  const candidates: QueuedPushNotification[] = [];
  const zones = configs?.zones?.zones ?? {};
  const threats = configs?.threats_p2?.systems ?? {};
  const buildings = configs?.buildings?.buildings ?? {};
  const items = configs?.items?.items ?? {};

  const scavNameById = new Map<string, string>(
    (db.db.prepare('SELECT id, name FROM scavengers WHERE world_id=?').all(worldId) as any[]).map(s => [
      String(s.id),
      String(s.name),
    ])
  );

  // 1. WAITING_ORDER
  const waitingRows = db.db
    .prepare(
      "SELECT id, scavenger_id, zone_id, waiting_type, waiting_deadline_utc_ms, pending_event_json FROM expeditions WHERE world_id=? AND phase='WAITING_ORDER'"
    )
    .all(worldId) as any[];
  for (const exp of waitingRows) {
    const key = `${exp.id}:${exp.waiting_deadline_utc_ms ?? 0}`;
    if (before.waitingOrderKeys.has(key)) continue;
    const scavName = scavNameById.get(String(exp.scavenger_id)) || 'Nhân sự';
    const zoneName = zones[exp.zone_id]?.name || exp.zone_id;
    const pending = safeJson<any>(exp.pending_event_json, {});
    let threatLabel = 'sự cố thực địa';
    if (pending.kind === 'BLIND_VAULT') {
      threatLabel = 'Kho Bí Mật';
    } else if (pending.threatExposure && typeof pending.threatExposure === 'object') {
      const topThreat = Object.entries(pending.threatExposure).sort(
        (a: any, b: any) => Number(b[1]) - Number(a[1])
      )[0]?.[0];
      if (topThreat && threats[topThreat]?.name) threatLabel = threats[topThreat].name;
    }
    const deadlineLabel = exp.waiting_type === 'STRATEGIC' ? '24h' : '12h';
    candidates.push({
      eventKey: `waiting_order:${key}`,
      payload: {
        title: 'Trạm 09 — Cần chỉ thị hiện trường',
        body: `Cần chỉ thị: ${scavName} gặp ${threatLabel} tại ${zoneName} (hạn ${deadlineLabel}).`,
        tag: `t09-waiting-${exp.id}`,
        url: '/',
      },
    });
  }

  // 2. Autonomy 5-part debrief report
  const debriefRows = db.db
    .prepare(
      'SELECT d.id, d.expedition_id, e.scavenger_id, e.zone_id FROM debrief_reports d LEFT JOIN expeditions e ON e.id = d.expedition_id WHERE d.world_id=?'
    )
    .all(worldId) as any[];
  for (const d of debriefRows) {
    if (before.debriefIds.has(String(d.id))) continue;
    const scavName = scavNameById.get(String(d.scavenger_id)) || 'Nhân sự';
    candidates.push({
      eventKey: `autonomy_debrief:${d.id}`,
      payload: {
        title: 'Trạm 09 — Báo cáo tự quyết chờ duyệt',
        body: `${scavName} đã tự xử lý & nộp báo cáo chờ duyệt.`,
        tag: `t09-debrief-${d.id}`,
        url: '/',
      },
    });
  }

  // 3a. Expedition returned safely
  const returnRows = db.db
    .prepare('SELECT id, expedition_id, report_json FROM return_reports WHERE world_id=?')
    .all(worldId) as any[];
  for (const r of returnRows) {
    if (before.returnReportIds.has(String(r.id))) continue;
    const rep = safeJson<any>(r.report_json, {});
    const scavName = rep.scavenger_name || 'Nhân sự';
    const zoneName = rep.zone_name || 'thực địa';
    candidates.push({
      eventKey: `exp_returned:${r.id}`,
      payload: {
        title: 'Trạm 09 — Tổ thám hiểm đã về trạm',
        body: `${scavName} đã hoàn tất chuyến đi tại ${zoneName} và trở về Trạm 09.`,
        tag: `t09-return-${r.expedition_id}`,
        url: '/',
      },
    });
  }

  // 3b. Scavenger died
  const deadRows = db.db
    .prepare("SELECT id, scavenger_id, zone_id FROM expeditions WHERE world_id=? AND phase='FAILED_DEAD'")
    .all(worldId) as any[];
  for (const exp of deadRows) {
    if (before.deadExpIds.has(String(exp.id))) continue;
    const scavName = scavNameById.get(String(exp.scavenger_id)) || 'Nhân sự';
    const zoneName = zones[exp.zone_id]?.name || exp.zone_id;
    candidates.push({
      eventKey: `scav_dead:${exp.id}`,
      payload: {
        title: 'Trạm 09 — BÁO ĐỘNG HY SINH',
        body: `KHẨN: ${scavName} đã hy sinh tại ${zoneName}.`,
        tag: `t09-dead-${exp.id}`,
        url: '/',
      },
    });
  }

  // 4. New Crisis or Stage 2 escalation
  const crisisRows = db.db
    .prepare("SELECT id, threat_system, stage FROM crises WHERE world_id=? AND status='CRISIS_PENDING'")
    .all(worldId) as any[];
  for (const c of crisisRows) {
    const prevStage = before.crisisStages.get(String(c.id));
    const stage = Number(c.stage);
    const threatDef = threats[c.threat_system];
    const crisisTitle = threatDef?.crisis_title || threatDef?.name || c.threat_system;
    if (prevStage === undefined) {
      candidates.push({
        eventKey: `crisis_new:${c.id}`,
        payload: {
          title: 'Trạm 09 — Khủng hoảng mới',
          body: `Khủng hoảng mới: ${crisisTitle} đang đe dọa Trạm 09.`,
          tag: `t09-crisis-${c.id}`,
          url: '/',
        },
      });
    } else if (prevStage < 2 && stage >= 2) {
      candidates.push({
        eventKey: `crisis_stage2:${c.id}`,
        payload: {
          title: 'Trạm 09 — Khủng hoảng leo thang Giai đoạn 2',
          body: `KHẨN: ${crisisTitle} đã trượt lên Giai đoạn 2 — cần xử lý ngay.`,
          tag: `t09-crisis-s2-${c.id}`,
          url: '/',
        },
      });
    }
  }

  // 4b. New Wanderer Arrival, Internal Conflict, or Crime Case (M14)
  const newWanderers = db.db
    .prepare("SELECT id, name FROM wanderer_arrivals WHERE world_id=? AND status='PENDING'")
    .all(worldId) as any[];
  for (const w of newWanderers) {
    if (before.pendingWandererIds.has(String(w.id))) continue;
    candidates.push({
      eventKey: `wanderer_new:${w.id}`,
      payload: {
        title: 'Trạm 09 — Người xin trú tại cửa hầm',
        body: `${w.name} đang chờ Trạm trưởng duyệt cho gia nhập Trạm 09.`,
        tag: `t09-wanderer-${w.id}`,
        url: '/',
      },
    });
  }
  const newConflicts = db.db
    .prepare("SELECT id, title FROM internal_conflicts WHERE world_id=? AND status='PENDING'")
    .all(worldId) as any[];
  for (const cf of newConflicts) {
    if (before.pendingConflictIds.has(String(cf.id))) continue;
    candidates.push({
      eventKey: `conflict_new:${cf.id}`,
      payload: {
        title: 'Trạm 09 — Xung đột nội bộ mới',
        body: `Cần xử lý: ${cf.title}`,
        tag: `t09-conflict-${cf.id}`,
        url: '/',
      },
    });
  }
  const newCases = db.db
    .prepare("SELECT id, title FROM crime_cases WHERE world_id=? AND status='OPEN'")
    .all(worldId) as any[];
  for (const cs of newCases) {
    if (before.openCrimeCaseIds.has(String(cs.id))) continue;
    candidates.push({
      eventKey: `crime_new:${cs.id}`,
      payload: {
        title: 'Trạm 09 — Hồ sơ Tư pháp mới',
        body: `Vụ án mới cần điều tra & xét xử: ${cs.title}`,
        tag: `t09-crime-${cs.id}`,
        url: '/',
      },
    });
  }

  // 4b. Urgent 24h Ultimatum push alert
  const newUltimatums = db.db
    .prepare("SELECT id, title, unrest_at_trigger FROM unrest_ultimatums WHERE world_id=? AND status='PENDING'")
    .all(worldId) as any[];
  for (const u of newUltimatums) {
    if (before.pendingUltimatumIds.has(String(u.id))) continue;
    candidates.push({
      eventKey: `ultimatum_new:${u.id}`,
      payload: {
        title: 'KHẨN CẤP · TỐI HẬU THƯ 24H TRẠM 09',
        body: `Bất mãn chạm ${u.unrest_at_trigger}%! Phản hồi trong 24 giờ trước khi nổ Đảo chính lật đổ.`,
        tag: `t09-ultimatum-${u.id}`,
        url: '/',
      },
    });
  }

  // 4c. M16 Lifecycle Push Alerts: F2 Birth, Critical Illness, Natural Death
  const newBabies = db.db
    .prepare("SELECT id, name FROM residents WHERE world_id=? AND life_stage='INFANT'")
    .all(worldId) as any[];
  for (const b of newBabies) {
    if (before.f2BabyIds.has(String(b.id))) continue;
    candidates.push({
      eventKey: `f2_born:${b.id}`,
      payload: {
        title: 'Trạm 09 — Tin vui Thế hệ F2 chào đời!',
        body: `${b.name} vừa chào đời ngay trong boong-ke Trạm 09.`,
        tag: `t09-f2-born-${b.id}`,
        url: '/',
      },
    });
  }
  const newCritIll = db.db
    .prepare("SELECT id, name FROM residents WHERE world_id=? AND status IN ('ACTIVE','INJURED') AND illness_state='CRITICAL'")
    .all(worldId) as any[];
  for (const r of newCritIll) {
    if (before.criticalIllResidentIds.has(String(r.id))) continue;
    candidates.push({
      eventKey: `ill_crit:${r.id}`,
      payload: {
        title: 'KHẨN · Cư dân lâm bệnh nguy kịch',
        body: `${r.name} đang trong tình trạng nguy kịch — cần điều trị ngay!`,
        tag: `t09-ill-${r.id}`,
        url: '/',
      },
    });
  }
  const newDeadRes = db.db
    .prepare("SELECT id, name FROM residents WHERE world_id=? AND status='DEAD'")
    .all(worldId) as any[];
  for (const d of newDeadRes) {
    if (before.deadResidentIds.has(String(d.id))) continue;
    candidates.push({
      eventKey: `res_dead:${d.id}`,
      payload: {
        title: 'Trạm 09 — Tin buồn cộng đồng',
        body: `${d.name} đã qua đời tại boong-ke Trạm 09.`,
        tag: `t09-dead-${d.id}`,
        url: '/',
      },
    });
  }

  // 5. Resource shortage threshold (<= 0)
  const res = db.db
    .prepare('SELECT water, food, power, water_stasis, food_stasis, power_stasis FROM base_resources WHERE world_id=?')
    .get(worldId) as any;
  if (res) {
    const dayKey = new Date(nowMs + 3_600_000).toISOString().slice(0, 10);
    const checks: Array<{ key: 'water' | 'food' | 'power'; label: string; value: number; inStasis: boolean }> = [
      { key: 'water', label: 'Nước', value: Number(res.water), inStasis: Boolean(res.water_stasis) || Number(res.water) <= 0 },
      { key: 'food', label: 'Lương thực', value: Number(res.food), inStasis: Boolean(res.food_stasis) || Number(res.food) <= 0 },
      { key: 'power', label: 'Điện', value: Number(res.power), inStasis: Boolean(res.power_stasis) || Number(res.power) <= 0 },
    ];
    for (const item of checks) {
      if (item.inStasis && !before.stasis[item.key]) {
        candidates.push({
          eventKey: `stasis:${item.key}:${dayKey}`,
          payload: {
            title: 'Trạm 09 — Cạn kiệt tài nguyên (0)',
            body: `${item.label} đã cạn kiệt (0/100) — Trạm đang suy kiệt & tăng Bất mãn, hãy tiếp tế ngay!`,
            tag: `t09-stasis-${item.key}`,
            url: '/',
          },
        });
      }
    }
  }

  // 6. Completed building upgrade or craft job
  const completedJobs = db.db
    .prepare(
      "SELECT id, job_type, target_id, target_level, quantity, meta_json FROM station_jobs WHERE world_id=? AND status='COMPLETED'"
    )
    .all(worldId) as any[];
  for (const job of completedJobs) {
    if (before.completedJobIds.has(String(job.id))) continue;
    const meta = safeJson<any>(job.meta_json, {});
    if (job.job_type === 'UPGRADE') {
      const buildingName = meta.building_name || buildings[job.target_id]?.name || job.target_id;
      candidates.push({
        eventKey: `job_done:${job.id}`,
        payload: {
          title: 'Trạm 09 — Hoàn tất nâng cấp công trình',
          body: `Đã hoàn tất nâng cấp ${buildingName} lên cấp ${job.target_level}.`,
          tag: `t09-upgrade-${job.target_id}`,
          url: '/',
        },
      });
    } else {
      const outItem = meta.output_item || job.target_id;
      const itemName = items[outItem]?.name || outItem;
      const qty = Number(meta.output_qty ?? job.quantity ?? 1);
      candidates.push({
        eventKey: `job_done:${job.id}`,
        payload: {
          title: 'Trạm 09 — Xưởng đã chế tạo xong',
          body: `Xưởng đã chế tạo xong ${itemName} ×${qty}.`,
          tag: `t09-craft-${job.target_id}`,
          url: '/',
        },
      });
    }
  }

  // 7. Completed Shortwave / World News Signal missions
  const resolvedNewsRows = db.db
    .prepare("SELECT id, encounter_title, outcome_json FROM world_news_signals WHERE world_id=? AND status='RESOLVED'")
    .all(worldId) as any[];
  for (const sig of resolvedNewsRows) {
    if (before.resolvedNewsSignalIds.has(String(sig.id))) continue;
    const out = safeJson<any>(sig.outcome_json, {});
    const summary = out.summaryText || sig.encounter_title || 'Đã hoàn tất dò tín hiệu sóng ngắn.';
    candidates.push({
      eventKey: `news_signal_done:${sig.id}`,
      payload: {
        title: 'Trạm 09 — Hoàn tất nhiệm vụ Sóng ngắn',
        body: `${sig.encounter_title || 'Tín hiệu Đài 09'}: ${summary}`.slice(0, 180),
        tag: `t09-news-${sig.id}`,
        url: '/',
      },
    });
  }

  if (!candidates.length) return [];

  // Atomically reserve event_keys so each event dispatches at most once
  const reserved: QueuedPushNotification[] = [];
  const insertStmt = db.db.prepare(
    'INSERT OR IGNORE INTO push_dispatched_keys(event_key, world_id, dispatched_at_utc_ms) VALUES(?, ?, ?)'
  );
  db.transaction(() => {
    for (const c of candidates) {
      const r = insertStmt.run(c.eventKey, worldId, nowMs);
      if (Number(r.changes) > 0) reserved.push(c);
    }
  });
  return reserved;
}

export function createPushService(
  db: GameDatabase,
  options?: { sender?: PushSender; now?: () => number }
) {
  const nowFn = options?.now ?? Date.now;
  const vapid = ensureVapidKeys(db, nowFn());
  const sender: PushSender =
    options?.sender ??
    ((sub, payload, opts) => webpush.sendNotification(sub, payload, opts));
  const inflight = new Set<Promise<unknown>>();

  function subscribe(input: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
    userAgent?: string;
  }) {
    const now = nowFn();
    db.db
      .prepare(
        `INSERT INTO push_subscriptions(endpoint, p256dh, auth, user_agent, created_at_utc_ms, updated_at_utc_ms, enabled)
         VALUES(?, ?, ?, ?, ?, ?, 1)
         ON CONFLICT(endpoint) DO UPDATE SET
           p256dh = excluded.p256dh,
           auth = excluded.auth,
           user_agent = excluded.user_agent,
           updated_at_utc_ms = excluded.updated_at_utc_ms,
           enabled = 1`
      )
      .run(input.endpoint, input.keys.p256dh, input.keys.auth, String(input.userAgent ?? '').slice(0, 300), now, now);
    return { subscribed: true, endpoint: input.endpoint };
  }

  function unsubscribe(endpoint: string) {
    const r = db.db.prepare('DELETE FROM push_subscriptions WHERE endpoint=?').run(endpoint);
    return { unsubscribed: true, removed: Number(r.changes) };
  }

  function listSubscriptions(): PushSubscriptionRecord[] {
    return db.db
      .prepare('SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE enabled=1')
      .all() as unknown as PushSubscriptionRecord[];
  }

  async function sendPayloadToAll(payload: PushPayload): Promise<PushSendResult> {
    const subs = listSubscriptions();
    if (!subs.length) return { total: 0, sent: 0, failed: 0, removed: 0 };

    let sent = 0;
    let failed = 0;
    let removed = 0;
    const serialized = JSON.stringify(payload);

    await Promise.all(
      subs.map(async sub => {
        try {
          await sender(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            serialized,
            { vapidDetails: vapid, TTL: 3600 }
          );
          sent += 1;
        } catch (err: any) {
          failed += 1;
          const status = Number(err?.statusCode ?? err?.status ?? 0);
          if (status === 404 || status === 410) {
            try {
              const del = db.db.prepare('DELETE FROM push_subscriptions WHERE endpoint=?').run(sub.endpoint);
              if (Number(del.changes) > 0) removed += 1;
            } catch {
              /* ignore if db already closed */
            }
          }
        }
      })
    );

    return { total: subs.length, sent, failed, removed };
  }

  function enqueueBatch(items: QueuedPushNotification[]): void {
    if (!items.length) return;
    const task = (async () => {
      for (const item of items) {
        await sendPayloadToAll(item.payload);
      }
    })();
    inflight.add(task);
    task.finally(() => inflight.delete(task));
  }

  async function flush(): Promise<void> {
    while (inflight.size > 0) {
      await Promise.allSettled([...inflight]);
    }
  }

  async function sendTestNotification(): Promise<PushSendResult> {
    return sendPayloadToAll({
      title: 'Trạm 09 — Kiểm tra tín hiệu',
      body: 'Trạm 09: Tín hiệu kết nối thiết bị chỉ huy ổn định.',
      tag: 't09-test',
      url: '/',
    });
  }

  return {
    vapidPublicKey: vapid.publicKey,
    subscribe,
    unsubscribe,
    listSubscriptions,
    sendPayloadToAll,
    enqueueBatch,
    flush,
    sendTestNotification,
  };
}
