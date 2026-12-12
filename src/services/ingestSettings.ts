import type { GameDatabase } from '../db/connection.js';
import {
  DEFAULT_LLM_BASE_URLS,
  DEFAULT_LLM_MODELS,
  DEFAULT_LLM_SYSTEM_PROMPT,
  normalizeLlmProvider,
  readLlmConfigFromEnv,
  resolveLlmBaseUrl,
  type LlmConfig,
  type LlmProvider,
} from './llmClient.js';

const DEFAULT_RSS_FEEDS = ['https://vnexpress.net/rss/tin-moi-nhat.rss'];

export interface IngestSettings {
  rss_enabled: boolean;
  llm_enabled: boolean;
  weather_location: string;
  weather_lat: number;
  weather_lon: number;
  rss_feeds: string[];
  llm_provider: LlmProvider;
  llm_api_key: string;
  llm_base_url: string;
  llm_model: string;
  llm_system_prompt: string;
}

export function readIngestSettings(db: GameDatabase, worldId: string): IngestSettings {
  const row = db.db.prepare('SELECT * FROM worlds WHERE id=?').get(worldId) as any;
  const saved = db.db.prepare("SELECT value FROM app_settings WHERE key='ingest_settings'").get() as any;
  let stored: Partial<IngestSettings> = {};
  try {
    stored = saved ? JSON.parse(String(saved.value)) : {};
  } catch {
    stored = {};
  }
  const envLlm = readLlmConfigFromEnv();
  let worldFeeds: string[] = [];
  try {
    worldFeeds = JSON.parse(String(row?.rss_feeds_json || '[]'));
  } catch {
    worldFeeds = [];
  }

  const provider = normalizeLlmProvider(stored.llm_provider ?? envLlm.provider);
  const rawBaseUrl = stored.llm_base_url !== undefined ? stored.llm_base_url : envLlm.baseUrl ?? '';
  const baseUrl = resolveLlmBaseUrl(provider, rawBaseUrl);
  const model =
    stored.llm_model !== undefined
      ? String(stored.llm_model).trim()
      : String(envLlm.model ?? DEFAULT_LLM_MODELS[provider]).trim();

  return {
    rss_enabled: stored.rss_enabled ?? (process.env.RSS_ENABLED === '1' || Boolean(row?.rss_enabled)),
    llm_enabled: stored.llm_enabled ?? (process.env.LLM_ENABLED === '1' || Boolean(row?.llm_enabled)),
    weather_location: stored.weather_location ?? String(process.env.WEATHER_LOCATION || row?.weather_location || 'Thành phố Cảng (VN)'),
    weather_lat: Number(stored.weather_lat ?? process.env.WEATHER_LAT ?? row?.weather_lat ?? 21.0285),
    weather_lon: Number(stored.weather_lon ?? process.env.WEATHER_LON ?? row?.weather_lon ?? 105.8542),
    rss_feeds:
      stored.rss_feeds ??
      (process.env.RSS_FEEDS
        ? process.env.RSS_FEEDS.split(',').map(x => x.trim()).filter(Boolean)
        : worldFeeds.length
          ? worldFeeds
          : DEFAULT_RSS_FEEDS),
    llm_provider: provider,
    llm_api_key: stored.llm_api_key ?? envLlm.apiKey,
    llm_base_url: baseUrl || DEFAULT_LLM_BASE_URLS[provider],
    llm_model: model,
    llm_system_prompt: String(stored.llm_system_prompt ?? '').trim() || DEFAULT_LLM_SYSTEM_PROMPT,
  };
}

export function saveIngestSettings(db: GameDatabase, settings: IngestSettings, now: number): void {
  const provider = normalizeLlmProvider(settings.llm_provider);
  const normalized: IngestSettings = {
    ...settings,
    llm_provider: provider,
    llm_base_url: resolveLlmBaseUrl(provider, settings.llm_base_url),
    llm_model: String(settings.llm_model ?? '').trim(),
    llm_system_prompt: String(settings.llm_system_prompt ?? '').trim() || DEFAULT_LLM_SYSTEM_PROMPT,
    rss_feeds: Array.from(new Set((settings.rss_feeds ?? []).map(x => x.trim()).filter(Boolean))),
  };
  db.db
    .prepare(
      "INSERT INTO app_settings(key,value,updated_at_utc_ms) VALUES('ingest_settings',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at_utc_ms=excluded.updated_at_utc_ms"
    )
    .run(JSON.stringify(normalized), now);
}

export function llmConfigFromSettings(settings: IngestSettings): Partial<LlmConfig> {
  return {
    provider: settings.llm_provider,
    apiKey: settings.llm_api_key,
    baseUrl: resolveLlmBaseUrl(settings.llm_provider, settings.llm_base_url) || undefined,
    model: settings.llm_model || undefined,
  };
}

export function maskApiKey(key: string): string {
  const value = key.trim();
  if (!value) return '';
  if (value.length <= 8) return `${value.slice(0, 2)}…${value.slice(-2)}`;
  return `${value.slice(0, Math.min(4, value.length - 4))}…${value.slice(-4)}`;
}
