import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { z } from 'zod';
import type { GameDatabase } from '../db/connection.js';
import { EventLedger } from '../engine/ledger.js';
import { getDeterministicWeather } from '../engine/world.js';
import { callLlmJsonDetailed, type FetchLike, type LlmConfig } from './llmClient.js';
import { llmConfigFromSettings, readIngestSettings } from './ingestSettings.js';
import { RSS_FETCH_HEADERS } from './newsRssIngest.js';

const weatherConfig = YAML.parse(fs.readFileSync(path.resolve(process.cwd(), 'config/weather_p2.yaml'), 'utf8')) as any;

const WeatherBulletinLlmSchema = z.object({
  esp_bulletin: z.string().trim().min(8).max(220),
  web_bulletin: z.string().trim().min(12).max(480),
});

function dayKeyOf(ms: number): string {
  return new Date(ms + 3_600_000).toISOString().slice(0, 10);
}

export function mapOpenMeteoToWeatherCode(current: {
  temperature_2m?: number;
  precipitation?: number;
  rain?: number;
  weather_code?: number;
  wind_speed_10m?: number;
}): string {
  const code = Number(current.weather_code ?? 0);
  const temp = Number(current.temperature_2m ?? 26);
  const rain = Math.max(Number(current.rain ?? 0), Number(current.precipitation ?? 0));
  const wind = Number(current.wind_speed_10m ?? 8);

  if (code >= 95) return 'STATIC_STORM';
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82) || rain >= 1.5) return 'ACID_RAIN';
  if (code === 45 || code === 48) return 'TOXIC_FOG';
  if (temp >= 35) return 'SOLAR_FLARE';
  if (wind >= 32) return 'ANOMALY_SPIKE';
  if (code <= 2 && temp >= 17 && temp <= 27) return 'COOL_BREEZE';
  if (code === 3) return 'SCAVENGER_BOOM';
  return 'CLEAR_SIGNAL';
}

export function matchWeatherKeywordRule(text: string): string | null {
  const lower = text.toLocaleLowerCase('vi');
  for (const rule of weatherConfig.keyword_rules ?? []) {
    if ((rule.keywords ?? []).some((kw: string) => lower.includes(String(kw).toLocaleLowerCase('vi')))) {
      if (weatherConfig.weather_codes?.[rule.weather_code]) return rule.weather_code;
    }
  }
  return null;
}

export async function ingestRealWeather(
  db: GameDatabase,
  worldId: string,
  nowUtcMs: number,
  opts?: { fetchFn?: FetchLike; force?: boolean; llmConfig?: Partial<LlmConfig> }
): Promise<any> {
  const world = db.db.prepare('SELECT * FROM worlds WHERE id=?').get(worldId) as any;
  if (!world) throw new Error(`Unknown world ${worldId}`);
  const ingestSettings = readIngestSettings(db, worldId);
  const rssEnabled = ingestSettings.rss_enabled;
  const llmEnabled = ingestSettings.llm_enabled;

  if (!opts?.force && !rssEnabled) {
    return getDeterministicWeather(db, worldId, nowUtcMs);
  }

  const fetchFn: FetchLike = opts?.fetchFn ?? (globalThis.fetch as FetchLike);
  const lat = ingestSettings.weather_lat;
  const lon = ingestSettings.weather_lon;
  const location = ingestSettings.weather_location;
  const key = dayKeyOf(nowUtcMs);

  let weatherCode: string | null = null;
  let source = 'DETERMINISTIC_FALLBACK';
  let rawMeta: Record<string, unknown> = {};
  let groundedSummary = '';

  // 1) Primary: Open-Meteo real weather (no API key required)
  if (typeof fetchFn === 'function') {
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(String(lat))}&longitude=${encodeURIComponent(String(lon))}&current=temperature_2m,precipitation,rain,weather_code,wind_speed_10m&timezone=Asia%2FHo_Chi_Minh`;
      const res = await fetchFn(url, { signal: AbortSignal.timeout(6_000) });
      if (res.ok) {
        const json: any = await res.json();
        const cur = json?.current;
        if (cur && typeof cur === 'object') {
          weatherCode = mapOpenMeteoToWeatherCode(cur);
          source = 'OPEN_METEO';
          rawMeta = {
            provider: 'open-meteo',
            location,
            lat,
            lon,
            temperature_2m: cur.temperature_2m,
            rain: cur.rain ?? cur.precipitation ?? 0,
            wind_speed_10m: cur.wind_speed_10m,
            wmo_code: cur.weather_code,
          };
          groundedSummary = `Cảm biến ngoài trời tại ${location}: ${Math.round(Number(cur.temperature_2m ?? 26))}°C, gió ${Math.round(Number(cur.wind_speed_10m ?? 0))} km/h${Number(cur.rain ?? cur.precipitation ?? 0) > 0 ? `, mưa ${cur.rain ?? cur.precipitation} mm` : ''}.`;
        }
      }
    } catch {
      // Fall through to RSS keyword / deterministic fallback
    }
  }

  // 2) Secondary: Fallback to RSS keyword rules if Open-Meteo unreachable
  if (!weatherCode && typeof fetchFn === 'function') {
    for (const feedUrl of ingestSettings.rss_feeds.slice(0, 2)) {
      try {
        const res = await fetchFn(feedUrl, { headers: RSS_FETCH_HEADERS, signal: AbortSignal.timeout(6_000) });
        if (!res.ok) continue;
        const xml = (await res.text()).slice(0, 128_000);
        const matched = matchWeatherKeywordRule(xml);
        if (matched) {
          weatherCode = matched;
          source = 'RSS_KEYWORD';
          rawMeta = { provider: 'rss_keyword', feedUrl };
          break;
        }
      } catch {
        // ignore feed error
      }
    }
  }

  if (!weatherCode || !weatherConfig.weather_codes?.[weatherCode]) {
    return getDeterministicWeather(db, worldId, nowUtcMs);
  }

  const def = weatherConfig.weather_codes[weatherCode];
  let espBulletin = def.esp_bulletin;
  let webBulletin = groundedSummary ? `${groundedSummary} ${def.web_bulletin}` : def.web_bulletin;

  let llmError: string | null = null;
  let llmModelUsed: string | null = null;
  if (llmEnabled) {
    const weatherSystemPrompt = `${ingestSettings.llm_system_prompt}\n\n[KHÓA SCHEMA BẮT BUỘC]: Chỉ trả về JSON hợp lệ đúng định dạng {"esp_bulletin":"<=220 ký tự","web_bulletin":"<=480 ký tự"}. Không thêm lời giải thích ngoài JSON.`;
    const llmRes = await callLlmJsonDetailed(
      weatherSystemPrompt,
      `Chuyển thể dữ liệu thời tiết thật sau sang giọng radio Trạm 09:\nMã thời tiết: ${weatherCode} (${def.name})\nDữ liệu đo thật: ${groundedSummary || def.web_bulletin}`,
      WeatherBulletinLlmSchema,
      { config: opts?.llmConfig ?? llmConfigFromSettings(ingestSettings), fetchFn }
    );
    llmModelUsed = llmRes.model || null;
    if (llmRes.data) {
      espBulletin = llmRes.data.esp_bulletin;
      webBulletin = llmRes.data.web_bulletin;
      source = source === 'OPEN_METEO' ? 'OPEN_METEO_LLM' : 'RSS_LLM';
    } else {
      llmError = llmRes.error;
    }
  }

  db.transaction(() => {
    db.db
      .prepare('INSERT INTO daily_weather(world_id,day_key,weather_code,source,headline_raw_json,esp_bulletin,web_bulletin,modifiers_json,created_at_utc_ms) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(world_id,day_key) DO UPDATE SET weather_code=excluded.weather_code,source=excluded.source,headline_raw_json=excluded.headline_raw_json,esp_bulletin=excluded.esp_bulletin,web_bulletin=excluded.web_bulletin,modifiers_json=excluded.modifiers_json,created_at_utc_ms=excluded.created_at_utc_ms')
      .run(worldId, key, weatherCode, source, JSON.stringify(rawMeta), espBulletin, webBulletin, JSON.stringify(def.modifiers), nowUtcMs);
    new EventLedger(db).append({
      worldId,
      eventType: 'WEATHER_SELECTED',
      actorType: 'SYSTEM',
      occurredAtUtcMs: nowUtcMs,
      seed: String(world.world_seed),
      summaryShort: `Weather ${weatherCode} (${source})`.slice(0, 140),
      facts: { dayKey: key, code: weatherCode, source, rawMeta },
      outcome: { source, esp_bulletin: espBulletin },
      consequences: {},
    });
  });

  const saved = db.db.prepare('SELECT * FROM daily_weather WHERE world_id=? AND day_key=?').get(worldId, key) as any;
  return {
    ...saved,
    diagnostics: {
      llm_enabled: llmEnabled,
      llm_used: source === 'OPEN_METEO_LLM' || source === 'RSS_LLM',
      llm_model: llmModelUsed || ingestSettings.llm_model || null,
      llm_error: llmError,
    },
  };
}

const DAY_PERIOD_TARGET_TIME: Record<'DAWN' | 'DAY' | 'DUSK' | 'NIGHT', { hour: number; minute: number }> = {
  DAWN: { hour: 6, minute: 15 },
  DAY: { hour: 11, minute: 30 },
  DUSK: { hour: 18, minute: 15 },
  NIGHT: { hour: 22, minute: 0 },
};

export function overrideWeatherAndTime(
  db: GameDatabase,
  worldId: string,
  realNowMs: number,
  currentSimNowMs: number,
  opts: { weatherCode?: string; dayPeriod?: 'DAWN' | 'DAY' | 'DUSK' | 'NIGHT' }
) {
  const world = db.db.prepare('SELECT * FROM worlds WHERE id=?').get(worldId) as any;
  if (!world) throw new Error(`Unknown world ${worldId}`);
  const currentWeather = getDeterministicWeather(db, worldId, currentSimNowMs) as any;

  const chosenCode = opts.weatherCode ? String(opts.weatherCode).trim().toUpperCase() : String(currentWeather.weather_code);
  const def = weatherConfig.weather_codes?.[chosenCode];
  if (!def) throw new Error(`Unknown weather code ${chosenCode}`);

  let nextSimNow = currentSimNowMs;
  if (opts.dayPeriod) {
    const target = DAY_PERIOD_TARGET_TIME[opts.dayPeriod];
    const d = new Date(currentSimNowMs);
    d.setHours(target.hour, target.minute, 0, 0);
    // Keep simulated clock monotonic so active timers / passive recovery never go backwards
    if (d.getTime() < currentSimNowMs) {
      d.setDate(d.getDate() + 1);
    }
    nextSimNow = d.getTime();
  }

  const key = dayKeyOf(nextSimNow);
  db.transaction(() => {
    if (nextSimNow !== currentSimNowMs) {
      db.db
        .prepare('UPDATE worlds SET clock_anchor_real_utc_ms=?,clock_anchor_sim_utc_ms=?,last_advanced_at_utc_ms=? WHERE id=?')
        .run(realNowMs, nextSimNow, nextSimNow, worldId);
    }
    db.db
      .prepare(
        `INSERT INTO daily_weather(world_id,day_key,weather_code,source,headline_raw_json,esp_bulletin,web_bulletin,modifiers_json,created_at_utc_ms)
         VALUES(?,?,?,?,?,?,?,?,?)
         ON CONFLICT(world_id,day_key) DO UPDATE SET
           weather_code=excluded.weather_code,
           source=excluded.source,
           headline_raw_json=excluded.headline_raw_json,
           esp_bulletin=excluded.esp_bulletin,
           web_bulletin=excluded.web_bulletin,
           modifiers_json=excluded.modifiers_json,
           created_at_utc_ms=excluded.created_at_utc_ms`
      )
      .run(
        worldId,
        key,
        chosenCode,
        opts.weatherCode ? 'ADMIN_PREVIEW' : String(currentWeather.source || 'ADMIN_PREVIEW'),
        JSON.stringify({ provider: 'admin_preview', dayPeriod: opts.dayPeriod ?? null }),
        def.esp_bulletin,
        def.web_bulletin,
        JSON.stringify(def.modifiers),
        nextSimNow
      );
    new EventLedger(db).append({
      worldId,
      eventType: 'WEATHER_SELECTED',
      actorType: 'COMMANDER',
      occurredAtUtcMs: nextSimNow,
      seed: String(world.world_seed),
      summaryShort: `Preview ${chosenCode}${opts.dayPeriod ? ` (${opts.dayPeriod})` : ''}`.slice(0, 140),
      facts: { dayKey: key, code: chosenCode, dayPeriod: opts.dayPeriod ?? null, source: 'ADMIN_PREVIEW' },
      outcome: { source: 'ADMIN_PREVIEW', weather_code: chosenCode },
      consequences: {},
    });
  });

  const saved = db.db.prepare('SELECT * FROM daily_weather WHERE world_id=? AND day_key=?').get(worldId, key) as any;
  const simDate = new Date(nextSimNow);
  const simHourFloat = simDate.getHours() + simDate.getMinutes() / 60;
  const resolvedPeriod =
    simHourFloat >= 5 && simHourFloat < 7.5
      ? 'DAWN'
      : simHourFloat >= 7.5 && simHourFloat < 17.5
        ? 'DAY'
        : simHourFloat >= 17.5 && simHourFloat < 19.5
          ? 'DUSK'
          : 'NIGHT';
  return {
    weather: saved,
    sim_now_utc_ms: nextSimNow,
    day_period: resolvedPeriod,
  };
}
