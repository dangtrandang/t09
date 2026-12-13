import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { GameDatabase } from '../db/connection.js';

export type SupplySourceType =
  | 'RSS_SIGNAL'
  | 'EXPEDITION'
  | 'CRAFT'
  | 'NPC_TRADE'
  | 'STATION'
  | 'VAULT';

export interface SupplyEntryDelta {
  kind: 'item' | 'resource' | 'gear';
  id: string;
  label: string;
  delta: number;
  before?: number;
  after?: number;
  rarity?: string;
  note?: string;
}

export interface SupplyLedgerEntry {
  id: number | string;
  sim_timestamp: number;
  source_type: SupplySourceType;
  source_id: string;
  source_title: string;
  spent: SupplyEntryDelta[];
  gained: SupplyEntryDelta[];
  note: string;
}

const itemCatalog = YAML.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'config/items.yaml'), 'utf8')
).items as Record<string, { name?: string }>;

const zoneCatalog = YAML.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'config/zones.yaml'), 'utf8')
).zones as Record<string, { name?: string }>;

const npcCatalog = YAML.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'config/external_npcs_p2.yaml'), 'utf8')
).npcs as Record<string, { name?: string }>;

function vaultKindLabel(kind?: string | null): string {
  if (kind === 'vault_lore_fragment') return 'Hộp đen nhật ký';
  if (kind === 'vault_radio_signal') return 'Tín hiệu cứu hộ';
  return 'Tủ sắt niêm phong';
}

const RESOURCE_LABELS: Record<string, string> = {
  water: 'Nước',
  food: 'Lương thực',
  power: 'Điện',
  defense: 'Phòng thủ',
};

const RARITY_LABELS: Record<string, string> = {
  common: 'Phổ thông',
  uncommon: 'Ít gặp',
  rare: 'Hiếm',
  epic: 'Sử thi',
  COMMON: 'Phổ thông',
  UNCOMMON: 'Ít gặp',
  RARE: 'Hiếm',
  EPIC: 'Sử thi',
};

export function supplyItemLabel(itemId: string): string {
  return itemCatalog[itemId]?.name || itemId;
}

export function supplyResourceLabel(key: string): string {
  return RESOURCE_LABELS[key] || key;
}

export function getInventoryQty(db: GameDatabase, worldId: string, itemId: string): number {
  return Number(
    (
      db.db
        .prepare('SELECT quantity FROM inventory_items WHERE world_id=? AND item_id=?')
        .get(worldId, itemId) as any
    )?.quantity ?? 0
  );
}

export function getResourceSnapshot(
  db: GameDatabase,
  worldId: string
): { water: number; food: number; power: number; defense: number } {
  const row = db.db
    .prepare('SELECT water, food, power, defense FROM base_resources WHERE world_id=?')
    .get(worldId) as any;
  return {
    water: Number(row?.water ?? 0),
    food: Number(row?.food ?? 0),
    power: Number(row?.power ?? 0),
    defense: Number(row?.defense ?? 0),
  };
}

export function makeItemDelta(
  itemId: string,
  delta: number,
  before?: number,
  after?: number,
  note?: string
): SupplyEntryDelta {
  return {
    kind: 'item',
    id: itemId,
    label: supplyItemLabel(itemId),
    delta,
    ...(before !== undefined ? { before } : {}),
    ...(after !== undefined ? { after } : {}),
    ...(note ? { note } : {}),
  };
}

export function makeResourceDelta(
  resourceKey: 'water' | 'food' | 'power' | 'defense',
  delta: number,
  before?: number,
  after?: number,
  note?: string
): SupplyEntryDelta {
  return {
    kind: 'resource',
    id: resourceKey,
    label: supplyResourceLabel(resourceKey),
    delta,
    ...(before !== undefined ? { before } : {}),
    ...(after !== undefined ? { after } : {}),
    ...(note ? { note } : {}),
  };
}

export function makeGearDelta(
  gear: { id: string; name: string; rarity?: string },
  note?: string
): SupplyEntryDelta {
  return {
    kind: 'gear',
    id: gear.id,
    label: gear.name,
    delta: 1,
    ...(gear.rarity ? { rarity: RARITY_LABELS[gear.rarity] || gear.rarity } : {}),
    ...(note ? { note } : {}),
  };
}

export function formatSupplyDeltaText(d: SupplyEntryDelta): string {
  if (d.kind === 'gear') {
    const r = d.rarity ? ` (${d.rarity})` : '';
    const n = d.note ? ` · ${d.note}` : '';
    return `${d.label}${r} +1${n}`;
  }
  const sign = d.delta > 0 ? '+' : '';
  const range =
    d.before !== undefined && d.after !== undefined ? ` (${d.before} → ${d.after})` : '';
  const note = d.note ? ` · ${d.note}` : '';
  return `${d.label} ${sign}${d.delta}${range}${note}`;
}

export function recordSupplyLedger(
  db: GameDatabase,
  entry: {
    worldId: string;
    simTimestamp: number;
    sourceType: SupplySourceType;
    sourceId?: string;
    sourceTitle: string;
    spent?: SupplyEntryDelta[];
    gained?: SupplyEntryDelta[];
    note?: string;
  }
): number | null {
  const spent = (entry.spent ?? []).filter(d => d.delta !== 0);
  const gained = (entry.gained ?? []).filter(d => d.delta !== 0);
  if (spent.length === 0 && gained.length === 0 && !entry.note) return null;

  const res = db.db
    .prepare(
      `INSERT INTO supply_ledger(
        world_id, sim_timestamp_utc_ms, source_type, source_id, source_title,
        spent_json, gained_json, note, created_at_utc_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      entry.worldId,
      Math.round(entry.simTimestamp),
      entry.sourceType,
      String(entry.sourceId ?? '').slice(0, 120),
      String(entry.sourceTitle).slice(0, 160),
      JSON.stringify(spent),
      JSON.stringify(gained),
      String(entry.note ?? '').slice(0, 240),
      Math.round(entry.simTimestamp)
    );
  return Number(res.lastInsertRowid);
}

function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function extractLegacyEntriesFromEventLedger(
  db: GameDatabase,
  worldId: string,
  existingKeys: Set<string>,
  limit: number
): SupplyLedgerEntry[] {
  if (limit <= 0) return [];
  const resetFloor = Number(
    (
      db.db
        .prepare("SELECT MAX(seq) AS seq FROM event_ledger WHERE world_id=? AND event_type='WORLD_RESET'")
        .get(worldId) as { seq: number | null } | undefined
    )?.seq ?? 0
  );
  const rows = db.db
    .prepare(
      `SELECT seq, event_type, occurred_at_utc_ms, summary_short, facts_json, outcome_json
       FROM event_ledger
       WHERE world_id=?
         AND seq>?
         AND event_type IN (
           'WORLD_NEWS_RESOLVED','EXPEDITION_DEBRIEF','CRAFT_COMPLETED','NPC_TRADE',
           'STATION_RESUPPLIED','BASE_FORTIFIED','BUILDING_REPAIRED','GEAR_REPAIRED',
           'BLIND_VAULT_CLAIMED','STORY_TAPE_DECODED','SCAVENGER_AWAKENED','SCAVENGER_RECRUITED',
           'CRISIS_RESOLVED','CORPSE_BEACON_RECOVERED'
         )
       ORDER BY seq DESC
       LIMIT ?`
    )
    .all(worldId, resetFloor, limit * 2) as any[];

  const out: SupplyLedgerEntry[] = [];
  for (const r of rows) {
    if (out.length >= limit) break;
    const facts = safeJson<any>(r.facts_json, {});
    const outcome = safeJson<any>(r.outcome_json, {});
    const spent: SupplyEntryDelta[] = [];
    const gained: SupplyEntryDelta[] = [];
    let sourceType: SupplySourceType = 'STATION';
    let sourceId = `ledger-${r.seq}`;
    let sourceTitle = String(r.summary_short || r.event_type);

    if (r.event_type === 'WORLD_NEWS_RESOLVED') {
      sourceType = 'RSS_SIGNAL';
      sourceId = String(facts.signalId || sourceId);
      const rawChoice = String(outcome.choiceLabel || r.summary_short || 'Tín hiệu Đài 09');
      const cleanChoice = rawChoice
        .replace(/\bscan_salvage\b/gi, 'Dò tọa độ gom linh kiện')
        .replace(/\bdecode_coords\b/gi, 'Giải mã bản đồ & tìm dị thường')
        .replace(/\bbrace_bunker\b/gi, 'Gia cố cửa hầm đề phòng');
      sourceTitle = `Sóng ngắn · ${cleanChoice}`;
      if (Number(outcome.spent?.power ?? 0) > 0) spent.push(makeResourceDelta('power', -Number(outcome.spent.power)));
      for (const [k, q] of Object.entries(outcome.spent?.items ?? {})) {
        if (Number(q) > 0) spent.push(makeItemDelta(k, -Number(q)));
      }
      for (const [k, q] of Object.entries(outcome.gainedItems ?? {})) {
        if (Number(q) > 0) gained.push(makeItemDelta(k, Number(q)));
      }
      if (Number(outcome.defenseDelta ?? 0) > 0) gained.push(makeResourceDelta('defense', Number(outcome.defenseDelta)));
    } else if (r.event_type === 'EXPEDITION_DEBRIEF') {
      sourceType = 'EXPEDITION';
      sourceId = String(facts.expeditionId || sourceId);
      const zoneName = zoneCatalog[String(facts.zoneId || '')]?.name || 'Khu vực thực địa';
      let scavName = '';
      if (facts.expeditionId) {
        const expRow = db.db
          .prepare('SELECT s.name FROM expeditions e JOIN scavengers s ON s.id = e.scavenger_id WHERE e.id=?')
          .get(String(facts.expeditionId)) as any;
        if (expRow?.name) scavName = String(expRow.name);
      }
      sourceTitle = `Thám hiểm · ${zoneName}${scavName ? ` (${scavName})` : ''}`;
      for (const entry of facts.loot ?? []) {
        if (entry?.item_id && Number(entry.qty) > 0) gained.push(makeItemDelta(entry.item_id, Number(entry.qty)));
      }
      for (const g of facts.gained_gear ?? []) {
        if (g?.id) gained.push(makeGearDelta(g));
      }
      for (const g of facts.recovered_gear ?? []) {
        if (g?.id) gained.push(makeGearDelta(g, 'Di vật thu hồi'));
      }
    } else if (r.event_type === 'CRAFT_COMPLETED') {
      sourceType = 'CRAFT';
      sourceId = String(facts.jobId || sourceId);
      sourceTitle = `Chế tạo · ${supplyItemLabel(String(facts.itemId || outcome.itemId || ''))}`;
      const itemId = String(facts.itemId || outcome.itemId || '');
      const qty = Number(facts.quantity ?? outcome.quantity ?? 1);
      if (itemId && qty > 0) gained.push(makeItemDelta(itemId, qty));
    } else if (r.event_type === 'NPC_TRADE') {
      sourceType = 'NPC_TRADE';
      sourceId = `${facts.npcId || 'npc'}:${facts.offerId || r.seq}`;
      const npcName = npcCatalog[String(facts.npcId || '')]?.name || 'Khách ngoài trạm';
      sourceTitle = `Giao dịch · ${npcName}`;
      for (const [k, q] of Object.entries(facts.give ?? {})) {
        if (Number(q) > 0) spent.push(makeItemDelta(k, -Number(q)));
      }
      for (const [k, q] of Object.entries(outcome.receive ?? {})) {
        if (Number(q) > 0) gained.push(makeItemDelta(k, Number(q)));
      }
    } else if (r.event_type === 'BLIND_VAULT_CLAIMED') {
      sourceType = 'VAULT';
      sourceId = String(facts.entryId || sourceId);
      let vaultLabel = typeof facts.label === 'string' && facts.label.trim() ? facts.label.trim() : '';
      if (!vaultLabel && facts.entryId) {
        const vRow = db.db
          .prepare('SELECT kind, payload_json FROM blind_vault_entries WHERE id=? AND world_id=?')
          .get(String(facts.entryId), worldId) as any;
        if (vRow) {
          const vPayload = safeJson<any>(vRow.payload_json, {});
          const matchedChoice = (vPayload.choices ?? []).find((c: any) => c.id === facts.choiceId);
          vaultLabel = matchedChoice?.label || vaultKindLabel(vRow.kind);
        }
      }
      sourceTitle = `Kho bí mật · ${vaultLabel || 'Mở niêm phong'}`;
      for (const [k, q] of Object.entries(outcome.items ?? {})) {
        if (Number(q) > 0) gained.push(makeItemDelta(k, Number(q)));
      }
      if (outcome.gainedGear?.id) gained.push(makeGearDelta(outcome.gainedGear));
    } else if (r.event_type === 'STORY_TAPE_DECODED') {
      sourceType = 'VAULT';
      sourceId = String(facts.tapeId || sourceId);
      sourceTitle = `Giải mã băng · ${facts.title || (facts.chapter ? `Chương ${facts.chapter}` : 'Hồ sơ mật')}`;
      spent.push(makeItemDelta('story_tape', -1));
      if (Number(facts.powerCost ?? 0) > 0) spent.push(makeResourceDelta('power', -Number(facts.powerCost)));
    } else if (r.event_type === 'STATION_RESUPPLIED') {
      sourceType = 'STATION';
      sourceTitle = 'Tiếp tế Trạm 09';
      for (const [k, q] of Object.entries(facts.items ?? {})) {
        if (Number(q) > 0) spent.push(makeItemDelta(k, -Number(q)));
      }
      for (const key of ['water', 'food', 'power'] as const) {
        const g = Number(facts.gained?.[key] ?? 0);
        if (g > 0) gained.push(makeResourceDelta(key, g));
      }
    } else {
      continue;
    }

    const dedupeKey = `${sourceType}:${sourceId}:${Math.floor(Number(r.occurred_at_utc_ms) / 1000)}`;
    if (existingKeys.has(dedupeKey)) continue;
    if (spent.length === 0 && gained.length === 0) continue;

    out.push({
      id: `legacy-${r.seq}`,
      sim_timestamp: Number(r.occurred_at_utc_ms),
      source_type: sourceType,
      source_id: sourceId,
      source_title: sourceTitle,
      spent,
      gained,
      note: '',
    });
  }
  return out;
}

export function listSupplyHistory(
  db: GameDatabase,
  worldId: string,
  opts?: { sourceType?: string; limit?: number }
): SupplyLedgerEntry[] {
  const limit = Math.max(1, Math.min(200, Number(opts?.limit ?? 80)));
  const sourceType = opts?.sourceType && opts.sourceType !== 'ALL' ? opts.sourceType : null;

  const rows = (
    sourceType
      ? db.db
          .prepare(
            `SELECT * FROM supply_ledger
             WHERE world_id=? AND source_type=?
             ORDER BY sim_timestamp_utc_ms DESC, id DESC
             LIMIT ?`
          )
          .all(worldId, sourceType, limit)
      : db.db
          .prepare(
            `SELECT * FROM supply_ledger
             WHERE world_id=?
             ORDER BY sim_timestamp_utc_ms DESC, id DESC
             LIMIT ?`
          )
          .all(worldId, limit)
  ) as any[];

  const entries: SupplyLedgerEntry[] = rows.map(r => ({
    id: Number(r.id),
    sim_timestamp: Number(r.sim_timestamp_utc_ms),
    source_type: r.source_type as SupplySourceType,
    source_id: String(r.source_id || ''),
    source_title: String(r.source_title || ''),
    spent: safeJson<SupplyEntryDelta[]>(r.spent_json, []),
    gained: safeJson<SupplyEntryDelta[]>(r.gained_json, []),
    note: String(r.note || ''),
  }));

  if (entries.length < limit) {
    const existingKeys = new Set(
      entries.map(e => `${e.source_type}:${e.source_id}:${Math.floor(e.sim_timestamp / 1000)}`)
    );
    const legacy = extractLegacyEntriesFromEventLedger(db, worldId, existingKeys, limit - entries.length).filter(
      e => !sourceType || e.source_type === sourceType
    );
    entries.push(...legacy);
    entries.sort((a, b) => b.sim_timestamp - a.sim_timestamp);
  }

  return entries.slice(0, limit);
}
