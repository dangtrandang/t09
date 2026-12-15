import { z } from 'zod';
import type { GameDatabase } from '../db/connection.js';
import { DeterministicRng } from '../engine/rng.js';
import { EventLedger } from '../engine/ledger.js';
import { reduceThreatPressure } from '../engine/crisis.js';
import { loadAndValidateAllConfigs } from '../config/loader.js';
import {
  formatSupplyDeltaText,
  getInventoryQty,
  getResourceSnapshot,
  makeItemDelta,
  makeResourceDelta,
  recordSupplyLedger,
  type SupplyEntryDelta,
} from '../engine/supplyLedger.js';
import { callLlmJsonDetailed, type FetchLike, type LlmConfig } from './llmClient.js';
import { llmConfigFromSettings, readIngestSettings } from './ingestSettings.js';

export const DEFAULT_RSS_FEEDS = ['https://vnexpress.net/rss/tin-moi-nhat.rss'];

export type SignalArchetype = 'SALVAGE' | 'INVESTIGATE' | 'FORTIFY' | 'IGNORE';

export interface SignalChoice {
  id: string;
  label: string;
  flavor: string;
  archetype: SignalArchetype;
  duration_minutes: number;
  effect_note: string;
}

// Facts-First Engine-owned outcomes: LLM can NEVER invent items, lethal damage, or unbounded rewards
export const ARCHETYPE_OUTCOMES: Record<
  SignalArchetype,
  {
    durationMinutes: number;
    executingLabel: string;
    powerCost?: number;
    itemCost?: Record<string, number>;
    rewardItems?: Record<string, number>;
    defenseGain?: number;
    threatReduction?: number;
    crystalChance?: number;
    effectNote: string;
  }
> = {
  SALVAGE: {
    durationMinutes: 10,
    executingLabel: 'ĐANG DÒ TỌA ĐỘ / THU HỒI',
    powerCost: 3,
    rewardItems: { scrap_metal: 2, electronic_parts: 1 },
    effectNote: 'Chi phí: 3 Điện · Thời gian: 10 phút',
  },
  INVESTIGATE: {
    durationMinutes: 15,
    executingLabel: 'ĐANG DÒ TỌA ĐỘ / GIẢI MÃ',
    powerCost: 4,
    rewardItems: { map_fragment: 1 },
    crystalChance: 0.12,
    effectNote: 'Chi phí: 4 Điện · Thời gian: 15 phút',
  },
  FORTIFY: {
    durationMinutes: 0,
    executingLabel: 'GIA CỐ TẠI CHỖ',
    itemCost: { scrap_metal: 2 },
    defenseGain: 4,
    threatReduction: 6,
    effectNote: 'Chi phí: 2 Phế liệu · Thực hiện tức thì',
  },
  IGNORE: {
    durationMinutes: 0,
    executingLabel: 'GHI NHẬN TẠI CHỖ',
    effectNote: 'Không tiêu hao · Ghi nhận bản tin vào sổ cái',
  },
};

export const SIGNAL_CHOICE_FALLBACK_LABELS: Record<string, string> = {
  scan_salvage: 'Dò tọa độ gom linh kiện',
  salvage_grid: 'Dò tọa độ gom linh kiện',
  grab_parts: 'Dò tìm linh kiện',
  scavenge_parts: 'Thu hồi phế liệu & mạch điện',
  decode_coords: 'Giải mã bản đồ & tìm dị thường',
  decode_map: 'Giải mã bản đồ & tìm dị thường',
  investigate_signal: 'Trinh sát nguồn phát sóng',
  trace_signal: 'Truy vết nguồn phát sóng',
  brace_bunker: 'Gia cố cửa hầm đề phòng',
  fortify_gate: 'Gia cố cổng hầm đề phòng',
  brace_gate: 'Gia cố cửa hầm đề phòng',
  reinforce: 'Gia cố cửa hầm đề phòng',
  ignore: 'Ghi nhận bản tin vào sổ cái',
  log_signal: 'Ghi nhận bản tin vào sổ cái',
};

const ARCHETYPE_DEFAULT_LABELS: Record<SignalArchetype, string> = {
  SALVAGE: 'Dò tọa độ thu hồi vật tư',
  INVESTIGATE: 'Giải mã bản đồ & tìm dị thường',
  FORTIFY: 'Gia cố cửa hầm đề phòng',
  IGNORE: 'Ghi nhận bản tin vào sổ cái',
};

export function sanitizeSignalCopy(raw: unknown): string {
  return String(raw ?? '')
    .replace(/\[?\s*RSS\s*SÓNG\s*NGẮN\s*\]?\s*[:·-]?\s*/gi, '')
    .replace(/SÓNG\s*RSS\s*·\s*MẪU\s*[:·-]?\s*/gi, '')
    .replace(/\[?\s*SÓNG\s*RSS\s*\]?\s*[:·-]?\s*/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function inferArchetypeFromChoiceId(choiceId?: string | null): SignalArchetype {
  const key = String(choiceId ?? '').toLowerCase();
  if (/(salvage|grab|scrap|part|loot|collect|recover|thu_hoi|gom)/.test(key)) return 'SALVAGE';
  if (/(decode|investigat|map|trace|scout|scan_map|crystal|giai_ma|trinh_sat)/.test(key)) return 'INVESTIGATE';
  if (/(fortify|brace|reinforce|guard|defend|gia_co|phong_thu)/.test(key)) return 'FORTIFY';
  if (/(ignore|skip|log|bo_qua|ghi_nhan)/.test(key)) return 'IGNORE';
  return 'SALVAGE';
}

export function localizeSignalChoiceLabel(
  choiceId?: string | null,
  rawLabel?: string | null,
  choices?: Array<{ id?: string; label?: string; archetype?: SignalArchetype }>,
  archetype?: SignalArchetype | null
): string {
  const cleanRaw = sanitizeSignalCopy(rawLabel);
  if (cleanRaw && !/^[a-z0-9_]+$/i.test(cleanRaw)) return cleanRaw;

  const id = String(choiceId ?? '').trim();
  if (id && Array.isArray(choices)) {
    const matched = choices.find(c => c.id === id);
    const matchedLabel = sanitizeSignalCopy(matched?.label);
    if (matchedLabel && !/^[a-z0-9_]+$/i.test(matchedLabel)) return matchedLabel;
  }
  if (id && SIGNAL_CHOICE_FALLBACK_LABELS[id.toLowerCase()]) {
    return SIGNAL_CHOICE_FALLBACK_LABELS[id.toLowerCase()];
  }
  const arch = archetype || (id ? inferArchetypeFromChoiceId(id) : 'IGNORE');
  return ARCHETYPE_DEFAULT_LABELS[arch] || 'Xử lý tín hiệu sóng ngắn';
}

const NewsSignalLlmSchema = z.object({
  radio_headline: z.string().trim().min(4).max(120),
  radio_body: z.string().trim().min(10).max(420),
  encounter_title: z.string().trim().min(4).max(100),
  encounter_body: z.string().trim().min(10).max(360),
  choices: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z0-9_]{2,24}$/),
        label: z.string().trim().min(2).max(42),
        flavor: z.string().trim().min(4).max(140),
        archetype: z.enum(['SALVAGE', 'INVESTIGATE', 'FORTIFY', 'IGNORE']),
      })
    )
    .min(2)
    .max(3),
});

function decodeEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

export const RSS_FETCH_HEADERS = {
  accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
  'user-agent': 'Mozilla/5.0 (compatible; T09-Station09/1.0)',
};

export function parseRssItems(xml: string, limit = 5): Array<{ title: string; description: string; link: string }> {
  const safeXml = xml.slice(0, 256 * 1024);
  const out: Array<{ title: string; description: string; link: string }> = [];
  const itemRegex = /<item\b[\s\S]*?<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(safeXml)) && out.length < limit) {
    const block = match[0];
    const title = decodeEntities((block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? ''));
    const description = decodeEntities(
      block.match(/<description\b[^>]*>([\s\S]*?)<\/description>/i)?.[1] ??
      block.match(/<content:encoded\b[^>]*>([\s\S]*?)<\/content:encoded>/i)?.[1] ??
      ''
    );
    const link = decodeEntities((block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i)?.[1] ?? ''));
    if (title.length >= 4) out.push({ title: title.slice(0, 180), description: description.slice(0, 320), link: link.slice(0, 260) });
  }
  if (out.length === 0) {
    const entryRegex = /<entry\b[\s\S]*?<\/entry>/gi;
    while ((match = entryRegex.exec(safeXml)) && out.length < limit) {
      const block = match[0];
      const title = decodeEntities((block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? ''));
      const description = decodeEntities(
        block.match(/<summary\b[^>]*>([\s\S]*?)<\/summary>/i)?.[1] ??
        block.match(/<content\b[^>]*>([\s\S]*?)<\/content>/i)?.[1] ??
        ''
      );
      const hrefLink = block.match(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\/?>/i)?.[1] ?? '';
      const textLink = block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i)?.[1] ?? '';
      const link = decodeEntities(hrefLink || textLink);
      if (title.length >= 4) out.push({ title: title.slice(0, 180), description: description.slice(0, 320), link: link.slice(0, 260) });
    }
  }
  return out;
}

export interface RssFeedTestResult {
  url: string;
  ok: boolean;
  status: number | null;
  item_count: number;
  sample_titles: string[];
  error: string | null;
}

export async function testRssFeeds(
  feeds: string[],
  fetchFn: FetchLike = globalThis.fetch as FetchLike
): Promise<{ ok: boolean; feeds: RssFeedTestResult[] }> {
  const cleanFeeds = Array.from(new Set(feeds.map(x => x.trim()).filter(Boolean))).slice(0, 10);
  if (cleanFeeds.length === 0) {
    return { ok: false, feeds: [{ url: '', ok: false, status: null, item_count: 0, sample_titles: [], error: 'Chưa nhập URL RSS nào.' }] };
  }
  const results: RssFeedTestResult[] = [];
  for (const url of cleanFeeds) {
    try {
      const res = await fetchFn(url, { headers: RSS_FETCH_HEADERS, signal: AbortSignal.timeout(8_000) });
      if (!res.ok) {
        results.push({ url, ok: false, status: res.status, item_count: 0, sample_titles: [], error: `HTTP ${res.status}` });
        continue;
      }
      const xml = await res.text();
      const items = parseRssItems(xml, 5);
      if (items.length === 0) {
        results.push({ url, ok: false, status: res.status, item_count: 0, sample_titles: [], error: 'Không tìm thấy mục <item> hoặc <entry> hợp lệ.' });
        continue;
      }
      results.push({ url, ok: true, status: res.status, item_count: items.length, sample_titles: items.slice(0, 3).map(x => x.title), error: null });
    } catch (error: any) {
      results.push({ url, ok: false, status: null, item_count: 0, sample_titles: [], error: String(error?.message || error).slice(0, 200) });
    }
  }
  return { ok: results.some(r => r.ok), feeds: results };
}

export function buildTemplateSignal(headline: { title: string; description: string; link: string } | null) {
  const text = `${headline?.title ?? ''} ${headline?.description ?? ''}`.toLocaleLowerCase('vi');
  let themeTitle = 'Tín hiệu đứt đoạn ở vành đai cảng cũ';
  let themeDetail = 'Bộ thu Trạm 09 lọc được một dải sóng ngắn bị nhiễu mạnh phát lặp lại từ khu kho bãi bỏ hoang phía đông.';
  let salvageLabel = 'Dò tọa độ gom linh kiện';
  let salvageFlavor = 'Định hướng máy dò về nguồn phát để thu hồi phế liệu và mạch điện.';
  let investigateLabel = 'Giải mã bản đồ & tìm dị thường';
  let investigateFlavor = 'Dùng Trạm Radio phân tích sâu tọa độ, có cơ hội phát hiện Tinh thạch.';
  let fortifyLabel = 'Gia cố cửa hầm đề phòng';
  let fortifyFlavor = 'Chủ động dựng chướng ngại và hạ áp lực mối đe dọa từ vành đai.';

  if (/(quân sự|máy bay|tiêm kích|trực thăng|chiến đấu|tên lửa|pháo|vũ khí|chiến sự|xung đột|không quân|radar|uav|drone|tàu chiến|đột kích|quân đội|oanh tạc|nổ|bom)/.test(text)) {
    themeTitle = 'Dấu vết khí tài trinh sát ngoài vành đai bắc';
    themeDetail = 'Đài 09 bắt được dải tần quân sự cũ phát lặp lại gần sân bay dã chiến bỏ hoang. Có dấu hiệu thùng linh kiện khí tài chưa bị tháo dỡ.';
    salvageLabel = 'Trinh sát thu hồi khí tài';
    salvageFlavor = 'Cử tổ trinh sát bám theo tín hiệu radar cũ để gom linh kiện và phế liệu.';
    investigateLabel = 'Giải mã tọa độ khí tài';
    investigateFlavor = 'Phân tích tần số quân sự để lần ra kho bản đồ và mẫu dị thường.';
    fortifyLabel = 'Gia cố cổng hầm đề phòng';
    fortifyFlavor = 'Tăng cường phòng thủ cửa boong-ke trước nguy cơ toán vũ trang bám theo.';
  } else if (/(bão|mưa|lũ|ngập|áp thấp|gió giật|thiên tai|động đất|sạt lở|hạn hán|nắng nóng|sương mù|lốc|triều cường|khí quyển)/.test(text)) {
    themeTitle = 'Biến động khí quyển & phao cảnh báo ven cảng';
    themeDetail = 'Trạm đo khí tượng tự động ngoài cửa sông bất ngờ phát lại tín hiệu cảnh báo gió lớn, kèm tọa độ một hầm trú ẩn lộ ra sau đợt xói lở.';
    salvageLabel = 'Thu hồi vật tư trạm khí tượng';
    salvageFlavor = 'Dò theo tín hiệu phao đo để gom phế liệu và bo mạch trước khi thời tiết xấu đi.';
    investigateLabel = 'Quét bản đồ vùng sạt lở';
    investigateFlavor = 'Giải mã tọa độ vùng vừa lộ thiên, có cơ hội tìm thấy Tinh thạch dị biến.';
    fortifyLabel = 'Chằng chống & gia cố cửa hầm';
    fortifyFlavor = 'Gia cố cửa thoát khí và hạ áp lực đe dọa từ vành đai ngoài.';
  } else if (/(đấu giá|vàng|cổ vật|báu vật|thương mại|tài chính|chứng khoán|giá|thị trường|ngân hàng|tiền|giao dịch|buôn|chợ|xuất khẩu|nhập khẩu|kinh tế|kho bạc)/.test(text)) {
    themeTitle = 'Mật hiệu phiên giao thương chợ đen & kho niêm phong';
    themeDetail = 'Trên tần số thương lái tự do xuất hiện đoạn liên lạc đứt quãng nhắc tới một kiện hàng niêm phong từ trước Ngày Tắt Lưới vừa lộ ra ở rìa chợ cũ.';
    salvageLabel = 'Dò điểm tập kết gom vật tư';
    salvageFlavor = 'Lần theo mật hiệu kho hàng để thu hồi phế liệu kim loại và linh kiện điện tử.';
    investigateLabel = 'Giải mã mật thư chợ đen';
    investigateFlavor = 'Phân tích tọa độ trao đổi để lấy mảnh bản đồ và tìm cơ hội thu Tinh thạch.';
    fortifyLabel = 'Gia cố phòng thủ đề phòng cướp';
    fortifyFlavor = 'Chuẩn bị chốt chặn quanh Trạm 09 tránh bị các nhóm buôn vũ trang dò ra.';
  } else if (/(điện|năng lượng|nhà máy|trạm biến áp|cáp|mạng|viễn thông|internet|công nghệ|chip|pin|nhiên liệu|xăng|dầu|khí đốt|công nghiệp)/.test(text)) {
    themeTitle = 'Xung điện bất thường từ trạm biến áp bỏ hoang';
    themeDetail = 'Đồng hồ đo tần số bắt được chuỗi xung cao áp chập chờn từ mạng lưới điện cũ ngoài vành đai cảng.';
    salvageLabel = 'Dò tủ điện gom linh kiện';
    salvageFlavor = 'Định hướng máy dò tới trạm biến áp để thu hồi phế liệu và mạch điện tử.';
  } else if (/(y tế|bệnh|thuốc|dịch|bệnh viện|cứu hộ|cứu nạn|cháy|hỏa hoạn|cấp cứu|vaccine|bác sĩ|tai nạn)/.test(text)) {
    themeTitle = 'Tần số cấp cứu cũ phát lại từ khu nội đô';
    themeDetail = 'Sóng ngắn lặp lại một bản thông báo khẩn cấp từ trước Ngày Tắt Lưới, có thể dẫn tới một kho tiếp tế chưa bị lục soát.';
  } else if (/(tàu|thuyền|cảng|biển|container|vận tải|đường sắt|cao tốc|cầu|giao thông|metro|sân bay|hàng không)/.test(text)) {
    themeTitle = 'Dư âm tín hiệu hàng hải trôi dạt ven sông';
    themeDetail = 'Phát thanh tự động từ một phao tiêu và bãi container cũ phát tín hiệu định vị giữa làn sương mù ven cảng.';
  }

  return {
    radio_headline: themeTitle,
    radio_body: `${themeDetail} Tổ trực đài phát thanh đã lọc nhiễu và đánh dấu khu vực nguồn phát.`,
    encounter_title: themeTitle,
    encounter_body: `${themeDetail} Tổ trực radio đã khoanh vùng được tọa độ sơ bộ. Chỉ huy muốn phản hồi tín hiệu này thế nào?`,
    choices: [
      { id: 'scan_salvage', label: salvageLabel, flavor: salvageFlavor, archetype: 'SALVAGE' as const },
      { id: 'decode_coords', label: investigateLabel, flavor: investigateFlavor, archetype: 'INVESTIGATE' as const },
      { id: 'brace_bunker', label: fortifyLabel, flavor: fortifyFlavor, archetype: 'FORTIFY' as const },
    ],
  };
}

function enrichChoices(raw: Array<{ id: string; label: string; flavor: string; archetype: SignalArchetype }>): SignalChoice[] {
  return raw.map(c => {
    const rule = ARCHETYPE_OUTCOMES[c.archetype] ?? ARCHETYPE_OUTCOMES.IGNORE;
    return {
      ...c,
      label: localizeSignalChoiceLabel(c.id, c.label, undefined, c.archetype),
      duration_minutes: rule.durationMinutes,
      effect_note: rule.effectNote,
    };
  });
}

export async function ingestNewsRssSignal(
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
  if (!opts?.force && !rssEnabled) return null;

  const fetchFn: FetchLike = opts?.fetchFn ?? (globalThis.fetch as FetchLike);
  const feeds = ingestSettings.rss_feeds;

  let pickedHeadline: { title: string; description: string; link: string } | null = null;
  let rssFetchedFrom: string | null = null;
  const rssErrors: string[] = [];
  if (typeof fetchFn === 'function') {
    for (const feedUrl of feeds.slice(0, 5)) {
      try {
        const res = await fetchFn(feedUrl, { headers: RSS_FETCH_HEADERS, signal: AbortSignal.timeout(8_000) });
        if (!res.ok) {
          rssErrors.push(`${feedUrl} -> HTTP ${res.status}`);
          continue;
        }
        const xml = await res.text();
        const items = parseRssItems(xml, 4);
        if (items.length > 0) {
          const rng = new DeterministicRng(String(world.world_seed));
          const key = new Date(nowUtcMs + 3_600_000).toISOString().slice(0, 10);
          pickedHeadline = rng.pick(items, 'rss-news-headline', key, Math.floor(nowUtcMs / 60_000));
          rssFetchedFrom = feedUrl;
          break;
        }
        rssErrors.push(`${feedUrl} -> không có mục RSS/Atom hợp lệ`);
      } catch (error: any) {
        rssErrors.push(`${feedUrl} -> ${String(error?.message || error).slice(0, 120)}`);
      }
    }
  }

  let source: 'RSS_LLM' | 'RSS_TEMPLATE' | 'FALLBACK' = pickedHeadline ? 'RSS_TEMPLATE' : 'FALLBACK';
  let payload = buildTemplateSignal(pickedHeadline);
  let llmError: string | null = null;
  let llmAttempted = false;
  let llmModelUsed: string | null = null;
  let llmProviderUsed: string | null = null;

  if (llmEnabled && pickedHeadline) {
    llmAttempted = true;
    const newsSystemPrompt = `${ingestSettings.llm_system_prompt}\n\n[KHÓA SCHEMA BẮT BUỘC — FACTS-FIRST]: Chỉ trả về JSON hợp lệ đúng định dạng:\n{"radio_headline":"<=120","radio_body":"<=420","encounter_title":"<=100","encounter_body":"<=360","choices":[{"id":"snake_case","label":"<=42","flavor":"<=140","archetype":"SALVAGE|INVESTIGATE|FORTIFY|IGNORE"}]}\nYêu cầu 2–3 lựa chọn với archetype khác nhau. Không thêm chữ nào ngoài JSON. Không viết tên riêng/thương hiệu/nhân vật lịch sử đời thực.`;
    const llmRes = await callLlmJsonDetailed(
      newsSystemPrompt,
      `Chủ đề gợi cảm hứng từ bản tin đời thực (KHÔNG chép nguyên tên thương hiệu/nhân vật đời thực, hãy chuyển hóa hoàn toàn sang bối cảnh Thành phố Cảng Trạm 09):\nTiêu đề gốc: ${pickedHeadline.title}\nTóm tắt gốc: ${pickedHeadline.description}`,
      NewsSignalLlmSchema,
      { config: opts?.llmConfig ?? llmConfigFromSettings(ingestSettings), fetchFn }
    );
    llmModelUsed = llmRes.model || null;
    llmProviderUsed = llmRes.provider || null;
    if (llmRes.data) {
      payload = {
        ...llmRes.data,
        radio_headline: sanitizeSignalCopy(llmRes.data.radio_headline),
        radio_body: sanitizeSignalCopy(llmRes.data.radio_body),
        encounter_title: sanitizeSignalCopy(llmRes.data.encounter_title),
        encounter_body: sanitizeSignalCopy(llmRes.data.encounter_body),
      } as any;
      source = 'RSS_LLM';
    } else {
      llmError = llmRes.error || 'LLM không trả về phản hồi hợp lệ.';
    }
  } else if (llmEnabled && !pickedHeadline) {
    llmError = rssErrors.length
      ? `Không kéo được bản tin RSS nên chưa gọi được LLM (${rssErrors[0]}).`
      : 'Không có bản tin RSS hợp lệ để gửi sang LLM.';
  }

  const dayKey = new Date(nowUtcMs + 3_600_000).toISOString().slice(0, 10);
  const rng = new DeterministicRng(String(world.world_seed));
  const id = `news-${rng.uint32('world-news-signal', `${dayKey}:${nowUtcMs}`, 0).toString(16)}`;
  const choices = enrichChoices(payload.choices);

  db.transaction(() => {
    // Only expire idle ACTIVE signals; never clobber a signal currently in progress
    db.db
      .prepare("UPDATE world_news_signals SET status='EXPIRED' WHERE world_id=? AND status='ACTIVE' AND resolves_at_utc_ms IS NULL")
      .run(worldId);
    db.db
      .prepare("INSERT INTO world_news_signals(id,world_id,day_key,source,headline_title,headline_link,radio_headline,radio_body,encounter_title,encounter_body,choices_json,status,created_at_utc_ms) VALUES(?,?,?,?,?,?,?,?,?,?,?,'ACTIVE',?)")
      .run(
        id,
        worldId,
        dayKey,
        source,
        pickedHeadline?.title ?? 'Bản tin dự phòng Trạm 09',
        pickedHeadline?.link ?? '',
        sanitizeSignalCopy(payload.radio_headline),
        sanitizeSignalCopy(payload.radio_body),
        sanitizeSignalCopy(payload.encounter_title),
        sanitizeSignalCopy(payload.encounter_body),
        JSON.stringify(choices),
        nowUtcMs
      );
    new EventLedger(db).append({
      worldId,
      eventType: 'WORLD_NEWS_SIGNAL',
      actorType: 'SYSTEM',
      occurredAtUtcMs: nowUtcMs,
      seed: id,
      summaryShort: sanitizeSignalCopy(payload.encounter_title).slice(0, 140),
      facts: { signalId: id, source, headline: pickedHeadline?.title ?? null },
      outcome: {
        status: 'ACTIVE',
        telegraph_esp32: `TÍN HIỆU ĐÀI 09 · 7.09 MHz\n${sanitizeSignalCopy(payload.encounter_title).slice(0, 68)}\nTín hiệu mới chờ chỉ thị ở Khay Việc Cần Ký`,
      },
      consequences: {},
    });
  });

  const saved = db.db.prepare('SELECT * FROM world_news_signals WHERE id=?').get(id) as any;
  return {
    ...normalizeWorldNewsSignal(saved),
    diagnostics: {
      rss_fetched_from: rssFetchedFrom,
      rss_errors: rssErrors,
      picked_headline: pickedHeadline?.title ?? null,
      llm_enabled: llmEnabled,
      llm_attempted: llmAttempted,
      llm_used: source === 'RSS_LLM',
      llm_model: llmModelUsed || ingestSettings.llm_model || null,
      llm_provider: llmProviderUsed || ingestSettings.llm_provider || null,
      llm_error: llmError,
    },
  };
}

interface PendingSignalCostMeta {
  choiceId: string;
  choiceLabel: string;
  choiceFlavor: string;
  archetype: SignalArchetype;
  executingLabel: string;
  powerSpent: number;
  spentItems: Record<string, number>;
  spentDeltas: SupplyEntryDelta[];
}

function finalizeWorldNewsSignal(
  db: GameDatabase,
  worldId: string,
  row: any,
  choice: SignalChoice,
  pendingMeta: PendingSignalCostMeta,
  resolvedAtUtcMs: number
) {
  const rule = ARCHETYPE_OUTCOMES[choice.archetype] ?? ARCHETYPE_OUTCOMES.IGNORE;
  const itemsCatalog = ((loadAndValidateAllConfigs() as any).items?.items ?? {}) as Record<string, { name?: string }>;
  const itemLabel = (itemId: string) => itemsCatalog[itemId]?.name || itemId;

  const gainedItems: Record<string, number> = {};
  const gainedSupplyDeltas: SupplyEntryDelta[] = [];

  if (rule.rewardItems) {
    for (const [itemId, qty] of Object.entries(rule.rewardItems)) {
      const before = getInventoryQty(db, worldId, itemId);
      db.db
        .prepare('INSERT INTO inventory_items(world_id,item_id,quantity) VALUES(?,?,?) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=quantity+excluded.quantity')
        .run(worldId, itemId, qty);
      const after = before + qty;
      gainedItems[itemId] = (gainedItems[itemId] ?? 0) + qty;
      gainedSupplyDeltas.push(makeItemDelta(itemId, qty, before, after));
    }
  }

  let crystalRoll: { chancePct: number; hit: boolean } | null = null;
  if (rule.crystalChance) {
    const seed = String((db.db.prepare('SELECT world_seed FROM worlds WHERE id=?').get(worldId) as any)?.world_seed ?? 'seed');
    const hit = new DeterministicRng(seed).next('news-signal-crystal', row.id, 0) < rule.crystalChance;
    crystalRoll = { chancePct: Math.round(rule.crystalChance * 100), hit };
    if (hit) {
      const before = getInventoryQty(db, worldId, 'mutant_crystal');
      db.db
        .prepare("INSERT INTO inventory_items(world_id,item_id,quantity) VALUES(?,'mutant_crystal',1) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=quantity+1")
        .run(worldId);
      const after = before + 1;
      gainedItems.mutant_crystal = (gainedItems.mutant_crystal ?? 0) + 1;
      gainedSupplyDeltas.push(makeItemDelta('mutant_crystal', 1, before, after, `Trúng ${crystalRoll.chancePct}%`));
    }
  }

  let defenseDelta = 0;
  if (rule.defenseGain) {
    const res = db.db.prepare('SELECT defense,defense_max FROM base_resources WHERE world_id=?').get(worldId) as any;
    const beforeDef = Number(res.defense);
    const nextDef = Math.min(Number(res.defense_max), beforeDef + rule.defenseGain);
    defenseDelta = nextDef - beforeDef;
    db.db.prepare('UPDATE base_resources SET defense=? WHERE world_id=?').run(nextDef, worldId);
    if (defenseDelta > 0) {
      gainedSupplyDeltas.push(makeResourceDelta('defense', defenseDelta, beforeDef, nextDef));
    }
  }

  if (rule.threatReduction) {
    for (const sys of ['mutant_beast', 'mutant_flora', 'roaming_raiders']) {
      reduceThreatPressure(db, worldId, sys, rule.threatReduction, resolvedAtUtcMs);
    }
  }

  const deltas: Array<{ kind: 'cost' | 'gain' | 'miss' | 'info'; text: string }> = [];
  for (const d of pendingMeta.spentDeltas) {
    deltas.push({ kind: 'cost', text: formatSupplyDeltaText(d) });
  }
  for (const d of gainedSupplyDeltas) {
    if (d.id === 'mutant_crystal' && crystalRoll?.hit) {
      deltas.push({
        kind: 'gain',
        text: `${itemLabel(d.id)} +${d.delta}${d.before !== undefined && d.after !== undefined ? ` (${d.before} → ${d.after})` : ''} · Trúng tỷ lệ ${crystalRoll.chancePct}%`,
      });
    } else {
      deltas.push({ kind: 'gain', text: formatSupplyDeltaText(d) });
    }
  }
  if (crystalRoll && !crystalRoll.hit) {
    deltas.push({ kind: 'miss', text: `Không tìm thấy Tinh thạch dị biến (trượt ${crystalRoll.chancePct}%)` });
  }
  if (rule.threatReduction) {
    deltas.push({ kind: 'gain', text: `Đe dọa -${rule.threatReduction}` });
  }
  if (deltas.length === 0) {
    deltas.push({ kind: 'info', text: 'Không tiêu hao · Đã ghi nhận vào sổ cái' });
  }

  const cleanChoiceLabel = localizeSignalChoiceLabel(choice.id, choice.label, [choice], choice.archetype);
  const bannerParts = deltas.map(d => d.text);
  const summaryText = `${cleanChoiceLabel} · ${bannerParts.join(' · ')}`;

  const outcome = {
    choiceId: choice.id,
    choiceLabel: cleanChoiceLabel,
    choiceFlavor: choice.flavor,
    archetype: choice.archetype,
    durationMinutes: rule.durationMinutes,
    spent: { power: pendingMeta.powerSpent, items: pendingMeta.spentItems },
    spentDeltas: pendingMeta.spentDeltas,
    gainedItems,
    gainedDeltas: gainedSupplyDeltas,
    defenseDelta,
    threatReduction: rule.threatReduction ?? 0,
    crystalRoll,
    deltas,
    summaryText,
    telegraph_esp32: `TÍN HIỆU ĐÀI 09 · ĐÃ XỬ LÝ\n${cleanChoiceLabel.slice(0, 52)}\n${bannerParts.join(' · ').slice(0, 84)}`,
  };

  db.db
    .prepare(
      `UPDATE world_news_signals
       SET status='RESOLVED',
           resolved_choice_id=?,
           outcome_json=?,
           resolved_at_utc_ms=?,
           acknowledged_at_utc_ms=NULL,
           active_choice_id=NULL,
           resolves_at_utc_ms=NULL,
           pending_cost_json=NULL
       WHERE id=?`
    )
    .run(choice.id, JSON.stringify(outcome), resolvedAtUtcMs, row.id);

  recordSupplyLedger(db, {
    worldId,
    simTimestamp: resolvedAtUtcMs,
    sourceType: 'RSS_SIGNAL',
    sourceId: row.id,
    sourceTitle: `${sanitizeSignalCopy(row.encounter_title || row.radio_headline)} (${cleanChoiceLabel})`,
    spent: pendingMeta.spentDeltas,
    gained: gainedSupplyDeltas,
    note: crystalRoll && !crystalRoll.hit ? `Trượt Tinh thạch (${crystalRoll.chancePct}%)` : '',
  });

  const seed = String((db.db.prepare('SELECT world_seed FROM worlds WHERE id=?').get(worldId) as any)?.world_seed ?? 'seed');
  new EventLedger(db).append({
    worldId,
    eventType: 'WORLD_NEWS_RESOLVED',
    actorType: 'COMMANDER',
    occurredAtUtcMs: resolvedAtUtcMs,
    seed,
    summaryShort: summaryText.slice(0, 140),
    facts: { signalId: row.id, choiceId: choice.id, archetype: choice.archetype, durationMinutes: rule.durationMinutes },
    outcome,
    consequences: {},
    leadershipTags: [choice.archetype === 'FORTIFY' ? 'CAUTIOUS' : 'PRAGMATIC'],
  });

  return { signalId: row.id, status: 'RESOLVED' as const, outcome, banner_message: summaryText };
}

export function resolveWorldNewsSignal(db: GameDatabase, worldId: string, signalId: string, choiceId: string, nowUtcMs: number) {
  return db.transaction(() => {
    const row = db.db.prepare("SELECT * FROM world_news_signals WHERE id=? AND world_id=? AND status='ACTIVE'").get(signalId, worldId) as any;
    if (!row) throw new Error('Tín hiệu sóng ngắn này không còn khả dụng.');
    if (row.resolves_at_utc_ms != null) {
      throw new Error('Nhiệm vụ sóng ngắn này đang được thực thi, vui lòng chờ đồng hồ hoàn tất.');
    }
    const choices = JSON.parse(row.choices_json || '[]') as SignalChoice[];
    const choice = choices.find(c => c.id === choiceId);
    if (!choice) throw new Error('Lựa chọn tín hiệu không hợp lệ.');

    const rule = ARCHETYPE_OUTCOMES[choice.archetype] ?? ARCHETYPE_OUTCOMES.IGNORE;
    const spentItems: Record<string, number> = {};
    const spentDeltas: SupplyEntryDelta[] = [];
    const powerSpent = rule.powerCost && rule.powerCost > 0 ? rule.powerCost : 0;

    if (powerSpent > 0) {
      const beforeRes = getResourceSnapshot(db, worldId);
      const p = db.db.prepare('UPDATE base_resources SET power=power-? WHERE world_id=? AND power>=?').run(powerSpent, worldId, powerSpent);
      if (!p.changes) throw new Error('Insufficient power');
      spentDeltas.push(makeResourceDelta('power', -powerSpent, beforeRes.power, beforeRes.power - powerSpent));
    }
    if (rule.itemCost) {
      for (const [itemId, qty] of Object.entries(rule.itemCost)) {
        const before = getInventoryQty(db, worldId, itemId);
        const r = db.db.prepare('UPDATE inventory_items SET quantity=quantity-? WHERE world_id=? AND item_id=? AND quantity>=?').run(qty, worldId, itemId, qty);
        if (!r.changes) throw new Error(`Insufficient item ${itemId}`);
        spentItems[itemId] = qty;
        spentDeltas.push(makeItemDelta(itemId, -qty, before, before - qty));
      }
    }

    const cleanChoiceLabel = localizeSignalChoiceLabel(choice.id, choice.label, choices, choice.archetype);
    const pendingMeta: PendingSignalCostMeta = {
      choiceId: choice.id,
      choiceLabel: cleanChoiceLabel,
      choiceFlavor: choice.flavor,
      archetype: choice.archetype,
      executingLabel: rule.executingLabel,
      powerSpent,
      spentItems,
      spentDeltas,
    };

    if (rule.durationMinutes > 0) {
      const durationSimMs = rule.durationMinutes * 60_000;
      const resolvesAt = nowUtcMs + durationSimMs;
      db.db
        .prepare(
          `UPDATE world_news_signals
           SET active_choice_id=?,
               started_at_utc_ms=?,
               resolves_at_utc_ms=?,
               duration_sim_ms=?,
               pending_cost_json=?
           WHERE id=?`
        )
        .run(choice.id, nowUtcMs, resolvesAt, durationSimMs, JSON.stringify(pendingMeta), signalId);

      const spentText = spentDeltas.map(formatSupplyDeltaText).join(' · ');
      const bannerMessage = `${rule.executingLabel}: ${cleanChoiceLabel} (${rule.durationMinutes} phút mô phỏng${spentText ? ` · ${spentText}` : ''}).`;
      const seed = String((db.db.prepare('SELECT world_seed FROM worlds WHERE id=?').get(worldId) as any)?.world_seed ?? 'seed');
      new EventLedger(db).append({
        worldId,
        eventType: 'WORLD_NEWS_STARTED',
        actorType: 'COMMANDER',
        occurredAtUtcMs: nowUtcMs,
        seed,
        summaryShort: bannerMessage.slice(0, 140),
        facts: { signalId, choiceId: choice.id, archetype: choice.archetype, durationMinutes: rule.durationMinutes, resolvesAt },
        outcome: {
          status: 'IN_PROGRESS',
          choiceId: choice.id,
          choiceLabel: cleanChoiceLabel,
          spentDeltas,
          telegraph_esp32: `TÍN HIỆU ĐÀI 09 · ${rule.executingLabel}\n${cleanChoiceLabel.slice(0, 52)}\nHoàn tất sau ${rule.durationMinutes} phút mô phỏng`,
        },
        consequences: {},
      });

      return {
        signalId,
        status: 'IN_PROGRESS' as const,
        choiceId: choice.id,
        choiceLabel: cleanChoiceLabel,
        executing_label: rule.executingLabel,
        started_at_utc_ms: nowUtcMs,
        resolves_at_utc_ms: resolvesAt,
        duration_sim_ms: durationSimMs,
        duration_minutes: rule.durationMinutes,
        spent: { power: powerSpent, items: spentItems },
        spentDeltas,
        banner_message: bannerMessage,
      };
    }

    return finalizeWorldNewsSignal(db, worldId, row, choice, pendingMeta, nowUtcMs);
  });
}

export function completeDueWorldNewsSignals(db: GameDatabase, worldId: string, simNow: number): number {
  return db.transaction(() => {
    const due = db.db
      .prepare(
        `SELECT * FROM world_news_signals
         WHERE world_id=? AND status='ACTIVE' AND resolves_at_utc_ms IS NOT NULL AND resolves_at_utc_ms <= ?
         ORDER BY resolves_at_utc_ms ASC, id ASC`
      )
      .all(worldId, simNow) as any[];
    if (!due.length) return 0;

    let completed = 0;
    for (const row of due) {
      const choices = (() => {
        try {
          return JSON.parse(row.choices_json || '[]') as SignalChoice[];
        } catch {
          return [];
        }
      })();
      let pendingMeta: PendingSignalCostMeta | null = null;
      try {
        pendingMeta = row.pending_cost_json ? JSON.parse(row.pending_cost_json) : null;
      } catch {
        pendingMeta = null;
      }
      const choiceId = String(row.active_choice_id || pendingMeta?.choiceId || choices[0]?.id || 'scan_salvage');
      const matched = choices.find(c => c.id === choiceId);
      const archetype = matched?.archetype || pendingMeta?.archetype || inferArchetypeFromChoiceId(choiceId);
      const rule = ARCHETYPE_OUTCOMES[archetype] ?? ARCHETYPE_OUTCOMES.IGNORE;
      const choice: SignalChoice = matched ?? {
        id: choiceId,
        label: localizeSignalChoiceLabel(choiceId, pendingMeta?.choiceLabel, choices, archetype),
        flavor: pendingMeta?.choiceFlavor || '',
        archetype,
        duration_minutes: rule.durationMinutes,
        effect_note: rule.effectNote,
      };
      const meta: PendingSignalCostMeta = pendingMeta ?? {
        choiceId: choice.id,
        choiceLabel: choice.label,
        choiceFlavor: choice.flavor,
        archetype: choice.archetype,
        executingLabel: rule.executingLabel,
        powerSpent: rule.powerCost ?? 0,
        spentItems: rule.itemCost ?? {},
        spentDeltas: [],
      };
      finalizeWorldNewsSignal(db, worldId, row, choice, meta, Number(row.resolves_at_utc_ms || simNow));
      completed++;
    }
    return completed;
  });
}

export function normalizeWorldNewsSignal(row: any): any {
  const rawChoices = (() => {
    try {
      return JSON.parse(row.choices_json || '[]') as any[];
    } catch {
      return [];
    }
  })();
  const choices: SignalChoice[] = rawChoices.map(c => {
    const archetype = (c.archetype in ARCHETYPE_OUTCOMES ? c.archetype : inferArchetypeFromChoiceId(c.id)) as SignalArchetype;
    const rule = ARCHETYPE_OUTCOMES[archetype] ?? ARCHETYPE_OUTCOMES.IGNORE;
    return {
      id: String(c.id || 'ignore'),
      label: localizeSignalChoiceLabel(c.id, c.label, undefined, archetype),
      flavor: sanitizeSignalCopy(c.flavor),
      archetype,
      duration_minutes: typeof c.duration_minutes === 'number' ? c.duration_minutes : rule.durationMinutes,
      effect_note: c.effect_note && String(c.effect_note).includes('Thời gian:') ? c.effect_note : rule.effectNote,
    };
  });

  const isExecuting = row.status === 'ACTIVE' && row.resolves_at_utc_ms != null;
  let pendingMeta: PendingSignalCostMeta | null = null;
  try {
    pendingMeta = row.pending_cost_json ? JSON.parse(row.pending_cost_json) : null;
  } catch {
    pendingMeta = null;
  }

  let outcome: any = null;
  try {
    outcome = row.outcome_json ? JSON.parse(row.outcome_json) : null;
  } catch {
    outcome = null;
  }

  if (row.status === 'RESOLVED') {
    const choiceId = String(outcome?.choiceId || row.resolved_choice_id || '');
    const matched = choices.find(c => c.id === choiceId);
    const archetype = (outcome?.archetype || matched?.archetype || inferArchetypeFromChoiceId(choiceId)) as SignalArchetype;
    const rule = ARCHETYPE_OUTCOMES[archetype] ?? ARCHETYPE_OUTCOMES.IGNORE;
    const choiceLabel = localizeSignalChoiceLabel(choiceId, outcome?.choiceLabel, choices, archetype);
    const itemsCatalog = ((loadAndValidateAllConfigs() as any).items?.items ?? {}) as Record<string, { name?: string }>;
    const itemLabel = (id: string) => itemsCatalog[id]?.name || id;

    let deltas: Array<{ kind: 'cost' | 'gain' | 'miss' | 'info'; text: string }> = Array.isArray(outcome?.deltas)
      ? outcome.deltas.filter((d: any) => d && typeof d.text === 'string' && d.text.trim())
      : [];

    if (deltas.length === 0) {
      const rebuilt: Array<{ kind: 'cost' | 'gain' | 'miss' | 'info'; text: string }> = [];
      const spentPower = Number(outcome?.spent?.power ?? rule.powerCost ?? 0);
      const spentItems = (outcome?.spent?.items ?? rule.itemCost ?? {}) as Record<string, number>;
      const gainedItems = (outcome?.gainedItems ?? rule.rewardItems ?? {}) as Record<string, number>;
      const defGain = Number(outcome?.defenseDelta ?? rule.defenseGain ?? 0);
      const threatRed = Number(outcome?.threatReduction ?? rule.threatReduction ?? 0);

      if (spentPower > 0) rebuilt.push({ kind: 'cost', text: `Điện -${spentPower}` });
      for (const [k, q] of Object.entries(spentItems)) {
        if (Number(q) > 0) rebuilt.push({ kind: 'cost', text: `${itemLabel(k)} -${q}` });
      }
      for (const [k, q] of Object.entries(gainedItems)) {
        if (Number(q) > 0) rebuilt.push({ kind: 'gain', text: `${itemLabel(k)} +${q}` });
      }
      if (defGain > 0) rebuilt.push({ kind: 'gain', text: `Phòng thủ +${defGain}` });
      if (threatRed > 0) rebuilt.push({ kind: 'gain', text: `Đe dọa -${threatRed}` });
      if (rebuilt.length === 0) rebuilt.push({ kind: 'info', text: 'Không tiêu hao · Đã ghi nhận vào sổ cái' });
      deltas = rebuilt;
    }

    outcome = {
      ...(outcome ?? {}),
      choiceId,
      choiceLabel,
      choiceFlavor: outcome?.choiceFlavor || matched?.flavor || '',
      archetype,
      deltas,
      summaryText: outcome?.summaryText || `${choiceLabel} · ${deltas.map(d => d.text).join(' · ')}`,
    };
  }

  const activeChoiceId = row.active_choice_id || pendingMeta?.choiceId || null;
  const activeChoice = activeChoiceId ? choices.find(c => c.id === activeChoiceId) : null;
  const activeArchetype = activeChoice?.archetype || pendingMeta?.archetype || (activeChoiceId ? inferArchetypeFromChoiceId(activeChoiceId) : null);

  return {
    ...row,
    radio_headline: sanitizeSignalCopy(row.radio_headline),
    radio_body: sanitizeSignalCopy(row.radio_body),
    encounter_title: sanitizeSignalCopy(row.encounter_title),
    encounter_body: sanitizeSignalCopy(row.encounter_body),
    choices,
    outcome,
    execution_status: isExecuting ? 'IN_PROGRESS' : row.status,
    active_choice_id: activeChoiceId,
    active_choice_label: activeChoiceId
      ? localizeSignalChoiceLabel(activeChoiceId, pendingMeta?.choiceLabel, choices, activeArchetype)
      : null,
    executing_label: isExecuting
      ? pendingMeta?.executingLabel || (activeArchetype ? ARCHETYPE_OUTCOMES[activeArchetype].executingLabel : 'ĐANG DÒ TỌA ĐỘ / THU HỒI')
      : null,
    started_at_utc_ms: row.started_at_utc_ms != null ? Number(row.started_at_utc_ms) : null,
    resolves_at_utc_ms: row.resolves_at_utc_ms != null ? Number(row.resolves_at_utc_ms) : null,
    duration_sim_ms: row.duration_sim_ms != null ? Number(row.duration_sim_ms) : null,
    pending_spent: pendingMeta?.spentDeltas ?? [],
    acknowledged: Boolean(row.acknowledged_at_utc_ms),
  };
}

export function acknowledgeWorldNewsSignal(db: GameDatabase, worldId: string, signalId: string, nowUtcMs: number) {
  return db.transaction(() => {
    const res = db.db
      .prepare("UPDATE world_news_signals SET acknowledged_at_utc_ms=? WHERE id=? AND world_id=? AND status='RESOLVED'")
      .run(nowUtcMs, signalId, worldId);
    if (!res.changes) throw new Error('Không tìm thấy phiếu kết quả tín hiệu.');
    return { signalId, acknowledged: true };
  });
}

/**
 * M17.4: Deterministic 3 random RSS news ingest slots per simulated day
 * (Morning 06:00-11:30, Afternoon 12:30-17:30, Evening 18:30-23:00).
 */
export function getDailyRssScheduleHours(worldSeed: string, dayKey: string): [number, number, number] {
  const rng = new DeterministicRng(worldSeed || 'seed');
  const slot0 = 6 + rng.int(0, 330, 'rss-slot', dayKey, 0) / 60; // 06:00 .. 11:30
  const slot1 = 12.5 + rng.int(0, 300, 'rss-slot', dayKey, 1) / 60; // 12:30 .. 17:30
  const slot2 = 18.5 + rng.int(0, 270, 'rss-slot', dayKey, 2) / 60; // 18:30 .. 23:00
  return [Number(slot0.toFixed(2)), Number(slot1.toFixed(2)), Number(slot2.toFixed(2))];
}

const inFlightRssAutoKeys = new Set<string>();

/**
 * M17.4: Auto-triggers RSS news ingest up to 3 random times per simulated day when `rss_enabled` is ON.
 * Non-blocking (runs async in background) and safe across restarts using `world_news_signals` count for `day_key`.
 */
export function scheduleDailyRssNewsIngest(
  db: GameDatabase,
  worldId: string,
  nowUtcMs: number,
  opts?: { fetchFn?: FetchLike },
): boolean {
  const settings = readIngestSettings(db, worldId);
  if (!settings.rss_enabled) return false;

  const world = db.db.prepare('SELECT world_seed FROM worlds WHERE id=?').get(worldId) as any;
  if (!world) return false;

  const dayKey = new Date(nowUtcMs + 3_600_000).toISOString().slice(0, 10);
  const simDate = new Date(nowUtcMs);
  const simHour = simDate.getHours() + simDate.getMinutes() / 60;

  const slots = getDailyRssScheduleHours(String(world.world_seed ?? 'seed'), dayKey);
  const dueCount = slots.filter((h) => simHour >= h).length;
  if (dueCount <= 0) return false;

  const existingToday = Number(
    (
      db.db
        .prepare('SELECT COUNT(*) AS n FROM world_news_signals WHERE world_id=? AND day_key=?')
        .get(worldId, dayKey) as any
    )?.n ?? 0,
  );
  if (existingToday >= dueCount || existingToday >= 3) return false;

  // Do not interrupt if a signal is currently executing on a countdown
  const hasExecuting = Boolean(
    db.db
      .prepare("SELECT 1 FROM world_news_signals WHERE world_id=? AND status='ACTIVE' AND resolves_at_utc_ms IS NOT NULL LIMIT 1")
      .get(worldId),
  );
  if (hasExecuting) return false;

  const lockKey = `${worldId}:${dayKey}:${dueCount}`;
  if (inFlightRssAutoKeys.has(lockKey)) return false;
  inFlightRssAutoKeys.add(lockKey);

  void ingestNewsRssSignal(db, worldId, nowUtcMs, { force: false, fetchFn: opts?.fetchFn })
    .catch(() => {
      // Fallback / network error already isolated
    })
    .finally(() => {
      inFlightRssAutoKeys.delete(lockKey);
    });
  return true;
}
