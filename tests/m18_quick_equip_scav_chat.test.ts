import { describe, expect, it } from 'vitest';
import { GameDatabase } from '../src/db/connection.js';
import { buildServer } from '../src/api/app.js';
import { parseStreamDeltaMarker } from '../src/services/dialogueEngine.js';

describe('M18 quick-equip, unequip-all & scavenger chat', () => {
  it('quick-equips best unbroken gear from warehouse and unequips all cleanly', async () => {
    const db = new GameDatabase(':memory:');
    const app = buildServer({ db });
    try {
      const stateRes = await app.inject({ method: 'GET', url: '/api/state' });
      expect(stateRes.statusCode).toBe(200);
      const state = JSON.parse(stateRes.body);
      const worldId = state.world.id as string;
      const scav = state.roster.scavengers.find((s: any) => s.id === 'scav-cautious') ?? state.roster.scavengers[0];

      // Add stronger weapon, helmet, boots, and a broken high-rarity weapon in warehouse
      db.db.prepare(
        `INSERT INTO gear_items(id,world_id,slot,name,rarity,durability,max_durability,affixes_json,is_equipped_by)
         VALUES
         ('gear-rifle','${worldId}','weapon','Súng trường chế','RARE',30,30,'{"combat_power":18}',NULL),
         ('gear-broken-epic','${worldId}','weapon','Pháo hỏng','EPIC',0,30,'{"combat_power":40}',NULL),
         ('gear-helm','${worldId}','helmet','Mũ chống bụi','UNCOMMON',25,25,'{"rad_resist":8}',NULL),
         ('gear-boots','${worldId}','boots','Ủng tuần tra','COMMON',20,20,'{"speed_pct":6}',NULL)`
      ).run();

      const qeRes = await app.inject({
        method: 'POST',
        url: '/api/actions/station/quick-equip',
        payload: { scavengerId: scav.id },
      });
      expect(qeRes.statusCode).toBe(200);
      const qeBody = JSON.parse(qeRes.body);
      expect(qeBody.equippedCount).toBeGreaterThanOrEqual(3);

      const equipped = db.db
        .prepare('SELECT id, slot FROM gear_items WHERE world_id=? AND is_equipped_by=?')
        .all(worldId, scav.id) as Array<{ id: string; slot: string }>;
      const bySlot = new Map(equipped.map((g) => [g.slot, g.id]));
      expect(bySlot.get('weapon')).toBe('gear-rifle');
      expect(bySlot.get('helmet')).toBe('gear-helm');
      expect(bySlot.get('boots')).toBe('gear-boots');

      // Calling quick-equip again when already wearing best returns 0
      const qeAgain = await app.inject({
        method: 'POST',
        url: '/api/actions/station/quick-equip',
        payload: { scavengerId: scav.id },
      });
      expect(qeAgain.statusCode).toBe(200);
      expect(JSON.parse(qeAgain.body).equippedCount).toBe(0);

      // Unequip all
      const uqRes = await app.inject({
        method: 'POST',
        url: '/api/actions/station/unequip-all',
        payload: { scavengerId: scav.id },
      });
      expect(uqRes.statusCode).toBe(200);
      expect(JSON.parse(uqRes.body).unequippedCount).toBeGreaterThanOrEqual(4);
      const remaining = db.db
        .prepare('SELECT COUNT(*) AS n FROM gear_items WHERE world_id=? AND is_equipped_by=?')
        .get(worldId, scav.id) as { n: number };
      expect(remaining.n).toBe(0);
    } finally {
      await app.close();
    }
  });

  it('opens and exchanges messages in SCAVENGER_CHAT session', async () => {
    const db = new GameDatabase(':memory:');
    const app = buildServer({ db });
    try {
      const state = JSON.parse((await app.inject({ method: 'GET', url: '/api/state' })).body);
      const scav = state.roster.scavengers[0];

      const openRes = await app.inject({
        method: 'POST',
        url: '/api/actions/dialogue/open',
        payload: { sessionType: 'SCAVENGER_CHAT', targetId: scav.id, contextRefId: null },
      });
      expect(openRes.statusCode).toBe(200);
      const sess = JSON.parse(openRes.body);
      expect(sess.session_type).toBe('SCAVENGER_CHAT');

      const msgRes = await app.inject({
        method: 'POST',
        url: `/api/actions/dialogue/${sess.id}/message`,
        payload: { message: 'Ngoài vùng đổ nát dạo này có dấu hiệu gì bất thường không?' },
      });
      expect(msgRes.statusCode).toBe(200);
      const turn = JSON.parse(msgRes.body);
      expect(turn.stat_effect_applied).toBe(true);
      expect(turn.field_intel).toBeTruthy();
      expect(Array.isArray(turn.session.suggested_prompts)).toBe(true);
      expect(turn.session.suggested_prompts.length).toBe(3);
      // Already-asked question must not be suggested again
      expect(turn.session.suggested_prompts).not.toContain('Ngoài vùng đổ nát dạo này có dấu hiệu gì bất thường không?');
    } finally {
      await app.close();
    }
  });

  it('parses [DELTA] and [SUGGEST] markers cleanly from LLM stream output', () => {
    const raw =
      'Vùng cảng dạo này có mùi ẩm mốc lạ, anh em cần thêm mặt nạ lọc bụi.\n[DELTA:4,5]\n[SUGGEST: Kho Trạm cần chuẩn bị thêm mặt nạ loại nào? | Bạn nghĩ khu Cảng còn an toàn không? | Anh em có đủ thuốc giải xạ chưa?]';
    const parsed = parseStreamDeltaMarker(raw);
    expect(parsed.cleanReply).toBe('Vùng cảng dạo này có mùi ẩm mốc lạ, anh em cần thêm mặt nạ lọc bụi.');
    expect(parsed.sentimentDelta).toBe(4);
    expect(parsed.persuasionDelta).toBe(5);
    expect(parsed.suggestedPrompts).toEqual([
      'Kho Trạm cần chuẩn bị thêm mặt nạ loại nào?',
      'Bạn nghĩ khu Cảng còn an toàn không?',
      'Anh em có đủ thuốc giải xạ chưa?',
    ]);

    // Be tolerant of labelled DELTA variants so model formatting never leaks into chat.
    expect(parseStreamDeltaMarker('Đối chất tiếp.\n[DELTA:-4,p:-12]').cleanReply).toBe('Đối chất tiếp.');
    expect(parseStreamDeltaMarker('[DELTA:s=-4,p=-12]').persuasionDelta).toBe(-12);
  });
});
