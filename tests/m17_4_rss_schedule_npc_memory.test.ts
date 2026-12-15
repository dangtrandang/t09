import { describe, expect, it } from 'vitest';
import { GameDatabase } from '../src/db/connection.js';
import { bootstrapWorld } from '../src/api/app.js';
import { advanceExternalWorld } from '../src/engine/world.js';
import { getDailyRssScheduleHours, scheduleDailyRssNewsIngest } from '../src/services/newsRssIngest.js';
import {
  getExternalNpcMemories,
  openOrGetDialogueSession,
  sendDialogueMessage,
} from '../src/services/dialogueEngine.js';
import { readIngestSettings, saveIngestSettings } from '../src/services/ingestSettings.js';

describe('M17.4: 3x/day Random RSS Scheduler, NPC Walk-out, Persistent NPC Memory & Trust Redemption', () => {
  it('1. Generates 3 deterministic daily RSS slots (morning/afternoon/evening) and respects rss_enabled toggle', () => {
    const [h0, h1, h2] = getDailyRssScheduleHours('station-09-seed', '2026-12-15');
    expect(h0).toBeGreaterThanOrEqual(6);
    expect(h0).toBeLessThanOrEqual(11.5);
    expect(h1).toBeGreaterThanOrEqual(12.5);
    expect(h1).toBeLessThanOrEqual(17.5);
    expect(h2).toBeGreaterThanOrEqual(18.5);
    expect(h2).toBeLessThanOrEqual(23);

    const db = new GameDatabase(':memory:');
    const now = new Date(2026, 11, 15, 23, 30, 0).getTime();
    const worldId = bootstrapWorld(db, now);

    // Disabled by default -> returns false
    expect(scheduleDailyRssNewsIngest(db, worldId, now)).toBe(false);

    // Enable RSS -> fires when due slots > existing count
    const cur = readIngestSettings(db, worldId);
    saveIngestSettings(db, { ...cur, rss_enabled: true }, now);
    const mockFetch = async () =>
      new Response(
        '<rss><channel><item><title>Mất điện diện rộng tại cảng</title><description>Trạm biến áp quá tải.</description><link>https://example.com/1</link></item></channel></rss>',
        { status: 200, headers: { 'content-type': 'application/xml' } },
      );
    expect(scheduleDailyRssNewsIngest(db, worldId, now, { fetchFn: mockFetch as any })).toBe(true);
    db.close();
  });

  it('2. Walk-out declines offer, lowers trust (-8), raises Red Crow raider pressure (+10), and saves NPC memory; apology rebuilds trust (+5)', async () => {
    const db = new GameDatabase(':memory:');
    const now = Date.UTC(2026, 11, 15, 10, 0, 0);
    const worldId = bootstrapWorld(db, now);
    advanceExternalWorld(db, worldId, now);

    const offerRowId = 'red_crow:crow_cell:m174';
    db.db
      .prepare("INSERT OR REPLACE INTO npc_offers(id, world_id, npc_id, offer_id, expires_at_utc_ms, status, created_at_utc_ms) VALUES(?,?,?,?,?,'ACTIVE',?)")
      .run(offerRowId, worldId, 'red_crow', 'crow_cell', now + 12 * 3_600_000, now);
    db.db.prepare("UPDATE external_npcs SET trust_score=-20, attitude='NEUTRAL' WHERE world_id=? AND npc_id='red_crow'").run(worldId);
    const pressureBefore = Number(
      (db.db.prepare("SELECT pressure FROM threat_states WHERE world_id=? AND threat_system='roaming_raiders'").get(worldId) as any)?.pressure ?? 0,
    );

    // 1) Commander chases Red Crow away
    const sess1 = openOrGetDialogueSession(
      db,
      worldId,
      { sessionType: 'NPC_NEGOTIATION', targetId: 'red_crow', contextRefId: offerRowId },
      now,
    );
    const walkoutRes = await sendDialogueMessage(db, worldId, sess1.id, 'Đuổi đi! Không giao dịch với bọn mày nữa!', now + 1000);
    expect(walkoutRes.auto_closed).toBe(true);
    expect(walkoutRes.stat_delta).toBe(-8);

    const offerAfter = db.db.prepare('SELECT status FROM npc_offers WHERE id=?').get(offerRowId) as any;
    expect(offerAfter.status).toBe('DECLINED');

    const crowAfter = db.db.prepare("SELECT trust_score, attitude FROM external_npcs WHERE world_id=? AND npc_id='red_crow'").get(worldId) as any;
    expect(crowAfter.trust_score).toBe(-28);
    expect(crowAfter.attitude).toBe('HOSTILE');

    const pressureAfter = Number(
      (db.db.prepare("SELECT pressure FROM threat_states WHERE world_id=? AND threat_system='roaming_raiders'").get(worldId) as any)?.pressure ?? 0,
    );
    expect(pressureAfter).toBe(Math.min(150, pressureBefore + 10));

    // Memory recorded for Red Crow
    const mems = getExternalNpcMemories(db, worldId, 'red_crow');
    expect(mems.some((m) => m.text.includes('đuổi đi'))).toBe(true);

    // 2) Next encounter: HOSTILE blocks discounts, but apologizing rebuilds trust (+5 -> -23, back to NEUTRAL!)
    const offerRowId2 = 'red_crow:crow_cell:m174-2';
    db.db
      .prepare("INSERT OR REPLACE INTO npc_offers(id, world_id, npc_id, offer_id, expires_at_utc_ms, status, created_at_utc_ms) VALUES(?,?,?,?,?,'ACTIVE',?)")
      .run(offerRowId2, worldId, 'red_crow', 'crow_cell', now + 24 * 3_600_000, now + 5000);

    const sess2 = openOrGetDialogueSession(
      db,
      worldId,
      { sessionType: 'NPC_NEGOTIATION', targetId: 'red_crow', contextRefId: offerRowId2 },
      now + 6000,
    );
    expect(sess2.memories.length).toBeGreaterThan(0);

    const apologyRes = await sendDialogueMessage(
      db,
      worldId,
      sess2.id,
      'Lần trước tôi hơi nóng nảy — cho tôi xin lỗi, Trạm 09 muốn làm hòa và làm ăn sòng phẳng lại.',
      now + 7000,
    );
    expect(apologyRes.stat_effect_applied).toBe(true);
    expect(apologyRes.stat_delta).toBe(5);
    expect(apologyRes.bargain_applied).toBe(false); // Still HOSTILE before apology took effect

    const crowRedeemed = db.db.prepare("SELECT trust_score, attitude FROM external_npcs WHERE world_id=? AND npc_id='red_crow'").get(worldId) as any;
    expect(crowRedeemed.trust_score).toBe(-23);
    expect(crowRedeemed.attitude).toBe('NEUTRAL');
    const memsAfter = getExternalNpcMemories(db, worldId, 'red_crow');
    expect(memsAfter.some((m) => m.text.includes('xin lỗi'))).toBe(true);
    db.close();
  });
});
