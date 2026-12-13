import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { GameDatabase } from '../db/connection.js';
import { EventLedger } from './ledger.js';
import { DeterministicRng } from './rng.js';
import { computeStationIdentity } from './identity.js';
import {
  getInventoryQty,
  getResourceSnapshot,
  makeItemDelta,
  makeResourceDelta,
  recordSupplyLedger,
  type SupplyEntryDelta,
} from './supplyLedger.js';

export type ResidentRole = 'MAINTENANCE' | 'MEDICAL' | 'LOGISTICS' | 'FARM_WATER' | 'GUARD' | 'RESTING';
export type ResidentStatus = 'ACTIVE' | 'INJURED' | 'DETAINED' | 'EXILED' | 'MISSING' | 'DEAD';
export type WandererDecision = 'ACCEPT' | 'AID_AND_DECLINE' | 'REJECT';

const residentsCfg = YAML.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'config/residents_p3.yaml'), 'utf8'),
) as any;

const HOUR_MS = 3_600_000;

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

function worldSeedOf(db: GameDatabase, worldId: string): string {
  return String((db.db.prepare('SELECT world_seed FROM worlds WHERE id=?').get(worldId) as any)?.world_seed ?? 'seed');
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

export function getResidentsCatalog() {
  return {
    rules: residentsCfg.rules,
    roles: residentsCfg.roles,
  };
}

export function ensureStarterResidents(db: GameDatabase, worldId: string, nowUtcMs: number): void {
  const existing = Number(
    (db.db.prepare('SELECT COUNT(*) AS n FROM residents WHERE world_id=?').get(worldId) as any)?.n ?? 0,
  );
  if (existing > 0) return;

  db.transaction(() => {
    const again = Number(
      (db.db.prepare('SELECT COUNT(*) AS n FROM residents WHERE world_id=?').get(worldId) as any)?.n ?? 0,
    );
    if (again > 0) return;

    const idMap = new Map<string, string>();
    for (const r of residentsCfg.starter_residents as any[]) {
      const rid = worldId === 'station-09' ? r.id : `${worldId}:${r.id}`;
      idMap.set(r.id, rid);
      db.db
        .prepare(
          `INSERT OR IGNORE INTO residents(
            id, world_id, name, gender, age, origin, personality, job_role, status,
            trust, loyalty, goals_json, needs_json, skills_json, memories_json, secrets_json,
            portrait_key, joined_at_utc_ms, updated_at_utc_ms
          ) VALUES(?,?,?,?,?,?,?,?,'ACTIVE',?,?,?,?,?,?,?,?,?,?)`,
        )
        .run(
          rid,
          worldId,
          r.name,
          r.gender === 'female' ? 'female' : 'male',
          Number(r.age),
          r.origin,
          r.personality,
          r.default_role,
          Number(r.trust),
          Number(r.loyalty),
          JSON.stringify(r.goals ?? []),
          JSON.stringify({ rest: 82, safety: 78, supply: 80 }),
          JSON.stringify(r.skills ?? {}),
          JSON.stringify(['Có mặt từ những ngày đầu củng cố Trạm 09']),
          JSON.stringify(r.secrets ?? []),
          String(r.portrait_key ?? ''),
          nowUtcMs,
          nowUtcMs,
        );
    }

    for (const rel of residentsCfg.starter_relationships as any[]) {
      const mappedA = idMap.get(rel.a);
      const mappedB = idMap.get(rel.b);
      if (!mappedA || !mappedB || mappedA === mappedB) continue;
      const [ra, rb] = pairOrder(mappedA, mappedB);
      db.db
        .prepare(
          `INSERT OR IGNORE INTO resident_relationships(world_id, resident_a_id, resident_b_id, affinity, relation_label, updated_at_utc_ms)
           VALUES(?,?,?,?,?,?)`,
        )
        .run(worldId, ra, rb, Number(rel.affinity), rel.label, nowUtcMs);
    }
  });
}

export function getResidentCapacity(db: GameDatabase, worldId: string): {
  capacity: number;
  baseCapacity: number;
  maxCapacity: number;
  livingCount: number;
  activeCount: number;
} {
  const baseCapacity = Number(residentsCfg.rules?.base_capacity ?? 4);
  const maxCapacity = Number(residentsCfg.rules?.max_capacity ?? 8);
  const buildings = db.db
    .prepare("SELECT building_id, level FROM buildings WHERE world_id=? AND building_id IN ('water_purifier','hydroponic_garden')")
    .all(worldId) as Array<{ building_id: string; level: number }>;
  const waterLv = Number(buildings.find((b) => b.building_id === 'water_purifier')?.level ?? 1);
  const hydroLv = Number(buildings.find((b) => b.building_id === 'hydroponic_garden')?.level ?? 1);
  const capacity = Math.min(maxCapacity, baseCapacity + Math.max(0, waterLv - 1) + Math.max(0, hydroLv - 1));
  const rows = db.db
    .prepare("SELECT status FROM residents WHERE world_id=? AND status NOT IN ('DEAD','EXILED','MISSING')")
    .all(worldId) as Array<{ status: string }>;
  const livingCount = rows.length;
  const activeCount = rows.filter((r) => r.status === 'ACTIVE').length;
  return { capacity, baseCapacity, maxCapacity, livingCount, activeCount };
}

export interface ResidentRoleBonuses {
  livingCount: number;
  activeCount: number;
  assignedGuardCount: number;
  roleCounts: Record<ResidentRole, number>;
  maintenancePowerBonus: number;
  maintenanceDefenseBonus: number;
  medicalHpPerHourBonus: number;
  medicalRadPerHourBonus: number;
  logisticsWaterSave: number;
  logisticsFoodSave: number;
  farmWaterBonus: number;
  farmFoodBonus: number;
  guardThreatDriftReduction: number;
  guardDefenseRecovery: number;
  extraWaterDrain: number;
  extraFoodDrain: number;
}

export function getResidentRoleBonuses(db: GameDatabase, worldId: string): ResidentRoleBonuses {
  const rows = db.db
    .prepare("SELECT job_role, status, skills_json FROM residents WHERE world_id=? AND status NOT IN ('DEAD','EXILED','MISSING')")
    .all(worldId) as Array<{ job_role: ResidentRole; status: ResidentStatus; skills_json: string }>;

  const roleCounts: Record<ResidentRole, number> = {
    MAINTENANCE: 0,
    MEDICAL: 0,
    LOGISTICS: 0,
    FARM_WATER: 0,
    GUARD: 0,
    RESTING: 0,
  };
  let activeCount = 0;
  for (const r of rows) {
    if (r.status !== 'ACTIVE') continue;
    activeCount++;
    if (r.job_role in roleCounts) roleCounts[r.job_role]++;
  }

  const baseCap = Number(residentsCfg.rules?.base_capacity ?? 4);
  const extraResidents = Math.max(0, rows.length - baseCap);
  const extraWaterDrain = extraResidents * Number(residentsCfg.rules?.extra_resident_water_drain ?? 1);
  const extraFoodDrain = extraResidents * Number(residentsCfg.rules?.extra_resident_food_drain ?? 1);

  return {
    livingCount: rows.length,
    activeCount,
    assignedGuardCount: roleCounts.GUARD,
    roleCounts,
    maintenancePowerBonus: Math.min(3, roleCounts.MAINTENANCE),
    maintenanceDefenseBonus: Math.min(3, roleCounts.MAINTENANCE),
    medicalHpPerHourBonus: Math.min(3, roleCounts.MEDICAL),
    medicalRadPerHourBonus: Math.min(1, roleCounts.MEDICAL * 0.25),
    logisticsWaterSave: Math.min(2, roleCounts.LOGISTICS),
    logisticsFoodSave: Math.min(2, roleCounts.LOGISTICS),
    farmWaterBonus: Math.min(6, roleCounts.FARM_WATER * 2),
    farmFoodBonus: Math.min(6, roleCounts.FARM_WATER * 2),
    guardThreatDriftReduction: Math.min(3, roleCounts.GUARD),
    guardDefenseRecovery: Math.min(4, roleCounts.GUARD * 2),
    extraWaterDrain,
    extraFoodDrain,
  };
}

export function assignResidentRole(
  db: GameDatabase,
  worldId: string,
  residentId: string,
  jobRole: ResidentRole,
  nowUtcMs: number,
) {
  return db.transaction(() => {
    const resident = db.db
      .prepare('SELECT * FROM residents WHERE id=? AND world_id=?')
      .get(residentId, worldId) as any;
    if (!resident) throw new Error('Không tìm thấy cư dân này tại Trạm 09.');
    if (!['ACTIVE', 'INJURED'].includes(resident.status)) {
      throw new Error('Cư dân hiện không thể nhận phân công công việc.');
    }
    if (resident.status === 'INJURED' && jobRole !== 'RESTING') {
      throw new Error('Cư dân đang bị thương — chỉ có thể chuyển sang Nghỉ ngơi / Dự bị để hồi phục.');
    }
    const previousRole = String(resident.job_role);
    db.db
      .prepare('UPDATE residents SET job_role=?, updated_at_utc_ms=? WHERE id=? AND world_id=?')
      .run(jobRole, nowUtcMs, residentId, worldId);

    const roleName = residentsCfg.roles?.[jobRole]?.name ?? jobRole;
    new EventLedger(db).append({
      worldId,
      eventType: 'RESIDENT_ASSIGNED',
      actorType: 'COMMANDER',
      occurredAtUtcMs: nowUtcMs,
      seed: worldSeedOf(db, worldId),
      summaryShort: `Phân công ${resident.name}: ${roleName}`,
      facts: { residentId, name: resident.name, previousRole, jobRole },
      outcome: { jobRole, assignedGuardCount: getResidentRoleBonuses(db, worldId).assignedGuardCount },
      consequences: {},
      leadershipTags: [jobRole === 'RESTING' ? 'HUMANE' : 'PRAGMATIC'],
    });
    return {
      residentId,
      name: resident.name,
      previousRole,
      jobRole,
      roleName,
      bonuses: getResidentRoleBonuses(db, worldId),
    };
  });
}

export function spawnWandererArrival(
  db: GameDatabase,
  worldId: string,
  nowUtcMs: number,
  options: { force?: boolean } = {},
) {
  return db.transaction(() => {
    const existingPending = db.db
      .prepare("SELECT * FROM wanderer_arrivals WHERE world_id=? AND status='PENDING' AND expires_at_utc_ms>? LIMIT 1")
      .get(worldId, nowUtcMs) as any;
    if (existingPending) return existingPending;

    const existingNames = new Set(
      (db.db.prepare('SELECT name FROM residents WHERE world_id=?').all(worldId) as Array<{ name: string }>).map((r) =>
        r.name.toLowerCase(),
      ),
    );
    const seenTemplates = new Set(
      (
        db.db
          .prepare("SELECT template_id FROM wanderer_arrivals WHERE world_id=? AND status IN ('ACCEPTED','PENDING')")
          .all(worldId) as Array<{ template_id: string }>
      ).map((r) => r.template_id),
    );

    const pool = (residentsCfg.wanderer_pool as any[]).filter(
      (w) => !seenTemplates.has(w.id) && !existingNames.has(String(w.name).toLowerCase()),
    );
    if (pool.length === 0) return null;

    const dayKey = new Date(nowUtcMs + 3_600_000).toISOString().slice(0, 10);
    const rng = new DeterministicRng(worldSeedOf(db, worldId));
    if (!options.force) {
      const idMods = computeStationIdentity(db, worldId).modifiers;
      const baseChance = Number(residentsCfg.rules?.wanderer_daily_chance_pct ?? 45);
      const chance = clamp(baseChance + idMods.wandererChanceDelta, 10, 85);
      const roll = rng.int(1, 100, 'wanderer_chance', dayKey, 0);
      if (roll > chance) return null;
    }

    const picked = rng.pick(pool, 'wanderer_pick', dayKey, options.force ? Math.floor(nowUtcMs / 1000) : 0);
    const expiryHours = Number(residentsCfg.rules?.wanderer_expiry_hours ?? 48);
    const id = `wan-${rng.uint32('wanderer_id', `${dayKey}:${picked.id}`, options.force ? nowUtcMs : 0).toString(16)}`;
    db.db
      .prepare(
        `INSERT INTO wanderer_arrivals(
          id, world_id, template_id, name, gender, age, origin, personality, suggested_role,
          skills_json, goals_json, secrets_json, gift_items_json, accept_cost_json, aid_cost_json,
          story_pitch, portrait_key, status, arrived_at_utc_ms, expires_at_utc_ms
        ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'PENDING',?,?)`,
      )
      .run(
        id,
        worldId,
        picked.id,
        picked.name,
        picked.gender === 'female' ? 'female' : 'male',
        Number(picked.age),
        picked.origin,
        picked.personality,
        picked.suggested_role,
        JSON.stringify(picked.skills ?? {}),
        JSON.stringify(picked.goals ?? []),
        JSON.stringify(picked.secrets ?? []),
        JSON.stringify(picked.gift_items ?? {}),
        JSON.stringify(picked.accept_cost ?? {}),
        JSON.stringify(picked.aid_cost ?? {}),
        picked.story_pitch,
        String(picked.portrait_key ?? ''),
        nowUtcMs,
        nowUtcMs + expiryHours * HOUR_MS,
      );

    new EventLedger(db).append({
      worldId,
      eventType: 'WANDERER_ARRIVAL',
      actorType: 'SYSTEM',
      occurredAtUtcMs: nowUtcMs,
      seed: id,
      summaryShort: `Người xin trú tới cửa hầm: ${picked.name}`,
      facts: { arrivalId: id, templateId: picked.id, name: picked.name, suggestedRole: picked.suggested_role },
      outcome: { expiresAtUtcMs: nowUtcMs + expiryHours * HOUR_MS },
      consequences: {},
    });

    return db.db.prepare('SELECT * FROM wanderer_arrivals WHERE id=?').get(id);
  });
}

export function runDailyResidentTick(
  db: GameDatabase,
  worldId: string,
  nowUtcMs: number,
  stasis: { water_stasis?: boolean; food_stasis?: boolean; power_stasis?: boolean } = {},
) {
  return db.transaction(() => {
    const residents = db.db
      .prepare("SELECT * FROM residents WHERE world_id=? AND status NOT IN ('DEAD','EXILED','MISSING')")
      .all(worldId) as any[];

    // Expire overdue wanderer arrivals without harming station (Realchill)
    const expired = db.db
      .prepare("UPDATE wanderer_arrivals SET status='EXPIRED', resolved_at_utc_ms=? WHERE world_id=? AND status='PENDING' AND expires_at_utc_ms<=?")
      .run(nowUtcMs, worldId, nowUtcMs);

    if (residents.length === 0) {
      return { updatedResidents: 0, expiredWanderers: Number(expired.changes ?? 0), newWandererId: null };
    }

    const hasMedical = residents.some((r) => r.status === 'ACTIVE' && r.job_role === 'MEDICAL');
    const anyStasis = Boolean(stasis.water_stasis || stasis.food_stasis || stasis.power_stasis);
    const severeStasis = Boolean(stasis.water_stasis && stasis.food_stasis);
    const identityTrustDrift = anyStasis ? 0 : computeStationIdentity(db, worldId).modifiers.dailyTrustDelta;

    for (const r of residents) {
      const needs = jsonParse<{ rest: number; safety: number; supply: number }>(r.needs_json, {
        rest: 80,
        safety: 75,
        supply: 80,
      });
      // Realchill: needs clamp at safe floors (never lethal offline)
      const restDelta = r.job_role === 'RESTING' ? 12 : anyStasis ? -4 : 2;
      const supplyDelta = severeStasis ? -8 : anyStasis ? -4 : 4;
      const safetyDelta = stasis.power_stasis ? -4 : 2;
      const nextNeeds = {
        rest: clamp(needs.rest + restDelta, 25, 100),
        safety: clamp(needs.safety + safetyDelta, 25, 100),
        supply: clamp(needs.supply + supplyDelta, 20, 100),
      };
      const trustDelta = (severeStasis ? -2 : anyStasis ? -1 : r.job_role === 'RESTING' ? 1 : 0) + identityTrustDrift;
      const nextTrust = clamp(Number(r.trust) + trustDelta, 15, 100);
      const nextLoyalty = clamp(Number(r.loyalty) + (severeStasis ? -1 : 0), 15, 100);
      let nextStatus: ResidentStatus = r.status;
      if (r.status === 'INJURED' && (r.job_role === 'RESTING' || hasMedical)) {
        nextStatus = 'ACTIVE';
      }
      db.db
        .prepare('UPDATE residents SET status=?, trust=?, loyalty=?, needs_json=?, updated_at_utc_ms=? WHERE id=?')
        .run(nextStatus, nextTrust, nextLoyalty, JSON.stringify(nextNeeds), nowUtcMs, r.id);
    }

    // Spawn a wanderer arrival probabilistically (deterministic RNG) if station isn't in severe dual stasis
    let spawned: any = null;
    if (!severeStasis) {
      spawned = spawnWandererArrival(db, worldId, nowUtcMs);
    }

    return {
      updatedResidents: residents.length,
      expiredWanderers: Number(expired.changes ?? 0),
      newWandererId: spawned?.id ?? null,
    };
  });
}

function chargeResourceCost(
  db: GameDatabase,
  worldId: string,
  costMap: Record<string, number>,
  spent: SupplyEntryDelta[],
) {
  const beforeRes = getResourceSnapshot(db, worldId);
  for (const [key, rawQty] of Object.entries(costMap ?? {})) {
    const qty = Number(rawQty ?? 0);
    if (qty <= 0) continue;
    if (key === 'water' || key === 'food' || key === 'power' || key === 'defense') {
      const currentVal = beforeRes[key];
      if (currentVal < qty) throw new Error(`Insufficient ${key}`);
      db.db.prepare(`UPDATE base_resources SET ${key}=${key}-? WHERE world_id=?`).run(qty, worldId);
      spent.push(makeResourceDelta(key, -qty, currentVal, currentVal - qty));
    } else {
      const beforeQty = getInventoryQty(db, worldId, key);
      if (beforeQty < qty) throw new Error(`Insufficient item ${key}`);
      db.db.prepare('UPDATE inventory_items SET quantity=quantity-? WHERE world_id=? AND item_id=?').run(qty, worldId, key);
      spent.push(makeItemDelta(key, -qty, beforeQty, beforeQty - qty));
    }
  }
}

export function resolveWandererArrival(
  db: GameDatabase,
  worldId: string,
  arrivalId: string,
  decision: WandererDecision,
  nowUtcMs: number,
) {
  return db.transaction(() => {
    const arrival = db.db
      .prepare("SELECT * FROM wanderer_arrivals WHERE id=? AND world_id=? AND status='PENDING'")
      .get(arrivalId, worldId) as any;
    if (!arrival) throw new Error('Hồ sơ người xin trú không còn chờ duyệt hoặc đã hết hạn.');
    if (Number(arrival.expires_at_utc_ms) <= nowUtcMs) {
      db.db.prepare("UPDATE wanderer_arrivals SET status='EXPIRED', resolved_at_utc_ms=? WHERE id=?").run(nowUtcMs, arrivalId);
      throw new Error('Người xin trú đã rời đi vì quá hạn chờ.');
    }

    const spent: SupplyEntryDelta[] = [];
    const gained: SupplyEntryDelta[] = [];
    let newResidentId: string | null = null;
    let tags: ('HUMANE' | 'CAUTIOUS' | 'PRAGMATIC')[] = ['PRAGMATIC'];
    let finalStatus: 'ACCEPTED' | 'AIDED_DECLINED' | 'REJECTED' = 'REJECTED';

    if (decision === 'ACCEPT') {
      const cap = getResidentCapacity(db, worldId);
      if (cap.livingCount >= cap.capacity) {
        throw new Error(
          `Trạm 09 đã đủ sức chứa cư dân (${cap.livingCount}/${cap.capacity}). Hãy nâng cấp Máy Lọc Nước hoặc Vườn Thủy Canh để mở thêm chỗ ở.`,
        );
      }
      const acceptCost = jsonParse<Record<string, number>>(arrival.accept_cost_json, {});
      chargeResourceCost(db, worldId, acceptCost, spent);

      const gifts = jsonParse<Record<string, number>>(arrival.gift_items_json, {});
      for (const [itemId, qty] of Object.entries(gifts)) {
        const amt = Number(qty ?? 0);
        if (amt <= 0) continue;
        const beforeQty = getInventoryQty(db, worldId, itemId);
        db.db
          .prepare(
            'INSERT INTO inventory_items(world_id,item_id,quantity) VALUES(?,?,?) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=quantity+excluded.quantity',
          )
          .run(worldId, itemId, amt);
        gained.push(makeItemDelta(itemId, amt, beforeQty, beforeQty + amt));
      }

      newResidentId = `res-${arrival.template_id.replace(/^wan-/, '')}-${nowUtcMs.toString(36).slice(-4)}`;
      const existingResidents = db.db
        .prepare("SELECT id, personality FROM residents WHERE world_id=? AND status NOT IN ('DEAD','EXILED','MISSING')")
        .all(worldId) as Array<{ id: string; personality: string }>;

      db.db
        .prepare(
          `INSERT INTO residents(
            id, world_id, name, gender, age, origin, personality, job_role, status,
            trust, loyalty, goals_json, needs_json, skills_json, memories_json, secrets_json,
            portrait_key, joined_at_utc_ms, updated_at_utc_ms
          ) VALUES(?,?,?,?,?,?,?,?,'ACTIVE',68,65,?,?,?,?,?,?,?,?)`,
        )
        .run(
          newResidentId,
          worldId,
          arrival.name,
          arrival.gender === 'female' ? 'female' : 'male',
          Number(arrival.age),
          arrival.origin,
          arrival.personality,
          arrival.suggested_role,
          arrival.goals_json,
          JSON.stringify({ rest: 75, safety: 80, supply: 80 }),
          arrival.skills_json,
          JSON.stringify([`Được Trạm trưởng tiếp nhận vào Trạm 09`]),
          arrival.secrets_json,
          arrival.portrait_key,
          nowUtcMs,
          nowUtcMs,
        );

      const rng = new DeterministicRng(worldSeedOf(db, worldId));
      for (const other of existingResidents) {
        const [ra, rb] = pairOrder(newResidentId, other.id);
        const baseAffinity =
          other.personality === 'COMPASSIONATE' || other.personality === 'IDEALIST'
            ? 14
            : other.personality === 'STERN'
              ? -4
              : 4;
        const affinity = clamp(baseAffinity + rng.int(-6, 8, 'rel_init', `${ra}:${rb}`, 0), -100, 100);
        db.db
          .prepare(
            'INSERT OR IGNORE INTO resident_relationships(world_id,resident_a_id,resident_b_id,affinity,relation_label,updated_at_utc_ms) VALUES(?,?,?,?,?,?)',
          )
          .run(worldId, ra, rb, affinity, labelForAffinity(affinity), nowUtcMs);
      }

      finalStatus = 'ACCEPTED';
      tags = ['HUMANE'];
    } else if (decision === 'AID_AND_DECLINE') {
      const aidCost = jsonParse<Record<string, number>>(arrival.aid_cost_json, {});
      chargeResourceCost(db, worldId, aidCost, spent);
      db.db
        .prepare(
          "UPDATE residents SET trust=MIN(100, trust+2), updated_at_utc_ms=? WHERE world_id=? AND status IN ('ACTIVE','INJURED')",
        )
        .run(nowUtcMs, worldId);
      finalStatus = 'AIDED_DECLINED';
      tags = ['CAUTIOUS'];
    } else {
      // REJECT: compassionate/idealist slightly less trusting, stern/pragmatic slightly reassured
      db.db
        .prepare(
          `UPDATE residents
           SET trust=MAX(0, MIN(100, trust + CASE WHEN personality IN ('COMPASSIONATE','IDEALIST') THEN -2 WHEN personality IN ('STERN','PRAGMATIC') THEN 1 ELSE 0 END)),
               updated_at_utc_ms=?
           WHERE world_id=? AND status IN ('ACTIVE','INJURED')`,
        )
        .run(nowUtcMs, worldId);
      finalStatus = 'REJECTED';
      tags = ['PRAGMATIC'];
    }

    db.db
      .prepare('UPDATE wanderer_arrivals SET status=?, resolved_at_utc_ms=? WHERE id=?')
      .run(finalStatus, nowUtcMs, arrivalId);

    if (spent.length > 0 || gained.length > 0) {
      recordSupplyLedger(db, {
        worldId,
        simTimestamp: nowUtcMs,
        sourceType: 'STATION',
        sourceId: arrivalId,
        sourceTitle:
          decision === 'ACCEPT'
            ? `Tiếp nhận cư dân · ${arrival.name}`
            : `Tiếp tế người xin trú · ${arrival.name}`,
        spent,
        gained,
      });
    }

    new EventLedger(db).append({
      worldId,
      eventType: 'WANDERER_RESOLVED',
      actorType: 'COMMANDER',
      occurredAtUtcMs: nowUtcMs,
      seed: arrivalId,
      summaryShort:
        decision === 'ACCEPT'
          ? `Tiếp nhận ${arrival.name} vào Trạm 09`
          : decision === 'AID_AND_DECLINE'
            ? `Tiếp tế lương khô cho ${arrival.name} rồi từ chối`
            : `Từ chối tiếp nhận ${arrival.name}`,
      facts: { arrivalId, name: arrival.name, decision, newResidentId },
      outcome: { status: finalStatus, spent, gained },
      consequences: {},
      leadershipTags: tags,
    });

    return {
      arrivalId,
      decision,
      status: finalStatus,
      newResidentId,
      spent,
      gained,
      leadershipTags: tags,
    };
  });
}

export function getCommunityState(db: GameDatabase, worldId: string, simNow: number) {
  const residents = (
    db.db
      .prepare('SELECT * FROM residents WHERE world_id=? ORDER BY joined_at_utc_ms ASC, id ASC')
      .all(worldId) as any[]
  ).map((r) => ({
    ...r,
    goals: jsonParse<string[]>(r.goals_json, []),
    needs: jsonParse<{ rest: number; safety: number; supply: number }>(r.needs_json, {
      rest: 80,
      safety: 75,
      supply: 80,
    }),
    skills: jsonParse<Record<string, number>>(r.skills_json, {}),
    memories: jsonParse<string[]>(r.memories_json, []),
    has_secrets: jsonParse<string[]>(r.secrets_json, []).length > 0,
  }));

  const relationships = db.db
    .prepare('SELECT * FROM resident_relationships WHERE world_id=? ORDER BY ABS(affinity) DESC')
    .all(worldId) as any[];

  const pendingWanderers = (
    db.db
      .prepare("SELECT * FROM wanderer_arrivals WHERE world_id=? AND status='PENDING' AND expires_at_utc_ms>? ORDER BY arrived_at_utc_ms DESC")
      .all(worldId, simNow) as any[]
  ).map((w) => ({
    ...w,
    skills: jsonParse<Record<string, number>>(w.skills_json, {}),
    goals: jsonParse<string[]>(w.goals_json, []),
    gift_items: jsonParse<Record<string, number>>(w.gift_items_json, {}),
    accept_cost: jsonParse<Record<string, number>>(w.accept_cost_json, {}),
    aid_cost: jsonParse<Record<string, number>>(w.aid_cost_json, {}),
  }));

  const cap = getResidentCapacity(db, worldId);
  const bonuses = getResidentRoleBonuses(db, worldId);
  return {
    residents,
    relationships,
    capacity: cap.capacity,
    base_capacity: cap.baseCapacity,
    max_capacity: cap.maxCapacity,
    living_count: cap.livingCount,
    active_count: cap.activeCount,
    assigned_guard_count: bonuses.assignedGuardCount,
    role_bonuses: bonuses,
    wanderer_arrivals: pendingWanderers,
    roles_catalog: residentsCfg.roles,
  };
}
