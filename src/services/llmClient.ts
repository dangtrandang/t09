import type { ZodType } from 'zod';

export interface LlmConfig {
  provider: 'openai' | 'gemini';
  apiKey: string;
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
}

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export function readLlmConfigFromEnv(overrides?: Partial<LlmConfig>): LlmConfig {
  const rawProvider = String(overrides?.provider ?? process.env.LLM_PROVIDER ?? 'openai').toLowerCase();
  const provider: 'openai' | 'gemini' = rawProvider === 'gemini' ? 'gemini' : 'openai';
  return {
    provider,
    apiKey: String(overrides?.apiKey ?? process.env.LLM_API_KEY ?? '').trim(),
    baseUrl: String(overrides?.baseUrl ?? process.env.LLM_BASE_URL ?? '').trim() || undefined,
    model: String(overrides?.model ?? process.env.LLM_MODEL ?? '').trim() || undefined,
    timeoutMs: overrides?.timeoutMs ?? 10_000,
  };
}

function stripJsonFence(raw: string): string {
  const trimmed = raw.trim();
  const fence = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fence ? fence[1].trim() : trimmed;
}

export async function callLlmJson<T>(
  systemPrompt: string,
  userPrompt: string,
  schema: ZodType<T>,
  opts?: { config?: Partial<LlmConfig>; fetchFn?: FetchLike }
): Promise<T | null> {
  const cfg = readLlmConfigFromEnv(opts?.config);
  if (!cfg.apiKey) return null;
  const fetchFn: FetchLike = opts?.fetchFn ?? (globalThis.fetch as FetchLike);
  if (typeof fetchFn !== 'function') return null;

  try {
    const signal = AbortSignal.timeout(cfg.timeoutMs ?? 10_000);
    let contentText = '';

    if (cfg.provider === 'gemini') {
      const base = (cfg.baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
      const model = cfg.model || 'gemini-2.0-flash';
      const url = `${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
      const res = await fetchFn(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.7 },
        }),
      });
      if (!res.ok) return null;
      const body: any = await res.json();
      contentText = String(body?.candidates?.[0]?.content?.parts?.[0]?.text ?? '');
    } else {
      const base = (cfg.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
      const model = cfg.model || 'gpt-4o-mini';
      const url = `${base}/chat/completions`;
      const res = await fetchFn(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${cfg.apiKey}`,
        },
        signal,
        body: JSON.stringify({
          model,
          temperature: 0.7,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      if (!res.ok) return null;
      const body: any = await res.json();
      contentText = String(body?.choices?.[0]?.message?.content ?? '');
    }

    if (!contentText) return null;
    const parsedJson = JSON.parse(stripJsonFence(contentText));
    const validated = schema.safeParse(parsedJson);
    return validated.success ? validated.data : null;
  } catch {
    return null;
  }
}
