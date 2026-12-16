import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/app.js';
import { GameDatabase } from '../src/db/connection.js';
import {
  previewExpedition,
  dispatchExpedition,
  advanceExpedition,
  resolveEncounter,
  claimExpedition,
  getEncounterPreview,
} from '../src/engine/expedition.js';
import { dailyWorldTick, discoverBlindVault, claimBlindVault, decodeStoryTape, getBlindVaultAdminStats } from '../src/engine/world.js';
import { ingestRealWeather, mapOpenMeteoToWeatherCode, matchWeatherKeywordRule } from '../src/services/weatherIngest.js';
import {
  buildTemplateSignal,
  completeDueWorldNewsSignals,
  ingestNewsRssSignal,
  localizeSignalChoiceLabel,
  normalizeWorldNewsSignal,
  parseRssItems,
  resolveWorldNewsSignal,
} from '../src/services/newsRssIngest.js';
import { DeterministicRng } from '../src/engine/rng.js';
import type { FetchLike } from '../src/services/llmClient.js';

const START = 1_800_000_000_000;
const HOUR = 3_600_000;

function makeMockResponse(body: any, ok = true, status = 200) {
  const textBody = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok,
    status,
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
    text: async () => textBody,
  };
}

describe('M13: Live Weather Modifiers, RSS/LLM Signals, Story Tapes & Blind Vault', () => {
  const apps: any[] = [];
  afterEach(async () => {
    for (const app of apps.splice(0)) await app.close();
  });

  it('M13.1: applies all 5 weather modifier groups and daily threat_bias cleanly', () => {
    const db = new GameDatabase(':memory:');
    const app = buildServer({ db, clock: () => START, logger: false });
    apps.push(app);
    const worldId = 'station-09';

    // Pin deterministic seed with no blind vault surprise
    db.db.prepare("UPDATE worlds SET world_seed='m13-weather-seed' WHERE id=?").run(worldId);

    // 1) expedition_time_pct & stamina_cap_delta & effectiveRadGain in previewExpedition
    const storm = previewExpedition(db, worldId, 'scav-cautious', 'old_tenement', 'STATIC_STORM');
    const breeze = previewExpedition(db, worldId, 'scav-cautious', 'old_tenement', 'COOL_BREEZE');
    const flare = previewExpedition(db, worldId, 'scav-cautious', 'old_tenement', 'SOLAR_FLARE');

    // old_tenement base = 15m. STATIC_STORM +15% => 17m; COOL_BREEZE -10% => 14m
    expect(storm.durationMin).toBeGreaterThan(breeze.durationMin);
    expect(storm.durationMin).toBe(17);
    expect(breeze.durationMin).toBe(14);
    // SOLAR_FLARE stamina_cap_delta = -15 on Mai An (max_stamina 108 => 93)
    expect(flare.staminaCap).toBe(93);
    // TOXIC_FOG rad_per_leg_delta = +4 on old_tenement (base rad 2 => 6)
    const fog = previewExpedition(db, worldId, 'scav-cautious', 'old_tenement', 'TOXIC_FOG');
    expect(fog.effectiveRadGain).toBeGreaterThan(breeze.effectiveRadGain);

    // 2) combat_modifiers (beastPowerPct, floraRadPct, raiderAggroPct) in encounter preview & resolve
    const d1 = dispatchExpedition(db, worldId, 'scav-pragmatic', 'old_tenement', START, 'ANOMALY_SPIKE');
    db.db
      .prepare("UPDATE expeditions SET phase='WAITING_ORDER',waiting_type='FIELD',paused_at_utc_ms=?,waiting_deadline_utc_ms=?,remaining_trip_ms=600000,pending_event_json=? WHERE id=?")
      .run(START + 300_000, START + 12 * HOUR, JSON.stringify({ kind: 'ENCOUNTER', zoneId: 'old_tenement', threatId: 'mutant_beast', enemyRank: 'COMMON' }), d1.expeditionId);
    const expRow = db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(d1.expeditionId) as any;
    const dispatchRecord = JSON.parse(expRow.log_json).find((entry: any) => entry.type === 'DISPATCH');
    expect(dispatchRecord.weatherCode).toBe('ANOMALY_SPIKE');
    const encPreview = getEncounterPreview(db, worldId, expRow);
    expect(encPreview.threatRating).toBe(42);

    // Switch pending threat to mutant_flora under TOXIC_FOG (+18% floraRadPct)
    db.db
      .prepare("UPDATE expeditions SET pending_event_json=?,log_json=? WHERE id=?")
      .run(
        JSON.stringify({ kind: 'ENCOUNTER', zoneId: 'old_tenement', threatId: 'mutant_flora' }),
        JSON.stringify([{ at: START, type: 'DISPATCH', weatherCode: 'TOXIC_FOG' }]),
        d1.expeditionId
      );
    const beforeRad = Number((db.db.prepare("SELECT radiation FROM scavengers WHERE id='scav-pragmatic'").get() as any).radiation);
    const resolved = resolveEncounter(db, d1.expeditionId, 'FIGHT', START + 360_000);
    expect(resolved.result.radiationDelta).toBeGreaterThan(0);
    const afterRad = Number((db.db.prepare("SELECT radiation FROM scavengers WHERE id='scav-pragmatic'").get() as any).radiation);
    expect(afterRad).toBe(beforeRad + resolved.result.radiationDelta);

    // 3) loot_bonus_pct & rad_per_leg_delta on arrival + claim
    db.db
      .prepare("UPDATE expeditions SET phase='RETURNING',eta_return_utc_ms=?,leg_events_json=?,log_json=? WHERE id=?")
      .run(START + 900_000, JSON.stringify([{ leg: 'OUTBOUND' }, { leg: 'EXPLORE' }, { leg: 'RETURN' }]), JSON.stringify([{ at: START, type: 'DISPATCH', weatherCode: 'TOXIC_FOG' }]), d1.expeditionId);
    const arrived = advanceExpedition(db, d1.expeditionId, START + 900_000);
    expect(arrived.phase).toBe('ARRIVED_WAIT_CLAIM');
    const preClaimRad = Number((db.db.prepare("SELECT radiation FROM scavengers WHERE id='scav-pragmatic'").get() as any).radiation);
    claimExpedition(db, d1.expeditionId, START + 900_000);
    const postClaimRad = Number((db.db.prepare("SELECT radiation FROM scavengers WHERE id='scav-pragmatic'").get() as any).radiation);
    // old_tenement radiation_gain=1 + TOXIC_FOG rad_per_leg_delta=4 = +5
    expect(postClaimRad - preClaimRad).toBe(5);

    // 4) dailyWorldTick applies threat_bias
    const nextDay = START + 25 * HOUR;
    const nextDayKey = new Date(nextDay + HOUR).toISOString().slice(0, 10);
    db.db
      .prepare("INSERT OR REPLACE INTO daily_weather(world_id,day_key,weather_code,source,esp_bulletin,web_bulletin,modifiers_json,created_at_utc_ms) VALUES(?,?,'RAIDER_ALERT','OPEN_METEO','esp','web',?,?)")
      .run(
        worldId,
        nextDayKey,
        JSON.stringify({
          power_delta: 0,
          water_delta: 0,
          food_delta: 0,
          threat_bias: { mutant_beast: 0, mutant_flora: 0, roaming_raiders: 14 },
        }),
        nextDay
      );
    const raiderBefore = Number(
      (db.db.prepare("SELECT pressure FROM threat_states WHERE world_id=? AND threat_system='roaming_raiders'").get(worldId) as any)?.pressure ?? 0
    );
    dailyWorldTick(db, worldId, nextDay);
    const raiderAfter = Number(
      (db.db.prepare("SELECT pressure FROM threat_states WHERE world_id=? AND threat_system='roaming_raiders'").get(worldId) as any)?.pressure ?? 0
    );
    expect(raiderAfter).toBeGreaterThan(raiderBefore);
  });

  it('M13.2: ingests Open-Meteo real weather, falls back to RSS keywords, LLM rewrite & deterministic YAML', async () => {
    const db = new GameDatabase(':memory:');
    const app = buildServer({ db, clock: () => START, logger: false });
    apps.push(app);
    const worldId = 'station-09';

    expect(mapOpenMeteoToWeatherCode({ weather_code: 96, temperature_2m: 29, rain: 10, wind_speed_10m: 40 })).toBe('STATIC_STORM');
    expect(mapOpenMeteoToWeatherCode({ weather_code: 63, temperature_2m: 26, rain: 4.2, wind_speed_10m: 12 })).toBe('ACID_RAIN');
    expect(mapOpenMeteoToWeatherCode({ weather_code: 0, temperature_2m: 38, rain: 0, wind_speed_10m: 6 })).toBe('SOLAR_FLARE');
    expect(matchWeatherKeywordRule('Cảnh báo mưa lớn và lũ quét ven sông')).toBe('ACID_RAIN');

    // Case A: Open-Meteo success (ACID_RAIN) + LLM rewrite
    db.db.prepare('UPDATE worlds SET rss_enabled=1, llm_enabled=1 WHERE id=?').run(worldId);
    const mockOpenMeteoAndLlm: FetchLike = async url => {
      if (url.includes('open-meteo.com')) {
        return makeMockResponse({ current: { temperature_2m: 24, rain: 5.5, weather_code: 63, wind_speed_10m: 14 } });
      }
      if (url.includes('chat/completions')) {
        return makeMockResponse({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  esp_bulletin: 'Mưa axit phủ mái hầm Trạm 09. Cẩn thận đường ống.',
                  web_bulletin: 'Cảm biến ngoài trời ghi nhận cơn mưa nặng hạt tại cảng. Bụi hóa chất theo nước mưa làm chậm bước các tổ thám hiểm.',
                }),
              },
            },
          ],
        });
      }
      return makeMockResponse({}, false, 404);
    };
    const w1 = await ingestRealWeather(db, worldId, START, {
      fetchFn: mockOpenMeteoAndLlm,
      force: true,
      llmConfig: { provider: 'openai', apiKey: 'test-key', baseUrl: 'https://mock.llm/v1', model: 'gpt-4o-mini', timeoutMs: 2000 },
    });
    expect(w1.weather_code).toBe('ACID_RAIN');
    expect(w1.source).toBe('OPEN_METEO_LLM');
    expect(w1.web_bulletin).toContain('Cảm biến ngoài trời');

    // Case B: Open-Meteo fails -> RSS keyword fallback
    db.db.prepare('UPDATE worlds SET llm_enabled=0, rss_feeds_json=? WHERE id=?').run(JSON.stringify(['https://mock.rss/weather.xml']), worldId);
    const mockRssFallback: FetchLike = async url => {
      if (url.includes('open-meteo.com')) throw new Error('network down');
      return makeMockResponse('<rss><channel><item><title>Nắng nóng gay gắt và bão mặt trời</title></item></channel></rss>');
    };
    const w2 = await ingestRealWeather(db, worldId, START + 25 * HOUR, { fetchFn: mockRssFallback, force: true });
    expect(w2.weather_code).toBe('SOLAR_FLARE');
    expect(w2.source).toBe('RSS_KEYWORD');

    // Case C: Both Open-Meteo and RSS fail -> deterministic fallback without throwing
    const mockTotalFail: FetchLike = async () => {
      throw new Error('offline');
    };
    const w3 = await ingestRealWeather(db, worldId, START + 50 * HOUR, { fetchFn: mockTotalFail, force: true });
    expect(w3.source).toBe('DETERMINISTIC_FALLBACK');
  });

  it('M13.3: parses RSS news, applies Facts-First LLM guardrails, falls back on malformed LLM, and resolves signal', async () => {
    const db = new GameDatabase(':memory:');
    const app = buildServer({ db, clock: () => START, logger: false });
    apps.push(app);
    const worldId = 'station-09';

    const sampleRss = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0"><channel>
        <item>
          <title><![CDATA[Mất điện cục bộ tại khu cảng công nghiệp sau mưa giông]]></title>
          <description><![CDATA[Nhiều trạm biến áp đang được kiểm tra khẩn cấp trong đêm.]]></description>
          <link>https://example.vn/tin-1</link>
        </item>
      </channel></rss>`;

    const parsed = parseRssItems(sampleRss);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].title).toContain('Mất điện cục bộ');

    // Case 1: Valid LLM JSON respects Facts-First archetypes
    db.db.prepare('UPDATE worlds SET rss_enabled=1, llm_enabled=1, rss_feeds_json=? WHERE id=?').run(JSON.stringify(['https://mock.rss/news.xml']), worldId);
    const mockRssAndGoodLlm: FetchLike = async url => {
      if (url.includes('mock.rss')) return makeMockResponse(sampleRss);
      return makeMockResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({
                radio_headline: 'Sóng ngắn 7.09 MHz · Trạm biến áp cảng ngưng phát',
                radio_body: 'Tiếng rè tĩnh điện vang lên từ phía khu công nghiệp cũ sau cơn giông đêm qua.',
                encounter_title: 'Tín hiệu đứt đoạn ở trạm biến áp',
                encounter_body: 'Tổ trực radio ghi nhận chuỗi xung điện lạ từ lưới cao thế cũ. Có thể dò thu linh kiện hoặc gia cố hầm.',
                choices: [
                  { id: 'grab_parts', label: 'Dò tìm linh kiện', flavor: 'Định hướng máy thu tới tủ điện bị bỏ hoang.', archetype: 'SALVAGE' },
                  { id: 'reinforce', label: 'Gia cố cửa hầm', flavor: 'Khóa kín van chắn đề phòng đột kích.', archetype: 'FORTIFY' },
                ],
              }),
            },
          },
        ],
      });
    };

    const sig = await ingestNewsRssSignal(db, worldId, START, {
      fetchFn: mockRssAndGoodLlm,
      force: true,
      llmConfig: { provider: 'openai', apiKey: 'test-key', baseUrl: 'https://mock.llm/v1', model: 'gpt-4o-mini', timeoutMs: 2000 },
    });
    expect(sig.source).toBe('RSS_LLM');
    expect(sig.choices).toHaveLength(2);
    expect(sig.choices[0].effect_note).toContain('3 Điện');

    // Resolve via Engine-owned outcomes (SALVAGE: -3 power upfront, 10m timer -> +2 scrap_metal, +1 electronic_parts)
    const powerBefore = Number((db.db.prepare('SELECT power FROM base_resources WHERE world_id=?').get(worldId) as any).power);
    const elecBefore = Number((db.db.prepare("SELECT quantity FROM inventory_items WHERE world_id=? AND item_id='electronic_parts'").get(worldId) as any)?.quantity ?? 0);
    const res = resolveWorldNewsSignal(db, worldId, sig.id, 'grab_parts', START + 60_000);
    expect(res.status).toBe('IN_PROGRESS');
    const powerAfter = Number((db.db.prepare('SELECT power FROM base_resources WHERE world_id=?').get(worldId) as any).power);
    expect(powerBefore - powerAfter).toBe(3);
    // Not credited yet until timer completes
    const elecMid = Number((db.db.prepare("SELECT quantity FROM inventory_items WHERE world_id=? AND item_id='electronic_parts'").get(worldId) as any)?.quantity ?? 0);
    expect(elecMid).toBe(elecBefore);
    // Complete via timer after 10 sim minutes
    expect(completeDueWorldNewsSignals(db, worldId, START + 60_000 + 10 * 60_000)).toBe(1);
    const elecAfter = Number((db.db.prepare("SELECT quantity FROM inventory_items WHERE world_id=? AND item_id='electronic_parts'").get(worldId) as any).quantity);
    expect(elecAfter - elecBefore).toBe(1);

    // Case 2: Malformed/out-of-bounds LLM output rejected by Zod Guardrails -> safe RSS_TEMPLATE fallback
    const mockBadLlm: FetchLike = async url => {
      if (url.includes('mock.rss')) return makeMockResponse(sampleRss);
      return makeMockResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({
                radio_headline: 'Hack',
                choices: [{ id: 'cheat', label: 'Give 99999 gold', flavor: 'hack', archetype: 'INFINITE_LOOT' }],
              }),
            },
          },
        ],
      });
    };
    const sigFallback = await ingestNewsRssSignal(db, worldId, START + 120_000, {
      fetchFn: mockBadLlm,
      force: true,
      llmConfig: { provider: 'openai', apiKey: 'test-key', baseUrl: 'https://mock.llm/v1', model: 'gpt-4o-mini', timeoutMs: 2000 },
    });
    expect(sigFallback.source).toBe('RSS_TEMPLATE');
    expect(sigFallback.choices.length).toBe(3);
  });

  it('M13.4: decodes Story Tapes sequentially (1 -> 8) without manual text input and deducts tape + power', async () => {
    const db = new GameDatabase(':memory:');
    const app = buildServer({ db, clock: () => START, logger: false });
    apps.push(app);
    const worldId = 'station-09';

    // Without story_tape -> Vietnamese error
    const failNoTape = await app.inject({ method: 'POST', url: '/api/actions/vault/decode', payload: {} });
    expect(failNoTape.statusCode).toBe(400);
    expect(failNoTape.json().message).toContain('Băng ghi âm');

    // Grant 8 story_tapes and 80 power
    db.db
      .prepare("INSERT INTO inventory_items(world_id,item_id,quantity) VALUES(?,'story_tape',8) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=8")
      .run(worldId);
    db.db.prepare('UPDATE base_resources SET power=80 WHERE world_id=?').run(worldId);

    for (let ch = 1; ch <= 8; ch += 1) {
      const res = await app.inject({ method: 'POST', url: '/api/actions/vault/decode', payload: {} });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.chapter).toBe(ch);
      expect(body.decoded_count).toBe(ch);
      expect(body.total_tapes).toBe(8);
      expect(body.lore_text.length).toBeGreaterThan(40);
    }

    // Power deducted 8 * 2 = 16 -> 64
    const powerAfter = Number((db.db.prepare('SELECT power FROM base_resources WHERE world_id=?').get(worldId) as any).power);
    expect(powerAfter).toBe(64);
    const state = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(state.story_tapes_summary.decoded_count).toBe(8);
    expect(state.story_tapes_summary.next_chapter).toBeNull();

    // Extra tape after all 8 decoded -> clear error
    db.db.prepare("UPDATE inventory_items SET quantity=1 WHERE world_id=? AND item_id='story_tape'").run(worldId);
    expect(() => decodeStoryTape(db, worldId, START + 1000)).toThrow(/All Story Tapes decoded/);
  });

  it('M13.6: persists ingest settings, masks and retains API keys, and tests LLM connection', async () => {
    const db = new GameDatabase(':memory:');
    const app = buildServer({ db, clock: () => START, logger: false });
    apps.push(app);
    const settingsUrl = '/api/admin/ingest-settings';
    const save = await app.inject({ method: 'POST', url: settingsUrl, payload: {
      rss_enabled: true, llm_enabled: true, weather_location: 'Hải Phòng', weather_lat: 20.8449,
      weather_lon: 106.6881, rss_feeds: ['https://example.com/rss.xml'], llm_provider: 'openai',
      llm_api_key: 'super-secret-test-key', llm_base_url: 'https://mock.llm/v1', llm_model: 'test-model',
    } });
    expect(save.statusCode).toBe(200);
    expect(save.body).not.toContain('super-secret-test-key');
    expect(save.json().has_llm_api_key).toBe(true);
    expect(save.json().llm_api_key_masked).not.toContain('super-secret-test-key');
    const get = await app.inject({ method: 'GET', url: settingsUrl });
    expect(get.statusCode).toBe(200);
    expect(get.body).not.toContain('super-secret-test-key');
    expect(get.json().weather_location).toBe('Hải Phòng');

    const retain = await app.inject({ method: 'POST', url: settingsUrl, payload: { llm_api_key: '' } });
    expect(retain.statusCode).toBe(200);
    expect(retain.json().has_llm_api_key).toBe(true);

    const originalFetch = globalThis.fetch;
    let requestedUrl = '';
    globalThis.fetch = (async (input: any) => {
      requestedUrl = String(input);
      return new Response(JSON.stringify({ choices: [{ message: { content: 'connected' } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    try {
      const tested = await app.inject({ method: 'POST', url: '/api/admin/llm/test', payload: {} });
      expect(tested.statusCode).toBe(200);
      expect(tested.json()).toMatchObject({ ok: true, reply_preview: 'connected', error: null });
      expect(requestedUrl).toContain('https://mock.llm/v1/chat/completions');
    } finally { globalThis.fetch = originalFetch; }

    const cleared = await app.inject({ method: 'POST', url: settingsUrl, payload: { clear_api_key: true } });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json().has_llm_api_key).toBe(false);
  });

  it('M13.7: supports Google Gemini default URL, OpenAI-Compatible model discovery, response_format fallback & Atom RSS test', async () => {
    const db = new GameDatabase(':memory:');
    const app = buildServer({ db, clock: () => START, logger: false });
    apps.push(app);

    const originalFetch = globalThis.fetch;
    const seenCalls: Array<{ url: string; headers: Record<string, string>; body?: string }> = [];
    let compatAttempt = 0;

    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seenCalls.push({ url, headers, body: typeof init?.body === 'string' ? init.body : undefined });

      if (url === 'https://generativelanguage.googleapis.com/v1beta/models') {
        expect(headers['x-goog-api-key']).toBe('AIza-test-gemini-key');
        return new Response(
          JSON.stringify({
            models: [
              { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/text-embedding-004', displayName: 'Embedding', supportedGenerationMethods: ['embedContent'] },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url === 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent') {
        expect(headers['x-goog-api-key']).toBe('AIza-test-gemini-key');
        return new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK Gemini' }] } }] }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url === 'http://100.93.36.132:20128/v1/models') {
        expect(headers.authorization).toBe('Bearer sk-router-key');
        return new Response(
          JSON.stringify({
            data: [
              { id: 'google/gemini-2.5-flash', owned_by: '9router' },
              { id: 'anthropic/claude-3.5-sonnet', owned_by: '9router' },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url === 'http://100.93.36.132:20128/v1/chat/completions') {
        compatAttempt += 1;
        const payload = JSON.parse(String(init?.body ?? '{}'));
        if (payload.response_format) {
          return new Response(JSON.stringify({ error: { message: 'response_format unsupported' } }), { status: 400 });
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: '```json\n{"esp_bulletin":"Mưa axit phủ kín cảng.","web_bulletin":"Cảm biến ghi nhận mưa axit mạnh ngoài vành đai cảng."}\n```',
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url === 'https://example.vn/atom.xml') {
        return new Response(
          `<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom">
            <entry><title>Bão số 3 áp sát vùng biển phía Đông</title><summary>Gió giật cấp 11.</summary><link href="https://example.vn/bao-3"/></entry>
          </feed>`,
          { status: 200, headers: { 'content-type': 'application/atom+xml' } }
        );
      }

      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    try {
      // 1) Google Gemini default URL & model discovery
      const gemModels = await app.inject({
        method: 'POST',
        url: '/api/admin/llm/models',
        payload: { llm_provider: 'gemini', llm_api_key: 'AIza-test-gemini-key', llm_base_url: '' },
      });
      expect(gemModels.statusCode).toBe(200);
      expect(gemModels.json()).toMatchObject({
        ok: true,
        provider: 'gemini',
        base_url_used: 'https://generativelanguage.googleapis.com/v1beta',
      });
      expect(gemModels.json().models.map((m: any) => m.id)).toEqual(['gemini-2.5-flash']);

      const gemTest = await app.inject({
        method: 'POST',
        url: '/api/admin/llm/test',
        payload: { llm_provider: 'gemini', llm_api_key: 'AIza-test-gemini-key', llm_model: 'models/gemini-2.5-flash' },
      });
      expect(gemTest.statusCode).toBe(200);
      expect(gemTest.json()).toMatchObject({ ok: true, model_used: 'gemini-2.5-flash', reply_preview: 'OK Gemini' });

      // 2) OpenAI-Compatible (e.g. 9Router) URL normalization + model discovery + save
      const saveCompat = await app.inject({
        method: 'POST',
        url: '/api/admin/ingest-settings',
        payload: {
          llm_provider: 'openai_compatible',
          llm_base_url: 'http://100.93.36.132:20128/v1/chat/completions',
          llm_api_key: 'sk-router-key',
          llm_model: 'google/gemini-2.5-flash',
          llm_enabled: true,
        },
      });
      expect(saveCompat.statusCode).toBe(200);
      expect(saveCompat.json().llm_provider).toBe('openai_compatible');
      expect(saveCompat.json().llm_base_url).toBe('http://100.93.36.132:20128/v1');

      const compatModels = await app.inject({
        method: 'POST',
        url: '/api/admin/llm/models',
        payload: {},
      });
      expect(compatModels.statusCode).toBe(200);
      expect(compatModels.json().ok).toBe(true);
      expect(compatModels.json().models.map((m: any) => m.id)).toEqual([
        'anthropic/claude-3.5-sonnet',
        'google/gemini-2.5-flash',
      ]);

      // 3) response_format=json_object 400 fallback inside callLlmJsonDetailed (via weatherIngest)
      const wRes = await ingestRealWeather(db, 'station-09', START + 1000, {
        force: true,
        fetchFn: async (url, init) => {
          if (String(url).includes('open-meteo.com')) {
            return makeMockResponse({ current: { temperature_2m: 25, rain: 4.5, weather_code: 63, wind_speed_10m: 15 } }) as any;
          }
          return globalThis.fetch(url, init);
        },
      });
      expect(compatAttempt).toBe(2);
      expect(wRes.source).toBe('OPEN_METEO_LLM');
      expect(wRes.esp_bulletin).toContain('Mưa axit');

      // 4) Atom feed parsing + /api/admin/rss/test
      const rssRes = await app.inject({
        method: 'POST',
        url: '/api/admin/rss/test',
        payload: { rss_feeds: ['https://example.vn/atom.xml'] },
      });
      expect(rssRes.statusCode).toBe(200);
      expect(rssRes.json().ok).toBe(true);
      expect(rssRes.json().feeds[0]).toMatchObject({
        ok: true,
        item_count: 1,
        sample_titles: ['Bão số 3 áp sát vùng biển phía Đông'],
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('M13.8: parses SSE/concatenated 9Router responses, applies custom llm_system_prompt, and updates telegraph on resolve', async () => {
    const db = new GameDatabase(':memory:');
    const app = buildServer({ db, clock: () => START, logger: false });
    apps.push(app);
    const worldId = 'station-09';

    // Save custom system prompt
    const customPrompt = 'Văn phong điện tín quân sự Trạm 09 cực ngắn gọn, không nhắc thế giới cũ.';
    const saved = await app.inject({
      method: 'POST',
      url: '/api/admin/ingest-settings',
      payload: {
        rss_enabled: true,
        llm_enabled: true,
        llm_provider: 'openai_compatible',
        llm_base_url: 'http://100.93.36.132:20128/v1',
        llm_api_key: 'sk-9router-test',
        llm_model: 'cc-provider/gpt-4-luna',
        llm_system_prompt: customPrompt,
      },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().llm_system_prompt).toBe(customPrompt);
    expect(saved.json().default_system_prompt).toContain('Trạm 09');

    // Mock 9Router returning concatenated JSON chunks / SSE stream
    const originalFetch = globalThis.fetch;
    let capturedSystemPrompt = '';
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(input);
      if (url === 'http://100.93.36.132:20128/v1/chat/completions') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        expect(body.stream).toBe(false);
        const sysMsg = body.messages?.find((m: any) => m.role === 'system');
        if (sysMsg) capturedSystemPrompt = String(sysMsg.content);
        // Simulate 9Router concatenated JSON response that previously threw "position 592"
        const chunk1 = JSON.stringify({ choices: [{ delta: { content: 'OK ' } }] });
        const chunk2 = JSON.stringify({ choices: [{ delta: { content: '9Router' } }] });
        return new Response(`${chunk1}\n${chunk2}`, { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    try {
      const testRes = await app.inject({ method: 'POST', url: '/api/admin/llm/test', payload: {} });
      expect(testRes.statusCode).toBe(200);
      expect(testRes.json()).toMatchObject({ ok: true, reply_preview: 'OK 9Router', error: null });

      // Verify custom system prompt is prepended into ingestNewsRssSignal
      const sig = await ingestNewsRssSignal(db, worldId, START + 5000, {
        force: true,
        fetchFn: async (url, init) => {
          if (String(url).includes('vnexpress')) {
            return makeMockResponse('<rss><channel><item><title>Mất điện khu cảng</title><description>Kiểm tra lưới điện.</description></item></channel></rss>') as any;
          }
          const payload = JSON.parse(String(init?.body ?? '{}'));
          capturedSystemPrompt = String(payload.messages?.[0]?.content ?? '');
          return new Response(
            `data: ${JSON.stringify({
              choices: [
                {
                  delta: {
                    content: JSON.stringify({
                      radio_headline: 'Sóng ngắn · Trạm biến áp ngừng phát',
                      radio_body: 'Nguồn điện cảng chập chờn trong đêm.',
                      encounter_title: 'Lưới điện cũ phát xung lạ',
                      encounter_body: 'Có thể dò linh kiện hoặc gia cố cửa hầm.',
                      choices: [
                        { id: 'salvage_grid', label: 'Dò linh kiện', flavor: 'Thu gom mạch cũ.', archetype: 'SALVAGE' },
                        { id: 'brace_gate', label: 'Gia cố hầm', flavor: 'Đóng van chắn.', archetype: 'FORTIFY' },
                      ],
                    }),
                  },
                },
              ],
            })}\n\ndata: [DONE]\n`,
            { status: 200, headers: { 'content-type': 'text/event-stream' } }
          );
        },
      });
      expect(sig.source).toBe('RSS_LLM');
      expect(capturedSystemPrompt).toContain(customPrompt);
      expect(capturedSystemPrompt).toContain('KHÓA SCHEMA BẮT BUỘC');

      // Resolving the news signal starts timed mission, then completes after 10 min and updates telegraph_esp32
      const started = resolveWorldNewsSignal(db, worldId, sig.id, 'salvage_grid', START + 10_000);
      expect(started.status).toBe('IN_PROGRESS');
      completeDueWorldNewsSignals(db, worldId, START + 10_000 + 10 * 60_000);
      const stateAfter = (await app.inject({ method: 'GET', url: '/api/state' })).json();
      expect(stateAfter.priority_queue.world_news_signals).toHaveLength(0);
      expect(stateAfter.station.telegraph_esp32).toContain('ĐÃ XỬ LÝ');
      expect(stateAfter.station.telegraph_esp32).not.toContain('chờ chỉ thị');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('M13.9: creates world encounter result slip with +/- deltas and probability hit/miss, then closes on ack', async () => {
    const db = new GameDatabase(':memory:');
    let now = START;
    const app = buildServer({ db, clock: () => now, logger: false });
    apps.push(app);
    const worldId = 'station-09';

    // Generate a template signal from a mocked RSS headline
    const sig = await ingestNewsRssSignal(db, worldId, START + 1000, {
      force: true,
      fetchFn: async () =>
        makeMockResponse(
          '<rss><channel><item><title>Mưa lớn gây ngập sâu tại khu cảng</title><description>Lực lượng cứu hộ trực đêm.</description></item></channel></rss>'
        ) as any,
    });
    expect(sig.headline_title).toBe('Mưa lớn gây ngập sâu tại khu cảng');
    expect(sig.encounter_title).not.toContain('SÓNG RSS');

    // Start the INVESTIGATE choice (15m timer, 35% crystal roll) via /api/actions/world-encounter/:id/resolve
    const resolveRes = await app.inject({
      method: 'POST',
      url: `/api/actions/world-encounter/${sig.id}/resolve`,
      payload: { choiceId: 'decode_coords' },
    });
    expect(resolveRes.statusCode).toBe(200);
    const started = resolveRes.json();
    expect(started.status).toBe('IN_PROGRESS');
    expect(started.duration_minutes).toBe(15);
    expect(started.banner_message).toContain('15 phút');

    // Advance clock 15 simulated minutes so advanceTimeline auto-completes and rolls probability
    now += 15 * 60_000 + 1000;
    const stateWithReport = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(stateWithReport.priority_queue.world_news_signals).toHaveLength(0);
    expect(stateWithReport.priority_queue.world_news_reports).toHaveLength(1);
    const report = stateWithReport.priority_queue.world_news_reports[0];
    expect(report.id).toBe(sig.id);
    expect(report.headline_title).toBe('Mưa lớn gây ngập sâu tại khu cảng');
    expect(report.outcome.crystalRoll).toBeTruthy();
    expect(report.outcome.crystalRoll.chancePct).toBe(12);
    const hasCrystalDelta = report.outcome.deltas.some(
      (d: any) => d.text.includes('Trúng tỷ lệ 12%') || d.text.includes('trượt 12%')
    );
    expect(hasCrystalDelta).toBe(true);
    expect(report.outcome.deltas.some((d: any) => d.text.includes('Điện -4'))).toBe(true);
    expect(report.outcome.deltas.some((d: any) => d.text.includes('Mảnh bản đồ khu vực +1'))).toBe(true);
    expect(stateWithReport.station.telegraph_esp32).not.toContain('SÓNG RSS · MẪU');

    // Acknowledge ("Đã xem · Lưu sổ") closes the slip
    const ackRes = await app.inject({
      method: 'POST',
      url: `/api/actions/world-encounter/${sig.id}/ack`,
      payload: {},
    });
    expect(ackRes.statusCode).toBe(200);
    expect(ackRes.json().acknowledged).toBe(true);

    const stateAfterAck = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(stateAfterAck.priority_queue.world_news_reports).toHaveLength(0);
  });

  it('M13.10: assigns unique diverse portrait_key to 12h recruit pool, preserves it on recruit, and exposes day/night & weather metadata', async () => {
    const db = new GameDatabase(':memory:');
    // Set clock to 21:30 local time (NIGHT)
    const nightDate = new Date(2026, 11, 12, 21, 30, 0).getTime();
    let now = nightDate;
    const app = buildServer({ db, clock: () => now, logger: false });
    apps.push(app);
    const worldId = 'station-09';

    // Top up resources & items so recruiting any candidate succeeds
    db.db.prepare('UPDATE base_resources SET water=90, food=90, power=90 WHERE world_id=?').run(worldId);
    for (const itemId of ['battery_cell', 'herbal_medkit', 'canned_food', 'scrap_metal', 'cloth', 'mutant_crystal']) {
      db.db
        .prepare('INSERT INTO inventory_items(world_id,item_id,quantity) VALUES(?,?,10) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=10')
        .run(worldId, itemId);
    }

    const s1 = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(s1.world.day_period).toBe('NIGHT');
    expect(typeof s1.world.sim_hour).toBe('number');
    expect(s1.station.weather.weather_code).toBeTruthy();

    const candidates = s1.recruit_pool.candidates as any[];
    expect(candidates.length).toBeGreaterThanOrEqual(4);
    const keys = candidates.map(c => c.portrait_key);
    expect(keys.every(k => typeof k === 'string' && k.length > 0)).toBe(true);
    // Zero duplicate faces in the same 12h recruit batch
    expect(new Set(keys).size).toBe(keys.length);
    // Avoids duplicating starter living Scavengers' portraits
    const starterKeys = new Set((s1.roster.scavengers as any[]).map(s => s.portrait_key || s.id));
    for (const k of keys) expect(starterKeys.has(k)).toBe(false);

    // Recruit first candidate and verify permanent portrait_key persistence
    const picked = candidates[0];
    const recruitRes = await app.inject({
      method: 'POST',
      url: '/api/actions/station/recruit',
      payload: { candidateId: picked.id },
    });
    expect(recruitRes.statusCode).toBe(200);
    expect(recruitRes.json().portrait_key).toBe(picked.portrait_key);

    const s2 = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    const recruited = (s2.roster.scavengers as any[]).find(s => s.id === recruitRes.json().id);
    expect(recruited).toBeTruthy();
    expect(recruited.portrait_key).toBe(picked.portrait_key);

    // Advance simulated clock to 06:15 local time (DAWN) and 13:00 (DAY)
    const dawnTime = new Date(2026, 11, 13, 6, 15, 0).getTime();
    db.db.prepare('UPDATE worlds SET clock_anchor_real_utc_ms=?,clock_anchor_sim_utc_ms=?,last_advanced_at_utc_ms=? WHERE id=?').run(dawnTime, dawnTime, dawnTime, worldId);
    now = dawnTime;
    const sDawn = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(sDawn.world.day_period).toBe('DAWN');
  });

  it('M13.5: applies Blind Vault hp_delta, radiation_delta, gear_bonus_rarity, resumes WAITING_ORDER & keeps SEALED private', async () => {
    const db = new GameDatabase(':memory:');
    const app = buildServer({ db, clock: () => START, logger: false });
    apps.push(app);
    const worldId = 'station-09';

    // Insert a SEALED vault entry to verify admin stats never leak payload_json
    const secretPayload = {
      id: 'bv_secret_test',
      kind: 'vault_lore_fragment',
      min_tier: 1,
      max_tier: 4,
      pages: ['SECRET_NEVER_LEAK_TO_ADMIN'],
      choices: [
        {
          id: 'open_all',
          label: 'Mở toàn bộ',
          outcome: { hp_delta: -12, radiation_delta: 8, items: { mutant_crystal: 2, story_tape: 1 }, gear_bonus_rarity: 'rare' },
        },
      ],
    };
    db.db
      .prepare("INSERT INTO blind_vault_entries(id,world_id,kind,min_tier,max_tier,status,source,payload_json,created_at_utc_ms) VALUES('vault-sealed-1',?,'vault_lore_fragment',1,4,'SEALED','YAML_FALLBACK',?,?)")
      .run(worldId, JSON.stringify(secretPayload), START);

    const statsRes = await app.inject({ method: 'GET', url: '/api/admin/blind-vault/stats' });
    expect(statsRes.statusCode).toBe(200);
    expect(JSON.stringify(statsRes.json())).not.toContain('SECRET_NEVER_LEAK_TO_ADMIN');
    expect(statsRes.json().by_status.SEALED).toBe(1);

    // State endpoint also must NOT leak SEALED vault entries
    const stateBefore = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(JSON.stringify(stateBefore.blind_vault)).not.toContain('SECRET_NEVER_LEAK_TO_ADMIN');

    // Dispatch an expedition and find a seed that triggers Blind Vault discovery
    const disp = dispatchExpedition(db, worldId, 'scav-cautious', 'old_tenement', START, 'SCAVENGER_BOOM');
    let seedIdx = 0;
    while (new DeterministicRng(`vault-hit-${seedIdx}`).next('blind-vault-discovery', disp.expeditionId, 0) > 0.08) seedIdx++;
    db.db.prepare('UPDATE worlds SET world_seed=? WHERE id=?').run(`vault-hit-${seedIdx}`, worldId);

    const found = discoverBlindVault(db, worldId, disp.expeditionId, 1, START + 600_000);
    expect(found).toBeTruthy();
    expect(found.id).toBe('vault-sealed-1');

    // Put expedition in WAITING_ORDER for this BLIND_VAULT
    db.db
      .prepare("UPDATE expeditions SET phase='WAITING_ORDER',waiting_type='STRATEGIC',paused_at_utc_ms=?,waiting_deadline_utc_ms=?,remaining_trip_ms=300000,eta_return_utc_ms=0,pending_event_json=? WHERE id=?")
      .run(START + 600_000, START + 24 * HOUR, JSON.stringify({ kind: 'BLIND_VAULT', entryId: found.id }), disp.expeditionId);

    // State exposes vault_entry on waiting_orders and null encounter_preview
    const stateWaiting = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    const wo = stateWaiting.priority_queue.waiting_orders.find((x: any) => x.id === disp.expeditionId);
    expect(wo.pending_event.kind).toBe('BLIND_VAULT');
    expect(wo.vault_entry.id).toBe('vault-sealed-1');
    expect(wo.encounter_preview).toBeNull();

    const scavBefore = db.db.prepare("SELECT hp,radiation FROM scavengers WHERE id='scav-cautious'").get() as any;
    const gearBefore = Number((db.db.prepare('SELECT COUNT(*) n FROM gear_items WHERE world_id=?').get(worldId) as any).n);

    // Claim via API -> applies hp_delta, radiation_delta, items, gear_bonus_rarity, resumes to RETURNING!
    const claimedRes = await app.inject({
      method: 'POST',
      url: '/api/actions/vault/decode',
      payload: { entryId: found.id, choiceId: 'open_all' },
    });
    expect(claimedRes.statusCode).toBe(200);
    const claimed = claimedRes.json();
    expect(claimed.hpDelta).toBe(-12);
    expect(claimed.radiationDelta).toBe(8);
    expect(claimed.gainedGear).toBeTruthy();
    expect(claimed.gainedGear.rarity).toBe('rare');
    expect(claimed.resumedExpeditionId).toBe(disp.expeditionId);

    const scavAfter = db.db.prepare("SELECT hp,radiation FROM scavengers WHERE id='scav-cautious'").get() as any;
    expect(scavAfter.hp).toBe(scavBefore.hp - 12);
    expect(scavAfter.radiation).toBe(scavBefore.radiation + 8);

    const gearStagedBeforeClaim = Number((db.db.prepare('SELECT COUNT(*) n FROM gear_items WHERE world_id=?').get(worldId) as any).n);
    // Active expedition stages Blind Vault gear in expedition backpack until safe return (M18B)
    expect(gearStagedBeforeClaim).toBe(gearBefore);

    const expAfter = db.db.prepare('SELECT phase,pending_event_json,staged_gear_json,eta_return_utc_ms FROM expeditions WHERE id=?').get(disp.expeditionId) as any;
    expect(expAfter.phase).toBe('RETURNING');
    expect(expAfter.pending_event_json).toBeNull();
    expect(JSON.parse(expAfter.staged_gear_json).length).toBe(1);

    // Complete trip & claim -> Blind Vault gear deposits to warehouse safely
    advanceExpedition(db, disp.expeditionId, Number(expAfter.eta_return_utc_ms) + 1);
    claimExpedition(db, disp.expeditionId, Number(expAfter.eta_return_utc_ms) + 2);
    const gearAfter = Number((db.db.prepare('SELECT COUNT(*) n FROM gear_items WHERE world_id=?').get(worldId) as any).n);
    expect(gearAfter).toBe(gearBefore + 1);

    // Admin world-feeds endpoint saves settings cleanly
    const feedsRes = await app.inject({
      method: 'POST',
      url: '/api/admin/world-feeds',
      payload: {
        rss_enabled: true,
        llm_enabled: false,
        weather_location: 'Hải Phòng',
        weather_lat: 20.8449,
        weather_lon: 106.6881,
        rss_feeds: ['https://vnexpress.net/rss/tin-moi-nhat.rss'],
      },
    });
    expect(feedsRes.statusCode).toBe(200);
    expect(feedsRes.json().rss_enabled).toBe(true);
    expect(feedsRes.json().weather_location).toBe('Hải Phòng');
  });

  it('M13.11: records Before->After supply_history, resolves timed shortwave missions at 1x/20x with Push, localizes scan_salvage & overrides weather/time', async () => {
    const db = new GameDatabase(':memory:');
    let now = new Date(2026, 11, 12, 11, 0, 0).getTime();
    const sentPushes: any[] = [];
    const app = buildServer({
      db,
      clock: () => now,
      logger: false,
      pushSender: async (_sub, payload) => {
        sentPushes.push(JSON.parse(payload));
      },
    });
    apps.push(app);
    const worldId = 'station-09';

    // Subscribe a mock push endpoint so shortwave completion push can be verified
    await app.inject({
      method: 'POST',
      url: '/api/push/subscribe',
      payload: {
        endpoint: 'https://push.example.test/m13-11',
        keys: { p256dh: 'BTestKey1234567890abcdef', auth: 'AuthSecret1234' },
      },
    });

    // 1) Topic-matched RSS fallback templates (no real-world names like Napoleon, no "SÓNG RSS · MẪU")
    const military = buildTemplateSignal({
      title: 'Máy bay tiêm kích F-35 diễn tập gần biên giới',
      description: 'Radar quân sự theo dõi phi đội không quân.',
      link: '',
    });
    expect(military.encounter_title).toContain('khí tài');
    expect(military.encounter_title).not.toContain('F-35');
    expect(military.encounter_body).not.toContain('SÓNG RSS');

    const auction = buildTemplateSignal({
      title: 'Chiếc mũ của Napoleon đấu giá kỷ lục 2 triệu USD',
      description: 'Phiên đấu giá cổ vật tại Paris thu hút giới tài chính.',
      link: '',
    });
    expect(auction.encounter_title).toContain('chợ đen');
    expect(`${auction.encounter_title} ${auction.encounter_body}`).not.toContain('Napoleon');

    const storm = buildTemplateSignal({
      title: 'Bão lớn gây mưa ngập diện rộng tại miền Trung',
      description: 'Gió giật mạnh và sạt lở ven biển.',
      link: '',
    });
    expect(storm.encounter_title).toContain('khí quyển');

    // 2) Localization of scan_salvage & legacy resolved slip missing outcome_json
    expect(localizeSignalChoiceLabel('scan_salvage')).toBe('Dò tọa độ gom linh kiện');
    const legacyRow = normalizeWorldNewsSignal({
      id: 'news-legacy-1',
      status: 'RESOLVED',
      source: 'RSS_TEMPLATE',
      radio_headline: '[RSS SÓNG NGẮN] SÓNG RSS · MẪU Tín hiệu cũ',
      radio_body: 'Bản tin cũ.',
      encounter_title: '[RSS SÓNG NGẮN] Tín hiệu cũ',
      encounter_body: 'Mô tả cũ.',
      choices_json: '[]',
      resolved_choice_id: 'scan_salvage',
      outcome_json: null,
    });
    expect(legacyRow.encounter_title).not.toContain('[RSS SÓNG NGẮN]');
    expect(legacyRow.radio_headline).not.toContain('SÓNG RSS · MẪU');
    expect(legacyRow.outcome.choiceLabel).toBe('Dò tọa độ gom linh kiện');
    expect(legacyRow.outcome.deltas.length).toBeGreaterThanOrEqual(2);

    // 3) Timed shortwave mission at 1x (10 min): deducts cost upfront, resolves via advanceTimeline, logs Before->After in supply_history & fires Push
    const sig1 = await ingestNewsRssSignal(db, worldId, now, {
      force: true,
      fetchFn: async () =>
        makeMockResponse(
          '<rss><channel><item><title>Máy bay trinh sát quân sự bay qua vùng biển</title><description>Radar phát tín hiệu.</description></item></channel></rss>'
        ) as any,
    });
    expect(sig1.choices[0].duration_minutes).toBe(10);
    expect(sig1.choices[0].effect_note).toContain('Thời gian: 10 phút');
    expect(sig1.choices[2].duration_minutes).toBe(0);
    expect(sig1.choices[2].effect_note.toLowerCase()).toContain('tức thì');

    // Sync initial day tick before snapshotting baseline power & scrap
    const initState = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    const scrapBefore = Number((db.db.prepare("SELECT quantity FROM inventory_items WHERE world_id=? AND item_id='scrap_metal'").get(worldId) as any).quantity);
    const powerBefore = Number(initState.station.resources.power);

    const startRes = await app.inject({
      method: 'POST',
      url: `/api/actions/world-encounter/${sig1.id}/resolve`,
      payload: { choiceId: 'scan_salvage' },
    });
    expect(startRes.statusCode).toBe(200);
    expect(startRes.json().status).toBe('IN_PROGRESS');

    // Mid-way (5 min at 1x): still IN_PROGRESS, power deducted, scrap NOT yet added
    now += 5 * 60_000;
    const midState = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(midState.priority_queue.world_news_signals).toHaveLength(1);
    expect(midState.priority_queue.world_news_signals[0].execution_status).toBe('IN_PROGRESS');
    expect(midState.station.resources.power).toBe(powerBefore - 3);
    const scrapMid = Number((db.db.prepare("SELECT quantity FROM inventory_items WHERE world_id=? AND item_id='scrap_metal'").get(worldId) as any).quantity);
    expect(scrapMid).toBe(scrapBefore);

    // Reach 10 min -> auto-completes via advanceTimeline, credits inventory, writes supply_history & pushes notification
    now += 5 * 60_000 + 500;
    const doneState = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    await (app as any).flushPushQueue();
    expect(doneState.priority_queue.world_news_signals).toHaveLength(0);
    expect(doneState.priority_queue.world_news_reports).toHaveLength(1);
    const scrapAfter = Number((db.db.prepare("SELECT quantity FROM inventory_items WHERE world_id=? AND item_id='scrap_metal'").get(worldId) as any).quantity);
    expect(scrapAfter).toBe(scrapBefore + 2);

    const rssLog = (doneState.supply_history as any[]).find((e: any) => e.source_type === 'RSS_SIGNAL' && e.source_id === sig1.id);
    expect(rssLog).toBeTruthy();
    expect(rssLog.spent.some((d: any) => d.id === 'power' && d.delta === -3 && d.before === powerBefore && d.after === powerBefore - 3)).toBe(true);
    expect(rssLog.gained.some((d: any) => d.id === 'scrap_metal' && d.delta === 2 && d.before === scrapBefore && d.after === scrapBefore + 2)).toBe(true);
    expect(sentPushes.some(p => String(p.tag).startsWith('t09-news-'))).toBe(true);

    // 4) Timed shortwave mission at 20x: 30 real seconds = 10 simulated minutes!
    await app.inject({ method: 'POST', url: '/api/admin/time-scale', payload: { time_scale: 20 } });
    const sig2 = await ingestNewsRssSignal(db, worldId, now, {
      force: true,
      fetchFn: async () =>
        makeMockResponse(
          '<rss><channel><item><title>Đấu giá vàng và cổ vật quý hiếm</title><description>Thị trường sôi động.</description></item></channel></rss>'
        ) as any,
    });
    const start20x = await app.inject({
      method: 'POST',
      url: `/api/actions/world-encounter/${sig2.id}/resolve`,
      payload: { choiceId: 'scan_salvage' },
    });
    expect(start20x.json().status).toBe('IN_PROGRESS');
    // Only 31 real seconds at 20x => 620 sim seconds (> 10 sim minutes)
    now += 31_000;
    const state20x = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(state20x.priority_queue.world_news_signals).toHaveLength(0);
    expect(state20x.priority_queue.world_news_reports.some((r: any) => r.id === sig2.id)).toBe(true);

    // 5) GET /api/supply-history filter endpoint + clean Vietnamese titles for legacy event_ledger rows (no raw vault-xxxx / old_tenement / old_hung)
    db.db
      .prepare(
        `INSERT INTO event_ledger(world_id,event_type,actor_type,occurred_at_utc_ms,seed,summary_short,preconditions_json,facts_json,outcome_json,consequences_json,leadership_tags_json,leadership_tags_pending_json)
         VALUES(?,'BLIND_VAULT_CLAIMED','SYSTEM',?,'s1','Claimed vault vault-e4ec5064','{}','{"entryId":"vault-e4ec5064","choiceId":"open"}','{"items":{"canned_food":2}}','{}','[]','[]'),
               (?,'EXPEDITION_DEBRIEF','SYSTEM',?,'s2','Expedition returned from old_tenement','{}','{"expeditionId":"exp-old","zoneId":"old_tenement","loot":[{"item_id":"scrap_metal","qty":4}]}','{"phase":"COMPLETED"}','{}','[]','[]'),
               (?,'NPC_TRADE','SYSTEM',?,'s3','Traded with old_hung','{}','{"npcId":"old_hung","offerId":"o1","give":{"canned_food":2}}','{"receive":{"map_fragment":1}}','{}','[]','[]')`
      )
      .run(worldId, now - 60_000, worldId, now - 120_000, worldId, now - 180_000);

    const allSupply = (await app.inject({ method: 'GET', url: '/api/supply-history' })).json().entries as any[];
    const vaultEntry = allSupply.find(e => e.source_type === 'VAULT' && e.source_id === 'vault-e4ec5064');
    const expEntry = allSupply.find(e => e.source_type === 'EXPEDITION' && e.source_id === 'exp-old');
    const npcEntry = allSupply.find(e => e.source_type === 'NPC_TRADE' && e.source_id === 'old_hung:o1');
    expect(vaultEntry?.source_title).toBe('Kho bí mật · Mở niêm phong');
    expect(vaultEntry?.source_title).not.toContain('vault-');
    expect(expEntry?.source_title).toContain('Khu Tập Thể Cũ');
    expect(expEntry?.source_title).not.toContain('old_tenement');
    expect(npcEntry?.source_title).toContain('Lão Hùng');
    expect(npcEntry?.source_title).not.toContain('old_hung');

    const supplyRes = await app.inject({ method: 'GET', url: '/api/supply-history?sourceType=RSS_SIGNAL' });
    expect(supplyRes.statusCode).toBe(200);
    expect(supplyRes.json().entries.length).toBeGreaterThanOrEqual(2);
    expect(supplyRes.json().entries.every((e: any) => e.source_type === 'RSS_SIGNAL')).toBe(true);

    // 6) Admin weather & day_period override preview
    const wRain = await app.inject({
      method: 'POST',
      url: '/api/admin/weather/override',
      payload: { weather_code: 'ACID_RAIN', day_period: 'NIGHT' },
    });
    expect(wRain.statusCode).toBe(200);
    expect(wRain.json().weather.weather_code).toBe('ACID_RAIN');
    expect(wRain.json().day_period).toBe('NIGHT');

    const wHarvest = await app.inject({
      method: 'POST',
      url: '/api/admin/weather/override',
      payload: { weather_code: 'SCAVENGER_BOOM', day_period: 'DAY' },
    });
    expect(wHarvest.statusCode).toBe(200);
    expect(wHarvest.json().weather.weather_code).toBe('SCAVENGER_BOOM');
    expect(wHarvest.json().day_period).toBe('DAY');
    // Clock remained monotonic
    expect(wHarvest.json().sim_now_utc_ms).toBeGreaterThanOrEqual(wRain.json().sim_now_utc_ms);
  });
});
