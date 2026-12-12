import { z } from 'zod';
import type { GameDatabase } from '../db/connection.js';
import { DeterministicRng } from '../engine/rng.js';
import { EventLedger } from '../engine/ledger.js';
import { reduceThreatPressure } from '../engine/crisis.js';
import { loadAndValidateAllConfigs } from '../config/loader.js';
import { callLlmJsonDetailed, type FetchLike, type LlmConfig } from './llmClient.js';
import { llmConfigFromSettings, readIngestSettings } from './ingestSettings.js';

export const DEFAULT_RSS_FEEDS = ['https://vnexpress.net/rss/tin-moi-nhat.rss'];

export type SignalArchetype = 'SALVAGE' | 'INVESTIGATE' | 'FORTIFY' | 'IGNORE';

export interface SignalChoice {
  id: string;
  label: string;
  flavor: string;
  archetype: SignalArchetype;
  effect_note: string;
}

// Facts-First Engine-owned outcomes: LLM can NEVER invent items, lethal damage, or unbounded rewards
const ARCHETYPE_OUTCOMES: Record<
  SignalArchetype,
  {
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
    powerCost: 3,
    rewardItems: { scrap_metal: 2, electronic_parts: 1 },
    effectNote: 'Tốn 3 Điện · Thu 2 Phế liệu, 1 Linh kiện điện tử',
  },
  INVESTIGATE: {
    powerCost: 4,
    rewardItems: { map_fragment: 1 },
    crystalChance: 0.35,
    effectNote: 'Tốn 4 Điện · Thu 1 Mảnh bản đồ + 35% Tinh thạch dị biến',
  },
  FORTIFY: {
    itemCost: { scrap_metal: 2 },
    defenseGain: 4,
    threatReduction: 6,
    effectNote: 'Tốn 2 Phế liệu · +4 Phòng thủ, giảm 6 Đe dọa',
  },
  IGNORE: {
    effectNote: 'Không tiêu hao · Ghi nhận bản tin vào sổ cái',
  },
};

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

function buildTemplateSignal(headline: { title: string; description: string; link: string } | null) {
  const text = `${headline?.title ?? ''} ${headline?.description ?? ''}`.toLocaleLowerCase('vi');
  let themeTitle = 'Tín hiệu đứt đoạn ở vành đai cảng cũ';
  let themeDetail = 'Bộ thu Trạm 09 lọc được một dải sóng ngắn bị nhiễu mạnh phát lặp lại từ khu kho bãi bỏ hoang phía đông.';
  if (/(điện|năng lượng|nhà máy|trạm|cáp|mạng|công nghiệp)/.test(text)) {
    themeTitle = 'Xung điện bất thường từ trạm biến áp bỏ hoang';
    themeDetail = 'Đồng hồ đo tần số bắt được chuỗi xung cao áp chập chờn từ mạng lưới điện cũ ngoài vành đai cảng.';
  } else if (/(bão|mưa|lũ|biển|cảng|tàu|bay|hàng không|đường)/.test(text)) {
    themeTitle = 'Dư âm tín hiệu hàng hải trôi dạt ven sông';
    themeDetail = 'Phát thanh tự động từ một phao tiêu hoặc kho vận cũ phát tín hiệu định vị giữa làn sương mù ven cảng.';
  } else if (/(y tế|bệnh|thuốc|dịch|bệnh viện|cứu hộ|cháy)/.test(text)) {
    themeTitle = 'Tần số cấp cứu cũ phát lại từ khu nội đô';
    themeDetail = 'Sóng ngắn lặp lại một bản thông báo khẩn cấp từ trước Ngày Tắt Lưới, có thể dẫn tới một kho y tế chưa bị lục soát.';
  } else if (/(đấu giá|vàng|cổ|kho|chợ|thương mại|tài chính|giá)/.test(text)) {
    themeTitle = 'Tin đồn kho niêm phong từ các nhóm trao đổi';
    themeDetail = 'Trên kênh thương lái tự do xuất hiện đoạn hội thoại đứt quãng nhắc tới một hầm chứa còn nguyên niêm phong ở vành đai ngoài.';
  }
  return {
    radio_headline: themeTitle,
    radio_body: `${themeDetail} Tổ trực đài phát thanh đã lọc nhiễu và đánh dấu khu vực nguồn phát.`,
    encounter_title: themeTitle,
    encounter_body: `${themeDetail} Tổ trực radio đã khoanh vùng được tọa độ sơ bộ. Chỉ huy muốn phản hồi tín hiệu này thế nào?`,
    choices: [
      { id: 'scan_salvage', label: 'Dò tọa độ gom linh kiện', flavor: 'Định hướng máy dò về nguồn phát để thu hồi phế liệu và mạch điện.', archetype: 'SALVAGE' as const },
      { id: 'decode_coords', label: 'Giải mã bản đồ & tìm dị thường', flavor: 'Dùng Trạm Radio phân tích sâu tọa độ, có cơ hội phát hiện Tinh Thạch.', archetype: 'INVESTIGATE' as const },
      { id: 'brace_bunker', label: 'Gia cố cửa hầm đề phòng', flavor: 'Chủ động dựng chướng ngại và hạ áp lực mối đe dọa từ vành đai.', archetype: 'FORTIFY' as const },
    ],
  };
}

function enrichChoices(raw: Array<{ id: string; label: string; flavor: string; archetype: SignalArchetype }>): SignalChoice[] {
  return raw.map(c => ({
    ...c,
    effect_note: ARCHETYPE_OUTCOMES[c.archetype].effectNote,
  }));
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

  if (llmEnabled && pickedHeadline) {
    llmAttempted = true;
    const newsSystemPrompt = `${ingestSettings.llm_system_prompt}\n\n[KHÓA SCHEMA BẮT BUỘC — FACTS-FIRST]: Chỉ trả về JSON hợp lệ đúng định dạng:\n{"radio_headline":"<=120","radio_body":"<=420","encounter_title":"<=100","encounter_body":"<=360","choices":[{"id":"snake_case","label":"<=42","flavor":"<=140","archetype":"SALVAGE|INVESTIGATE|FORTIFY|IGNORE"}]}\nYêu cầu 2–3 lựa chọn với archetype khác nhau. Không thêm chữ nào ngoài JSON.`;
    const llmRes = await callLlmJsonDetailed(
      newsSystemPrompt,
      `Chủ đề gợi cảm hứng từ bản tin đời thực (KHÔNG chép nguyên tên thương hiệu/nhân vật đời thực, hãy chuyển hóa hoàn toàn sang bối cảnh Thành phố Cảng Trạm 09):\nTiêu đề gốc: ${pickedHeadline.title}\nTóm tắt gốc: ${pickedHeadline.description}`,
      NewsSignalLlmSchema,
      { config: opts?.llmConfig ?? llmConfigFromSettings(ingestSettings), fetchFn }
    );
    if (llmRes.data) {
      payload = llmRes.data as any;
      source = 'RSS_LLM';
    } else {
      llmError = llmRes.error;
    }
  }

  const dayKey = new Date(nowUtcMs + 3_600_000).toISOString().slice(0, 10);
  const rng = new DeterministicRng(String(world.world_seed));
  const id = `news-${rng.uint32('world-news-signal', `${dayKey}:${nowUtcMs}`, 0).toString(16)}`;
  const choices = enrichChoices(payload.choices);

  db.transaction(() => {
    db.db.prepare("UPDATE world_news_signals SET status='EXPIRED' WHERE world_id=? AND status='ACTIVE'").run(worldId);
    db.db
      .prepare("INSERT INTO world_news_signals(id,world_id,day_key,source,headline_title,headline_link,radio_headline,radio_body,encounter_title,encounter_body,choices_json,status,created_at_utc_ms) VALUES(?,?,?,?,?,?,?,?,?,?,?,'ACTIVE',?)")
      .run(
        id,
        worldId,
        dayKey,
        source,
        pickedHeadline?.title ?? 'Bản tin dự phòng Trạm 09',
        pickedHeadline?.link ?? '',
        payload.radio_headline,
        payload.radio_body,
        payload.encounter_title,
        payload.encounter_body,
        JSON.stringify(choices),
        nowUtcMs
      );
    new EventLedger(db).append({
      worldId,
      eventType: 'WORLD_NEWS_SIGNAL',
      actorType: 'SYSTEM',
      occurredAtUtcMs: nowUtcMs,
      seed: id,
      summaryShort: payload.encounter_title.slice(0, 140),
      facts: { signalId: id, source, headline: pickedHeadline?.title ?? null },
      outcome: {
        status: 'ACTIVE',
        telegraph_esp32: `TÍN HIỆU ĐÀI 09 · 7.09 MHz\n${payload.encounter_title.slice(0, 68)}\nTín hiệu mới chờ chỉ thị ở Khay Việc Cần Ký`,
      },
      consequences: {},
    });
  });

  const saved = db.db.prepare('SELECT * FROM world_news_signals WHERE id=?').get(id) as any;
  return {
    ...saved,
    choices,
    diagnostics: {
      rss_fetched_from: rssFetchedFrom,
      rss_errors: rssErrors,
      llm_attempted: llmAttempted,
      llm_used: source === 'RSS_LLM',
      llm_error: llmError,
    },
  };
}

export function resolveWorldNewsSignal(db: GameDatabase, worldId: string, signalId: string, choiceId: string, nowUtcMs: number) {
  return db.transaction(() => {
    const row = db.db.prepare("SELECT * FROM world_news_signals WHERE id=? AND world_id=? AND status='ACTIVE'").get(signalId, worldId) as any;
    if (!row) throw new Error('Tín hiệu sóng ngắn này không còn khả dụng.');
    const choices = JSON.parse(row.choices_json || '[]') as SignalChoice[];
    const choice = choices.find(c => c.id === choiceId);
    if (!choice) throw new Error('Lựa chọn tín hiệu không hợp lệ.');

    const rule = ARCHETYPE_OUTCOMES[choice.archetype] ?? ARCHETYPE_OUTCOMES.IGNORE;
    const itemsCatalog = ((loadAndValidateAllConfigs() as any).items?.items ?? {}) as Record<string, { name?: string }>;
    const itemLabel = (itemId: string) => itemsCatalog[itemId]?.name || itemId;

    const spentItems: Record<string, number> = {};
    const powerSpent = rule.powerCost && rule.powerCost > 0 ? rule.powerCost : 0;
    if (powerSpent > 0) {
      const p = db.db.prepare('UPDATE base_resources SET power=power-? WHERE world_id=? AND power-?>=10').run(powerSpent, worldId, powerSpent);
      if (!p.changes) throw new Error('Insufficient power');
    }
    if (rule.itemCost) {
      for (const [itemId, qty] of Object.entries(rule.itemCost)) {
        const r = db.db.prepare('UPDATE inventory_items SET quantity=quantity-? WHERE world_id=? AND item_id=? AND quantity>=?').run(qty, worldId, itemId, qty);
        if (!r.changes) throw new Error(`Insufficient item ${itemId}`);
        spentItems[itemId] = qty;
      }
    }

    const gainedItems: Record<string, number> = {};
    if (rule.rewardItems) {
      for (const [itemId, qty] of Object.entries(rule.rewardItems)) {
        db.db.prepare('INSERT INTO inventory_items(world_id,item_id,quantity) VALUES(?,?,?) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=quantity+excluded.quantity').run(worldId, itemId, qty);
        gainedItems[itemId] = (gainedItems[itemId] ?? 0) + qty;
      }
    }
    let crystalRoll: { chancePct: number; hit: boolean } | null = null;
    if (rule.crystalChance) {
      const seed = String((db.db.prepare('SELECT world_seed FROM worlds WHERE id=?').get(worldId) as any)?.world_seed ?? 'seed');
      const hit = new DeterministicRng(seed).next('news-signal-crystal', signalId, 0) < rule.crystalChance;
      crystalRoll = { chancePct: Math.round(rule.crystalChance * 100), hit };
      if (hit) {
        db.db.prepare("INSERT INTO inventory_items(world_id,item_id,quantity) VALUES(?,'mutant_crystal',1) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=quantity+1").run(worldId);
        gainedItems.mutant_crystal = (gainedItems.mutant_crystal ?? 0) + 1;
      }
    }
    let defenseDelta = 0;
    if (rule.defenseGain) {
      const res = db.db.prepare('SELECT defense,defense_max FROM base_resources WHERE world_id=?').get(worldId) as any;
      const nextDef = Math.min(Number(res.defense_max), Number(res.defense) + rule.defenseGain);
      defenseDelta = nextDef - Number(res.defense);
      db.db.prepare('UPDATE base_resources SET defense=? WHERE world_id=?').run(nextDef, worldId);
    }
    if (rule.threatReduction) {
      for (const sys of ['mutant_beast', 'mutant_flora', 'roaming_raiders']) {
        reduceThreatPressure(db, worldId, sys, rule.threatReduction, nowUtcMs);
      }
    }

    const deltas: Array<{ kind: 'cost' | 'gain' | 'miss' | 'info'; text: string }> = [];
    if (powerSpent > 0) deltas.push({ kind: 'cost', text: `Điện -${powerSpent}` });
    for (const [itemId, qty] of Object.entries(spentItems)) {
      deltas.push({ kind: 'cost', text: `${itemLabel(itemId)} -${qty}` });
    }
    for (const [itemId, qty] of Object.entries(gainedItems)) {
      if (itemId === 'mutant_crystal' && crystalRoll?.hit) {
        deltas.push({ kind: 'gain', text: `${itemLabel(itemId)} +${qty} (Trúng tỷ lệ ${crystalRoll.chancePct}%)` });
      } else {
        deltas.push({ kind: 'gain', text: `${itemLabel(itemId)} +${qty}` });
      }
    }
    if (crystalRoll && !crystalRoll.hit) {
      deltas.push({ kind: 'miss', text: `Không tìm thấy Tinh thạch dị biến (trượt ${crystalRoll.chancePct}%)` });
    }
    if (defenseDelta > 0) deltas.push({ kind: 'gain', text: `Phòng thủ +${defenseDelta}` });
    if (rule.threatReduction) deltas.push({ kind: 'gain', text: `Đe dọa -${rule.threatReduction}` });
    if (deltas.length === 0) deltas.push({ kind: 'info', text: 'Không tiêu hao · Đã ghi nhận vào sổ cái' });

    const bannerParts = deltas.map(d => d.text);
    const summaryText = `${choice.label} · ${bannerParts.join(' · ')}`;

    const outcome = {
      choiceId,
      choiceLabel: choice.label,
      choiceFlavor: choice.flavor,
      archetype: choice.archetype,
      spent: { power: powerSpent, items: spentItems },
      gainedItems,
      defenseDelta,
      threatReduction: rule.threatReduction ?? 0,
      crystalRoll,
      deltas,
      summaryText,
      telegraph_esp32: `TÍN HIỆU ĐÀI 09 · ĐÃ XỬ LÝ\n${choice.label.slice(0, 52)}\n${bannerParts.join(' · ').slice(0, 84)}`,
    };
    db.db
      .prepare("UPDATE world_news_signals SET status='RESOLVED',resolved_choice_id=?,outcome_json=?,resolved_at_utc_ms=?,acknowledged_at_utc_ms=NULL WHERE id=?")
      .run(choiceId, JSON.stringify(outcome), nowUtcMs, signalId);
    const seed = String((db.db.prepare('SELECT world_seed FROM worlds WHERE id=?').get(worldId) as any)?.world_seed ?? 'seed');
    new EventLedger(db).append({
      worldId,
      eventType: 'WORLD_NEWS_RESOLVED',
      actorType: 'COMMANDER',
      occurredAtUtcMs: nowUtcMs,
      seed,
      summaryShort: summaryText.slice(0, 140),
      facts: { signalId, choiceId, archetype: choice.archetype },
      outcome,
      consequences: {},
      leadershipTags: [choice.archetype === 'FORTIFY' ? 'CAUTIOUS' : 'PRAGMATIC'],
    });
    return { signalId, status: 'RESOLVED', outcome, banner_message: summaryText };
  });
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
