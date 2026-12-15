import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { GameDatabase } from '../db/connection.js';
import { EventLedger } from './ledger.js';
import { DeterministicRng } from './rng.js';
import { computeStationIdentity } from './identity.js';
import { PORTRAIT_POOL_FEMALE, PORTRAIT_POOL_MALE } from './station.js';
import { adjustUnrest } from './unrest.js';
import { getSurvivalDay, recordPerceptionDecision } from './perception.js';
import { addCharacterMemory, normalizeMemoryList } from './memory.js';
import {
  getInventoryQty,
  getResourceSnapshot,
  makeItemDelta,
  makeResourceDelta,
  recordSupplyLedger,
  type SupplyEntryDelta,
} from './supplyLedger.js';

export type ResidentRole = 'MAINTENANCE' | 'MEDICAL' | 'LOGISTICS' | 'FARM_WATER' | 'GUARD' | 'RESTING';
export type ResidentStatus = 'ACTIVE' | 'INJURED' | 'DETAINED' | 'DEAD' | 'MURDERED' | 'EXILED' | 'LEFT' | 'MISSING';
export type DepartedResidentStatus = 'DEAD' | 'MURDERED' | 'EXILED' | 'LEFT';
export type LifeStage = 'INFANT' | 'CHILD' | 'ADULT' | 'ELDER';
export type IllnessState = 'NONE' | 'SICK' | 'CRITICAL';
export type WandererDecision = 'ACCEPT' | 'AID_AND_DECLINE' | 'REJECT';

export function computeLifeStage(age: number): LifeStage {
  if (age <= 5) return 'INFANT';
  if (age <= 14) return 'CHILD';
  if (age >= 60) return 'ELDER';
  return 'ADULT';
}

const AGE_SPECIAL_PORTRAITS = new Set(['elder_male', 'elder_female']);
const FEMALE_ADULT_KEYS = new Set(PORTRAIT_POOL_FEMALE.map((p) => p.key));
const MALE_ADULT_KEYS = new Set(PORTRAIT_POOL_MALE.map((p) => p.key));

/**
 * M17.1/M17.2: Strictly matches resident portrait_key to BOTH age/life_stage and gender (ADULT vs ELDER).
 */
export function pickAgeGenderPortrait(
  gender: 'male' | 'female',
  age: number,
  lifeStage?: LifeStage | string | null,
  currentKey?: string | null,
  seedHint = 'res',
): string {
  const stage: LifeStage = (lifeStage as LifeStage) || computeLifeStage(age);
  if (age >= 60 || stage === 'ELDER') return gender === 'female' ? 'elder_female' : 'elder_male';

  const key = String(currentKey || '').trim();
  const validPool = gender === 'female' ? FEMALE_ADULT_KEYS : MALE_ADULT_KEYS;
  if (key && !AGE_SPECIAL_PORTRAITS.has(key) && validPool.has(key)) {
    return key;
  }
  const pool = gender === 'female' ? PORTRAIT_POOL_FEMALE : PORTRAIT_POOL_MALE;
  let hash = 0;
  for (let i = 0; i < seedHint.length; i++) hash = (hash * 31 + seedHint.charCodeAt(i)) >>> 0;
  return pool[hash % pool.length]!.key;
}

/**
 * M17.1: Strict eligibility for coupling & parenthood.
 * - Both ACTIVE (not DETAINED, not INJURED, not departed)
 * - Both healthy (illness_state === 'NONE')
 * - 1 Male (18..58) + 1 Female (18..50), age gap <= 20, not blood relatives
 */
export function isEligibleForParenthood(r: any): boolean {
  if (!r) return false;
  if (String(r.status) !== 'ACTIVE') return false;
  if (String(r.illness_state || 'NONE') !== 'NONE') return false;
  const age = Number(r.age ?? 0);
  const gender = r.gender === 'female' ? 'female' : 'male';
  if (gender === 'female') return age >= 18 && age <= 50;
  return age >= 18 && age <= 58;
}

export function isEligibleCouple(
  a: any,
  b: any,
  bloodPairs: Set<string>,
): boolean {
  if (!a || !b || a.id === b.id) return false;
  if (!isEligibleForParenthood(a) || !isEligibleForParenthood(b)) return false;
  const gA = a.gender === 'female' ? 'female' : 'male';
  const gB = b.gender === 'female' ? 'female' : 'male';
  if (gA === gB) return false;
  if (Math.abs(Number(a.age) - Number(b.age)) > 20) return false;
  const [ra, rb] = pairOrder(String(a.id), String(b.id));
  if (bloodPairs.has(`${ra}:${rb}`)) return false;
  const parentA = jsonParse<string[]>(a.parent_ids_json, []);
  const parentB = jsonParse<string[]>(b.parent_ids_json, []);
  if (parentA.includes(b.id) || parentB.includes(a.id)) return false;
  return true;
}

function getBloodRelativePairs(db: GameDatabase, worldId: string): Set<string> {
  const rows = db.db
    .prepare("SELECT resident_a_id, resident_b_id FROM resident_relationships WHERE world_id=? AND relation_label IN ('PARENT','CHILD')")
    .all(worldId) as Array<{ resident_a_id: string; resident_b_id: string }>;
  return new Set(rows.map((r) => `${r.resident_a_id}:${r.resident_b_id}`));
}
export const BROADCAST_CALL_POWER_COST = 6;
const DEPARTED_SET = new Set<string>(['DEAD', 'MURDERED', 'EXILED', 'LEFT', 'MISSING']);

const residentsCfg = YAML.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'config/residents_p3.yaml'), 'utf8'),
) as any;
const buildingsCfg = YAML.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'config/buildings.yaml'), 'utf8'),
) as any;

const PROC_SURNAMES = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Vũ', 'Đặng', 'Bùi', 'Đỗ', 'Hồ', 'Ngô', 'Dương', 'Võ', 'Đinh'];
const PROC_FEMALE = ['Bích Ngọc', 'Thu Hà', 'Minh Châu', 'Thanh Trúc', 'Hồng Nhung', 'Kim Oanh', 'Mỹ Linh', 'Thảo Vy', 'Quỳnh Anh', 'Lan Hương'];
const PROC_MALE = ['Quốc Bảo', 'Minh Tuấn', 'Hoàng Nam', 'Gia Huy', 'Trung Kiên', 'Thành Đạt', 'Đức Mạnh', 'Văn Khánh', 'Hữu Phúc', 'Thanh Tùng'];
const PROC_ORIGINS = [
  'Thợ sửa máy phát cũ ở khu công nghiệp ven sông, tìm thấy tần số Trạm 09 qua radio pin tay.',
  'Cựu y sĩ trạm xá vùng đệm, mang theo túi băng gạc và kinh nghiệm sơ cứu mùa mưa axit.',
  'Người trông coi kho lương thực khu dân cư cũ, quen tính toán khẩu phần và giữ sổ sách.',
  'Nông dân trồng rau nhà kính ngoại ô, am hiểu lọc nước mưa và ươm giống thủy canh.',
  'Cựu bảo vệ cầu cảng, quen gác ca đêm và gia cố cửa hầm chống đột nhập.',
];
const PROC_PITCHES = [
  '“Tôi bắt được sóng phát thanh từ Trạm 09 suốt hai đêm liền. Tôi biết sửa máy và sẵn sàng làm việc đổi chỗ trú.”',
  '“Nhóm cũ của tôi đã tan rã sau trận bão bụi. Cho tôi ở lại, tôi sẽ góp sức trong khu sản xuất của Trạm.”',
  '“Đường ngoài kia ngày càng gắt. Tôi không xin ăn không — phân công tôi vào bất kỳ ca trực nào cũng được.”',
];
const PROC_PERSONALITIES = ['STEADY', 'COMPASSIONATE', 'PRAGMATIC', 'STERN', 'IDEALIST'] as const;
const PROC_ROLES: ResidentRole[] = ['MAINTENANCE', 'MEDICAL', 'LOGISTICS', 'FARM_WATER', 'GUARD'];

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
      const rGender: 'male' | 'female' = r.gender === 'female' ? 'female' : 'male';
      const rAge = Number(r.age);
      const rPortrait = pickAgeGenderPortrait(rGender, rAge, computeLifeStage(rAge), r.portrait_key, rid);
      db.db
        .prepare(
          `INSERT OR IGNORE INTO residents(
            id, world_id, name, gender, age, life_stage, origin, personality, job_role, status,
            trust, loyalty, goals_json, needs_json, skills_json, memories_json, secrets_json,
            portrait_key, joined_at_utc_ms, updated_at_utc_ms
          ) VALUES(?,?,?,?,?,?,?,?,?,'ACTIVE',?,?,?,?,?,?,?,?,?,?)`,
        )
        .run(
          rid,
          worldId,
          r.name,
          rGender,
          rAge,
          computeLifeStage(rAge),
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
          rPortrait,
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
  unlimited: boolean;
  baseCapacity: number;
  maxCapacity: number;
  livingCount: number;
  activeCount: number;
  livingQuartersLevel: number;
} {
  const baseCapacity = Number(residentsCfg.rules?.base_capacity ?? 6);
  const maxCapacity = Number(residentsCfg.rules?.max_capacity ?? 72);
  const quartersRow = db.db
    .prepare("SELECT level FROM buildings WHERE world_id=? AND building_id='living_quarters'")
    .get(worldId) as { level: number } | undefined;
  const quartersLv = Math.max(0, Math.min(10, Number(quartersRow?.level ?? 0)));
  const quartersDef = quartersLv > 0 ? buildingsCfg.buildings?.living_quarters?.levels?.[quartersLv] : null;
  const quartersBonus = Number(quartersDef?.resident_capacity_bonus ?? 0);
  const capacity = Math.min(maxCapacity, baseCapacity + quartersBonus);
  const rows = db.db
    .prepare("SELECT status FROM residents WHERE world_id=? AND status NOT IN ('DEAD','MURDERED','EXILED','LEFT','MISSING')")
    .all(worldId) as Array<{ status: string }>;
  const livingCount = rows.length;
  const activeCount = rows.filter((r) => r.status === 'ACTIVE').length;
  return { capacity, unlimited: false, baseCapacity, maxCapacity, livingCount, activeCount, livingQuartersLevel: quartersLv };
}

export interface ResidentRoleBonuses {
  livingCount: number;
  adultCount: number;
  childCount: number;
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
    .prepare("SELECT job_role, status, life_stage, illness_state, skills_json FROM residents WHERE world_id=? AND status NOT IN ('DEAD','MURDERED','EXILED','LEFT','MISSING')")
    .all(worldId) as Array<{ job_role: ResidentRole; status: ResidentStatus; life_stage?: LifeStage; illness_state?: IllnessState; skills_json: string }>;

  const roleCounts: Record<ResidentRole, number> = {
    MAINTENANCE: 0,
    MEDICAL: 0,
    LOGISTICS: 0,
    FARM_WATER: 0,
    GUARD: 0,
    RESTING: 0,
  };
  let activeCount = 0;
  let childCount = 0;
  for (const r of rows) {
    if (r.life_stage === 'INFANT' || r.life_stage === 'CHILD') {
      childCount++;
      continue;
    }
    if (r.status !== 'ACTIVE' || r.illness_state === 'CRITICAL') continue;
    activeCount++;
    if (r.job_role in roleCounts) roleCounts[r.job_role]++;
  }
  const adultCount = rows.length - childCount;

  const baseCap = Number(residentsCfg.rules?.base_capacity ?? 6);
  const extraResidents = Math.max(0, adultCount - baseCap);
  const extraWaterDrain = extraResidents * Number(residentsCfg.rules?.extra_resident_water_drain ?? 1);
  const extraFoodDrain = extraResidents * Number(residentsCfg.rules?.extra_resident_food_drain ?? 1);

  return {
    livingCount: rows.length,
    adultCount,
    childCount,
    activeCount,
    assignedGuardCount: roleCounts.GUARD,
    roleCounts,
    maintenancePowerBonus: Math.min(12, roleCounts.MAINTENANCE),
    maintenanceDefenseBonus: Math.min(12, roleCounts.MAINTENANCE),
    medicalHpPerHourBonus: Math.min(6, roleCounts.MEDICAL),
    medicalRadPerHourBonus: Math.min(2, roleCounts.MEDICAL * 0.25),
    logisticsWaterSave: Math.min(10, roleCounts.LOGISTICS),
    logisticsFoodSave: Math.min(10, roleCounts.LOGISTICS),
    farmWaterBonus: Math.min(24, roleCounts.FARM_WATER * 2),
    farmFoodBonus: Math.min(24, roleCounts.FARM_WATER * 2),
    guardThreatDriftReduction: Math.min(8, roleCounts.GUARD),
    guardDefenseRecovery: Math.min(12, roleCounts.GUARD * 2),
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
    if (resident.status === 'DETAINED') {
      throw new Error('Cư dân đang bị giam giữ — không thể phân công lao động hay bảo vệ cho tới khi mãn hạn hoặc được ân xá.');
    }
    if (!['ACTIVE', 'INJURED'].includes(resident.status)) {
      throw new Error('Cư dân hiện không thể nhận phân công công việc.');
    }
    if (resident.life_stage === 'INFANT' || resident.life_stage === 'CHILD') {
      throw new Error('Trẻ nhỏ sinh trong Boong-ke chưa đủ tuổi lao động hoặc canh gác.');
    }
    if (resident.illness_state === 'CRITICAL' && jobRole !== 'RESTING') {
      throw new Error('Cư dân đang lâm bệnh nguy kịch — cần điều trị trước khi phân công công việc.');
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

    const dayKey = new Date(nowUtcMs + 3_600_000).toISOString().slice(0, 10);
    const rng = new DeterministicRng(worldSeedOf(db, worldId));
    if (!options.force) {
      const idMods = computeStationIdentity(db, worldId).modifiers;
      const radioRow = db.db.prepare("SELECT level, status, condition FROM buildings WHERE world_id=? AND building_id='radio_station'").get(worldId) as any;
      const radioLv = radioRow && radioRow.status === 'ACTIVE' ? Number(radioRow.level ?? 1) : 1;
      const radioBonus = Number(buildingsCfg.buildings?.radio_station?.levels?.[radioLv]?.wanderer_chance_bonus_pct ?? 0);
      const baseChance = Number(residentsCfg.rules?.wanderer_daily_chance_pct ?? 45);
      const chance = clamp(baseChance + radioBonus + idMods.wandererChanceDelta, 10, 92);
      const roll = rng.int(1, 100, 'wanderer_chance', dayKey, 0);
      if (roll > chance) return null;
    }

    const salt = options.force ? Math.floor(nowUtcMs / 1000) : 0;
    let picked: any;
    if (pool.length > 0) {
      picked = rng.pick(pool, 'wanderer_pick', dayKey, salt);
    } else {
      const procSeq = Number((db.db.prepare('SELECT COUNT(*) AS n FROM wanderer_arrivals WHERE world_id=?').get(worldId) as any)?.n ?? 0) + 1;
      const gender: 'female' | 'male' = rng.int(0, 1, 'proc_wan_gender', dayKey, procSeq + salt) === 0 ? 'female' : 'male';
      const portraitPool = gender === 'female' ? PORTRAIT_POOL_FEMALE : PORTRAIT_POOL_MALE;
      const chosenPortrait = rng.pick(portraitPool, 'proc_wan_portrait', dayKey, procSeq + salt);
      let name = '';
      for (let attempt = 0; attempt < 60; attempt++) {
        const candidateName = `${rng.pick(PROC_SURNAMES, 'proc_wan_sur', dayKey, procSeq * 100 + attempt)} ${rng.pick(gender === 'female' ? PROC_FEMALE : PROC_MALE, 'proc_wan_giv', dayKey, procSeq * 100 + attempt)}`;
        if (!existingNames.has(candidateName.toLowerCase())) {
          name = candidateName;
          break;
        }
      }
      if (!name) name = `${gender === 'female' ? 'Chị' : 'Anh'} Người Sống Sót #${procSeq}`;
      const roleIdx = rng.int(0, PROC_ROLES.length - 1, 'proc_wan_role', dayKey, procSeq + salt);
      const suggestedRole = PROC_ROLES[roleIdx]!;
      picked = {
        id: `wan-proc-${procSeq}`,
        name,
        gender,
        age: rng.int(22, 54, 'proc_wan_age', dayKey, procSeq + salt),
        origin: PROC_ORIGINS[roleIdx] ?? PROC_ORIGINS[0],
        personality: rng.pick(PROC_PERSONALITIES, 'proc_wan_pers', dayKey, procSeq + salt),
        suggested_role: suggestedRole,
        portrait_key: chosenPortrait.key,
        skills: { [suggestedRole]: 2 },
        goals: ['Tìm mái che an toàn và góp sức duy trì Trạm 09'],
        secrets: [],
        gift_items: { [suggestedRole === 'MEDICAL' ? 'herbal_medkit' : suggestedRole === 'FARM_WATER' ? 'clean_water' : 'scrap_metal']: 2 },
        accept_cost: { water: 2, food: 2 },
        aid_cost: { water: 1, food: 1 },
        story_pitch: rng.pick(PROC_PITCHES, 'proc_wan_pitch', dayKey, procSeq + salt),
      };
    }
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
      .prepare("SELECT * FROM residents WHERE world_id=? AND status NOT IN ('DEAD','MURDERED','EXILED','LEFT','MISSING')")
      .all(worldId) as any[];

    // Expire overdue wanderer arrivals without harming station (Realchill)
    const expired = db.db
      .prepare("UPDATE wanderer_arrivals SET status='EXPIRED', resolved_at_utc_ms=? WHERE world_id=? AND status='PENDING' AND expires_at_utc_ms<=?")
      .run(nowUtcMs, worldId, nowUtcMs);

    if (residents.length === 0) {
      return { updatedResidents: 0, expiredWanderers: Number(expired.changes ?? 0), newWandererId: null };
    }

    const hasMedical = residents.some((r) => r.status === 'ACTIVE' && r.job_role === 'MEDICAL' && r.illness_state !== 'CRITICAL');
    const anyStasis = Boolean(stasis.water_stasis || stasis.food_stasis || stasis.power_stasis);
    const severeStasis = Boolean(stasis.water_stasis && stasis.food_stasis);
    const identityTrustDrift = anyStasis ? 0 : computeStationIdentity(db, worldId).modifiers.dailyTrustDelta;
    const quartersRow = db.db.prepare("SELECT level, status, condition FROM buildings WHERE world_id=? AND building_id='living_quarters'").get(worldId) as any;
    const quartersTrustBonus = !anyStasis && quartersRow && quartersRow.status === 'ACTIVE' && Number(quartersRow.level) > 0
      ? Number(buildingsCfg.buildings?.living_quarters?.levels?.[Number(quartersRow.level)]?.community_trust_per_day ?? 0)
      : 0;

    const { survivalDay } = getSurvivalDay(db, worldId, nowUtcMs);
    const rng = new DeterministicRng(worldSeedOf(db, worldId));
    const dayKey = new Date(nowUtcMs + 3_600_000).toISOString().slice(0, 10);

    for (const r of residents) {
      const needs = jsonParse<{ rest: number; safety: number; supply: number }>(r.needs_json, {
        rest: 80,
        safety: 75,
        supply: 80,
      });
      const restDelta = r.job_role === 'RESTING' ? 12 : anyStasis ? -8 : 2;
      const supplyDelta = severeStasis ? -18 : anyStasis ? -10 : 4;
      const safetyDelta = stasis.power_stasis ? -10 : 2;
      const nextNeeds = {
        rest: clamp(needs.rest + restDelta, 5, 100),
        safety: clamp(needs.safety + safetyDelta, 5, 100),
        supply: clamp(needs.supply + supplyDelta, 0, 100),
      };
      const trustDelta = (severeStasis ? -8 : anyStasis ? -4 : r.job_role === 'RESTING' ? 1 : 0) + identityTrustDrift + quartersTrustBonus;
      const nextTrust = clamp(Number(r.trust) + trustDelta, 0, 100);
      const nextLoyalty = clamp(Number(r.loyalty) + (severeStasis ? -5 : anyStasis ? -2 : 0), 0, 100);
      let nextStatus: ResidentStatus = r.status;
      if (r.status === 'INJURED' && (r.job_role === 'RESTING' || hasMedical)) {
        nextStatus = 'ACTIVE';
      }

      // M16 Aging & F2 Child Maturation
      let nextAge = Number(r.age ?? 30);
      let nextStage: LifeStage = (r.life_stage as LifeStage) || computeLifeStage(nextAge);
      let nextJobRole: ResidentRole = r.job_role;
      let lastAgedDay = Number(r.last_aged_day ?? 1);
      const mems = jsonParse<string[]>(r.memories_json, []);

      if (nextStage === 'INFANT' || nextStage === 'CHILD') {
        const maturesAt = Number(r.child_matures_at_day ?? 0);
        if (maturesAt > 0 && survivalDay >= maturesAt) {
          nextAge = Math.max(18, nextAge);
          nextStage = 'ADULT';
          nextJobRole = 'FARM_WATER';
          lastAgedDay = survivalDay;
          mems.push(`Trưởng thành tại Trạm 09 (Thế hệ F2 · Ngày thứ ${survivalDay})`);
          new EventLedger(db).append({
            worldId,
            eventType: 'RESIDENT_F2_MATURED',
            actorType: 'SYSTEM',
            occurredAtUtcMs: nowUtcMs,
            seed: r.id,
            summaryShort: `Thế hệ F2 ${r.name} đã trưởng thành, sẵn sàng gánh vác Trạm 09`.slice(0, 140),
            facts: { residentId: r.id, name: r.name, survivalDay },
            outcome: { lifeStage: 'ADULT' },
            consequences: {},
          });
        } else if (survivalDay - lastAgedDay >= 2) {
          nextAge = Math.min(14, nextAge + 4);
          nextStage = computeLifeStage(nextAge);
          lastAgedDay = survivalDay;
        }
      } else if (survivalDay - lastAgedDay >= 3) {
        nextAge = Math.min(95, nextAge + 1);
        nextStage = computeLifeStage(nextAge);
        lastAgedDay = survivalDay;
      }

      // M16 Illness & Natural Death Progression
      let nextHealth = clamp(Number(r.health ?? 100), 0, 100);
      let nextIllness: IllnessState = (r.illness_state as IllnessState) || 'NONE';
      let nextIllnessDays = Number(r.illness_days ?? 0);
      const isBunkerBorn = jsonParse<string[]>(r.birth_traits_json, []).includes('bunker_born');

      if (nextIllness === 'CRITICAL') {
        nextIllnessDays++;
        nextHealth = clamp(nextHealth - (hasMedical ? 12 : 22), 0, 100);
        if (nextIllnessDays >= 2 || nextHealth <= 15) {
          db.db
            .prepare('UPDATE residents SET age=?, life_stage=?, health=0, illness_state=?, illness_days=?, last_aged_day=?, updated_at_utc_ms=? WHERE id=?')
            .run(nextAge, nextStage, nextIllness, nextIllnessDays, lastAgedDay, nowUtcMs, r.id);
          transitionResidentStatus(db, worldId, r.id, 'DEAD', 'Qua đời do lâm bệnh nặng không kịp điều trị', nowUtcMs);
          continue;
        }
      } else if (nextIllness === 'SICK') {
        nextIllnessDays++;
        if (hasMedical && !anyStasis && rng.int(1, 100, 'ill_recover', `${dayKey}:${r.id}`, 0) <= 45) {
          nextIllness = 'NONE';
          nextIllnessDays = 0;
          nextHealth = clamp(nextHealth + 18, 0, 100);
        } else if (nextIllnessDays >= 2) {
          nextIllness = 'CRITICAL';
          nextHealth = clamp(nextHealth - 18, 10, 100);
          nextJobRole = 'RESTING';
          new EventLedger(db).append({
            worldId,
            eventType: 'RESIDENT_ILLNESS_CRITICAL',
            actorType: 'SYSTEM',
            occurredAtUtcMs: nowUtcMs,
            seed: `${dayKey}:${r.id}`,
            summaryShort: `${r.name} trở bệnh nguy kịch, cần thuốc điều trị gấp!`.slice(0, 140),
            facts: { residentId: r.id, name: r.name, health: nextHealth },
            outcome: { illnessState: 'CRITICAL' },
            consequences: {},
          });
        }
      } else {
        // Natural recovery when healthy
        if (!anyStasis && nextHealth < 100) nextHealth = clamp(nextHealth + (hasMedical ? 12 : 6), 0, 100);
        // Old age natural death (>= 80)
        if (nextAge >= 80 && rng.int(1, 100, 'old_age_death', `${dayKey}:${r.id}`, 0) <= (nextAge - 78) * 8) {
          db.db
            .prepare('UPDATE residents SET age=?, life_stage=?, health=0, last_aged_day=?, updated_at_utc_ms=? WHERE id=?')
            .run(nextAge, nextStage, lastAgedDay, nowUtcMs, r.id);
          transitionResidentStatus(db, worldId, r.id, 'DEAD', `Qua đời thanh thản do tuổi cao sức yếu (${nextAge} tuổi)`, nowUtcMs);
          continue;
        }
        // Illness onset risk (elders or starving bunker)
        const baseSickRisk =
          (nextStage === 'ELDER' ? 12 : 0) +
          (severeStasis ? 18 : anyStasis ? 8 : 0) -
          (hasMedical ? 6 : 0) -
          (isBunkerBorn ? 4 : 0);
        if (baseSickRisk > 0 && rng.int(1, 100, 'ill_onset', `${dayKey}:${r.id}`, 0) <= baseSickRisk) {
          nextIllness = 'SICK';
          nextIllnessDays = 1;
          nextHealth = clamp(nextHealth - 20, 35, 100);
        }
      }

      const nextPortrait = pickAgeGenderPortrait(
        r.gender === 'female' ? 'female' : 'male',
        nextAge,
        nextStage,
        r.portrait_key,
        r.id,
      );

      db.db
        .prepare(
          `UPDATE residents
           SET status=?, job_role=?, trust=?, loyalty=?, needs_json=?, memories_json=?,
               age=?, life_stage=?, portrait_key=?, health=?, illness_state=?, illness_days=?, last_aged_day=?, updated_at_utc_ms=?
           WHERE id=?`,
        )
        .run(
          nextStatus,
          nextJobRole,
          nextTrust,
          nextLoyalty,
          JSON.stringify(nextNeeds),
          JSON.stringify(mems.slice(-6)),
          nextAge,
          nextStage,
          nextPortrait,
          nextHealth,
          nextIllness,
          nextIllnessDays,
          lastAgedDay,
          nowUtcMs,
          r.id,
        );
    }

    // M17.1: Release any detainees whose sentence has expired
    releaseExpiredDetainees(db, worldId, survivalDay, nowUtcMs);

    // M16 Family: Deliver due F2 babies, form PARTNER pairs, and evaluate pregnancy
    runFamilyLifecycleTick(db, worldId, survivalDay, nowUtcMs, anyStasis);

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
      if (!cap.unlimited && cap.capacity !== null && cap.livingCount >= cap.capacity) {
        throw new Error(
          `Trạm 09 đã đủ sức chứa cư dân (${cap.livingCount}/${cap.capacity}). Hãy xây hoặc nâng cấp Khu Trú Ẩn Dân Cư (hoặc Máy Lọc Nước / Vườn Thủy Canh) để mở thêm chỗ ở.`,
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
        .prepare("SELECT id, personality FROM residents WHERE world_id=? AND status NOT IN ('DEAD','MURDERED','EXILED','LEFT','MISSING')")
        .all(worldId) as Array<{ id: string; personality: string }>;

      const wGender: 'male' | 'female' = arrival.gender === 'female' ? 'female' : 'male';
      const wAge = Number(arrival.age);
      const wStage = computeLifeStage(wAge);
      const wPortrait = pickAgeGenderPortrait(wGender, wAge, wStage, arrival.portrait_key, newResidentId);
      db.db
        .prepare(
          `INSERT INTO residents(
            id, world_id, name, gender, age, life_stage, origin, personality, job_role, status,
            trust, loyalty, goals_json, needs_json, skills_json, memories_json, secrets_json,
            portrait_key, joined_at_utc_ms, updated_at_utc_ms
          ) VALUES(?,?,?,?,?,?,?,?,?,'ACTIVE',68,65,?,?,?,?,?,?,?,?)`,
        )
        .run(
          newResidentId,
          worldId,
          arrival.name,
          wGender,
          wAge,
          wStage,
          arrival.origin,
          arrival.personality,
          arrival.suggested_role,
          arrival.goals_json,
          JSON.stringify({ rest: 75, safety: 80, supply: 80 }),
          arrival.skills_json,
          JSON.stringify([`Được Trạm trưởng tiếp nhận vào Trạm 09`]),
          arrival.secrets_json,
          wPortrait,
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
      recordPerceptionDecision(db, worldId, 'WANDERER_ACCEPT', { subjectName: arrival.name }, nowUtcMs);
      adjustUnrest(db, worldId, -3, `Tiếp nhận ${arrival.name} vào Trạm 09.`, nowUtcMs);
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
      recordPerceptionDecision(db, worldId, 'WANDERER_AID_DECLINE', { subjectName: arrival.name }, nowUtcMs);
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
      recordPerceptionDecision(db, worldId, 'WANDERER_REJECT', { subjectName: arrival.name }, nowUtcMs);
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

export function broadcastSurvivorCall(db: GameDatabase, worldId: string, nowUtcMs: number) {
  return db.transaction(() => {
    const existingPending = db.db
      .prepare("SELECT id, name FROM wanderer_arrivals WHERE world_id=? AND status='PENDING' AND expires_at_utc_ms>? LIMIT 1")
      .get(worldId, nowUtcMs) as any;
    if (existingPending) {
      throw new Error(`Hiện đã có người xin trú đang chờ duyệt tại cửa hầm (${existingPending.name}).`);
    }
    const res = db.db.prepare('SELECT power, power_stasis FROM base_resources WHERE world_id=?').get(worldId) as any;
    if (!res) throw new Error(`Unknown world ${worldId}`);
    if (res.power_stasis) throw new Error('Power stasis locks power-consuming station actions');
    const beforePower = Number(res.power);
    if (beforePower < BROADCAST_CALL_POWER_COST) throw new Error('Insufficient power');
    const afterPower = beforePower - BROADCAST_CALL_POWER_COST;
    db.db.prepare('UPDATE base_resources SET power=? WHERE world_id=?').run(afterPower, worldId);

    const arrival = spawnWandererArrival(db, worldId, nowUtcMs, { force: true });
    if (!arrival) throw new Error('Không bắt được tín hiệu người sống sót ở vùng lân cận.');

    recordSupplyLedger(db, {
      worldId,
      simTimestamp: nowUtcMs,
      sourceType: 'STATION',
      sourceId: `broadcast-${arrival.id}`,
      sourceTitle: `Phát sóng Radio gọi người sống sót · ${arrival.name}`,
      spent: [makeResourceDelta('power', -BROADCAST_CALL_POWER_COST, beforePower, afterPower)],
      gained: [],
    });

    new EventLedger(db).append({
      worldId,
      eventType: 'RADIO_BROADCAST_SURVIVOR_CALL',
      actorType: 'COMMANDER',
      occurredAtUtcMs: nowUtcMs,
      seed: arrival.id,
      summaryShort: `Phát sóng Radio gọi dân: ${arrival.name} đã tìm tới cửa hầm`,
      facts: { arrivalId: arrival.id, name: arrival.name, powerSpent: BROADCAST_CALL_POWER_COST },
      outcome: { remainingPower: afterPower },
      consequences: {},
      leadershipTags: ['HUMANE'],
    });

    return { arrival, powerSpent: BROADCAST_CALL_POWER_COST, remainingPower: afterPower };
  });
}

export function transitionResidentStatus(
  db: GameDatabase,
  worldId: string,
  residentId: string,
  nextStatus: DepartedResidentStatus,
  reason: string,
  nowUtcMs: number,
) {
  return db.transaction(() => {
    const resident = db.db
      .prepare('SELECT * FROM residents WHERE id=? AND world_id=?')
      .get(residentId, worldId) as any;
    if (!resident) throw new Error('Không tìm thấy cư dân này tại Trạm 09.');

    const prevMemories = jsonParse<string[]>(resident.memories_json, []);
    const statusLabel: Record<DepartedResidentStatus, string> = {
      DEAD: 'Tử vong',
      MURDERED: 'Bị sát hại',
      EXILED: 'Bị trục xuất',
      LEFT: 'Rời khỏi Trạm 09',
    };
    const nextMemories = [...prevMemories.slice(-5), `${statusLabel[nextStatus]}: ${reason}`];
    db.db
      .prepare("UPDATE residents SET status=?, job_role='RESTING', memories_json=?, updated_at_utc_ms=? WHERE id=? AND world_id=?")
      .run(nextStatus, JSON.stringify(nextMemories), nowUtcMs, residentId, worldId);

    const bonds = db.db
      .prepare(
        `SELECT resident_a_id, resident_b_id, affinity, relation_label FROM resident_relationships
         WHERE world_id=? AND (resident_a_id=? OR resident_b_id=?) AND (relation_label IN ('ALLY','MENTOR','PARTNER','PARENT','CHILD') OR affinity >= 15)`,
      )
      .all(worldId, residentId, residentId) as Array<{ resident_a_id: string; resident_b_id: string; affinity: number; relation_label: string }>;

    const affectedBonds: string[] = [];
    for (const bond of bonds) {
      const otherId = bond.resident_a_id === residentId ? bond.resident_b_id : bond.resident_a_id;
      const other = db.db
        .prepare("SELECT id, trust, loyalty FROM residents WHERE id=? AND world_id=? AND status IN ('ACTIVE','INJURED')")
        .get(otherId, worldId) as any;
      if (!other) continue;
      const isFamilyBond = ['PARTNER', 'PARENT', 'CHILD'].includes(bond.relation_label);
      db.db
        .prepare('UPDATE residents SET trust=MAX(0, trust-6), loyalty=MAX(0, loyalty-4), updated_at_utc_ms=? WHERE id=? AND world_id=?')
        .run(nowUtcMs, otherId, worldId);
      addCharacterMemory(db, worldId, 'RESIDENT', otherId, {
        text: isFamilyBond
          ? `Mất người thân ${resident.name} (${statusLabel[nextStatus].toLowerCase()}) — vết thương khó nguôi trong hầm.`
          : `Chịu ảnh hưởng tinh thần sau khi ${resident.name} ${statusLabel[nextStatus].toLowerCase()}.`,
        core: isFamilyBond && (nextStatus === 'DEAD' || nextStatus === 'MURDERED'),
        tag: isFamilyBond ? 'family_loss' : 'bond_loss',
        nowUtcMs,
      });
      affectedBonds.push(otherId);
    }

    if (nextStatus === 'DEAD' || nextStatus === 'MURDERED') {
      adjustUnrest(db, worldId, nextStatus === 'MURDERED' ? 14 : 10, `${resident.name} ${statusLabel[nextStatus].toLowerCase()}.`, nowUtcMs);
    }

    new EventLedger(db).append({
      worldId,
      eventType: 'RESIDENT_LIFECYCLE_CHANGED',
      actorType: nextStatus === 'EXILED' ? 'COMMANDER' : 'SYSTEM',
      occurredAtUtcMs: nowUtcMs,
      seed: worldSeedOf(db, worldId),
      summaryShort: `${resident.name} · ${statusLabel[nextStatus]} (${reason})`.slice(0, 140),
      facts: { residentId, name: resident.name, nextStatus, reason, affectedBonds },
      outcome: { status: nextStatus, affectedBondCount: affectedBonds.length },
      consequences: {},
    });

    return { residentId, name: resident.name, status: nextStatus, reason, affectedBonds };
  });
}

const F2_BABY_FEMALE = ['Bé An Nhiên', 'Bé Thảo Nguyên', 'Bé Minh Anh', 'Bé Bảo Hân', 'Bé Gia Linh'];
const F2_BABY_MALE = ['Bé Minh Khang', 'Bé Gia Bảo', 'Bé Quốc Anh', 'Bé Thiên Ân', 'Bé Hoàng Quân'];

export function deliverBabyF2(
  db: GameDatabase,
  worldId: string,
  mother: any,
  survivalDay: number,
  nowUtcMs: number,
) {
  const rng = new DeterministicRng(worldSeedOf(db, worldId));
  const seq = Number((db.db.prepare('SELECT COUNT(*) AS n FROM residents WHERE world_id=?').get(worldId) as any)?.n ?? 0) + 1;
  const gender: 'female' | 'male' = rng.int(0, 1, 'f2_gender', `${mother.id}:${survivalDay}`, seq) === 0 ? 'female' : 'male';
  const namePool = gender === 'female' ? F2_BABY_FEMALE : F2_BABY_MALE;
  const babyName = `${rng.pick(namePool, 'f2_name', `${mother.id}:${survivalDay}`, seq)} #${seq}`;
  const portraitKey = pickAgeGenderPortrait(gender, 18, 'ADULT', null, `res-f2-${seq}`);
  const babyId = `res-f2-${rng.uint32('f2_id', `${mother.id}:${nowUtcMs}`, seq).toString(16)}`;
  const fatherId = mother.pregnancy_partner_id ? String(mother.pregnancy_partner_id) : null;
  const parentIds = [mother.id, ...(fatherId ? [fatherId] : [])];
  const commanderName = String((db.db.prepare('SELECT commander_name FROM worlds WHERE id=?').get(worldId) as any)?.commander_name || 'Chỉ huy Trạm 09');

  db.db
    .prepare(
      `INSERT INTO residents(
        id, world_id, name, gender, age, life_stage, origin, personality, job_role, status,
        trust, loyalty, health, illness_state, illness_days, is_pregnant,
        child_matures_at_day, parent_ids_json, birth_traits_json, last_aged_day,
        goals_json, needs_json, skills_json, memories_json, secrets_json,
        portrait_key, joined_at_utc_ms, updated_at_utc_ms
      ) VALUES(?,?,?,?,0,'INFANT',?,?, 'RESTING','ACTIVE',78,80,100,'NONE',0,0,?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      babyId,
      worldId,
      babyName,
      gender,
      `Sinh ra ngay trong boong-ke Trạm 09 vào Ngày thứ ${survivalDay} dưới triều đại ${commanderName}.`,
      rng.pick(PROC_PERSONALITIES, 'f2_pers', babyId, 0),
      survivalDay + 5,
      JSON.stringify(parentIds),
      JSON.stringify(['bunker_born']),
      survivalDay,
      JSON.stringify(['Lớn lên cùng Trạm 09 và tiếp nối thế hệ cha anh']),
      JSON.stringify({ rest: 95, safety: 90, supply: 90 }),
      JSON.stringify({ FARM_WATER: 2, MAINTENANCE: 1 }),
      JSON.stringify([
        {
          id: `core-born-${babyId}`,
          text: `Chào đời tại Trạm 09 ngày sinh tồn thứ ${survivalDay} (Thế hệ F2 · Sinh trong Boong-ke).`,
          core: true,
          day: survivalDay,
          created_at_utc_ms: nowUtcMs,
          tag: 'bunker_born',
        },
      ]),
      '[]',
      portraitKey,
      nowUtcMs,
      nowUtcMs,
    );

  // Clear pregnancy on mother & link PARENT / CHILD family bonds
  db.db
    .prepare('UPDATE residents SET is_pregnant=0, pregnancy_due_day=NULL, pregnancy_partner_id=NULL, trust=MIN(100, trust+8), updated_at_utc_ms=? WHERE id=?')
    .run(nowUtcMs, mother.id);

  for (const pid of parentIds) {
    const [ra, rb] = pairOrder(pid, babyId);
    const label = ra === pid ? 'PARENT' : 'CHILD';
    db.db
      .prepare(
        `INSERT INTO resident_relationships(world_id, resident_a_id, resident_b_id, affinity, relation_label, updated_at_utc_ms)
         VALUES(?,?,?,?,?,?)
         ON CONFLICT(world_id, resident_a_id, resident_b_id) DO UPDATE SET affinity=85, relation_label=excluded.relation_label, updated_at_utc_ms=excluded.updated_at_utc_ms`,
      )
      .run(worldId, ra, rb, 85, label, nowUtcMs);
  }

  new EventLedger(db).append({
    worldId,
    eventType: 'RESIDENT_F2_BORN',
    actorType: 'SYSTEM',
    occurredAtUtcMs: nowUtcMs,
    seed: babyId,
    summaryShort: `Thế hệ F2 chào đời: ${babyName} (con của ${mother.name}) tại Trạm 09!`.slice(0, 140),
    facts: { babyId, babyName, motherId: mother.id, motherName: mother.name, fatherId, survivalDay },
    outcome: {
      lifeStage: 'INFANT',
      maturesAtDay: survivalDay + 5,
      telegraph_esp32: `TIN VUI TRẠM 09 · THẾ HỆ F2\n${babyName} vừa chào đời trong boong-ke\nSẽ trưởng thành vào Ngày thứ ${survivalDay + 5}`,
    },
    consequences: { unrestDelta: -5 },
  });
  adjustUnrest(db, worldId, -5, `Bé ${babyName} chào đời mang lại hy vọng cho Trạm 09.`, nowUtcMs);

  return db.db.prepare('SELECT * FROM residents WHERE id=?').get(babyId);
}

function runFamilyLifecycleTick(
  db: GameDatabase,
  worldId: string,
  _survivalDay: number,
  nowUtcMs: number,
  _anyStasis: boolean,
) {
  const bloodPairs = getBloodRelativePairs(db, worldId);

  // M17.2: Deep adult emotional bonds only (affinity >= 35 -> PARTNER, no pregnancy/childbirth)
  const rels = db.db
    .prepare("SELECT * FROM resident_relationships WHERE world_id=? AND affinity>=35 AND relation_label NOT IN ('PARTNER','PARENT','CHILD')")
    .all(worldId) as any[];
  const existingPartners = new Set<string>();
  const partnerRows = db.db
    .prepare("SELECT resident_a_id, resident_b_id FROM resident_relationships WHERE world_id=? AND relation_label='PARTNER'")
    .all(worldId) as Array<{ resident_a_id: string; resident_b_id: string }>;
  for (const pr of partnerRows) {
    existingPartners.add(pr.resident_a_id);
    existingPartners.add(pr.resident_b_id);
  }
  for (const rel of rels) {
    if (existingPartners.has(rel.resident_a_id) || existingPartners.has(rel.resident_b_id)) continue;
    const a = db.db.prepare('SELECT * FROM residents WHERE id=?').get(rel.resident_a_id) as any;
    const b = db.db.prepare('SELECT * FROM residents WHERE id=?').get(rel.resident_b_id) as any;
    if (!isEligibleCouple(a, b, bloodPairs)) continue;
    db.db
      .prepare("UPDATE resident_relationships SET relation_label='PARTNER', updated_at_utc_ms=? WHERE world_id=? AND resident_a_id=? AND resident_b_id=?")
      .run(nowUtcMs, worldId, rel.resident_a_id, rel.resident_b_id);
    existingPartners.add(rel.resident_a_id);
    existingPartners.add(rel.resident_b_id);
  }
}

export function treatResidentIllness(
  db: GameDatabase,
  worldId: string,
  residentId: string,
  itemId: 'herbal_medkit' | 'rad_detox',
  nowUtcMs: number,
) {
  return db.transaction(() => {
    const r = db.db.prepare('SELECT * FROM residents WHERE id=? AND world_id=?').get(residentId, worldId) as any;
    if (!r) throw new Error('Không tìm thấy cư dân này tại Trạm 09.');
    if (DEPARTED_SET.has(String(r.status))) throw new Error('Cư dân không còn sinh sống tại Trạm 09.');
    if (r.illness_state === 'NONE' && r.status !== 'INJURED') {
      throw new Error('Cư dân này hiện đang khỏe mạnh, không cần điều trị.');
    }
    const beforeQty = getInventoryQty(db, worldId, itemId);
    if (beforeQty < 1) throw new Error(`Insufficient item ${itemId}`);
    db.db.prepare('UPDATE inventory_items SET quantity=quantity-1 WHERE world_id=? AND item_id=?').run(worldId, itemId);

    const nextHealth = clamp(Number(r.health ?? 60) + 45, 0, 100);
    const nextTrust = clamp(Number(r.trust ?? 60) + 6, 0, 100);
    const mems = jsonParse<string[]>(r.memories_json, []);
    mems.push('Được Trạm trưởng cấp thuốc kịp thời qua cơn bệnh nặng.');

    db.db
      .prepare("UPDATE residents SET status='ACTIVE', health=?, illness_state='NONE', illness_days=0, trust=?, memories_json=?, updated_at_utc_ms=? WHERE id=?")
      .run(nextHealth, nextTrust, JSON.stringify(mems.slice(-6)), nowUtcMs, residentId);

    recordSupplyLedger(db, {
      worldId,
      simTimestamp: nowUtcMs,
      sourceType: 'STATION',
      sourceId: `treat-${residentId}`,
      sourceTitle: `Điều trị cư dân · ${r.name}`,
      spent: [makeItemDelta(itemId, -1, beforeQty, beforeQty - 1)],
    });

    new EventLedger(db).append({
      worldId,
      eventType: 'RESIDENT_TREATED',
      actorType: 'COMMANDER',
      occurredAtUtcMs: nowUtcMs,
      seed: residentId,
      summaryShort: `Điều trị khỏi bệnh cho ${r.name}`.slice(0, 140),
      facts: { residentId, name: r.name, itemId },
      outcome: { health: nextHealth, illnessState: 'NONE' },
      consequences: { trustDelta: 6 },
      leadershipTags: ['HUMANE'],
    });
    return { residentId, name: r.name, health: nextHealth, illness_state: 'NONE' };
  });
}

export function releaseExpiredDetainees(
  db: GameDatabase,
  worldId: string,
  survivalDay: number,
  nowUtcMs: number,
): number {
  const due = db.db
    .prepare(
      "SELECT id, name, detained_until_day FROM residents WHERE world_id=? AND status='DETAINED' AND detained_until_day IS NOT NULL AND detained_until_day <= ?",
    )
    .all(worldId, survivalDay) as Array<{ id: string; name: string; detained_until_day: number }>;
  if (due.length === 0) return 0;

  return db.transaction(() => {
    for (const r of due) {
      db.db
        .prepare("UPDATE residents SET status='ACTIVE', detained_until_day=NULL, updated_at_utc_ms=? WHERE id=? AND world_id=?")
        .run(nowUtcMs, r.id, worldId);
      addCharacterMemory(db, worldId, 'RESIDENT', r.id, {
        text: `Mãn hạn giam giữ vào Ngày thứ ${survivalDay} và trở lại sinh hoạt tại Trạm 09.`,
        core: false,
        tag: 'detention_ended',
        nowUtcMs,
      });
      new EventLedger(db).append({
        worldId,
        eventType: 'RESIDENT_DETENTION_ENDED',
        actorType: 'SYSTEM',
        occurredAtUtcMs: nowUtcMs,
        seed: r.id,
        summaryShort: `${r.name} đã mãn hạn giam giữ (Ngày thứ ${survivalDay}) và được phóng thích.`.slice(0, 140),
        facts: { residentId: r.id, name: r.name, survivalDay },
        outcome: {
          status: 'ACTIVE',
          telegraph_esp32: `TƯ PHÁP TRẠM 09 · MÃN HẠN\n${r.name} đã chấp hành xong án giam\nĐược trả về trạng thái Hoạt động`,
        },
        consequences: {},
      });
    }
    return due.length;
  });
}

export function pardonDetainedResident(
  db: GameDatabase,
  worldId: string,
  residentId: string,
  nowUtcMs: number,
) {
  return db.transaction(() => {
    const r = db.db.prepare('SELECT * FROM residents WHERE id=? AND world_id=?').get(residentId, worldId) as any;
    if (!r) throw new Error('Không tìm thấy cư dân này tại Trạm 09.');
    if (r.status !== 'DETAINED') throw new Error('Cư dân này hiện không ở trong diện giam giữ.');

    const { survivalDay } = getSurvivalDay(db, worldId, nowUtcMs);
    db.db
      .prepare("UPDATE residents SET status='ACTIVE', detained_until_day=NULL, trust=MIN(100, trust+8), loyalty=MIN(100, loyalty+5), updated_at_utc_ms=? WHERE id=? AND world_id=?")
      .run(nowUtcMs, residentId, worldId);

    addCharacterMemory(db, worldId, 'RESIDENT', residentId, {
      text: `Được Trạm trưởng ân xá phóng thích sớm vào Ngày thứ ${survivalDay}.`,
      core: false,
      tag: 'pardoned',
      nowUtcMs,
    });
    recordPerceptionDecision(db, worldId, 'RESIDENT_PARDONED', { subjectName: r.name }, nowUtcMs);
    new EventLedger(db).append({
      worldId,
      eventType: 'RESIDENT_PARDONED',
      actorType: 'COMMANDER',
      occurredAtUtcMs: nowUtcMs,
      seed: residentId,
      summaryShort: `Ân xá phóng thích sớm ${r.name} khỏi khoang biệt giam.`.slice(0, 140),
      facts: { residentId, name: r.name, survivalDay },
      outcome: { status: 'ACTIVE' },
      consequences: { trustDelta: 8 },
      leadershipTags: ['HUMANE'],
    });
    return { residentId, name: r.name, status: 'ACTIVE', survivalDay };
  });
}

export function adminPairAndPregnant(db: GameDatabase, worldId: string, nowUtcMs: number) {
  return db.transaction(() => {
    const { survivalDay } = getSurvivalDay(db, worldId, nowUtcMs);
    const activeAdults = db.db
      .prepare("SELECT * FROM residents WHERE world_id=? AND status='ACTIVE' AND illness_state='NONE' ORDER BY joined_at_utc_ms ASC")
      .all(worldId) as any[];
    const bloodPairs = getBloodRelativePairs(db, worldId);

    let female: any = null;
    let partner: any = null;
    for (const f of activeAdults) {
      if (f.gender !== 'female' || f.is_pregnant) continue;
      for (const m of activeAdults) {
        if (isEligibleCouple(f, m, bloodPairs)) {
          female = f;
          partner = m;
          break;
        }
      }
      if (female && partner) break;
    }

    if (!female || !partner) {
      throw new Error('Không có cặp đôi Nam/Nữ khỏe mạnh trong độ tuổi sinh sản (Nữ 18–50t, Nam 18–58t, chênh lệch ≤20t) để kết đôi.');
    }

    const [ra, rb] = pairOrder(female.id, partner.id);
    db.db
      .prepare(
        `INSERT INTO resident_relationships(world_id, resident_a_id, resident_b_id, affinity, relation_label, updated_at_utc_ms)
         VALUES(?,?,?,?,?,?)
         ON CONFLICT(world_id, resident_a_id, resident_b_id) DO UPDATE SET affinity=60, relation_label='PARTNER', updated_at_utc_ms=excluded.updated_at_utc_ms`,
      )
      .run(worldId, ra, rb, 60, 'PARTNER', nowUtcMs);
    db.db
      .prepare('UPDATE residents SET is_pregnant=1, pregnancy_partner_id=?, pregnancy_due_day=?, updated_at_utc_ms=? WHERE id=?')
      .run(partner.id, survivalDay + 3, nowUtcMs, female.id);
    return { mother: female.name, partner: partner.name, due_day: survivalDay + 3 };
  });
}

export function adminAdvanceBirthOrMature(db: GameDatabase, worldId: string, nowUtcMs: number) {
  return db.transaction(() => {
    const { survivalDay } = getSurvivalDay(db, worldId, nowUtcMs);
    const pregnant = db.db
      .prepare("SELECT * FROM residents WHERE world_id=? AND status IN ('ACTIVE','INJURED') AND is_pregnant=1 LIMIT 1")
      .get(worldId) as any;
    if (pregnant) {
      const baby = deliverBabyF2(db, worldId, pregnant, survivalDay, nowUtcMs) as any;
      return { action: 'BORN', resident_id: baby.id, name: baby.name, life_stage: 'INFANT' };
    }
    const child = db.db
      .prepare("SELECT * FROM residents WHERE world_id=? AND status IN ('ACTIVE','INJURED') AND life_stage IN ('INFANT','CHILD') LIMIT 1")
      .get(worldId) as any;
    if (child) {
      const mems = jsonParse<string[]>(child.memories_json, []);
      mems.push(`Trưởng thành tại Trạm 09 (Thế hệ F2 · Ngày thứ ${survivalDay})`);
      const adultPortrait = pickAgeGenderPortrait(
        child.gender === 'female' ? 'female' : 'male',
        18,
        'ADULT',
        null,
        child.id,
      );
      db.db
        .prepare("UPDATE residents SET age=18, life_stage='ADULT', portrait_key=?, job_role='FARM_WATER', memories_json=?, updated_at_utc_ms=? WHERE id=?")
        .run(adultPortrait, JSON.stringify(mems.slice(-6)), nowUtcMs, child.id);
      return { action: 'MATURED', resident_id: child.id, name: child.name, life_stage: 'ADULT' };
    }
    // No pregnant mother or child -> pair + deliver immediately for 1-click QA
    adminPairAndPregnant(db, worldId, nowUtcMs);
    const m = db.db.prepare("SELECT * FROM residents WHERE world_id=? AND is_pregnant=1 LIMIT 1").get(worldId) as any;
    const baby = deliverBabyF2(db, worldId, m, survivalDay, nowUtcMs) as any;
    return { action: 'BORN', resident_id: baby.id, name: baby.name, life_stage: 'INFANT' };
  });
}

export function adminTriggerIllnessOrAge(
  db: GameDatabase,
  worldId: string,
  mode: 'SICK' | 'CRITICAL' | 'AGE',
  nowUtcMs: number,
) {
  return db.transaction(() => {
    const target = db.db
      .prepare("SELECT * FROM residents WHERE world_id=? AND status IN ('ACTIVE','INJURED') AND life_stage IN ('ADULT','ELDER') ORDER BY age DESC LIMIT 1")
      .get(worldId) as any;
    if (!target) throw new Error('Không có cư dân trưởng thành nào để kiểm thử.');
    if (mode === 'AGE') {
      const nextAge = Math.min(82, Number(target.age) + 25);
      const nextStage = computeLifeStage(nextAge);
      const nextPortrait = pickAgeGenderPortrait(
        target.gender === 'female' ? 'female' : 'male',
        nextAge,
        nextStage,
        target.portrait_key,
        target.id,
      );
      db.db
        .prepare('UPDATE residents SET age=?, life_stage=?, portrait_key=?, updated_at_utc_ms=? WHERE id=?')
        .run(nextAge, nextStage, nextPortrait, nowUtcMs, target.id);
      return { resident_id: target.id, name: target.name, age: nextAge, life_stage: nextStage, portrait_key: nextPortrait };
    }
    const nextHealth = mode === 'CRITICAL' ? 30 : 55;
    db.db
      .prepare("UPDATE residents SET illness_state=?, illness_days=1, health=?, job_role=CASE WHEN ?='CRITICAL' THEN 'RESTING' ELSE job_role END, updated_at_utc_ms=? WHERE id=?")
      .run(mode, nextHealth, mode, nowUtcMs, target.id);
    return { resident_id: target.id, name: target.name, illness_state: mode, health: nextHealth };
  });
}

const DEPARTED_STATUS_VI: Record<string, string> = {
  DEAD: 'Đã mất',
  MURDERED: 'Bị sát hại',
  EXILED: 'Trục xuất',
  LEFT: 'Đã rời',
  MISSING: 'Mất tích',
};

export function getCommunityState(db: GameDatabase, worldId: string, simNow: number) {
  const { survivalDay } = getSurvivalDay(db, worldId, simNow);
  const allResidents = (
    db.db
      .prepare('SELECT * FROM residents WHERE world_id=? ORDER BY joined_at_utc_ms ASC, id ASC')
      .all(worldId) as any[]
  ).map((r) => {
    const age = Number(r.age ?? 30);
    const gender: 'male' | 'female' = r.gender === 'female' ? 'female' : 'male';
    const lifeStage: LifeStage = (r.life_stage as LifeStage) || computeLifeStage(age);
    const portraitKey = pickAgeGenderPortrait(gender, age, lifeStage, r.portrait_key, r.id);
    const detainedUntilDay = r.detained_until_day !== null && r.detained_until_day !== undefined ? Number(r.detained_until_day) : null;
    const detainedDaysRemaining =
      r.status === 'DETAINED' && detainedUntilDay !== null ? Math.max(0, detainedUntilDay - survivalDay) : null;
    const lastChatEffectDay =
      r.last_chat_effect_day !== null && r.last_chat_effect_day !== undefined ? Number(r.last_chat_effect_day) : null;
    return {
      ...r,
      age,
      gender,
      life_stage: lifeStage,
      portrait_key: portraitKey,
      detained_until_day: detainedUntilDay,
      detained_days_remaining: detainedDaysRemaining,
      last_chat_effect_day: lastChatEffectDay,
      chatted_today: lastChatEffectDay === survivalDay,
      health: Number(r.health ?? 100),
      illness_state: r.illness_state || 'NONE',
      is_pregnant: Boolean(r.is_pregnant),
      parent_ids: jsonParse<string[]>(r.parent_ids_json, []),
      birth_traits: jsonParse<string[]>(r.birth_traits_json, []),
      goals: jsonParse<string[]>(r.goals_json, []),
      needs: jsonParse<{ rest: number; safety: number; supply: number }>(r.needs_json, {
        rest: 80,
        safety: 75,
        supply: 80,
      }),
      skills: jsonParse<Record<string, number>>(r.skills_json, {}),
      memories: normalizeMemoryList(r.memories_json).map((m) => m.text),
      memory_entries: normalizeMemoryList(r.memories_json),
      has_secrets: jsonParse<string[]>(r.secrets_json, []).length > 0,
    };
  });
  const residents = allResidents.filter((r) => !DEPARTED_SET.has(String(r.status)));
  const departed_residents = allResidents.filter((r) => DEPARTED_SET.has(String(r.status)));
  const ill_residents = residents.filter((r) => r.illness_state === 'SICK' || r.illness_state === 'CRITICAL');

  // Build clean display name map covering BOTH living and departed residents so raw IDs (res-...) NEVER leak to UI
  const resident_name_map: Record<string, string> = {};
  for (const r of allResidents) {
    const depLabel = DEPARTED_STATUS_VI[String(r.status)];
    resident_name_map[r.id] = depLabel ? `${r.name} (${depLabel})` : String(r.name);
  }

  const relationships = (
    db.db
      .prepare('SELECT * FROM resident_relationships WHERE world_id=? ORDER BY ABS(affinity) DESC')
      .all(worldId) as any[]
  ).map((rel) => ({
    ...rel,
    resident_a_name: resident_name_map[rel.resident_a_id] || rel.resident_a_id,
    resident_b_name: resident_name_map[rel.resident_b_id] || rel.resident_b_id,
  }));

  const pendingWanderers = (
    db.db
      .prepare("SELECT * FROM wanderer_arrivals WHERE world_id=? AND status='PENDING' AND expires_at_utc_ms>? ORDER BY arrived_at_utc_ms DESC")
      .all(worldId, simNow) as any[]
  ).map((w) => ({
    ...w,
    portrait_key: pickAgeGenderPortrait(
      w.gender === 'female' ? 'female' : 'male',
      Number(w.age ?? 30),
      computeLifeStage(Number(w.age ?? 30)),
      w.portrait_key,
      w.id,
    ),
    skills: jsonParse<Record<string, number>>(w.skills_json, {}),
    goals: jsonParse<string[]>(w.goals_json, []),
    gift_items: jsonParse<Record<string, number>>(w.gift_items_json, {}),
    accept_cost: jsonParse<Record<string, number>>(w.accept_cost_json, {}),
    aid_cost: jsonParse<Record<string, number>>(w.aid_cost_json, {}),
  }));

  const cap = getResidentCapacity(db, worldId);
  const bonuses = getResidentRoleBonuses(db, worldId);
  const worldRow = db.db
    .prepare('SELECT unrest, world_seed, last_bunker_broadcast_day, last_bunker_broadcast_json FROM worlds WHERE id=?')
    .get(worldId) as any;
  const worldUnrest = Number(worldRow?.unrest ?? 0);
  const openCases = db.db
    .prepare("SELECT id, title, case_facts_json FROM crime_cases WHERE world_id=? AND status='OPEN'")
    .all(worldId) as any[];
  const caseWitnessMap = new Map<string, string>();
  for (const c of openCases) {
    const facts = jsonParse<any>(c.case_facts_json, null);
    for (const wk of facts?.witness_knowledge ?? []) {
      if (wk?.resident_id && !caseWitnessMap.has(wk.resident_id)) {
        caseWitnessMap.set(String(wk.resident_id), String(c.title || 'vụ án đang mở'));
      }
    }
  }

  // M17.2/M17.3: Select 2–3 residents per survival day with DIVERSE, role-specific meeting topics (no duplicate canned lines)
  const ROLE_UNREST_TOPICS: Record<string, { topic: string; prompt: string }> = {
    MAINTENANCE: {
      topic: 'Phản ánh quá tải ca trực lưới điện & thiếu linh kiện sửa hầm',
      prompt: 'Ca trực kỹ thuật và lưới điện dạo này căng thẳng ở điểm nào nhất?',
    },
    FARM_WATER: {
      topic: 'Lo ngại nguồn nước & luống thủy canh khó gánh nổi khẩu phần',
      prompt: 'Hệ thống lọc nước và vườn thủy canh đang gặp khó khăn gì cần tôi ưu tiên?',
    },
    LOGISTICS: {
      topic: 'Kiến nghị chia lại khẩu phần kho hậu cần cho minh bạch hơn',
      prompt: 'Bạn thấy cách phân bổ khẩu phần trong kho hiện tại có điểm nào chưa công bằng?',
    },
    MEDICAL: {
      topic: 'Báo động dự trữ thuốc men mỏng và tâm lý bất an trong khu sinh hoạt',
      prompt: 'Tình hình sức khỏe và dự trữ thuốc trong trạm xá hiện tại ra sao?',
    },
    GUARD: {
      topic: 'Báo cáo căng thẳng quanh cửa thép và áp lực giữ trật tự hành lang',
      prompt: 'Tình hình an ninh cửa hầm và tinh thần đội gác hôm nay thế nào?',
    },
    RESTING: {
      topic: 'Muốn xin ý kiến về phân công lại ca trực & chỗ ở trong hầm',
      prompt: 'Bạn muốn đề xuất điều gì về sinh hoạt và công việc trong Trạm?',
    },
  };
  const ROLE_ROUTINE_TOPICS: Record<string, { topic: string; prompt: string }> = {
    MAINTENANCE: {
      topic: 'Đề xuất tối ưu mạch pin & gia cố vách hầm',
      prompt: 'Bạn có đề xuất kỹ thuật nào để Trạm vận hành bền hơn không?',
    },
    FARM_WATER: {
      topic: 'Chia sẻ ý tưởng tăng sản lượng rau thủy canh & lọc nước',
      prompt: 'Vườn thủy canh và nguồn nước có thể cải thiện thêm điểm nào?',
    },
    LOGISTICS: {
      topic: 'Báo cáo kiểm kê kho & gợi ý món cần ưu tiên tìm ngoài vùng',
      prompt: 'Kho Trạm 09 đang cần đội Scavenger ưu tiên mang về món gì nhất?',
    },
    MEDICAL: {
      topic: 'Kiến nghị kiểm tra sức khỏe định kỳ & giải xạ cho đội thực địa',
      prompt: 'Trạm xá có cần chuẩn bị thêm sơ cứu hay thuốc giải xạ không?',
    },
    GUARD: {
      topic: 'Góp ý phương án trực gác khi áp lực bên ngoài tăng cao',
      prompt: 'Đội bảo vệ có đề xuất gì để giữ vững vòng ngoài Trạm 09?',
    },
    RESTING: {
      topic: 'Tâm sự về đời sống cộng đồng & gắn kết cư dân trong hầm',
      prompt: 'Mọi người trong khu sinh hoạt dạo này tâm trạng thế nào?',
    },
  };
  const usedTopics = new Set<string>();
  const candidates = residents
    .filter((r) => r.status !== 'DETAINED')
    .map((r) => {
      const roleKey = String(r.job_role || 'RESTING');
      let priority = 0;
      let topic = ROLE_ROUTINE_TOPICS[roleKey]?.topic || 'Đề xuất cải thiện ca trực & đời sống boong-ke';
      let promptHint = ROLE_ROUTINE_TOPICS[roleKey]?.prompt || 'Bạn đang muốn trao đổi điều gì về công việc và đời sống trong hầm?';
      if (r.illness_state === 'CRITICAL' || r.illness_state === 'SICK') {
        priority = 100;
        topic = r.illness_state === 'CRITICAL' ? 'Cần thuốc gấp & báo cáo tình trạng nguy kịch' : 'Lo lắng sức khỏe & thuốc men trong hầm';
        promptHint = 'Sức khỏe của bạn hiện tại sao rồi? Trạm cần hỗ trợ thêm thuốc men gì không?';
      } else if (caseWitnessMap.has(r.id)) {
        priority = 90;
        topic = `Có manh mối cần trình báo về ${caseWitnessMap.get(r.id)}`;
        promptHint = 'Bạn nghe thấy hay nhìn thấy điều gì đáng ngờ liên quan vụ án đang mở?';
      } else if (Number(r.trust) <= 48 || Number(r.loyalty) <= 48 || worldUnrest >= 40) {
        priority = 75;
        const spec = ROLE_UNREST_TOPICS[roleKey] || ROLE_UNREST_TOPICS.RESTING;
        topic = spec.topic;
        promptHint = spec.prompt;
      } else if (Number(r.needs?.rest ?? 80) < 62 || Number(r.needs?.safety ?? 75) < 62 || Number(r.needs?.supply ?? 80) < 62) {
        priority = 60;
        topic = 'Phản ánh khó khăn sinh hoạt & thiếu thốn trong khoang';
        promptHint = 'Trong khoang hầm dạo này đang thiếu thứ gì khiến mọi người vất vả nhất?';
      } else {
        const rng = new DeterministicRng(String(worldRow?.world_seed ?? 'seed'));
        priority = 10 + rng.int(0, 40, 'want_meeting', `${survivalDay}:${r.id}`, 0);
      }
      return { id: r.id, roleKey, priority, topic, promptHint };
    })
    .sort((a, b) => b.priority - a.priority);

  const meetingQuota = Math.min(3, Math.max(2, candidates.length >= 6 ? 3 : 2));
  const meetingById = new Map<string, { topic: string; promptHint: string }>();
  for (const c of candidates) {
    if (meetingById.size >= meetingQuota) break;
    let finalTopic = c.topic;
    if (usedTopics.has(finalTopic)) {
      const alt = ROLE_ROUTINE_TOPICS[c.roleKey]?.topic;
      if (alt && !usedTopics.has(alt)) finalTopic = alt;
    }
    usedTopics.add(finalTopic);
    meetingById.set(c.id, { topic: finalTopic, promptHint: c.promptHint });
  }

  const residentsWithMeeting = residents.map((r) => {
    const m = meetingById.get(r.id);
    return {
      ...r,
      wants_meeting: Boolean(m),
      meeting_topic: m?.topic ?? null,
      meeting_prompt: m?.promptHint ?? null,
    };
  });

  const lastBroadcastDay =
    worldRow?.last_bunker_broadcast_day !== null && worldRow?.last_bunker_broadcast_day !== undefined
      ? Number(worldRow.last_bunker_broadcast_day)
      : null;

  return {
    survival_day: survivalDay,
    residents: residentsWithMeeting,
    departed_residents,
    ill_residents,
    relationships,
    resident_name_map,
    capacity: cap.capacity,
    unlimited_capacity: cap.unlimited,
    base_capacity: cap.baseCapacity,
    max_capacity: cap.maxCapacity,
    living_quarters_level: cap.livingQuartersLevel,
    living_count: cap.livingCount,
    active_count: cap.activeCount,
    assigned_guard_count: bonuses.assignedGuardCount,
    role_bonuses: bonuses,
    wanderer_arrivals: pendingWanderers,
    roles_catalog: residentsCfg.roles,
    bunker_broadcast: {
      can_broadcast_today: lastBroadcastDay !== survivalDay,
      last_broadcast_day: lastBroadcastDay,
      last_result: jsonParse<any>(worldRow?.last_bunker_broadcast_json, null),
    },
  };
}
