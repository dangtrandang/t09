import { readLlmConfigFromEnv, type FetchLike, type LlmConfig } from './llmClient.js';

export async function testLlmConnection(config: Partial<LlmConfig>, fetchFn: FetchLike = globalThis.fetch as FetchLike): Promise<{ ok: boolean; latency_ms: number; reply_preview: string; error: string | null }> {
  const cfg = readLlmConfigFromEnv(config);
  const started = Date.now();
  const safeError = (message: string) => message.replaceAll(cfg.apiKey, '[REDACTED]').slice(0, 240);
  if (!cfg.apiKey) return { ok: false, latency_ms: 0, reply_preview: '', error: 'Chưa có API key.' };
  try {
    const signal = AbortSignal.timeout(cfg.timeoutMs ?? 8_000);
    let response: Response;
    if (cfg.provider === 'gemini') {
      const base = (cfg.baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
      const model = cfg.model || 'gemini-2.5-flash';
      response = await fetchFn(`${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`, {
        method: 'POST', signal, headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Reply with a short connection test acknowledgment.' }] }], generationConfig: { maxOutputTokens: 24 } }),
      });
    } else {
      const base = (cfg.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
      response = await fetchFn(`${base}/chat/completions`, {
        method: 'POST', signal, headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify({ model: cfg.model || 'gpt-4o-mini', max_tokens: 24, messages: [{ role: 'user', content: 'Reply with a short connection test acknowledgment.' }] }),
      });
    }
    const latency_ms = Date.now() - started;
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 240);
      return { ok: false, latency_ms, reply_preview: '', error: safeError(`Provider trả HTTP ${response.status}${detail ? `: ${detail}` : ''}`) };
    }
    const body: any = await response.json();
    const reply = cfg.provider === 'gemini' ? body?.candidates?.[0]?.content?.parts?.[0]?.text : body?.choices?.[0]?.message?.content;
    const reply_preview = String(reply ?? '').trim().slice(0, 160);
    if (!reply_preview) return { ok: false, latency_ms, reply_preview: '', error: 'Provider phản hồi thành công nhưng không có nội dung.' };
    return { ok: true, latency_ms, reply_preview, error: null };
  } catch (error: any) {
    return { ok: false, latency_ms: Date.now() - started, reply_preview: '', error: safeError(String(error?.message || error)) };
  }
}
