import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { GameDatabase } from '../db/connection.js';
import type { LeadershipTag } from '../config/schemas.js';
import { addThreatPressure, reduceThreatPressure } from './crisis.js';
import { EventLedger } from './ledger.js';
import { DeterministicRng } from './rng.js';
import { adjustUnrest } from './unrest.js';
import { recordPerceptionDecision } from './perception.js';
import {
  getInventoryQty,
  getResourceSnapshot,
  makeItemDelta,
  makeResourceDelta,
  recordSupplyLedger,
  type SupplyEntryDelta,
} from './supplyLedger.js';

export type ConflictCategory = 'RESOURCE' | 'INTEREST' | 'RELATIONSHIP' | 'IDEOLOGY' | 'POWER';

const conflictCfg = YAML.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'config/internal_conflicts_p3.yaml'), 'utf8'),
) as any;

const DAY_MS = 86_400_000;

function jsonParse<T>(raw: string | null | undefined, fallback: T): T {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(n)));
}

function pairOrder(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

function labelForAffinity(affinity: number): 'ALLY' | 'MENTOR' | 'NEUTRAL' | 'TENSE' | 'RIVAL' {
  if (affinity >= 30) return 'ALLY';
  if (affinity >= 15) return 'MENTOR';
  if (affinity <= -35) return 'RIVAL';
  if (affinity <= -12) return 'TENSE';
  return 'NEUTRAL';
}

export function getConflictsCatalog() {
  return {
    categories: conflictCfg.categories,
    rules: conflictCfg.rules,
  };
}

export function evaluateAndTriggerInternalConflict(
  db: GameDatabase,
  worldId: string,
  nowUtcMs: number,
  options: { force?: boolean; forceCategory?: ConflictCategory } = {},
) {
  return db.transaction(() => {
    const residents = db.db
      .prepare("SELECT * FROM residents WHERE world_id=? AND status IN ('ACTIVE','INJURED') ORDER BY joined_at_utc_ms ASC")
      .all(worldId) as any[];
    if (residents.length < 2) return null;

    const maxPending = Number(conflictCfg.rules?.max_pending_conflicts ?? 1);
    const pendingCount = Number(
      (db.db.prepare("SELECT COUNT(*) AS n FROM internal_conflicts WHERE world_id=? AND status='PENDING'").get(worldId) as any)
        ?.n ?? 0,
    );
    if (pendingCount >= maxPending) return null;

    if (!options.force) {
      const earliestJoined = Math.min(...residents.map((r) => Number(r.joined_at_utc_ms ?? nowUtcMs)));
      if (nowUtcMs - earliestJoined < 12 * 3_600_000) return null;
      const cooldownDays = Number(conflictCfg.rules?.cooldown_days ?? 2);
      const last = db.db
        .prepare('SELECT MAX(created_at_utc_ms) AS t FROM internal_conflicts WHERE world_id=?')
        .get(worldId) as any;
      if (last?.t && nowUtcMs - Number(last.t) < cooldownDays * DAY_MS) return null;
    }

    const seed = String((db.db.prepare('SELECT world_seed FROM worlds WHERE id=?').get(worldId) as any)?.world_seed ?? 'seed');
    const rng = new DeterministicRng(seed);
    const dayKey = new Date(nowUtcMs + 3_600_000).toISOString().slice(0, 10);

    const worldUnrest = Number((db.db.prepare('SELECT unrest FROM worlds WHERE id=?').get(worldId) as any)?.unrest ?? 0);
    if (!options.force) {
      const baseChance = Number(conflictCfg.rules?.daily_trigger_chance_pct ?? 32);
      const chance = Math.min(85, baseChance + (worldUnrest >= 35 ? 20 : 0));
      if (rng.int(1, 100, 'conflict_trigger', dayKey, 0) > chance) return null;
    }

    const res = db.db.prepare('SELECT * FROM base_resources WHERE world_id=?').get(worldId) as any;
    const raiderState = db.db
      .prepare("SELECT pressure FROM threat_states WHERE world_id=? AND threat_system='roaming_raiders'")
      .get(worldId) as any;
    const redCrow = db.db
      .prepare("SELECT trust_score, attitude FROM external_npcs WHERE world_id=? AND npc_id='red_crow'")
      .get(worldId) as any;
    const tenseRel = db.db
      .prepare('SELECT * FROM resident_relationships WHERE world_id=? AND affinity <= -10 ORDER BY affinity ASC LIMIT 1')
      .get(worldId) as any;
    const avgTrust = residents.reduce((s, r) => s + Number(r.trust ?? 60), 0) / residents.length;

    let category: ConflictCategory;
    if (options.forceCategory) {
      category = options.forceCategory;
    } else if (avgTrust <= Number(conflictCfg.rules?.low_trust_power_threshold ?? 48)) {
      category = 'POWER';
    } else if (
      Number(res?.water ?? 50) <= 26 ||
      Number(res?.food ?? 50) <= 26 ||
      Boolean(res?.water_stasis) ||
      Boolean(res?.food_stasis)
    ) {
      category = 'RESOURCE';
    } else if (Number(raiderState?.pressure ?? 0) >= 25 || redCrow?.attitude === 'HOSTILE') {
      category = 'IDEOLOGY';
    } else if (tenseRel) {
      category = 'RELATIONSHIP';
    } else {
      const eligible: ConflictCategory[] = ['INTEREST', 'IDEOLOGY', 'RESOURCE', 'RELATIONSHIP'];
      category = rng.pick(eligible, 'conflict_cat', dayKey, 0);
    }

    const candidates = (conflictCfg.templates as any[]).filter((t) => t.category === category);
    if (candidates.length === 0) return null;
    const tpl = rng.pick(candidates, 'conflict_tpl', dayKey, options.force ? Math.floor(nowUtcMs / 1000) : 0);

    // Choose involved residents causally
    let involved: string[] = [];
    if (category === 'RELATIONSHIP' && tenseRel) {
      involved = [String(tenseRel.resident_a_id), String(tenseRel.resident_b_id)];
    } else {
      const sorted = [...residents].sort((a, b) => Number(a.trust) - Number(b.trust));
      involved = sorted.slice(0, 2).map((r) => String(r.id));
    }

    const id = `conf-${rng.uint32('conflict_id', `${dayKey}:${tpl.id}`, options.force ? nowUtcMs : 0).toString(16)}`;
    db.db
      .prepare(
        `INSERT INTO internal_conflicts(
          id, world_id, category, template_id, title, description, cause_summary,
          external_link_type, involved_resident_ids_json, options_json, status, severity, created_at_utc_ms
        ) VALUES(?,?,?,?,?,?,?,?,?,?,'PENDING',?,?)`,
      )
      .run(
        id,
        worldId,
        tpl.category,
        tpl.id,
        tpl.title,
        tpl.description,
        tpl.cause_summary,
        tpl.external_link_type ?? null,
        JSON.stringify(involved),
        JSON.stringify(tpl.options),
        Number(tpl.severity ?? 1),
        nowUtcMs,
      );

    new EventLedger(db).append({
      worldId,
      eventType: 'INTERNAL_CONFLICT_TRIGGERED',
      actorType: 'SYSTEM',
      occurredAtUtcMs: nowUtcMs,
      seed: id,
      summaryShort: `Xung đột nội bộ (${conflictCfg.categories[tpl.category]}): ${tpl.title}`.slice(0, 140),
      facts: {
        conflictId: id,
        category: tpl.category,
        templateId: tpl.id,
        involvedResidentIds: involved,
        externalLinkType: tpl.external_link_type ?? null,
      },
      outcome: { status: 'PENDING', autoResolveLoss: false },
      consequences: {},
    });

    return normalizeConflictRow(db.db.prepare('SELECT * FROM internal_conflicts WHERE id=?').get(id));
  });
}

export function resolveInternalConflict(
  db: GameDatabase,
  worldId: string,
  conflictId: string,
  optionId: string,
  nowUtcMs: number,
) {
  return db.transaction(() => {
    const row = db.db
      .prepare("SELECT * FROM internal_conflicts WHERE id=? AND world_id=? AND status='PENDING'")
      .get(conflictId, worldId) as any;
    if (!row) throw new Error('Không tìm thấy xung đột nội bộ đang chờ xử lý.');

    const options = jsonParse<any[]>(row.options_json, []);
    const chosen = options.find((o) => o.id === optionId);
    if (!chosen) throw new Error('Phương án giải quyết xung đột không hợp lệ.');

    const spent: SupplyEntryDelta[] = [];
    const costObj = chosen.cost ?? {};
    const beforeRes = getResourceSnapshot(db, worldId);
    for (const [k, v] of Object.entries(costObj)) {
      const amt = Number(v ?? 0);
      if (amt <= 0) continue;
      if (k === 'water' || k === 'food' || k === 'power' || k === 'defense') {
        if (beforeRes[k] < amt) throw new Error(`Insufficient ${k}`);
        db.db.prepare(`UPDATE base_resources SET ${k}=${k}-? WHERE world_id=?`).run(amt, worldId);
        spent.push(makeResourceDelta(k, -amt, beforeRes[k], beforeRes[k] - amt));
      } else {
        const beforeQty = getInventoryQty(db, worldId, k);
        if (beforeQty < amt) throw new Error(`Insufficient item ${k}`);
        db.db.prepare('UPDATE inventory_items SET quantity=quantity-? WHERE world_id=? AND item_id=?').run(amt, worldId, k);
        spent.push(makeItemDelta(k, -amt, beforeQty, beforeQty - amt));
      }
    }

    const involvedIds = new Set(jsonParse<string[]>(row.involved_resident_ids_json, []));
    const residents = db.db
      .prepare("SELECT id, trust, loyalty, memories_json FROM residents WHERE world_id=? AND status IN ('ACTIVE','INJURED')")
      .all(worldId) as any[];
    for (const r of residents) {
      const isInvolved = involvedIds.has(r.id);
      const trustDelta = isInvolved ? Number(chosen.trust_delta_involved ?? 0) : Number(chosen.trust_delta_others ?? 0);
      const loyaltyDelta = isInvolved ? Number(chosen.loyalty_delta ?? 0) : Math.trunc(Number(chosen.loyalty_delta ?? 0) / 2);
      const nextTrust = clamp(Number(r.trust) + trustDelta, 0, 100);
      const nextLoyalty = clamp(Number(r.loyalty) + loyaltyDelta, 0, 100);
      const mems = jsonParse<string[]>(r.memories_json, []);
      if (isInvolved) {
        mems.push(`Xung đột "${row.title}": Chỉ huy chọn "${chosen.label}"`);
      }
      db.db
        .prepare('UPDATE residents SET trust=?, loyalty=?, memories_json=?, updated_at_utc_ms=? WHERE id=?')
        .run(nextTrust, nextLoyalty, JSON.stringify(mems.slice(-6)), nowUtcMs, r.id);
    }

    const involvedArr = [...involvedIds];
    if (involvedArr.length >= 2 && Number(chosen.affinity_delta ?? 0) !== 0) {
      const [ra, rb] = pairOrder(involvedArr[0]!, involvedArr[1]!);
      const existingRel = db.db
        .prepare('SELECT affinity FROM resident_relationships WHERE world_id=? AND resident_a_id=? AND resident_b_id=?')
        .get(worldId, ra, rb) as any;
      const nextAffinity = clamp(Number(existingRel?.affinity ?? 0) + Number(chosen.affinity_delta), -100, 100);
      db.db
        .prepare(
          `INSERT INTO resident_relationships(world_id,resident_a_id,resident_b_id,affinity,relation_label,updated_at_utc_ms)
           VALUES(?,?,?,?,?,?)
           ON CONFLICT(world_id,resident_a_id,resident_b_id) DO UPDATE SET affinity=excluded.affinity, relation_label=excluded.relation_label, updated_at_utc_ms=excluded.updated_at_utc_ms`,
        )
        .run(worldId, ra, rb, nextAffinity, labelForAffinity(nextAffinity), nowUtcMs);
    }

    // Apply external threat / NPC linkage
    let threatOutcome: any = null;
    if (chosen.threat_delta) {
      const sys = String(chosen.threat_delta.system);
      const delta = Number(chosen.threat_delta.delta ?? 0);
      if (delta > 0) threatOutcome = addThreatPressure(db, worldId, sys, delta, nowUtcMs);
      else if (delta < 0) threatOutcome = { pressure: reduceThreatPressure(db, worldId, sys, -delta, nowUtcMs) };
    }
    if (chosen.npc_trust_delta) {
      const npcId = String(chosen.npc_trust_delta.npc_id);
      const delta = Number(chosen.npc_trust_delta.delta ?? 0);
      const npcRow = db.db
        .prepare('SELECT trust_score, memory_summary_json FROM external_npcs WHERE world_id=? AND npc_id=?')
        .get(worldId, npcId) as any;
      if (npcRow) {
        const nextNpcTrust = clamp(Number(npcRow.trust_score) + delta, -100, 100);
        const attitude = nextNpcTrust >= 25 ? 'FRIENDLY' : nextNpcTrust <= -25 ? 'HOSTILE' : 'NEUTRAL';
        const mems = jsonParse<string[]>(npcRow.memory_summary_json, []);
        mems.push(`Phản hồi xung đột nội bộ Trạm 09 (${chosen.id})`);
        db.db
          .prepare('UPDATE external_npcs SET trust_score=?, attitude=?, memory_summary_json=?, updated_at_utc_ms=? WHERE world_id=? AND npc_id=?')
          .run(nextNpcTrust, attitude, JSON.stringify(mems.slice(-5)), nowUtcMs, worldId, npcId);
      }
    }

    if (spent.length > 0) {
      recordSupplyLedger(db, {
        worldId,
        simTimestamp: nowUtcMs,
        sourceType: 'STATION',
        sourceId: conflictId,
        sourceTitle: `Giải quyết xung đột · ${row.title}`,
        spent,
      });
    }

    const tags = (chosen.leadership_tags ?? ['PRAGMATIC']) as LeadershipTag[];
    const outcomePayload = {
      optionId,
      label: chosen.label,
      spent,
      trustDeltaInvolved: chosen.trust_delta_involved,
      loyaltyDelta: chosen.loyalty_delta,
      affinityDelta: chosen.affinity_delta,
      threatOutcome,
      leadershipTags: tags,
    };

    db.db
      .prepare("UPDATE internal_conflicts SET status='RESOLVED', resolved_at_utc_ms=?, chosen_option_id=?, outcome_json=? WHERE id=?")
      .run(nowUtcMs, optionId, JSON.stringify(outcomePayload), conflictId);

    const unrestShift = tags.includes('RUTHLESS') ? 8 : tags.includes('HUMANE') ? -7 : -4;
    adjustUnrest(db, worldId, unrestShift, `Giải quyết xung đột "${row.title}".`, nowUtcMs);
    recordPerceptionDecision(db, worldId, 'CONFLICT_RESOLVED', { subjectName: row.title, leadershipTags: tags }, nowUtcMs);

    new EventLedger(db).append({
      worldId,
      eventType: 'INTERNAL_CONFLICT_RESOLVED',
      actorType: 'COMMANDER',
      occurredAtUtcMs: nowUtcMs,
      seed: conflictId,
      summaryShort: `Xử lý xung đột "${row.title}": ${chosen.label}`.slice(0, 140),
      facts: { conflictId, category: row.category, optionId, externalLinkType: row.external_link_type ?? null },
      outcome: outcomePayload,
      consequences: { threatOutcome },
      leadershipTags: tags,
    });

    return {
      conflictId,
      status: 'RESOLVED',
      optionId,
      leadershipTags: tags,
      outcome: outcomePayload,
    };
  });
}

export function normalizeConflictRow(row: any) {
  if (!row) return null;
  return {
    ...row,
    category_label: conflictCfg.categories?.[row.category] ?? row.category,
    involved_resident_ids: jsonParse<string[]>(row.involved_resident_ids_json, []),
    options: jsonParse<any[]>(row.options_json, []),
    outcome: jsonParse<any>(row.outcome_json, null),
  };
}

export function listPendingConflicts(db: GameDatabase, worldId: string) {
  return (
    db.db
      .prepare("SELECT * FROM internal_conflicts WHERE world_id=? AND status='PENDING' ORDER BY created_at_utc_ms DESC")
      .all(worldId) as any[]
  ).map(normalizeConflictRow);
}

export function listConflictHistory(db: GameDatabase, worldId: string, limit = 10) {
  return (
    db.db
      .prepare("SELECT * FROM internal_conflicts WHERE world_id=? AND status='RESOLVED' ORDER BY resolved_at_utc_ms DESC LIMIT ?")
      .all(worldId, limit) as any[]
  ).map(normalizeConflictRow);
}
