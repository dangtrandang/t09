import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { GameDatabase } from '../db/connection.js';
import { EventLedger } from './ledger.js';
import { DeterministicRng } from './rng.js';
import { applyHeartbeat } from './heartbeat.js';
import { addThreatPressure, reduceThreatPressure } from './crisis.js';
import { getResidentRoleBonuses, runDailyResidentTick } from './residents.js';
import { evaluateAndTriggerInternalConflict } from './conflicts.js';
import { expireOverdueCrimeCases, generateCrimeCase } from './investigation.js';
import { computeStationIdentity } from './identity.js';
import { recordFieldDeathConsequences, rollInstancedGear } from './expedition.js';
import {
  getInventoryQty,
  getResourceSnapshot,
  makeGearDelta,
  makeItemDelta,
  makeResourceDelta,
  recordSupplyLedger,
  type SupplyEntryDelta,
} from './supplyLedger.js';

const npcConfig = YAML.parse(fs.readFileSync(path.resolve(process.cwd(), 'config/external_npcs_p2.yaml'), 'utf8')).npcs as any;
const weatherConfig = YAML.parse(fs.readFileSync(path.resolve(process.cwd(), 'config/weather_p2.yaml'), 'utf8')) as any;
const vaultConfig = YAML.parse(fs.readFileSync(path.resolve(process.cwd(), 'config/blind_vault_fallback.yaml'), 'utf8')) as any;
const storyTapesConfig = YAML.parse(fs.readFileSync(path.resolve(process.cwd(), 'config/story_tapes.yaml'), 'utf8')) as any;
const itemIds = new Set(Object.keys(YAML.parse(fs.readFileSync(path.resolve(process.cwd(), 'config/items.yaml'), 'utf8')).items));
const DAY = 86_400_000;

function seedOf(db: GameDatabase, w: string): string {
  return (db.db.prepare('SELECT world_seed FROM worlds WHERE id=?').get(w) as any).world_seed;
}
function dayKey(ms: number): string {
  return new Date(ms + 3_600_000).toISOString().slice(0, 10);
}
function log(db: GameDatabase, w: string, type: string, at: number, summary: string, facts: any, outcome: any = {}) {
  new EventLedger(db).append({
    worldId: w,
    eventType: type,
    actorType: 'SYSTEM',
    occurredAtUtcMs: at,
    seed: seedOf(db, w),
    summaryShort: summary,
    facts,
    outcome,
    consequences: {},
  });
}
function updateMemory(raw: string, entry: string): string {
  const list = JSON.parse(raw || '[]') as string[];
  list.push(entry);
  return JSON.stringify(list.slice(-5));
}

export function getStoryTapesCatalog() {
  return {
    decode_cost: { power: Number(storyTapesConfig.decode_cost?.power ?? 2) },
    tapes: [...(storyTapesConfig.tapes ?? [])].sort((a: any, b: any) => Number(a.chapter) - Number(b.chapter)),
  };
}

export function getDeterministicWeather(db: GameDatabase, worldId: string, nowUtcMs: number) {
  const key = dayKey(nowUtcMs);
  const existing = db.db.prepare('SELECT * FROM daily_weather WHERE world_id=? AND day_key=?').get(worldId, key) as any;
  if (existing) return existing;
  const codes = Object.keys(weatherConfig.weather_codes);
  const code = new DeterministicRng(seedOf(db, worldId)).pick(codes, 'weather', key, 0);
  const w = weatherConfig.weather_codes[code];
  db.transaction(() => {
    db.db
      .prepare('INSERT OR IGNORE INTO daily_weather(world_id,day_key,weather_code,source,esp_bulletin,web_bulletin,modifiers_json,created_at_utc_ms) VALUES(?,?,?,?,?,?,?,?)')
      .run(worldId, key, code, 'DETERMINISTIC_FALLBACK', w.esp_bulletin, w.web_bulletin, JSON.stringify(w.modifiers), nowUtcMs);
    log(db, worldId, 'WEATHER_SELECTED', nowUtcMs, `Weather ${code}`, { dayKey: key, code }, { source: 'DETERMINISTIC_FALLBACK' });
  });
  return db.db.prepare('SELECT * FROM daily_weather WHERE world_id=? AND day_key=?').get(worldId, key);
}

export function advanceExternalWorld(db: GameDatabase, worldId: string, nowUtcMs: number) {
  const key = dayKey(nowUtcMs);
  return db.transaction(() => {
    const result: any = { expiredOffers: 0, rotatedNpcs: 0 };
    const expired = db.db
      .prepare("SELECT * FROM npc_offers WHERE world_id=? AND status='ACTIVE' AND expires_at_utc_ms<=?")
      .all(worldId, nowUtcMs) as any[];
    for (const offer of expired) {
      db.db.prepare("UPDATE npc_offers SET status='EXPIRED' WHERE id=?").run(offer.id);
      const state = db.db.prepare('SELECT memory_summary_json FROM external_npcs WHERE world_id=? AND npc_id=?').get(worldId, offer.npc_id) as any;
      db.db
        .prepare("UPDATE external_npcs SET trust_score=MAX(-100,trust_score-1),attitude=CASE WHEN trust_score-1<=-25 THEN 'HOSTILE' WHEN trust_score-1>=25 THEN 'FRIENDLY' ELSE 'NEUTRAL' END,memory_summary_json=?,updated_at_utc_ms=? WHERE world_id=? AND npc_id=?")
        .run(updateMemory(state?.memory_summary_json ?? '[]', `Offer ${offer.offer_id} expired`), nowUtcMs, worldId, offer.npc_id);
      result.expiredOffers++;
    }
    const dayIndex = Math.floor((nowUtcMs + 3_600_000) / DAY);
    const npcEntries = Object.entries(npcConfig) as [string, any][];
    for (const [npcId, npc] of npcEntries) {
      const priorRotation = db.db.prepare('SELECT rotation_day_key FROM external_npcs WHERE world_id=? AND npc_id=?').get(worldId, npcId) as any;
      if (priorRotation?.rotation_day_key && priorRotation.rotation_day_key !== key) {
        db.db.prepare("UPDATE npc_offers SET status='EXPIRED' WHERE world_id=? AND npc_id=? AND status='ACTIVE'").run(worldId, npcId);
      }
      const zone = npc.zones[dayIndex % npc.zones.length];
      db.db
        .prepare("INSERT INTO external_npcs(world_id,npc_id,trust_score,attitude,current_zone_id,rotation_day_key,flags_json,memory_summary_json,updated_at_utc_ms) VALUES(?,?,?,'NEUTRAL',?,?,'{}','[]',?) ON CONFLICT(world_id,npc_id) DO UPDATE SET current_zone_id=excluded.current_zone_id,rotation_day_key=excluded.rotation_day_key,updated_at_utc_ms=excluded.updated_at_utc_ms")
        .run(worldId, npcId, npc.initial_trust, zone, key, nowUtcMs);
      result.rotatedNpcs++;
    }
    let totalActiveOffers = Number(
      (db.db.prepare("SELECT COUNT(*) AS n FROM npc_offers WHERE world_id=? AND status='ACTIVE' AND expires_at_utc_ms>?").get(worldId, nowUtcMs) as any)?.n ?? 0,
    );
    const startOffset = npcEntries.length > 0 ? dayIndex % npcEntries.length : 0;
    for (let i = 0; i < npcEntries.length && totalActiveOffers < 4; i++) {
      const [npcId, npc] = npcEntries[(startOffset + i) % npcEntries.length]!;
      const activeCount = (
        db.db
          .prepare("SELECT COUNT(*) AS n FROM npc_offers WHERE world_id=? AND npc_id=? AND status='ACTIVE' AND expires_at_utc_ms>?")
          .get(worldId, npcId, nowUtcMs) as any
      ).n;
      if (activeCount === 0) {
        const offer = npc.offers[dayIndex % npc.offers.length];
        const id = `${npcId}:${offer.id}:${key}`;
        const offerHours = dayIndex % 2 === 0 ? 24 : 12;
        const inserted = db.db
          .prepare('INSERT OR IGNORE INTO npc_offers(id,world_id,npc_id,offer_id,expires_at_utc_ms,created_at_utc_ms) VALUES(?,?,?,?,?,?)')
          .run(id, worldId, npcId, offer.id, nowUtcMs + offerHours * 3_600_000, nowUtcMs);
        if (inserted.changes) totalActiveOffers++;
      }
    }
    getDeterministicWeather(db, worldId, nowUtcMs);
    log(db, worldId, 'NPC_WORLD_TICK', nowUtcMs, 'External NPCs rotated', { dayKey: key, ...result }, {});
    return result;
  });
}

export function getEffectiveNpcOfferTerms(
  offerRow: { give_override_json?: string | null; receive_override_json?: string | null; negotiation_note?: string | null } | null | undefined,
  offerDef: { give: Record<string, number>; receive: Record<string, number> },
): {
  give: Record<string, number>;
  receive: Record<string, number>;
  negotiated: boolean;
  negotiation_note: string | null;
} {
  let give = { ...(offerDef.give ?? {}) };
  let receive = { ...(offerDef.receive ?? {}) };
  let negotiated = false;
  if (offerRow?.give_override_json) {
    try {
      const parsed = JSON.parse(offerRow.give_override_json);
      if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
        give = parsed;
        negotiated = true;
      }
    } catch {
      // ignore malformed override json
    }
  }
  if (offerRow?.receive_override_json) {
    try {
      const parsed = JSON.parse(offerRow.receive_override_json);
      if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
        receive = parsed;
        negotiated = true;
      }
    } catch {
      // ignore malformed override json
    }
  }
  return {
    give,
    receive,
    negotiated,
    negotiation_note: offerRow?.negotiation_note ? String(offerRow.negotiation_note) : null,
  };
}

export function tradeWithNpc(db: GameDatabase, worldId: string, npcId: string, offerId: string, nowUtcMs: number) {
  return db.transaction(() => {
    const npc = npcConfig[npcId];
    if (!npc) throw new Error(`Unknown NPC ${npcId}`);
    const state = db.db.prepare('SELECT * FROM external_npcs WHERE world_id=? AND npc_id=?').get(worldId, npcId) as any;
    if (!state) throw new Error('NPC has not rotated into this world yet');
    if (state.last_traded_day_key === dayKey(nowUtcMs)) throw new Error('NPC trade limit reached for today');
    const timed = db.db
      .prepare("SELECT * FROM npc_offers WHERE world_id=? AND npc_id=? AND offer_id=? AND status='ACTIVE' AND expires_at_utc_ms>?")
      .get(worldId, npcId, offerId, nowUtcMs) as any;
    if (!timed) throw new Error('NPC offer expired');
    const offer = npc.offers.find((o: any) => o.id === offerId);
    if (!offer) throw new Error('Unknown NPC offer');
    const effective = getEffectiveNpcOfferTerms(timed, offer);
    const spent: SupplyEntryDelta[] = [];
    for (const [item, qty] of Object.entries(effective.give) as [string, number][]) {
      const before = getInventoryQty(db, worldId, item);
      const r = db.db.prepare('UPDATE inventory_items SET quantity=quantity-? WHERE world_id=? AND item_id=? AND quantity>=?').run(qty, worldId, item, qty);
      if (!r.changes) throw new Error(`Insufficient ${item}`);
      spent.push(makeItemDelta(item, -qty, before, before - qty));
    }
    const gained: SupplyEntryDelta[] = [];
    for (const [item, qty] of Object.entries(effective.receive) as [string, number][]) {
      const before = getInventoryQty(db, worldId, item);
      db.db
        .prepare('INSERT INTO inventory_items(world_id,item_id,quantity) VALUES(?,?,?) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=quantity+excluded.quantity')
        .run(worldId, item, qty);
      gained.push(makeItemDelta(item, qty, before, before + qty));
    }
    recordSupplyLedger(db, {
      worldId,
      simTimestamp: nowUtcMs,
      sourceType: 'NPC_TRADE',
      sourceId: `${npcId}:${offerId}`,
      sourceTitle: `Giao dịch · ${npc.name || npcId}${effective.negotiated ? ' (Đã thương lượng)' : ''}`,
      spent,
      gained,
    });
    const idNpcBonus = computeStationIdentity(db, worldId).modifiers.npcTradeTrustBonus;
    const trust = Math.min(100, Math.max(-100, state.trust_score + offer.trust_gain + idNpcBonus));
    db.db
      .prepare('UPDATE external_npcs SET trust_score=?,attitude=?,memory_summary_json=?,last_traded_day_key=?,updated_at_utc_ms=? WHERE world_id=? AND npc_id=?')
      .run(
        trust,
        trust >= 25 ? 'FRIENDLY' : trust <= -25 ? 'HOSTILE' : 'NEUTRAL',
        updateMemory(state.memory_summary_json, `Traded ${offerId}${effective.negotiated ? ' (negotiated)' : ''}`),
        dayKey(nowUtcMs),
        nowUtcMs,
        worldId,
        npcId
      );
    db.db.prepare("UPDATE npc_offers SET status='TRADED' WHERE id=?").run(timed.id);
    log(db, worldId, 'NPC_TRADE', nowUtcMs, `Traded with ${npcId}`, { npcId, offerId, give: effective.give, negotiated: effective.negotiated }, { receive: effective.receive, trust });
    if (npcId === 'red_crow') {
      const effects = npc.raider_effects;
      const modifier = trust >= 25 ? 1 - Number(effects.friendly_pressure_reduction_pct) / 100 : trust <= -25 ? 1 + Number(effects.hostile_pressure_increase_pct) / 100 : 1;
      db.db
        .prepare("UPDATE threat_states SET pressure=MIN(150,MAX(0,ROUND(pressure*?))) WHERE world_id=? AND threat_system='roaming_raiders'")
        .run(modifier, worldId);
    }
    return {
      npcId,
      offerId,
      trust,
      attitude: trust >= 25 ? 'FRIENDLY' : trust <= -25 ? 'HOSTILE' : 'NEUTRAL',
      give: effective.give,
      receive: effective.receive,
      negotiated: effective.negotiated,
      negotiation_note: effective.negotiation_note,
    };
  });
}

export function discoverBlindVault(db: GameDatabase, worldId: string, expeditionId: string, zoneTier: number, nowUtcMs: number, mapBoost = false): any {
  return db.transaction(() => {
    const rng = new DeterministicRng(seedOf(db, worldId));
    const radio = Number((db.db.prepare("SELECT level FROM buildings WHERE world_id=? AND building_id='radio_station'").get(worldId) as any)?.level ?? 1);
    const baseChance = Math.min(vaultConfig.discovery.max_chance, Math.max(vaultConfig.discovery.min_chance, vaultConfig.discovery.base_chance + (radio - 1) * 0.05));
    const chance = Math.min(vaultConfig.discovery.max_chance + (mapBoost ? 0.15 : 0), baseChance + (mapBoost ? 0.15 : 0));
    if (rng.next('blind-vault-discovery', expeditionId, 0) > chance) return null;

    // 1) Prefer pre-seeded SEALED vault entry matching this tier
    const sealed = db.db
      .prepare("SELECT * FROM blind_vault_entries WHERE world_id=? AND status='SEALED' AND min_tier<=? AND max_tier>=? ORDER BY created_at_utc_ms ASC LIMIT 1")
      .get(worldId, zoneTier, zoneTier) as any;
    if (sealed) {
      db.db
        .prepare("UPDATE blind_vault_entries SET status='DISCOVERED',discovered_in_exp_id=? WHERE id=?")
        .run(expeditionId, sealed.id);
      log(db, worldId, 'BLIND_VAULT_DISCOVERED', nowUtcMs, `Blind Vault found (${sealed.kind})`, { entryId: sealed.id, kind: sealed.kind }, { status: 'DISCOVERED' });
      return { id: sealed.id, kind: sealed.kind };
    }

    // 2) Fallback to YAML catalog, preferring unseen templates
    const eligible = vaultConfig.entries.filter((e: any) => zoneTier >= e.min_tier && zoneTier <= e.max_tier);
    if (!eligible.length) return null;
    const seenPayloads = db.db.prepare('SELECT payload_json FROM blind_vault_entries WHERE world_id=?').all(worldId) as any[];
    const seenIds = new Set(
      seenPayloads
        .map((r: any) => {
          try { return JSON.parse(r.payload_json)?.id; } catch { return null; }
        })
        .filter(Boolean)
    );
    const unseen = eligible.filter((e: any) => !seenIds.has(e.id));
    const pool = unseen.length > 0 ? unseen : eligible;
    const entry: any = rng.pick<any>(pool, 'blind-vault-entry', expeditionId, 0);
    const id = `vault-${rng.uint32('vault-id', expeditionId, 0).toString(16)}`;
    db.db
      .prepare("INSERT OR IGNORE INTO blind_vault_entries(id,world_id,kind,min_tier,max_tier,status,source,payload_json,discovered_in_exp_id,created_at_utc_ms) VALUES(?,?,?,?,?,'DISCOVERED','YAML_FALLBACK',?,?,?)")
      .run(id, worldId, entry.kind, entry.min_tier, entry.max_tier, JSON.stringify(entry), expeditionId, nowUtcMs);
    log(db, worldId, 'BLIND_VAULT_DISCOVERED', nowUtcMs, `Blind Vault found (${entry.kind})`, { entryId: id, kind: entry.kind }, { status: 'DISCOVERED' });
    return { id, kind: entry.kind };
  });
}

export function claimBlindVault(db: GameDatabase, worldId: string, entryId: string, choiceId: string, nowUtcMs: number): any {
  return db.transaction(() => {
    const row = db.db
      .prepare("SELECT * FROM blind_vault_entries WHERE id=? AND world_id=? AND status='DISCOVERED'")
      .get(entryId, worldId) as any;
    if (!row) throw new Error('Vault entry unavailable');
    const payload = JSON.parse(row.payload_json);
    const choice = (payload.choices ?? []).find((c: any) => c.id === choiceId);
    if (!choice) throw new Error('Unknown vault choice');

    const outcome = choice.outcome ?? {};
    const items = (outcome.items ?? {}) as Record<string, number>;
    const vaultGained: SupplyEntryDelta[] = [];

    const exp = row.discovered_in_exp_id
      ? (db.db.prepare('SELECT * FROM expeditions WHERE id=? AND world_id=?').get(row.discovered_in_exp_id, worldId) as any)
      : null;
    const pending = (() => {
      try { return exp?.pending_event_json ? JSON.parse(exp.pending_event_json) : {}; } catch { return {}; }
    })();
    const isActiveFieldVault = Boolean(exp && exp.phase === 'WAITING_ORDER' && pending.kind === 'BLIND_VAULT' && pending.entryId === entryId);

    let gainedGear: any = null;
    if (outcome.gear_bonus_rarity) {
      const normalized = String(outcome.gear_bonus_rarity).toLowerCase() as 'common' | 'uncommon' | 'rare' | 'epic';
      const validRarity = ['common', 'uncommon', 'rare', 'epic'].includes(normalized) ? normalized : 'uncommon';
      const rng = new DeterministicRng(seedOf(db, worldId));
      gainedGear = rollInstancedGear(rng, `${entryId}:${choiceId}`, Number(row.max_tier || 2), validRarity);
    }

    const hpDelta = Number(outcome.hp_delta ?? 0);
    const radiationDelta = Number(outcome.radiation_delta ?? 0);
    let appliedHpDelta = 0;
    let appliedRadDelta = 0;
    let resumedExpeditionId: string | null = null;
    let diedInVault = false;

    if (exp) {
      const scav = db.db.prepare('SELECT * FROM scavengers WHERE id=? AND world_id=?').get(exp.scavenger_id, worldId) as any;
      if (scav && scav.status !== 'DEAD' && Number(scav.hp) > 0) {
        const maxHp = Math.max(1, Number(scav.max_hp ?? 100));
        const nextRad = Math.max(0, Math.min(100, Number(scav.radiation ?? 0) + radiationDelta));
        const radHpCapPct = nextRad >= 90 ? 30 : nextRad >= 60 ? 20 : 0;
        const effectiveMaxHp = Math.max(15, Math.round(maxHp * (1 - radHpCapPct / 100)));
        const nextHp = isActiveFieldVault
          ? Math.max(0, Math.min(effectiveMaxHp, Number(scav.hp) + hpDelta))
          : Math.max(1, Math.min(effectiveMaxHp, Number(scav.hp) + hpDelta));
        appliedHpDelta = nextHp - Number(scav.hp);
        appliedRadDelta = nextRad - Number(scav.radiation ?? 0);
        const injury = nextHp <= 0 ? 'DEAD' : nextHp <= 15 ? 'CRITICAL_INJURY' : nextHp <= 30 ? 'INJURED' : 'NONE';
        diedInVault = nextHp <= 0;
        db.db
          .prepare('UPDATE scavengers SET hp=?,radiation=?,status=?,injury_state=?,updated_at_utc_ms=? WHERE id=?')
          .run(nextHp, nextRad, diedInVault ? 'DEAD' : scav.status, injury, nowUtcMs, scav.id);

        if (diedInVault && isActiveFieldVault) {
          const equippedGear = db.db.prepare('SELECT id FROM gear_items WHERE world_id=? AND is_equipped_by=?').all(worldId, scav.id) as any[];
          const gearIds = equippedGear.map((g: any) => g.id);
          const beaconId = `beacon-${exp.id}`;
          db.db.prepare('UPDATE gear_items SET is_equipped_by=NULL, corpse_beacon_id=? WHERE world_id=? AND is_equipped_by=?').run(beaconId, worldId, scav.id);
          db.db
            .prepare('INSERT INTO corpse_beacons(id,world_id,scavenger_id,scavenger_name,zone_id,gear_ids_json,created_at_utc_ms,active) VALUES(?,?,?,?,?,?,?,1)')
            .run(beaconId, worldId, scav.id, scav.name, exp.zone_id, JSON.stringify(gearIds), nowUtcMs);
          db.db
            .prepare("UPDATE expeditions SET phase='FAILED_DEAD',outcome_json=?,waiting_deadline_utc_ms=NULL,pending_event_json=NULL,remaining_trip_ms=0 WHERE id=?")
            .run(JSON.stringify({ action: 'BLIND_VAULT', entryId, choiceId, hpDelta: appliedHpDelta, radiationDelta: appliedRadDelta }), exp.id);
          recordFieldDeathConsequences(db, worldId, scav, nowUtcMs);
        }
      }
    }

    if (!diedInVault && isActiveFieldVault) {
      // M18B: Stage Blind Vault items & gear into the field backpack — delivered when the Scavenger safely returns
      const prevLoot: Array<{ item_id: string; qty: number; source?: string }> = (() => {
        try { return JSON.parse(exp.staged_loot_json || '[]'); } catch { return []; }
      })();
      const lootMap = new Map<string, { item_id: string; qty: number; source?: string }>();
      for (const e of prevLoot) {
        if (!e?.item_id || Number(e.qty) <= 0) continue;
        const prev = lootMap.get(e.item_id);
        if (prev) prev.qty += Number(e.qty);
        else lootMap.set(e.item_id, { item_id: e.item_id, qty: Number(e.qty), ...(e.source ? { source: e.source } : {}) });
      }
      for (const [item, qty] of Object.entries(items)) {
        if (!itemIds.has(item)) throw new Error(`Invalid vault item ${item}`);
        if (qty > 0) {
          const prev = lootMap.get(item);
          if (prev) prev.qty += Number(qty);
          else lootMap.set(item, { item_id: item, qty: Number(qty), source: 'blind_vault' });
        }
      }
      const nextStagedLoot = [...lootMap.values()];
      const prevStagedGear: any[] = (() => {
        try { return JSON.parse(exp.staged_gear_json || '[]'); } catch { return []; }
      })();
      const nextStagedGear = gainedGear ? [...prevStagedGear, gainedGear] : prevStagedGear;

      const waited = Math.max(0, nowUtcMs - Number(exp.paused_at_utc_ms ?? nowUtcMs));
      const remaining = Math.max(0, Number(exp.remaining_trip_ms) || Math.round(Number(exp.total_duration_ms) * 0.3));
      const nextStarted = Number(exp.started_at_utc_ms) + waited;
      const nextEta = nowUtcMs + remaining;
      const prevLog = (() => {
        try { return JSON.parse(exp.log_json || '[]'); } catch { return []; }
      })();
      const nextLog = [
        ...prevLog,
        { at: nowUtcMs, type: 'VAULT_RESOLVED', entryId, choiceId, label: choice.label },
        { at: nowUtcMs, type: 'PHASE', phase: 'RETURNING' },
      ];
      db.db
        .prepare("UPDATE expeditions SET phase='RETURNING',started_at_utc_ms=?,eta_return_utc_ms=?,remaining_trip_ms=?,paused_at_utc_ms=NULL,waiting_deadline_utc_ms=NULL,pending_event_json=NULL,staged_loot_json=?,staged_gear_json=?,log_json=? WHERE id=?")
        .run(nextStarted, nextEta, remaining, JSON.stringify(nextStagedLoot), JSON.stringify(nextStagedGear), JSON.stringify(nextLog), exp.id);
      resumedExpeditionId = exp.id;
    } else if (!diedInVault) {
      for (const [item, qty] of Object.entries(items)) {
        if (!itemIds.has(item)) throw new Error(`Invalid vault item ${item}`);
        if (qty > 0) {
          const before = getInventoryQty(db, worldId, item);
          db.db
            .prepare('INSERT INTO inventory_items(world_id,item_id,quantity) VALUES(?,?,?) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=quantity+excluded.quantity')
            .run(worldId, item, qty);
          vaultGained.push(makeItemDelta(item, qty, before, before + qty));
        }
      }
      if (gainedGear) {
        db.db
          .prepare('INSERT OR IGNORE INTO gear_items(id,world_id,slot,name,rarity,durability,max_durability,affixes_json) VALUES(?,?,?,?,?,?,?,?)')
          .run(gainedGear.id, worldId, gainedGear.slot, gainedGear.name, gainedGear.rarity, gainedGear.durability, gainedGear.max_durability, JSON.stringify(gainedGear.affixes ?? {}));
        vaultGained.push(makeGearDelta(gainedGear));
      }
      recordSupplyLedger(db, {
        worldId,
        simTimestamp: nowUtcMs,
        sourceType: 'VAULT',
        sourceId: entryId,
        sourceTitle: `Kho bí mật · ${choice.label}`,
        gained: vaultGained,
      });
    }

    db.db.prepare("UPDATE blind_vault_entries SET status='CLAIMED',resolved_at_utc_ms=? WHERE id=?").run(nowUtcMs, entryId);
    log(
      db,
      worldId,
      'BLIND_VAULT_CLAIMED',
      nowUtcMs,
      `Claimed vault ${entryId}`,
      { entryId, choiceId, label: choice.label },
      { items, hpDelta: appliedHpDelta, radiationDelta: appliedRadDelta, gainedGear, resumedExpeditionId, stagedInBackpack: isActiveFieldVault && !diedInVault, diedInVault }
    );
    return { entryId, choiceId, items, hpDelta: appliedHpDelta, radiationDelta: appliedRadDelta, gainedGear, resumedExpeditionId, stagedInBackpack: isActiveFieldVault && !diedInVault, diedInVault };
  });
}

export function decodeStoryTape(db: GameDatabase, worldId: string, nowUtcMs: number, requestedTapeId?: string) {
  if (!itemIds.has('story_tape')) throw new Error('story_tape is not configured');
  return db.transaction(() => {
    const qty = Number((db.db.prepare('SELECT quantity FROM inventory_items WHERE world_id=? AND item_id=?').get(worldId, 'story_tape') as any)?.quantity ?? 0);
    if (qty < 1) throw new Error('No Story Tape available');

    const catalog = getStoryTapesCatalog();
    const decodedRows = db.db.prepare('SELECT tape_id FROM decoded_tapes WHERE world_id=?').all(worldId) as Array<{ tape_id: string }>;
    const decodedSet = new Set(decodedRows.map(r => r.tape_id));

    const nextTape = requestedTapeId
      ? catalog.tapes.find((t: any) => t.id === requestedTapeId && !decodedSet.has(t.id))
      : catalog.tapes.find((t: any) => !decodedSet.has(t.id));

    if (!nextTape) throw new Error('All Story Tapes decoded');

    const powerCost = catalog.decode_cost.power;
    const tapeSpent: SupplyEntryDelta[] = [];
    if (powerCost > 0) {
      const beforePower = getResourceSnapshot(db, worldId).power;
      const p = db.db.prepare('UPDATE base_resources SET power=power-? WHERE world_id=? AND power>=?').run(powerCost, worldId, powerCost);
      if (!p.changes) throw new Error('Insufficient power');
      tapeSpent.push(makeResourceDelta('power', -powerCost, beforePower, beforePower - powerCost));
    }
    const beforeTape = getInventoryQty(db, worldId, 'story_tape');
    db.db.prepare('UPDATE inventory_items SET quantity=quantity-1 WHERE world_id=? AND item_id=? AND quantity>=1').run(worldId, 'story_tape');
    tapeSpent.push(makeItemDelta('story_tape', -1, beforeTape, beforeTape - 1));
    recordSupplyLedger(db, {
      worldId,
      simTimestamp: nowUtcMs,
      sourceType: 'VAULT',
      sourceId: nextTape.id,
      sourceTitle: `Giải mã băng · Chương ${nextTape.chapter}: ${nextTape.title}`,
      spent: tapeSpent,
    });

    db.db
      .prepare('INSERT INTO decoded_tapes(world_id,tape_id,decoded_at_utc_ms,lore_text,title,chapter,zone_hint) VALUES(?,?,?,?,?,?,?)')
      .run(worldId, nextTape.id, nowUtcMs, nextTape.lore_text, nextTape.title, Number(nextTape.chapter), nextTape.zone_hint ?? '');

    const decodedCount = decodedSet.size + 1;
    log(
      db,
      worldId,
      'STORY_TAPE_DECODED',
      nowUtcMs,
      `Decoded Chapter ${nextTape.chapter}: ${nextTape.title}`.slice(0, 140),
      { tapeId: nextTape.id, chapter: nextTape.chapter, title: nextTape.title, powerCost },
      {
        decoded: true,
        chapter: nextTape.chapter,
        telegraph_esp32: `GIẢI MÃ BĂNG #${nextTape.chapter}/${catalog.tapes.length}\n${nextTape.title.slice(0, 42)}\nHồ sơ mật đã mở`,
      }
    );

    return {
      tape_id: nextTape.id,
      chapter: Number(nextTape.chapter),
      title: nextTape.title,
      speaker: nextTape.speaker,
      zone_hint: nextTape.zone_hint ?? '',
      lore_text: nextTape.lore_text,
      power_cost: powerCost,
      decoded: true,
      decoded_count: decodedCount,
      total_tapes: catalog.tapes.length,
    };
  });
}

export function getBlindVaultAdminStats(db: GameDatabase, worldId: string) {
  const rows = db.db
    .prepare('SELECT kind, status, COUNT(*) AS count FROM blind_vault_entries WHERE world_id=? GROUP BY kind, status ORDER BY kind, status')
    .all(worldId) as Array<{ kind: string; status: string; count: number }>;
  const byStatus: Record<string, number> = { SEALED: 0, DISCOVERED: 0, CLAIMED: 0, EXPIRED: 0 };
  for (const r of rows) byStatus[r.status] = (byStatus[r.status] ?? 0) + Number(r.count);
  return {
    total: rows.reduce((n, r) => n + Number(r.count), 0),
    by_status: byStatus,
    breakdown: rows.map(r => ({ kind: r.kind, status: r.status, count: Number(r.count) })),
  };
}

export function dailyWorldTick(db: GameDatabase, worldId: string, nowUtcMs: number) {
  const weather = getDeterministicWeather(db, worldId, nowUtcMs) as any;
  const modifiers = JSON.parse(weather.modifiers_json);
  const heartbeat = applyHeartbeat(db, worldId, nowUtcMs, modifiers);
  // Apply daily weather threat_bias pressure to threat_states (mitigated slightly by resident guards)
  const guardReduce = getResidentRoleBonuses(db, worldId).guardThreatDriftReduction;
  const bias = (modifiers?.threat_bias ?? {}) as Record<string, number>;
  for (const [sys, delta] of Object.entries(bias)) {
    const rawVal = Number(delta ?? 0);
    const val = rawVal > 0 ? Math.max(0, rawVal - guardReduce) : rawVal;
    if (val > 0) addThreatPressure(db, worldId, sys, val, nowUtcMs);
    else if (val < 0) reduceThreatPressure(db, worldId, sys, -val, nowUtcMs);
  }
  const external = advanceExternalWorld(db, worldId, nowUtcMs);
  const community = runDailyResidentTick(db, worldId, nowUtcMs, heartbeat);
  const conflict = evaluateAndTriggerInternalConflict(db, worldId, nowUtcMs);
  expireOverdueCrimeCases(db, worldId, nowUtcMs);
  const crimeCase = generateCrimeCase(db, worldId, nowUtcMs);
  return { weather, heartbeat, external, community, conflict, crimeCase };
}
