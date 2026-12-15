import { describe, expect, it } from 'vitest';
import { GameDatabase } from '../src/db/connection.js';
import { bootstrapWorld } from '../src/api/app.js';
import { advanceExternalWorld, tradeWithNpc } from '../src/engine/world.js';
import {
  broadcastBunkerSpeech,
  openOrGetDialogueSession,
  parseStreamDeltaMarker,
  sendDialogueMessage,
  streamDialogueMessage,
} from '../src/services/dialogueEngine.js';
import { extractSseDeltaFromLine, streamLlmText } from '../src/services/llmClient.js';
import { getUltimatumOptionsPreview } from '../src/engine/unrest.js';
import { getCommunityState } from '../src/engine/residents.js';
import { calcScavengerProfile, getRadiationStatus, previewExpedition } from '../src/engine/expedition.js';
import { GEAR_RARITY_LABELS, ITEM_FALLBACK_LABELS, localizeItemOrResource } from '../web/src/lib/i18n.js';

describe('M17.2: Real NPC Bargaining, Bunker Broadcast, Crackdown Forces, SSE Stream & i18n', () => {
  it('1. NPC negotiation really lowers npc_offers cost via give_override_json and tradeWithNpc deducts discounted qty', async () => {
    const db = new GameDatabase(':memory:');
    const now = Date.UTC(2026, 11, 15, 10, 0, 0);
    const worldId = bootstrapWorld(db, now);
    advanceExternalWorld(db, worldId, now);

    // Ensure old_hung has active offer hung_parts (original give: scrap_metal x4 -> electronic_parts x2)
    const offerRowId = `old_hung:hung_parts:test`;
    db.db
      .prepare(
        "INSERT OR REPLACE INTO npc_offers(id, world_id, npc_id, offer_id, expires_at_utc_ms, status, created_at_utc_ms) VALUES(?,?,?,?,?,'ACTIVE',?)",
      )
      .run(offerRowId, worldId, 'old_hung', 'hung_parts', now + 12 * 3_600_000, now);
    db.db
      .prepare("INSERT OR REPLACE INTO inventory_items(world_id, item_id, quantity) VALUES(?, 'scrap_metal', 3)")
      .run(worldId);

    // Before bargaining, player only has 3 scrap_metal (original requires 4)
    expect(() => tradeWithNpc(db, worldId, 'old_hung', 'hung_parts', now)).toThrow(/Insufficient scrap_metal/);

    const sess = openOrGetDialogueSession(
      db,
      worldId,
      { sessionType: 'NPC_NEGOTIATION', targetId: 'old_hung', contextRefId: offerRowId },
      now,
    );
    expect(sess.active_offer?.row_id).toBe(offerRowId);
    expect(sess.active_offer?.can_afford).toBe(false);

    const turn = await sendDialogueMessage(
      db,
      worldId,
      sess.id,
      'Lão Hùng ơi, Trạm 09 luôn giữ lời sòng phẳng — có thể bớt nhẹ 1 món phế liệu cho kèo này không?',
      now + 1000,
    );
    expect(turn.bargain_applied).toBe(true);
    expect(turn.session.active_offer?.negotiated).toBe(true);
    expect(turn.session.active_offer?.effective_give.scrap_metal).toBe(3);
    expect(turn.session.active_offer?.can_afford).toBe(true);

    // Now tradeWithNpc succeeds using the discounted give_override_json (3 scrap_metal)!
    const tradeRes = tradeWithNpc(db, worldId, 'old_hung', 'hung_parts', now + 2000);
    expect(tradeRes.negotiated).toBe(true);
    expect(tradeRes.give.scrap_metal).toBe(3);
    const leftScrap = (
      db.db.prepare("SELECT quantity FROM inventory_items WHERE world_id=? AND item_id='scrap_metal'").get(worldId) as any
    )?.quantity;
    expect(leftScrap).toBe(0);
    db.close();
  });

  it('2. Bunker Intercom Broadcast works with 1x/survival-day cooldown and selects 2-3 residents wanting to meet', async () => {
    const db = new GameDatabase(':memory:');
    const now = Date.UTC(2026, 11, 15, 10, 0, 0);
    const worldId = bootstrapWorld(db, now);
    db.db.prepare('UPDATE worlds SET unrest=30 WHERE id=?').run(worldId);

    const commBefore = getCommunityState(db, worldId, now);
    const meetingCount = commBefore.residents.filter((r: any) => r.wants_meeting).length;
    expect(meetingCount).toBeGreaterThanOrEqual(2);
    expect(meetingCount).toBeLessThanOrEqual(3);
    expect(commBefore.bunker_broadcast.can_broadcast_today).toBe(true);

    const res = await broadcastBunkerSpeech(
      db,
      worldId,
      'Anh chị em yên tâm, tôi cam kết chia khẩu phần công bằng minh bạch và bảo vệ boong-ke!',
      now,
    );
    expect(res.reactions.length).toBeGreaterThanOrEqual(2);
    expect(res.unrest_delta).toBeLessThan(0);
    expect(res.unrest_after).toBeLessThan(30);

    // Cooldown enforced on same survival day
    await expect(
      broadcastBunkerSpeech(db, worldId, 'Phát biểu lần hai trong cùng một ngày', now + 60_000),
    ).rejects.toThrow(/giới hạn 1 lần\/ngày/i);

    const commAfter = getCommunityState(db, worldId, now + 60_000);
    expect(commAfter.bunker_broadcast.can_broadcast_today).toBe(false);
    expect(commAfter.bunker_broadcast.last_result?.message).toContain('khẩu phần công bằng');
    db.close();
  });

  it('3. Ultimatum crackdown preview transparently counts loyal GUARD (loyalty>=60), IDLE Scavengers (morale>=55), and Defense', () => {
    const db = new GameDatabase(':memory:');
    const now = Date.UTC(2026, 11, 15, 10, 0, 0);
    const worldId = bootstrapWorld(db, now);

    // Reset roles first, then assign 1 loyal guard (loyalty 80) and 1 disloyal guard (loyalty 35)
    db.db.prepare("UPDATE residents SET job_role='FARM_WATER', loyalty=50 WHERE world_id=?").run(worldId);
    const residents = db.db.prepare('SELECT id FROM residents WHERE world_id=? ORDER BY id ASC').all(worldId) as any[];
    db.db.prepare("UPDATE residents SET job_role='GUARD', loyalty=80 WHERE id=?").run(residents[0].id);
    db.db.prepare("UPDATE residents SET job_role='GUARD', loyalty=35 WHERE id=?").run(residents[1].id);

    // Set 1 IDLE scavenger with morale 70 (counts) and 1 ON_EXPEDITION scavenger (excluded)
    const scavs = db.db.prepare('SELECT id FROM scavengers WHERE world_id=? ORDER BY id ASC').all(worldId) as any[];
    db.db.prepare("UPDATE scavengers SET status='IDLE', morale=70, hp=80 WHERE id=?").run(scavs[0].id);
    db.db.prepare("UPDATE scavengers SET status='ON_EXPEDITION', morale=90, hp=80 WHERE id=?").run(scavs[1].id);
    db.db.prepare('UPDATE base_resources SET defense=40 WHERE world_id=?').run(worldId);

    const preview = getUltimatumOptionsPreview(db, worldId);
    expect(preview.crackdown_forces.loyal_guards).toBe(1);
    expect(preview.crackdown_forces.disloyal_guards).toBe(1);
    expect(preview.crackdown_forces.idle_scavenger_guards).toBe(1);
    expect(preview.crackdown_forces.away_scavengers).toBe(1);
    expect(preview.crackdown_forces.defense).toBe(40);
    expect(preview.crackdown_forces.likely_success).toBe(true);

    const crackdownOpt = preview.options.find((o) => o.id === 'CRACKDOWN')!;
    expect(crackdownOpt.summary).toContain('1 Bảo vệ trung thành');
    expect(crackdownOpt.summary).toContain('1 Scavenger cận vệ');
    expect(crackdownOpt.summary).toContain('Thủ 40');
    db.close();
  });

  it('4. SSE streaming parses OpenAI & Gemini chunks, strips [DELTA:s,p] marker, and falls back smoothly offline', async () => {
    // OpenAI SSE chunk extraction
    expect(
      extractSseDeltaFromLine('openai_compatible', 'data: {"choices":[{"delta":{"content":"Xin chào "}}]}'),
    ).toBe('Xin chào ');
    // Gemini SSE chunk extraction
    expect(
      extractSseDeltaFromLine('gemini', 'data: {"candidates":[{"content":{"parts":[{"text":"Trạm 09"}]}}]}'),
    ).toBe('Trạm 09');

    // Marker parser
    const parsed = parseStreamDeltaMarker('Cảm ơn Trạm trưởng đã lắng nghe.\n[DELTA:4,12]');
    expect(parsed.cleanReply).toBe('Cảm ơn Trạm trưởng đã lắng nghe.');
    expect(parsed.sentimentDelta).toBe(4);
    expect(parsed.persuasionDelta).toBe(12);

    // Mock SSE streamLlmText
    const encoder = new TextEncoder();
    const mockFetch = async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Ổn thôi, "}}]}\n\n'));
            controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"tôi nghe đây.\\n[DELTA:3,8]"}}]}\n\n'));
            controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            controller.close();
          },
        }),
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      );

    const chunks: string[] = [];
    const sRes = await streamLlmText('sys', 'user', (c) => chunks.push(c), {
      config: { provider: 'openai_compatible', baseUrl: 'http://localhost:9999/v1', model: 'test-model' },
      fetchFn: mockFetch as any,
    });
    expect(sRes.error).toBeNull();
    expect(chunks.join('')).toContain('Ổn thôi, tôi nghe đây.');

    // End-to-end streamDialogueMessage with offline fallback (LLM disabled)
    const db = new GameDatabase(':memory:');
    const now = Date.UTC(2026, 11, 15, 10, 0, 0);
    const worldId = bootstrapWorld(db, now);
    const scav = db.db.prepare('SELECT id FROM scavengers WHERE world_id=? LIMIT 1').get(worldId) as any;
    const sess = openOrGetDialogueSession(db, worldId, { sessionType: 'SCAVENGER_CHAT', targetId: scav.id }, now);

    const streamedPieces: string[] = [];
    const turn = await streamDialogueMessage(
      db,
      worldId,
      sess.id,
      'Cảm ơn bạn đã vất vả, cố lên nhé!',
      now + 1000,
      (c) => streamedPieces.push(c),
    );
    expect(streamedPieces.join('').length).toBeGreaterThan(10);
    expect(turn.stat_effect_applied).toBe(true);
    expect(turn.stat_delta).toBeGreaterThanOrEqual(4);
    expect(turn.field_intel).toContain('Manh mối thực địa');
    expect(turn.prompt_chars).toBeLessThanOrEqual(2400);
    db.close();
  });

  it('5. Localizes base resources (water, food, power, defense), rad_detox and gear rarities without raw English keys', () => {
    expect(localizeItemOrResource('water')).toBe('Nước');
    expect(localizeItemOrResource('food')).toBe('Lương thực');
    expect(localizeItemOrResource('power')).toBe('Điện năng');
    expect(localizeItemOrResource('defense')).toBe('Phòng thủ');
    expect(localizeItemOrResource('rad_detox')).toBe('Thuốc giải xạ');
    expect(ITEM_FALLBACK_LABELS.water).toBe('Nước');
    expect(ITEM_FALLBACK_LABELS.food).toBe('Lương thực');
    expect(GEAR_RARITY_LABELS.COMMON).toBe('Phổ thông');
    expect(GEAR_RARITY_LABELS.RARE).toBe('Hiếm');
  });

  it('6. M17.3: Radiation applies 4-tier penalties (30/60/90+) and blocks expedition at >=90; NPC +1 receive bargain syncs reply & offer', async () => {
    expect(getRadiationStatus(10).tier).toBe('SAFE');
    expect(getRadiationStatus(45).powerPenaltyPct).toBe(15);
    expect(getRadiationStatus(70).powerPenaltyPct).toBe(30);
    expect(getRadiationStatus(92).blocksExpedition).toBe(true);

    const db = new GameDatabase(':memory:');
    const now = Date.UTC(2026, 11, 15, 10, 0, 0);
    const worldId = bootstrapWorld(db, now);
    advanceExternalWorld(db, worldId, now);

    const scav = db.db.prepare('SELECT * FROM scavengers WHERE world_id=? LIMIT 1').get(worldId) as any;
    const baseProf = calcScavengerProfile(db, worldId, { ...scav, radiation: 0 });
    const mildProf = calcScavengerProfile(db, worldId, { ...scav, radiation: 45 });
    expect(mildProf.combatPower).toBeLessThan(baseProf.combatPower);

    db.db.prepare('UPDATE scavengers SET radiation=95 WHERE id=?').run(scav.id);
    const prev = previewExpedition(db, worldId, scav.id, 'old_tenement');
    expect(prev.blocked).toBe(true);
    expect(prev.blockReasons.some((r) => r.includes('Nguy kịch phóng xạ'))).toBe(true);

    // NPC +1 receive bargain ("không, phải 3 cell" on crow_cell: 3 canned_food -> 2 battery_cell)
    const crowRowId = 'red_crow:crow_cell:test';
    db.db
      .prepare("INSERT OR REPLACE INTO npc_offers(id, world_id, npc_id, offer_id, expires_at_utc_ms, status, created_at_utc_ms) VALUES(?,?,?,?,?,'ACTIVE',?)")
      .run(crowRowId, worldId, 'red_crow', 'crow_cell', now + 12 * 3_600_000, now);
    db.db.prepare("UPDATE external_npcs SET trust_score=10 WHERE world_id=? AND npc_id='red_crow'").run(worldId);

    const sess = openOrGetDialogueSession(db, worldId, { sessionType: 'NPC_NEGOTIATION', targetId: 'red_crow', contextRefId: crowRowId }, now);
    const turn = await sendDialogueMessage(db, worldId, sess.id, 'không, phải 3 cell pin mới đổi', now + 1000);
    expect(turn.bargain_applied).toBe(true);
    expect(turn.session.active_offer?.effective_receive.battery_cell).toBe(3);
    expect(turn.session.active_offer?.effective_give.canned_food).toBe(4);
    expect(turn.reply).toContain('3');

    // Diverse resident meeting topics even under high unrest
    db.db.prepare('UPDATE worlds SET unrest=50 WHERE id=?').run(worldId);
    const comm = getCommunityState(db, worldId, now);
    const topics = comm.residents.filter((r: any) => r.wants_meeting).map((r: any) => r.meeting_topic);
    expect(topics.length).toBeGreaterThanOrEqual(2);
    expect(new Set(topics).size).toBe(topics.length);
    db.close();
  });
});
