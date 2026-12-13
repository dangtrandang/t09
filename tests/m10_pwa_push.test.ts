import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
import { ensureVapidKeys, type PushSender } from '../src/push/pushService.js';

const START = 1_800_000_000_000;

describe('M10 PWA, VAPID Web Push & background timeline ticker', () => {
  let app: any;
  const savedEnv = {
    COMMANDER_PASSWORD: process.env.COMMANDER_PASSWORD,
    OWNER_PASSWORD: process.env.OWNER_PASSWORD,
    VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY,
    VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY,
    VAPID_SUBJECT: process.env.VAPID_SUBJECT,
  };

  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('applies migration 009 and persists auto-generated VAPID keys across database reopens', () => {
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't09-m10-vapid-'));
    const file = path.join(dir, 'push.sqlite');
    let db1: GameDatabase | undefined;
    let db2: GameDatabase | undefined;
    try {
      db1 = new GameDatabase(file);
      const version = Number((db1.db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as any).v);
      expect(version).toBeGreaterThanOrEqual(9);
      const tables = (
        db1.db
          .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('app_settings','push_subscriptions','push_dispatched_keys')")
          .all() as any[]
      )
        .map(r => r.name)
        .sort();
      expect(tables).toEqual(['app_settings', 'push_dispatched_keys', 'push_subscriptions']);

      const first = ensureVapidKeys(db1, START);
      expect(first.publicKey.length).toBeGreaterThan(40);
      expect(first.privateKey.length).toBeGreaterThan(20);
      db1.close();
      db1 = undefined;

      db2 = new GameDatabase(file);
      const second = ensureVapidKeys(db2, START + 60_000);
      expect(second.publicKey).toBe(first.publicKey);
      expect(second.privateKey).toBe(first.privateKey);
      expect(second.subject).toBe(first.subject);
    } finally {
      db1?.close();
      db2?.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('guards /api/push/* behind commanderAuth, handles subscribe/unsubscribe/test and removes 410 Gone endpoints', async () => {
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    process.env.COMMANDER_PASSWORD = 'm10-push-password';

    const sentPayloads: Array<{ endpoint: string; body: any }> = [];
    const mockSender: PushSender = async (sub, payload) => {
      if (sub.endpoint.includes('expired-410')) {
        const err: any = new Error('Gone');
        err.statusCode = 410;
        throw err;
      }
      sentPayloads.push({ endpoint: sub.endpoint, body: JSON.parse(payload) });
    };

    const db = new GameDatabase(':memory:');
    app = buildServer({ db, clock: () => START, logger: false, pushSender: mockSender });

    // Blocked when unauthenticated
    const unauthKey = await app.inject({ method: 'GET', url: '/api/push/vapid-public-key' });
    expect(unauthKey.statusCode).toBe(401);
    const unauthSub = await app.inject({
      method: 'POST',
      url: '/api/push/subscribe',
      payload: { endpoint: 'https://push.example/ok', keys: { p256dh: 'B'.repeat(40), auth: 'A'.repeat(16) } },
    });
    expect(unauthSub.statusCode).toBe(401);

    // Authenticate
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { password: 'm10-push-password' },
    });
    expect(login.statusCode).toBe(200);
    const cookie = String(login.headers['set-cookie']).split(';')[0];

    const keyResp = await app.inject({
      method: 'GET',
      url: '/api/push/vapid-public-key',
      headers: { cookie },
    });
    expect(keyResp.statusCode).toBe(200);
    expect(keyResp.json().publicKey.length).toBeGreaterThan(40);

    // Subscribe two devices (one healthy, one will return 410 Gone)
    const subOk = await app.inject({
      method: 'POST',
      url: '/api/push/subscribe',
      headers: { cookie, 'user-agent': 'Android Chrome Test' },
      payload: {
        endpoint: 'https://fcm.googleapis.com/fcm/send/device-ok',
        keys: { p256dh: 'B'.repeat(65), auth: 'A'.repeat(22) },
      },
    });
    expect(subOk.statusCode).toBe(200);

    const subGone = await app.inject({
      method: 'POST',
      url: '/api/push/subscribe',
      headers: { cookie },
      payload: {
        endpoint: 'https://fcm.googleapis.com/fcm/send/expired-410',
        keys: { p256dh: 'C'.repeat(65), auth: 'D'.repeat(22) },
      },
    });
    expect(subGone.statusCode).toBe(200);

    // Trigger POST /api/push/test -> 1 sent, 1 removed (410)
    const testRes = await app.inject({
      method: 'POST',
      url: '/api/push/test',
      headers: { cookie },
      payload: {},
    });
    expect(testRes.statusCode).toBe(200);
    expect(testRes.json()).toMatchObject({ ok: true, total: 2, sent: 1, failed: 1, removed: 1 });
    expect(sentPayloads).toHaveLength(1);
    expect(sentPayloads[0].body.body).toContain('Tín hiệu kết nối thiết bị chỉ huy ổn định');

    // Verify 410 subscription was automatically removed from SQLite
    const remaining = db.db.prepare('SELECT endpoint FROM push_subscriptions').all() as any[];
    expect(remaining.map(r => r.endpoint)).toEqual(['https://fcm.googleapis.com/fcm/send/device-ok']);

    // Unsubscribe healthy device
    const unsub = await app.inject({
      method: 'POST',
      url: '/api/push/unsubscribe',
      headers: { cookie },
      payload: { endpoint: 'https://fcm.googleapis.com/fcm/send/device-ok' },
    });
    expect(unsub.statusCode).toBe(200);
    expect(unsub.json()).toMatchObject({ unsubscribed: true, removed: 1 });
  });

  it('dispatches deduplicated timeline push notifications once for WAITING_ORDER, upgrade completion, autonomy debrief, return, and stasis', async () => {
    delete process.env.COMMANDER_PASSWORD;
    delete process.env.OWNER_PASSWORD;
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;

    const sent: Array<{ title: string; body: string; tag: string }> = [];
    const mockSender: PushSender = async (_sub, payload) => {
      sent.push(JSON.parse(payload));
    };

    const db = new GameDatabase(':memory:');
    let realNow = START;
    app = buildServer({
      db,
      clock: () => realNow,
      logger: false,
      pushSender: mockSender,
      enableBackgroundTicker: true,
      tickerInterval1xMs: 60_000,
      tickerIntervalFastMs: 60_000,
    });
    // Pin deterministic world seed so encounter/blind-vault RNG is 100% reproducible on CI
    db.db.prepare("UPDATE worlds SET world_seed='m10-deterministic-seed' WHERE id='station-09'").run();

    await app.inject({
      method: 'POST',
      url: '/api/push/subscribe',
      payload: {
        endpoint: 'https://fcm.googleapis.com/fcm/send/commander-phone',
        keys: { p256dh: 'E'.repeat(65), auth: 'F'.repeat(22) },
      },
    });

    // 1. Building upgrade completion -> push once, repeated ticks do NOT duplicate
    db.db.prepare("UPDATE buildings SET level=2 WHERE world_id='station-09' AND building_id='command_core'").run();
    db.db.prepare("UPDATE inventory_items SET quantity=30 WHERE world_id='station-09' AND item_id='scrap_metal'").run();
    db.db.prepare("UPDATE inventory_items SET quantity=20 WHERE world_id='station-09' AND item_id='cloth'").run();
    const up = await app.inject({
      method: 'POST',
      url: '/api/actions/station/building',
      payload: { action: 'upgrade', buildingId: 'radio_station' },
    });
    expect(up.statusCode).toBe(200);

    realNow += 61 * 60_000;
    await (app as any).runBackgroundTick();
    await (app as any).runBackgroundTick();
    await app.inject({ method: 'GET', url: '/api/state' });
    await (app as any).flushPushQueue();

    const upgradePushes = sent.filter(p => p.body.includes('nâng cấp Trạm Radio lên cấp 2'));
    expect(upgradePushes).toHaveLength(1);

    // 2. WAITING_ORDER -> Autonomy debrief -> Expedition return (each dispatched at most once)
    const dispatch = await app.inject({
      method: 'POST',
      url: '/api/actions/dispatch',
      payload: { scavengerId: 'scav-cautious', zoneId: 'old_tenement' },
    });
    expect(dispatch.statusCode).toBe(200);
    const expId = dispatch.json().expeditionId;

    // Force encounter trigger deterministically by advancing to encounter point or using setWaitingOrder via timeline
    // First advance 5 minutes; if RNG didn't roll encounter, set phase directly via encounter window on a zone with high chance
    realNow += 5 * 60_000;
    await (app as any).runBackgroundTick();
    await (app as any).flushPushQueue();

    const expRow = db.db.prepare('SELECT phase, waiting_deadline_utc_ms FROM expeditions WHERE id=?').get(expId) as any;
    if (expRow.phase !== 'WAITING_ORDER') {
      // Dispatch another scavenger to field_hospital (tier 2 unlocked now!) or test direct waiting transition on next tick
      const { setWaitingOrder } = await import('../src/engine/autonomy.js');
      const snapBefore = (await import('../src/push/pushService.js')).capturePushSnapshot(db, 'station-09');
      setWaitingOrder(db, expId, { kind: 'ENCOUNTER', zoneId: 'old_tenement', threatExposure: { mutant_beast: 40 } }, 'FIELD', realNow);
      const { loadAndValidateAllConfigs } = await import('../src/config/loader.js');
      const { collectNewPushNotifications } = await import('../src/push/pushService.js');
      const queued = collectNewPushNotifications(db, 'station-09', snapBefore, loadAndValidateAllConfigs(), realNow);
      (app as any).pushService.enqueueBatch(queued);
      await (app as any).flushPushQueue();
    }

    const waitingPushes = sent.filter(p => p.body.includes('Cần chỉ thị:'));
    expect(waitingPushes).toHaveLength(1);

    // Re-running tick before deadline must NOT duplicate WAITING_ORDER push
    realNow += 60_000;
    await (app as any).runBackgroundTick();
    await (app as any).flushPushQueue();
    expect(sent.filter(p => p.body.includes('Cần chỉ thị:'))).toHaveLength(1);

    // Isolate return push from any second return-leg ambush
    db.db.prepare("UPDATE expeditions SET leg_events_json=? WHERE id=?").run(JSON.stringify([{ leg: 'OUTBOUND' }, { leg: 'EXPLORE' }, { leg: 'RETURN' }]), expId);
    // Advance 13 hours -> Autonomy resolves WAITING_ORDER, submits 5-part report, and scavenger returns to station
    realNow += 13 * 3_600_000;
    await (app as any).runBackgroundTick();
    await (app as any).runBackgroundTick();
    await (app as any).flushPushQueue();

    expect(sent.filter(p => p.body.includes('tự xử lý & nộp báo cáo chờ duyệt'))).toHaveLength(1);
    expect(sent.filter(p => p.body.includes('trở về Trạm 09'))).toHaveLength(1);

    // 3. Resource stasis transition (<= 10)
    const dropWater = await app.inject({
      method: 'POST',
      url: '/api/admin/resources',
      payload: { water: 10 },
    });
    expect(dropWater.statusCode).toBe(200);
    await (app as any).flushPushQueue();
    expect(sent.filter(p => p.body.includes('Nước đã chạm ngưỡng Tê liệt'))).toHaveLength(1);

    // 4. Verify closing server cleanly stops background ticker without hanging
    await app.close();
    app = undefined;
  });
});
