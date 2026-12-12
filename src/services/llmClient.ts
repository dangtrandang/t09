import type { ZodType } from 'zod';

export type LlmProvider = 'gemini' | 'openai' | 'openai_compatible';

export interface LlmConfig {
  provider: LlmProvider;
  apiKey: string;
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
}

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export const DEFAULT_LLM_BASE_URLS: Record<LlmProvider, string> = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  openai: 'https://api.openai.com/v1',
  openai_compatible: '',
};

export const DEFAULT_LLM_MODELS: Record<LlmProvider, string> = {
  gemini: 'gemini-2.5-flash',
  openai: 'gpt-4o-mini',
  openai_compatible: '',
};

export function normalizeLlmProvider(raw: unknown): LlmProvider {
  const value = String(raw ?? 'openai').trim().toLowerCase();
  if (value === 'gemini' || value === 'google' || value === 'google_gemini') return 'gemini';
  if (value === 'openai_compatible' || value === 'openai-compatible' || value === 'compatible' || value === 'custom') {
    return 'openai_compatible';
  }
  return 'openai';
}

export function resolveLlmBaseUrl(provider: LlmProvider, rawBaseUrl?: string): string {
  const trimmed = String(rawBaseUrl ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) return DEFAULT_LLM_BASE_URLS[provider];
  if (provider === 'gemini') {
    return trimmed
      .replace(/\/models\/[^/]+:generateContent$/i, '')
      .replace(/\/models$/i, '')
      .replace(/\/+$/, '');
  }
  return trimmed
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/completions$/i, '')
    .replace(/\/models$/i, '')
    .replace(/\/+$/, '');
}

export function normalizeGeminiModelId(model: string): string {
  return model.trim().replace(/^models\//i, '');
}

export function redactSecret(message: string, secret?: string): string {
  const clean = String(message ?? '');
  if (!secret || !secret.trim()) return clean.slice(0, 320);
  return clean.replaceAll(secret.trim(), '[REDACTED]').slice(0, 320);
}

export function readLlmConfigFromEnv(overrides?: Partial<LlmConfig>): LlmConfig {
  const provider = normalizeLlmProvider(overrides?.provider ?? process.env.LLM_PROVIDER ?? 'openai');
  const rawBaseUrl = overrides?.baseUrl !== undefined ? overrides.baseUrl : process.env.LLM_BASE_URL;
  const rawModel = overrides?.model !== undefined ? overrides.model : process.env.LLM_MODEL;
  return {
    provider,
    apiKey: String(overrides?.apiKey ?? process.env.LLM_API_KEY ?? '').trim(),
    baseUrl: resolveLlmBaseUrl(provider, rawBaseUrl) || undefined,
    model: String(rawModel ?? '').trim() || DEFAULT_LLM_MODELS[provider] || undefined,
    timeoutMs: overrides?.timeoutMs ?? 12_000,
  };
}

function extractJsonText(raw: string): string {
  let text = raw.trim();
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fence) text = fence[1].trim();
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return text.slice(firstBrace, lastBrace + 1).trim();
  }
  return text;
}

export interface LlmJsonResult<T> {
  data: T | null;
  error: string | null;
  provider: LlmProvider;
  baseUrl: string;
  model: string;
}

export async function callLlmJsonDetailed<T>(
  systemPrompt: string,
  userPrompt: string,
  schema: ZodType<T>,
  opts?: { config?: Partial<LlmConfig>; fetchFn?: FetchLike }
): Promise<LlmJsonResult<T>> {
  const cfg = readLlmConfigFromEnv(opts?.config);
  const baseUrl = resolveLlmBaseUrl(cfg.provider, cfg.baseUrl);
  const model = cfg.model || DEFAULT_LLM_MODELS[cfg.provider];
  const fetchFn: FetchLike = opts?.fetchFn ?? (globalThis.fetch as FetchLike);

  if (typeof fetchFn !== 'function') {
    return { data: null, error: 'Fetch runtime không khả dụng.', provider: cfg.provider, baseUrl, model };
  }
  if (!baseUrl) {
    return { data: null, error: 'Chưa cấu hình Base URL cho OpenAI-Compatible.', provider: cfg.provider, baseUrl, model };
  }
  if (cfg.provider !== 'openai_compatible' && !cfg.apiKey) {
    return { data: null, error: 'Chưa có API Key.', provider: cfg.provider, baseUrl, model };
  }
  if (!model) {
    return { data: null, error: 'Chưa chọn Model LLM.', provider: cfg.provider, baseUrl, model };
  }

  try {
    const signal = AbortSignal.timeout(cfg.timeoutMs ?? 12_000);
    let contentText = '';

    if (cfg.provider === 'gemini') {
      const cleanModel = normalizeGeminiModelId(model);
      const url = `${baseUrl}/models/${encodeURIComponent(cleanModel)}:generateContent`;
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (cfg.apiKey) headers['x-goog-api-key'] = cfg.apiKey;
      const res = await fetchFn(url, {
        method: 'POST',
        headers,
        signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.7 },
        }),
      });
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        return {
          data: null,
          error: redactSecret(`Gemini HTTP ${res.status}${detail ? `: ${detail}` : ''}`, cfg.apiKey),
          provider: cfg.provider,
          baseUrl,
          model: cleanModel,
        };
      }
      const body: any = await res.json();
      contentText = String(body?.candidates?.[0]?.content?.parts?.[0]?.text ?? '');
    } else {
      const url = `${baseUrl}/chat/completions`;
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`;
      const basePayload = {
        model,
        temperature: 0.7,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      };

      let res = await fetchFn(url, {
        method: 'POST',
        headers,
        signal,
        body: JSON.stringify({ ...basePayload, response_format: { type: 'json_object' } }),
      });

      // Many OpenAI-compatible routers/models (Claude, Ollama, custom proxies) reject response_format=json_object
      if (!res.ok && (res.status === 400 || res.status === 422)) {
        res = await fetchFn(url, {
          method: 'POST',
          headers,
          signal: AbortSignal.timeout(cfg.timeoutMs ?? 12_000),
          body: JSON.stringify(basePayload),
        });
      }

      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        return {
          data: null,
          error: redactSecret(`Provider HTTP ${res.status}${detail ? `: ${detail}` : ''}`, cfg.apiKey),
          provider: cfg.provider,
          baseUrl,
          model,
        };
      }
      const body: any = await res.json();
      const rawContent = body?.choices?.[0]?.message?.content;
      if (Array.isArray(rawContent)) {
        contentText = rawContent.map((part: any) => String(part?.text ?? '')).join('\n');
      } else {
        contentText = String(rawContent ?? '');
      }
    }

    if (!contentText.trim()) {
      return { data: null, error: 'Provider trả phản hồi rỗng.', provider: cfg.provider, baseUrl, model };
    }
    const parsedJson = JSON.parse(extractJsonText(contentText));
    const validated = schema.safeParse(parsedJson);
    if (!validated.success) {
      return {
        data: null,
        error: `JSON không đúng schema Facts-first: ${validated.error.issues[0]?.message ?? 'invalid schema'}`,
        provider: cfg.provider,
        baseUrl,
        model,
      };
    }
    return { data: validated.data, error: null, provider: cfg.provider, baseUrl, model };
  } catch (error: any) {
    return {
      data: null,
      error: redactSecret(String(error?.message || error), cfg.apiKey),
      provider: cfg.provider,
      baseUrl,
      model,
    };
  }
}

export async function callLlmJson<T>(
  systemPrompt: string,
  userPrompt: string,
  schema: ZodType<T>,
  opts?: { config?: Partial<LlmConfig>; fetchFn?: FetchLike }
): Promise<T | null> {
  const result = await callLlmJsonDetailed(systemPrompt, userPrompt, schema, opts);
  return result.data;
}
