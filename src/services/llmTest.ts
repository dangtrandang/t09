import {
  DEFAULT_LLM_MODELS,
  normalizeGeminiModelId,
  readLlmConfigFromEnv,
  redactSecret,
  resolveLlmBaseUrl,
  type FetchLike,
  type LlmConfig,
  type LlmProvider,
} from './llmClient.js';

export interface LlmModelOption {
  id: string;
  label: string;
  owned_by?: string;
}

export interface ListLlmModelsResult {
  ok: boolean;
  provider: LlmProvider;
  base_url_used: string;
  latency_ms: number;
  models: LlmModelOption[];
  error: string | null;
}

export interface TestLlmConnectionResult {
  ok: boolean;
  provider: LlmProvider;
  base_url_used: string;
  model_used: string;
  latency_ms: number;
  reply_preview: string;
  error: string | null;
}

export async function listLlmModels(
  config: Partial<LlmConfig>,
  fetchFn: FetchLike = globalThis.fetch as FetchLike
): Promise<ListLlmModelsResult> {
  const cfg = readLlmConfigFromEnv(config);
  const baseUrl = resolveLlmBaseUrl(cfg.provider, cfg.baseUrl);
  const started = Date.now();

  if (!baseUrl) {
    return {
      ok: false,
      provider: cfg.provider,
      base_url_used: '',
      latency_ms: 0,
      models: [],
      error: 'Hãy nhập Base URL của endpoint OpenAI-Compatible (ví dụ http://127.0.0.1:20128/v1).',
    };
  }
  if (cfg.provider !== 'openai_compatible' && !cfg.apiKey) {
    return {
      ok: false,
      provider: cfg.provider,
      base_url_used: baseUrl,
      latency_ms: 0,
      models: [],
      error: 'Chưa có API Key để tải danh sách model.',
    };
  }

  try {
    const signal = AbortSignal.timeout(cfg.timeoutMs ?? 10_000);
    const headers: Record<string, string> = { accept: 'application/json' };
    if (cfg.provider === 'gemini') {
      if (cfg.apiKey) headers['x-goog-api-key'] = cfg.apiKey;
    } else if (cfg.apiKey) {
      headers.authorization = `Bearer ${cfg.apiKey}`;
    }

    const response = await fetchFn(`${baseUrl}/models`, { method: 'GET', headers, signal });
    const latency_ms = Date.now() - started;
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      return {
        ok: false,
        provider: cfg.provider,
        base_url_used: baseUrl,
        latency_ms,
        models: [],
        error: redactSecret(`GET ${baseUrl}/models trả HTTP ${response.status}${detail ? `: ${detail}` : ''}`, cfg.apiKey),
      };
    }

    const body: any = await response.json();
    const seen = new Set<string>();
    const models: LlmModelOption[] = [];

    if (cfg.provider === 'gemini') {
      const rows = Array.isArray(body?.models) ? body.models : Array.isArray(body?.data) ? body.data : [];
      for (const item of rows) {
        const methods: string[] = Array.isArray(item?.supportedGenerationMethods) ? item.supportedGenerationMethods : [];
        if (methods.length > 0 && !methods.includes('generateContent')) continue;
        const rawId = String(item?.name ?? item?.id ?? '').trim();
        const id = normalizeGeminiModelId(rawId);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const displayName = String(item?.displayName ?? '').trim();
        models.push({
          id,
          label: displayName && displayName !== id ? `${id} — ${displayName}` : id,
          owned_by: 'google',
        });
      }
    } else {
      const rows = Array.isArray(body?.data) ? body.data : Array.isArray(body?.models) ? body.models : [];
      for (const item of rows) {
        const id = String(item?.id ?? item?.name ?? '').trim();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const owned = typeof item?.owned_by === 'string' && item.owned_by.trim() ? item.owned_by.trim() : undefined;
        models.push({
          id,
          label: owned ? `${id} (${owned})` : id,
          owned_by: owned,
        });
      }
    }

    models.sort((a, b) => a.id.localeCompare(b.id));
    if (models.length === 0) {
      return {
        ok: false,
        provider: cfg.provider,
        base_url_used: baseUrl,
        latency_ms,
        models: [],
        error: `Endpoint ${baseUrl}/models trả về danh sách trống.`,
      };
    }
    return { ok: true, provider: cfg.provider, base_url_used: baseUrl, latency_ms, models, error: null };
  } catch (error: any) {
    return {
      ok: false,
      provider: cfg.provider,
      base_url_used: baseUrl,
      latency_ms: Date.now() - started,
      models: [],
      error: redactSecret(String(error?.message || error), cfg.apiKey),
    };
  }
}

export async function testLlmConnection(
  config: Partial<LlmConfig>,
  fetchFn: FetchLike = globalThis.fetch as FetchLike
): Promise<TestLlmConnectionResult> {
  const cfg = readLlmConfigFromEnv(config);
  const baseUrl = resolveLlmBaseUrl(cfg.provider, cfg.baseUrl);
  const model = cfg.model || DEFAULT_LLM_MODELS[cfg.provider];
  const started = Date.now();

  if (!baseUrl) {
    return {
      ok: false,
      provider: cfg.provider,
      base_url_used: '',
      model_used: model,
      latency_ms: 0,
      reply_preview: '',
      error: 'Chưa nhập Base URL cho OpenAI-Compatible (ví dụ http://127.0.0.1:20128/v1).',
    };
  }
  if (cfg.provider !== 'openai_compatible' && !cfg.apiKey) {
    return {
      ok: false,
      provider: cfg.provider,
      base_url_used: baseUrl,
      model_used: model,
      latency_ms: 0,
      reply_preview: '',
      error: 'Chưa có API Key.',
    };
  }
  if (!model) {
    return {
      ok: false,
      provider: cfg.provider,
      base_url_used: baseUrl,
      model_used: '',
      latency_ms: 0,
      reply_preview: '',
      error: 'Chưa chọn Model. Hãy bấm "Tải danh sách Model" rồi chọn 1 model trước khi test.',
    };
  }

  try {
    const signal = AbortSignal.timeout(cfg.timeoutMs ?? 10_000);
    let response: Response;
    let modelUsed = model;

    if (cfg.provider === 'gemini') {
      modelUsed = normalizeGeminiModelId(model);
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (cfg.apiKey) headers['x-goog-api-key'] = cfg.apiKey;
      response = await fetchFn(`${baseUrl}/models/${encodeURIComponent(modelUsed)}:generateContent`, {
        method: 'POST',
        signal,
        headers,
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: 'Reply with a short connection test acknowledgment: OK.' }] }],
          generationConfig: { maxOutputTokens: 32 },
        }),
      });
    } else {
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`;
      response = await fetchFn(`${baseUrl}/chat/completions`, {
        method: 'POST',
        signal,
        headers,
        body: JSON.stringify({
          model: modelUsed,
          max_tokens: 32,
          messages: [{ role: 'user', content: 'Reply with a short connection test acknowledgment: OK.' }],
        }),
      });
    }

    const latency_ms = Date.now() - started;
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      return {
        ok: false,
        provider: cfg.provider,
        base_url_used: baseUrl,
        model_used: modelUsed,
        latency_ms,
        reply_preview: '',
        error: redactSecret(`Provider trả HTTP ${response.status}${detail ? `: ${detail}` : ''}`, cfg.apiKey),
      };
    }

    const body: any = await response.json();
    let reply = '';
    if (cfg.provider === 'gemini') {
      reply = String(body?.candidates?.[0]?.content?.parts?.[0]?.text ?? '');
    } else {
      const rawContent = body?.choices?.[0]?.message?.content;
      reply = Array.isArray(rawContent)
        ? rawContent.map((part: any) => String(part?.text ?? '')).join(' ')
        : String(rawContent ?? '');
    }
    const reply_preview = reply.trim().slice(0, 160);
    if (!reply_preview) {
      return {
        ok: false,
        provider: cfg.provider,
        base_url_used: baseUrl,
        model_used: modelUsed,
        latency_ms,
        reply_preview: '',
        error: 'Provider phản hồi 200 nhưng không có nội dung văn bản.',
      };
    }
    return {
      ok: true,
      provider: cfg.provider,
      base_url_used: baseUrl,
      model_used: modelUsed,
      latency_ms,
      reply_preview,
      error: null,
    };
  } catch (error: any) {
    return {
      ok: false,
      provider: cfg.provider,
      base_url_used: baseUrl,
      model_used: model,
      latency_ms: Date.now() - started,
      reply_preview: '',
      error: redactSecret(String(error?.message || error), cfg.apiKey),
    };
  }
}
