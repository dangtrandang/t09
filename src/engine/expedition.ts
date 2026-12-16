import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { GameDatabase } from '../db/connection.js';
import { EventLedger } from './ledger.js';
import { DeterministicRng } from './rng.js';
import { getActionLocks } from './heartbeat.js';
import { recordPerceptionDecision } from './perception.js';
import { addThreatPressure, reduceThreatPressure } from './crisis.js';
import { discoverBlindVault } from './world.js';
import { adjustUnrest } from './unrest.js';
import { getPerkEffectSum, getWorldTier, getWorldTierEffects, parsePerks } from './station.js';
import {
  getBestiaryCatalog,
  getBestiaryRankDef,
  getBestiaryRankLabel,
  getBestiarySpeciesById,
  pickEncounterSpecies,
  recordBestiaryDefeat,
  recordBestiaryEncounter,
  rollEnemyMutationRank as rollBestiaryRank,
  type BestiaryRank,
} from './bestiary.js';
import {
  getInventoryQty,
  getResourceSnapshot,
  makeGearDelta,
  makeItemDelta,
  makeResourceDelta,
  recordSupplyLedger,
  type SupplyEntryDelta,
} from './supplyLedger.js';

const cfg = YAML.parse(fs.readFileSync(path.resolve(process.cwd(), 'config/zones.yaml'), 'utf8')) as any;
const combat = YAML.parse(fs.readFileSync(path.resolve(process.cwd(), 'config/combat_p2.yaml'), 'utf8')) as any;
const threatsCfg = YAML.parse(fs.readFileSync(path.resolve(process.cwd(), 'config/threats_p2.yaml'), 'utf8')).systems as any;
const items = YAML.parse(fs.readFileSync(path.resolve(process.cwd(), 'config/items.yaml'), 'utf8')).items as any;
const gearCfg = YAML.parse(fs.readFileSync(path.resolve(process.cwd(), 'config/gear.yaml'), 'utf8')) as any;
const bgFile = YAML.parse(fs.readFileSync(path.resolve(process.cwd(), 'config/backgrounds.yaml'), 'utf8')) as any;
const backgrounds = bgFile.backgrounds as any;
const weatherCodes = YAML.parse(fs.readFileSync(path.resolve(process.cwd(), 'config/weather_p2.yaml'), 'utf8')).weather_codes as any;
const leadershipMapping = YAML.parse(fs.readFileSync(path.resolve(process.cwd(), 'config/leadership_tags.yaml'), 'utf8')).leadership_tags.mapping as Record<string, string[]>;
const HOUR = 3_600_000;
const ELECTRIC_ITEMS = new Set(['electronic_parts', 'battery_cell', 'energy_core']);
const BAD_WEATHERS = new Set(['TOXIC_FOG', 'ACID_RAIN', 'STATIC_STORM', 'SOLAR_FLARE', 'ANOMALY_SPIKE', 'RAIDER_ALERT']);

const GEAR_NAMES: Record<string, Record<string, string[]>> = {
  weapon: {
    common: ['Dao thép gỉ', 'Gậy sắt hàn', 'Xà beng cũ'],
    uncommon: ['Dao chiến thuật', 'Rìu cứu hỏa', 'Súng bắn đinh chế'],
    rare: ['Lưỡi dao hợp kim', 'Súng ngắn dã chiến', 'Rìu phá cửa'],
    epic: ['Súng trường xung điện', 'Đoản đao hợp kim nặng'],
  },
  helmet: {
    common: ['Mũ bảo hộ công trình', 'Khăn bịt bụi lọc thô'],
    uncommon: ['Mũ sắt tuần tra cũ', 'Mặt nạ chống bụi kín'],
    rare: ['Mũ giáp chiến thuật kính lọc', 'Mặt nạ phòng độc quân sự'],
    epic: ['Mũ trùm chống xạ lõi titan', 'Mũ tác chiến tích hợp quét nhiệt'],
  },
  armor: {
    common: ['Áo khoác vải bạt', 'Áo giáp lót da'],
    uncommon: ['Áo chống mảnh cũ', 'Giáp bảo hộ công trường'],
    rare: ['Giáp composite dã chiến', 'Áo khoác chống xạ gia cường'],
    epic: ['Bộ giáp tác chiến Trạm 09', 'Giáp phản xạ lõi titan'],
  },
  boots: {
    common: ['Ủng cao su xưởng cảng', 'Giày vải đế dày'],
    uncommon: ['Giày bốt tuần tra chống đinh', 'Ủng chống axit gia cố'],
    rare: ['Giày tác chiến giảm chấn', 'Ủng lội bùn phóng xạ'],
    epic: ['Giày khung trợ lực cổ', 'Ủng tác chiến hợp kim nhẹ'],
  },
  accessory: {
    common: ['Đèn pin đeo đầu', 'La bàn cũ'],
    uncommon: ['Ống ngắm thực địa', 'Máy đo bức xạ cầm tay'],
    rare: ['Bộ lọc khí nén gọn', 'Máy quét tín hiệu ngắn'],
    epic: ['Lõi cộng hưởng cổ', 'Mắt kính hồng ngoại quân sự'],
  },
};

export type EnemyMutationRank = BestiaryRank;
const bestiaryCatalog = getBestiaryCatalog();
export const ENEMY_MUTATION_RANKS: Record<EnemyMutationRank, { label: string; raiderLabel: string; powerMult: number; crystalChance: number; crystalCmChance: number; bonusSecondCrystalChance: number; minWorldTier: number }> = {
  COMMON: { label: bestiaryCatalog.ranks.COMMON.label, raiderLabel: bestiaryCatalog.ranks.COMMON.raider_label, powerMult: bestiaryCatalog.ranks.COMMON.power_mult, crystalChance: bestiaryCatalog.ranks.COMMON.crystal_fight_pct / 100, crystalCmChance: bestiaryCatalog.ranks.COMMON.crystal_cm_pct / 100, bonusSecondCrystalChance: bestiaryCatalog.ranks.COMMON.bonus_crystal_chance, minWorldTier: bestiaryCatalog.ranks.COMMON.min_world_tier },
  ELITE: { label: bestiaryCatalog.ranks.ELITE.label, raiderLabel: bestiaryCatalog.ranks.ELITE.raider_label, powerMult: bestiaryCatalog.ranks.ELITE.power_mult, crystalChance: bestiaryCatalog.ranks.ELITE.crystal_fight_pct / 100, crystalCmChance: bestiaryCatalog.ranks.ELITE.crystal_cm_pct / 100, bonusSecondCrystalChance: bestiaryCatalog.ranks.ELITE.bonus_crystal_chance, minWorldTier: bestiaryCatalog.ranks.ELITE.min_world_tier },
  ALPHA: { label: bestiaryCatalog.ranks.ALPHA.label, raiderLabel: bestiaryCatalog.ranks.ALPHA.raider_label, powerMult: bestiaryCatalog.ranks.ALPHA.power_mult, crystalChance: bestiaryCatalog.ranks.ALPHA.crystal_fight_pct / 100, crystalCmChance: bestiaryCatalog.ranks.ALPHA.crystal_cm_pct / 100, bonusSecondCrystalChance: bestiaryCatalog.ranks.ALPHA.bonus_crystal_chance, minWorldTier: bestiaryCatalog.ranks.ALPHA.min_world_tier },
  APEX: { label: bestiaryCatalog.ranks.APEX.label, raiderLabel: bestiaryCatalog.ranks.APEX.raider_label, powerMult: bestiaryCatalog.ranks.APEX.power_mult, crystalChance: bestiaryCatalog.ranks.APEX.crystal_fight_pct / 100, crystalCmChance: bestiaryCatalog.ranks.APEX.crystal_cm_pct / 100, bonusSecondCrystalChance: bestiaryCatalog.ranks.APEX.bonus_crystal_chance, minWorldTier: bestiaryCatalog.ranks.APEX.min_world_tier },
};
export const ZONE_POLLUTION_RANK_WEIGHTS: Record<number, { common: number; elite: number; alpha: number }> = {
  1: { common: 69, elite: 24, alpha: 7 },
  2: { common: 62, elite: 27, alpha: 11 },
  3: { common: 55, elite: 30, alpha: 15 },
  4: { common: 48, elite: 33, alpha: 19 },
};
const ZONE_HAZARD_MULT: Record<number, number> = { 1: 1.0, 2: 1.1, 3: 1.2, 4: 1.3 };
const LEG_LABELS: Record<string, string> = {
  OUTBOUND: 'Trên đường đi',
  EXPLORE: 'Tại điểm thám hiểm',
  RETURN: 'Trên đường về',
};

export function rollEnemyMutationRank(zoneTier: number, rng: DeterministicRng, expId: string, worldTier = 1): EnemyMutationRank {
  return rollBestiaryRank(zoneTier, worldTier, rng, expId);
}
function getEnemyRankLabel(rank: EnemyMutationRank, threatId: string): string {
  return getBestiaryRankLabel(rank, threatId);
}

function parsed<T>(s: string | null | undefined, fallback: T): T {
  try { return s ? JSON.parse(s) : fallback; } catch { return fallback; }
}
function worldSeed(db: GameDatabase, id: string): string {
  const row = db.db.prepare('SELECT world_seed FROM worlds WHERE id=?').get(id) as any;
  if (!row) throw new Error(`Unknown world ${id}`);
  return row.world_seed;
}
function inventory(db: GameDatabase, worldId: string, itemId: string): number {
  return Number((db.db.prepare('SELECT quantity FROM inventory_items WHERE world_id=? AND item_id=?').get(worldId, itemId) as any)?.quantity ?? 0);
}
function addItem(db: GameDatabase, worldId: string, itemId: string, qty: number): void {
  if (qty <= 0) return;
  db.db.prepare('INSERT INTO inventory_items(world_id,item_id,quantity) VALUES(?,?,?) ON CONFLICT(world_id,item_id) DO UPDATE SET quantity=quantity+excluded.quantity').run(worldId, itemId, qty);
}
function itemLabel(id: string): string { return items[id]?.name || id; }
function getWeatherModifiers(weatherCode?: string) {
  return weatherCodes[weatherCode || 'CLEAR_SIGNAL']?.modifiers ?? weatherCodes.CLEAR_SIGNAL.modifiers;
}

export interface RadiationStatusInfo {
  tier: 'SAFE' | 'MILD' | 'SEVERE' | 'CRITICAL';
  label: string;
  powerPenaltyPct: number;
  hpCapPenaltyPct: number;
  staminaRecoveryPenaltyPct: number;
  blocksExpedition: boolean;
  summary: string;
}

export function getRadiationStatus(radiation: number): RadiationStatusInfo {
  const rad = Math.max(0, Math.min(100, Math.round(Number(radiation ?? 0))));
  if (rad >= 90) {
    return {
      tier: 'CRITICAL',
      label: 'Nguy kịch phóng xạ',
      powerPenaltyPct: 45,
      hpCapPenaltyPct: 30,
      staminaRecoveryPenaltyPct: 75,
      blocksExpedition: true,
      summary: 'Khóa xuất phát thám hiểm — cần giải xạ xuống dưới 90.',
    };
  }
  if (rad >= 60) {
    return {
      tier: 'SEVERE',
      label: 'Nhiễm xạ nặng',
      powerPenaltyPct: 30,
      hpCapPenaltyPct: 20,
      staminaRecoveryPenaltyPct: 50,
      blocksExpedition: false,
      summary: '-30% Chiến lực · -20% trần Máu thực địa · giảm 50% hồi thể lực.',
    };
  }
  if (rad >= 30) {
    return {
      tier: 'MILD',
      label: 'Nhiễm xạ nhẹ',
      powerPenaltyPct: 15,
      hpCapPenaltyPct: 0,
      staminaRecoveryPenaltyPct: 30,
      blocksExpedition: false,
      summary: '-15% Chiến lực thực chiến · giảm 30% hồi thể lực.',
    };
  }
  return {
    tier: 'SAFE',
    label: 'An toàn',
    powerPenaltyPct: 0,
    hpCapPenaltyPct: 0,
    staminaRecoveryPenaltyPct: 0,
    blocksExpedition: false,
    summary: 'Không phạt chiến đấu (ngưỡng phạt bắt đầu từ ≥30).',
  };
}

export function calcScavengerProfile(db: GameDatabase, worldId: string, scav: any, zone?: any, threatId?: string) {
  const gear = db.db.prepare('SELECT * FROM gear_items WHERE world_id=? AND is_equipped_by=? AND durability>0').all(worldId, scav.id) as any[];
  const bgMod = backgrounds[scav.background_id]?.modifiers ?? {};
  const perks = parsePerks(scav.passive_perks_json);

  const affixSum = (key: string) => {
    const cap = Number(gearCfg.affixes?.[key]?.cap ?? 999);
    const total = gear.reduce((n, g) => {
      const val = Number(parsed<Record<string, number>>(g.affixes_json, {})[key] ?? 0);
      const durRatio = Number(g.durability ?? 0) / Math.max(1, Number(g.max_durability ?? 1));
      return n + (durRatio < 0.25 ? val * 0.75 : val);
    }, 0);
    return cap < 0 ? Math.max(cap, Math.round(total)) : Math.min(cap, Math.round(total));
  };
  const wornGearCount = gear.filter((g) => Number(g.durability ?? 0) / Math.max(1, Number(g.max_durability ?? 1)) < 0.25).length;

  const gearPower = affixSum('combat_power');
  const gearEvasion = affixSum('evasion');
  const gearRadResist = affixSum('rad_resist');
  const gearLoot = affixSum('loot_bonus');
  const gearSpeed = affixSum('speed_boost');
  const gearDurSave = affixSum('durability_save');
  const gearRareFind = affixSum('rare_find');

  const baseCombatPower = Number(scav.base_combat_power ?? 20);
  const perkCombatPower = getPerkEffectSum(perks, 'flat_combat_power');
  const rawPower = baseCombatPower + gearPower + perkCombatPower;
  let powerPct = Number(bgMod.combat_power_pct ?? 0);
  if (threatId === 'mutant_beast') powerPct += getPerkEffectSum(perks, 'beast_power_pct');
  if (threatId === 'mutant_flora') powerPct += getPerkEffectSum(perks, 'flora_power_pct');
  const radStatus = getRadiationStatus(Number(scav.radiation ?? 0));
  const injState = String(scav.injury_state || (Number(scav.hp) <= 15 ? 'CRITICAL_INJURY' : Number(scav.hp) <= 30 ? 'INJURED' : 'NONE'));
  const injuryPowerPenaltyPct = injState === 'CRITICAL_INJURY' ? 30 : injState === 'INJURED' ? 15 : 0;
  const moraleVal = Number(scav.morale ?? 75);
  const moralePowerPct = moraleVal >= 80 ? 5 : moraleVal <= 15 ? -20 : moraleVal <= 30 ? -12 : 0;
  const moraleTimePct = moraleVal <= 15 ? 15 : moraleVal <= 30 ? 10 : 0;
  const combatPower = Math.max(
    8,
    Math.round(rawPower * (1 + (powerPct + moralePowerPct) / 100) * (1 - radStatus.powerPenaltyPct / 100) * (1 - injuryPowerPenaltyPct / 100))
  );

  const evasion = Math.min(60, gearEvasion + Number(bgMod.ambush_evasion_pct ?? 0));
  const radResist = Math.max(-20, Math.min(85, gearRadResist + Number(bgMod.bio_rad_resist_pct ?? 0) + getPerkEffectSum(perks, 'bio_rad_resist_pct')));
  const climbingPct = zone?.needs_climbing ? Number(bgMod.climbing_time_pct ?? 0) : 0;
  const speedPct = Math.max(-50, Math.min(40, Number(scav.speed_pct ?? 0) + gearSpeed + Number(bgMod.expedition_time_pct ?? 0) + climbingPct + getPerkEffectSum(perks, 'expedition_time_pct') + moraleTimePct));
  const lootBonusPct = Math.max(0, Number(scav.loot_bonus_pct ?? 0) + gearLoot + getPerkEffectSum(perks, 'loot_bonus_pct'));
  const electricLootBonusPct = Number(bgMod.electric_loot_bonus_pct ?? 0);
  const extraLootSlots = Number(bgMod.extra_loot_slots ?? 0);
  const substationRiskPct = zone?.id === 'power_substation' ? Number(bgMod.substation_risk_reduction_pct ?? 0) : 0;
  const riskReductionPct = substationRiskPct + getPerkEffectSum(perks, 'risk_reduction_pct');
  const wearReductionPct = Math.min(75, Number(bgMod.durability_wear_reduction_pct ?? 0) + getPerkEffectSum(perks, 'durability_wear_reduction_pct') + gearDurSave);
  const staminaCostReduction = getPerkEffectSum(perks, 'stamina_cost_reduction');
  const crystalDropBonusPct = getPerkEffectSum(perks, 'crystal_drop_bonus_pct');
  const combatDmgReductionPct = getPerkEffectSum(perks, 'combat_damage_reduction_pct');
  const retreatLootKeepPct = Math.min(70, getPerkEffectSum(perks, 'retreat_loot_keep_pct'));
  const safeTripHpRegen = Number(bgMod.safe_trip_hp_regen ?? 0) + getPerkEffectSum(perks, 'safe_trip_hp_regen');
  const badWeatherMoraleBonus = Number(bgMod.bad_weather_morale_bonus ?? 0);

  return {
    gear,
    perks,
    combatPower,
    baseCombatPower,
    perkCombatPower,
    gearCombatPower: gearPower,
    evasion,
    radResist,
    speedPct,
    lootBonusPct,
    rareFindPct: gearRareFind,
    wornGearCount,
    injuryPowerPenaltyPct,
    moralePowerPct,
    electricLootBonusPct,
    extraLootSlots,
    riskReductionPct,
    wearReductionPct,
    staminaCostReduction,
    crystalDropBonusPct,
    combatDmgReductionPct,
    retreatLootKeepPct,
    safeTripHpRegen,
    badWeatherMoraleBonus,
    gearScore: gearPower + gearEvasion + gearRadResist,
    radiationStatus: radStatus,
  };
}

function rollWeightedThreat(zone: any, rng: DeterministicRng, key: string, threatBias?: Record<string, number>): string {
  const entries = Object.entries(zone.threat_exposure ?? {})
    .map(([id, w]) => [id, Math.max(0, Number(w) + Number(threatBias?.[id] ?? 0))] as [string, number])
    .filter(([, w]) => w > 0);
  if (!entries.length) return 'mutant_beast';
  const total = entries.reduce((sum, [, w]) => sum + Number(w), 0);
  let roll = rng.next('encounter-threat', key, 0) * total;
  for (const [id, w] of entries) {
    roll -= Number(w);
    if (roll < 0) return id;
  }
  return entries[entries.length - 1][0];
}

export function rollInstancedGear(
  rng: DeterministicRng,
  seedKey: string,
  zoneTier: number,
  forcedRarity?: 'common' | 'uncommon' | 'rare' | 'epic'
) {
  const slot = rng.pick(['weapon', 'helmet', 'armor', 'boots', 'accessory'], 'gear-slot', seedKey, 0);
  const rarityRoll = rng.next('gear-rarity', seedKey, 1);
  let rarity: 'common' | 'uncommon' | 'rare' | 'epic' = forcedRarity ?? 'common';
  if (!forcedRarity) {
    if (zoneTier >= 4) rarity = rarityRoll < 0.35 ? 'epic' : rarityRoll < 0.8 ? 'rare' : 'uncommon';
    else if (zoneTier === 3) rarity = rarityRoll < 0.15 ? 'epic' : rarityRoll < 0.55 ? 'rare' : 'uncommon';
    else if (zoneTier === 2) rarity = rarityRoll < 0.35 ? 'rare' : rarityRoll < 0.8 ? 'uncommon' : 'common';
    else rarity = rarityRoll < 0.35 ? 'uncommon' : 'common';
  }

  const rDef = gearCfg.rarities[rarity];
  const slotAffixPools: Record<string, { required: string[]; optional: string[] }> = {
    weapon: { required: ['combat_power'], optional: ['durability_save', 'evasion', 'speed_boost'] },
    helmet: { required: ['rad_resist'], optional: ['evasion', 'rare_find', 'durability_save'] },
    armor: { required: ['rad_resist'], optional: ['evasion', 'durability_save', 'combat_power'] },
    boots: { required: [rng.pick(['evasion', 'speed_boost'], 'gear-boots-core-affix', seedKey, 5)], optional: ['evasion', 'speed_boost', 'durability_save', 'rad_resist'] },
    accessory: { required: [rng.pick(['loot_bonus', 'rare_find'], 'gear-accessory-core-affix', seedKey, 5)], optional: ['loot_bonus', 'rare_find', 'speed_boost', 'rad_resist', 'evasion'] },
  };
  const pool = slotAffixPools[slot];
  const affixCount = rng.int(rDef.affix_min, rDef.affix_max, 'gear-affix-count', seedKey, 2);
  const picked = pool.required.slice(0, affixCount);
  while (picked.length < affixCount) {
    const candidates = pool.optional.filter(k => !picked.includes(k));
    if (!candidates.length) break;
    picked.push(rng.pick(candidates, 'gear-affix', seedKey, 10 + picked.length));
  }
  const affixes: Record<string, number> = {};
  for (let i = 0; i < picked.length; i += 1) {
    const key = picked[i];
    const def = gearCfg.affixes[key];
    affixes[key] = rng.int(def.min, def.max, 'gear-affix-val', seedKey, 20 + i);
  }
  const names = GEAR_NAMES[slot]?.[rarity] ?? ['Trang bị thực địa'];
  const name = rng.pick(names, 'gear-name', seedKey, 3);
  const id = `gear-${rng.uint32('gear-id', seedKey, 4).toString(16)}`;
  return { id, slot, name, rarity, durability: rDef.max_durability, max_durability: rDef.max_durability, affixes };
}

export function getNegotiateCost(db: GameDatabase, worldId: string, bagLootQty = 0) {
  const crowTrust = Number((db.db.prepare("SELECT trust_score FROM external_npcs WHERE world_id=? AND npc_id='red_crow'").get(worldId) as any)?.trust_score ?? 0);
  const freePass = crowTrust >= 25;
  const tributeRatio = freePass ? 0 : crowTrust <= -25 ? 0.55 : 0.40;
  const available = freePass || bagLootQty >= 1;
  return { items: {}, power: 0, crowTrust, freePass, tributeRatio, available };
}

function evaluateSpeciesWeakness(
  speciesId: string | null | undefined,
  profile: ReturnType<typeof calcScavengerProfile>,
  scav: any,
  crowTrust: number,
  enemyRating: number
): { active: boolean; powerBonusPct: number; dmgReductionPct: number; radReductionPct: number; label: string | null } {
  const hasSlot = (slot: string) => profile.gear.some((g: any) => String(g.slot || '').toLowerCase() === slot);
  const stage = Number(scav?.awakening_stage ?? 0);
  const fightPower = Math.round(profile.combatPower * Number(combat.tactics.FIGHT?.force_mult ?? 1.15));
  switch (speciesId) {
    case 'scrap_looters':
      if (fightPower >= enemyRating || stage >= 1) {
        return { active: true, powerBonusPct: 15, dmgReductionPct: 25, radReductionPct: 0, label: 'Tinh thần yếu: áp đảo/Thức Tỉnh làm toán cướp nhanh tan rã (+15% Lực, -25% ST)' };
      }
      return { active: false, powerBonusPct: 0, dmgReductionPct: 0, radReductionPct: 0, label: null };
    case 'port_mercs':
      if (crowTrust >= 25) {
        return { active: true, powerBonusPct: 10, dmgReductionPct: 20, radReductionPct: 0, label: 'Uy tín Quạ Đỏ Thân thiện làm lính đánh thuê nương tay (+10% Lực, -20% ST)' };
      }
      return { active: false, powerBonusPct: 0, dmgReductionPct: 0, radReductionPct: 0, label: null };
    case 'rad_hound':
      if (hasSlot('accessory') || profile.evasion >= 10) {
        return { active: true, powerBonusPct: 12, dmgReductionPct: 15, radReductionPct: 0, label: 'Phụ kiện / Né tránh đánh lạc hướng bầy chó (+12% Lực, -15% ST)' };
      }
      return { active: false, powerBonusPct: 0, dmgReductionPct: 0, radReductionPct: 0, label: null };
    case 'iron_scorpion':
      if (hasSlot('weapon') && profile.combatPower >= 25) {
        return { active: true, powerBonusPct: 15, dmgReductionPct: 10, radReductionPct: 0, label: 'Vũ khí đánh trúng khớp bụng mềm (+15% Lực, -10% ST)' };
      }
      return { active: false, powerBonusPct: 0, dmgReductionPct: 0, radReductionPct: 0, label: null };
    case 'urban_stalker':
      if (hasSlot('accessory')) {
        return { active: true, powerBonusPct: 18, dmgReductionPct: 20, radReductionPct: 0, label: 'Phụ kiện quét lộ vị trí ngụy trang (+18% Lực, -20% ST)' };
      }
      return { active: false, powerBonusPct: 0, dmgReductionPct: 0, radReductionPct: 0, label: null };
    case 'core_behemoth':
      if (stage >= 2) {
        return { active: true, powerBonusPct: 20, dmgReductionPct: 15, radReductionPct: 0, label: 'Thức Tỉnh bậc cao xuyên phá giáp tinh thể (+20% Lực, -15% ST)' };
      }
      return { active: false, powerBonusPct: 0, dmgReductionPct: 0, radReductionPct: 0, label: null };
    case 'blood_vine':
      if (hasSlot('weapon') || scav?.background_id === 'field_medic') {
        return { active: true, powerBonusPct: 15, dmgReductionPct: 15, radReductionPct: 0, label: 'Vũ khí sắc / Y tế cắt đứt mạng gai (+15% Lực, -15% ST)' };
      }
      return { active: false, powerBonusPct: 0, dmgReductionPct: 0, radReductionPct: 0, label: null };
    case 'spore_shroom':
      if (profile.radResist >= 12 || hasSlot('helmet')) {
        return { active: true, powerBonusPct: 12, dmgReductionPct: 15, radReductionPct: 40, label: 'Mũ lọc / Kháng xạ vô hiệu màn bào tử (+12% Lực, -40% Xạ)' };
      }
      return { active: false, powerBonusPct: 0, dmgReductionPct: 0, radReductionPct: 0, label: null };
    case 'marsh_maw':
      if (profile.radResist >= 15 && (hasSlot('armor') || hasSlot('boots'))) {
        return { active: true, powerBonusPct: 15, dmgReductionPct: 20, radReductionPct: 0, label: 'Giáp & Kháng xạ chống dịch axit ăn mòn (+15% Lực, -20% ST)' };
      }
      return { active: false, powerBonusPct: 0, dmgReductionPct: 0, radReductionPct: 0, label: null };
    case 'resonance_tree':
      if (profile.radResist >= 20 && stage >= 2) {
        return { active: true, powerBonusPct: 18, dmgReductionPct: 20, radReductionPct: 35, label: 'Thức Tỉnh + Kháng xạ cao phá vỡ rễ lõi (+18% Lực, -35% Xạ)' };
      }
      return { active: false, powerBonusPct: 0, dmgReductionPct: 0, radReductionPct: 0, label: null };
    case 'dust_commandos':
    case 'iron_juggernaut':
      if (profile.gear.length >= 3 && stage >= 1) {
        return { active: true, powerBonusPct: 12, dmgReductionPct: 15, radReductionPct: 0, label: 'Đủ bộ trang bị & Thức Tỉnh xuyên giáp (+12% Lực, -15% ST)' };
      }
      return { active: false, powerBonusPct: 0, dmgReductionPct: 0, radReductionPct: 0, label: null };
    default:
      return { active: false, powerBonusPct: 0, dmgReductionPct: 0, radReductionPct: 0, label: null };
  }
}

function scaledEnemyRating(
  threatId: string,
  zoneTier: number,
  weatherCombatPct: number,
  enemyRank: EnemyMutationRank = 'COMMON',
  worldTier = 1,
  speciesBasePower?: number,
): number {
  const baseRating = Number(speciesBasePower ?? combat.threat_ratings[threatId] ?? 36);
  const rankMult = getBestiaryRankDef(enemyRank).power_mult ?? 1.0;
  const worldScalePct = getWorldTierEffects(worldTier).enemy_scale_pct;
  const worldMult = 1 + worldScalePct / 100;
  const hazardMult = ZONE_HAZARD_MULT[Math.max(1, Math.min(4, Math.round(zoneTier || 1)))] ?? 1.0;
  return Math.max(12, Math.round(baseRating * rankMult * worldMult * hazardMult * (1 + weatherCombatPct / 100)));
}

function estimateFightDamage(rating: number, profile: ReturnType<typeof calcScavengerProfile>, zoneTier = 1): number {
  const fightMult = Number(combat.tactics.FIGHT?.force_mult ?? 1.15);
  const fightRisk = Number(combat.tactics.FIGHT?.risk_mult ?? 1.10);
  const effectivePower = profile.combatPower * fightMult;
  const deficit = Math.max(0, rating * fightRisk - effectivePower * 0.82);
  const baseFloor = 10 + (Math.max(1, zoneTier) - 1) * 5;
  const raw = Math.round(baseFloor + deficit * 0.72);
  const mitigated = raw * (1 - Math.min(45, profile.evasion * 0.4 + profile.riskReductionPct * 0.5) / 100);
  const finalDmg = mitigated * (1 - profile.combatDmgReductionPct / 100);
  return Math.max(8, Math.round(finalDmg));
}

function formatRewardDef(threatId: string, crystalBonusPct: number): string {
  const rew = combat.rewards_on_victory?.[threatId];
  if (!rew) return 'Giữ 120% chiến lợi phẩm khu vực';
  const parts = Object.entries(rew.items ?? {}).map(([id, [mn, mx]]: any) => `${mn === mx ? mn : `${mn}–${mx}`} ${itemLabel(id)}`);
  if (Number(rew.gear_drop_chance ?? 0) > 0) parts.push(`${Math.round(Number(rew.gear_drop_chance) * 100)}% Trang bị`);
  if (crystalBonusPct > 0 && (threatId === 'mutant_beast' || threatId === 'mutant_flora')) parts.push(`+${crystalBonusPct}% Tinh thạch`);
  return parts.join(', ');
}

export function getZoneCountermeasurePack(db: GameDatabase, worldId: string, zoneId: string) {
  const zone = cfg.zones[zoneId];
  const exposure = zone?.threat_exposure ?? {};
  const primaryThreat =
    Object.keys(exposure).sort((a, b) => Number(exposure[b] ?? 0) - Number(exposure[a] ?? 0))[0] || 'mutant_beast';
  const rawCost = combat.tactics.COUNTERMEASURE?.costs?.[primaryThreat] ?? { items: { scrap_metal: 2 }, power: 3 };
  const items: Record<string, number> = { ...(rawCost.items ?? {}) };
  const power = Number(rawCost.power ?? 0);
  const res = db.db.prepare('SELECT power FROM base_resources WHERE world_id=?').get(worldId) as any;
  const currentPower = Number(res?.power ?? 0);
  const missingReasons: string[] = [];
  for (const [id, qty] of Object.entries(items)) {
    const have = inventory(db, worldId, id);
    if (have < Number(qty)) missingReasons.push(`Thiếu ${itemLabel(id)} (${have}/${qty})`);
  }
  if (power > 0 && currentPower < power) {
    missingReasons.push(`Thiếu Điện (${currentPower}/${power})`);
  }
  const costParts = [
    ...Object.entries(items).map(([id, q]) => `-${q} ${itemLabel(id)}`),
    ...(power > 0 ? [`-${power} Điện`] : []),
  ];
  return {
    threatId: primaryThreat,
    items,
    power,
    affordable: missingReasons.length === 0,
    missingReasons,
    costLabel: costParts.join(', '),
  };
}

export function getEncounterPreview(db: GameDatabase, worldId: string, exp: any) {
  const scav = db.db.prepare('SELECT * FROM scavengers WHERE id=? AND world_id=?').get(exp.scavenger_id, worldId) as any;
  const zone = { id: exp.zone_id, ...cfg.zones[exp.zone_id] };
  const pending = parsed<any>(exp.pending_event_json, {});
  const exposure = pending.threatExposure ?? zone.threat_exposure ?? {};
  const threatId = pending.threatId || Object.keys(exposure).sort((a, b) => Number(exposure[b]) - Number(exposure[a]))[0] || 'mutant_beast';
  const threatName = threatsCfg[threatId]?.name || threatId;
  const startLog = parsed<any[]>(exp.log_json, []).find((x: any) => x.type === 'DISPATCH');
  const wMod = getWeatherModifiers(startLog?.weatherCode);
  const cm = wMod.combat_modifiers ?? {};
  const baseRating = Number(combat.threat_ratings[threatId] ?? 36);
  const weatherCombatPct =
    threatId === 'mutant_beast'
      ? Number(cm.beastPowerPct ?? 0)
      : threatId === 'roaming_raiders'
        ? Number(cm.raiderAggroPct ?? 0)
        : 0;
  const zoneTier = Number(zone.tier ?? 1);
  const worldTier = getWorldTier(db, worldId);
  const enemyRank: EnemyMutationRank =
    pending.enemyRank && pending.enemyRank in ENEMY_MUTATION_RANKS
      ? pending.enemyRank
      : rollEnemyMutationRank(zoneTier, new DeterministicRng(exp.seed || exp.id), exp.id, worldTier);
  const enemyRankLabel = getEnemyRankLabel(enemyRank, threatId);
  const species = pending.speciesId ? getBestiarySpeciesById(pending.speciesId) : undefined;
  const rating = scaledEnemyRating(threatId, zoneTier, weatherCombatPct, enemyRank, worldTier, species?.base_power);
  const profile = calcScavengerProfile(db, worldId, scav, zone, threatId);
  const enemyCrystalChancePct =
    threatId === 'mutant_beast' || threatId === 'mutant_flora'
      ? Math.min(100, Math.round((ENEMY_MUTATION_RANKS[enemyRank].crystalChance * 100) * (1 + profile.crystalDropBonusPct / 100)))
      : 0;
  const floraWeatherRad =
    threatId === 'mutant_flora' && Number(cm.floraRadPct ?? 0) > 0
      ? Math.max(0, Math.round(Number(cm.floraRadPct) * 0.25 * (1 - profile.radResist / 100)))
      : 0;
  const effectivePower = Math.round(profile.combatPower * Number(combat.tactics.FIGHT?.force_mult ?? 1.15));
  const powerRatioLabel = effectivePower >= rating + 8 ? 'Áp đảo' : effectivePower >= rating - 8 ? 'Ngang sức' : 'Bất lợi';
  const estFightHp = estimateFightDamage(rating, profile, zoneTier);

  const stagedLoot = parsed<Array<{ item_id: string; qty: number }>>(exp.staged_loot_json, []);
  const stagedGear = parsed<any[]>(exp.staged_gear_json, []);
  const stagedLootQty = stagedLoot.reduce((sum, it) => sum + Number(it?.qty ?? 0), 0);
  const bagTotalQty = stagedLootQty + stagedGear.length;
  const counterAvailable = stagedLootQty >= 1;
  const counterDisabledReason = counterAvailable ? null : 'Balo đang trống vật tư, không có đồ để bỏ lại làm mồi nhử';
  const counterSplit = counterAvailable ? dropLootFraction(stagedLoot, 0.35) : { kept: [], dropped: [] };
  const counterDropPreview = counterSplit.dropped.map((d) => `${itemLabel(d.item_id)} ×${d.qty}`).join(', ');
  const counterKeepQty = Math.max(0, stagedLootQty - counterSplit.dropped.reduce((s, d) => s + Number(d.qty || 0), 0));

  const negCost = getNegotiateCost(db, worldId, stagedLootQty);
  const negSplit = !negCost.freePass && stagedLootQty >= 1 ? dropLootFraction(stagedLoot, negCost.tributeRatio) : { kept: stagedLoot, dropped: [] };
  const negDropPreview = negSplit.dropped.map((d) => `${itemLabel(d.item_id)} ×${d.qty}`).join(', ');
  const weaknessEval = evaluateSpeciesWeakness(species?.id, profile, scav, negCost.crowTrust, rating);
  const effectivePowerWithWeakness = Math.round(effectivePower * (1 + weaknessEval.powerBonusPct / 100));
  const finalRatioLabel = effectivePowerWithWeakness >= rating + 8 ? 'Áp đảo' : effectivePowerWithWeakness >= rating - 8 ? 'Ngang sức' : 'Bất lợi';
  const fightDefeatRisk = effectivePowerWithWeakness < rating * 0.72;
  const negMissing: string[] = [];
  if (threatId !== 'roaming_raiders') negMissing.push('Chỉ áp dụng với Phiến Quân');
  else if (!negCost.available) negMissing.push('Balo đang trống, cần ít nhất 1 vật tư trong balo để nộp cống');

  const leg = String(pending.leg || 'EXPLORE');
  const legLabel = LEG_LABELS[leg] || LEG_LABELS.EXPLORE;
  const displayEnemyName = species?.name || threatName;
  const retreatKeepPct = profile.retreatLootKeepPct;

  return {
    threatId,
    threatName,
    leg,
    legLabel,
    worldTier,
    speciesId: species?.id ?? null,
    speciesName: species?.name ?? null,
    speciesTraits: species?.traits ?? [],
    speciesWeakness: species?.weakness ?? null,
    weaknessCounterActive: weaknessEval.active,
    weaknessCounterLabel: weaknessEval.label,
    newlyDiscovered: Boolean(pending.newlyDiscovered),
    enemyRank,
    enemyRankLabel,
    enemyCrystalChancePct,
    threatRating: rating,
    scavengerPower: effectivePowerWithWeakness,
    powerRatioLabel: finalRatioLabel,
    fightDefeatRisk,
    retreatLootKeepPct: retreatKeepPct,
    bagTotalQty,
    stagedLootQty,
    counterDropPreview,
    negDropPreview,
    actions: {
      FIGHT: {
        available: true,
        disabledReason: null,
        rewardSummary: fightDefeatRisk
          ? `Nguy cơ THUA (Lực ${effectivePowerWithWeakness} < ${Math.round(rating * 0.72)}): mất nặng HP, rơi 45% balo & đẩy lùi về Trạm`
          : `Giữ 100% balo + Thưởng độc quyền từ ${displayEnemyName} · Rủi ro HP & hao trang bị`,
        costRiskSummary: fightDefeatRisk ? `Thế bất lợi nặng — dễ bị đẩy lùi và mất 45% balo` : `Rủi ro HP & hao trang bị`,
      },
      COUNTERMEASURE: {
        available: counterAvailable,
        disabledReason: counterDisabledReason,
        rewardSummary: counterAvailable
          ? `Bỏ lại ${counterDropPreview} · Qua an toàn giữ ${counterKeepQty} món, -10 Đe dọa (không thưởng hạ gục)`
          : `Balo đang trống vật tư`,
        costRiskSummary: counterAvailable
          ? `Bỏ lại ${counterDropPreview} làm đối sách · Không tốn kho Trạm`
          : `Balo đang trống vật tư, không có đồ để bỏ lại làm mồi nhử`,
      },
      RETREAT: {
        available: true,
        disabledReason: null,
        rewardSummary:
          retreatKeepPct > 0
            ? `Quay đầu về Trạm ngay · Giữ ${retreatKeepPct}% balo (Bóng ma đô thị), -10 Thể lực, rủi ro trầy xước`
            : `Quay đầu về Trạm ngay · Bỏ lại 100% balo (-10 Thể lực, rủi ro trầy xước & hao nhẹ giáp)`,
        costRiskSummary: retreatKeepPct > 0
          ? `Mất ${100 - retreatKeepPct}% balo để rút về Trạm 09 (-10 Thể lực)`
          : `Mất 100% balo để rút về Trạm 09 (-10 Thể lực)`,
      },
      NEGOTIATE: {
        available: negMissing.length === 0,
        disabledReason: negMissing[0] ?? null,
        rewardSummary: negCost.freePass
          ? `Đi qua MIỄN PHÍ nhờ uy tín Quạ Đỏ Thân thiện · Giữ 100% balo, -8 Áp lực`
          : negCost.available
            ? `Nộp ${negDropPreview} từ balo đang mang để đi qua an toàn (không trừ kho Trạm), +3 Tin cậy Quạ Đỏ, -8 Áp lực`
            : `Cần ít nhất 1 món trong balo để nộp cống`,
        costRiskSummary: negCost.freePass ? `Miễn phí (Quạ Đỏ Thân thiện)` : negCost.available ? `Nộp từ balo: ${negDropPreview}` : `Balo trống`,
      },
    },
  };
}

export function previewExpedition(db: GameDatabase, worldId: string, scavengerId: string, zoneId: string, weatherCode = 'CLEAR_SIGNAL') {
  const zone = cfg.zones[zoneId];
  if (!zone) throw new Error(`Unknown zone ${zoneId}`);
  const scav = db.db.prepare('SELECT * FROM scavengers WHERE id=? AND world_id=?').get(scavengerId, worldId) as any;
  if (!scav) throw new Error(`Unknown scavenger ${scavengerId}`);
  const res = db.db.prepare('SELECT * FROM base_resources WHERE world_id=?').get(worldId) as any;
  const locks = getActionLocks({ water_stasis: !!res.water_stasis, food_stasis: !!res.food_stasis, power_stasis: !!res.power_stasis });
  const radio = db.db.prepare("SELECT level FROM buildings WHERE world_id=? AND building_id='radio_station'").get(worldId) as any;
  const weather = weatherCodes[weatherCode];
  if (!weather) throw new Error(`Unknown weather ${weatherCode}`);

  const profile = calcScavengerProfile(db, worldId, scav, { id: zoneId, ...zone });
  const threat = Object.entries(zone.threat_exposure).reduce((a, [key, v]) => a + Math.max(0, Number(v) + Number(weather.modifiers.threat_bias[key] ?? 0)), 0);
  const maxStamina = Math.max(1, Number(scav.max_stamina ?? 100));
  const baseStaminaCap = res.food_stasis ? Math.min(70, maxStamina) : maxStamina;
  const staminaCapDelta = Number(weather.modifiers.stamina_cap_delta ?? 0);
  const staminaCap = Math.max(40, Math.min(maxStamina, baseStaminaCap + staminaCapDelta));
  const staminaCost = Math.max(5, Number(zone.stamina_cost) - profile.staminaCostReduction);
  const weatherTimePct = Number(weather.modifiers.expedition_time_pct ?? 0);
  const combinedSpeedPct = Math.max(-50, Math.min(50, profile.speedPct + weatherTimePct));
  const durationMin = Math.max(5, Math.round(Number(zone.duration_min) * (1 + combinedSpeedPct / 100)));
  const weatherLootBonusPct = Number(weather.modifiers.loot_bonus_pct ?? 0);
  const radPerLegDelta = Number(weather.modifiers.rad_per_leg_delta ?? 0);
  const effectiveRadGain = Math.max(0, Math.round(Math.max(0, Number(zone.radiation_gain ?? 0) + radPerLegDelta) * (1 - profile.radResist / 100)));

  const radioLevel = Number(radio?.level ?? 0);
  const requiredRadioLevel = Number(zone.unlock_requires?.radio_station_level ?? 0);
  const itemGate = zone.unlock_requires?.require_item ?? zone.unlock_requires?.consume_or_have_item ?? null;
  let itemAvailable = 0;
  if (itemGate) {
    if (itemGate.item_id === 'story_tape') {
      const decodedCount = Number((db.db.prepare('SELECT COUNT(*) n FROM decoded_tapes WHERE world_id=?').get(worldId) as any)?.n ?? 0);
      itemAvailable = inventory(db, worldId, 'story_tape') + decodedCount;
    } else if (itemGate.item_id === 'filter_mask') {
      itemAvailable = inventory(db, worldId, 'filter_mask') + inventory(db, worldId, 'rad_suit');
    } else {
      itemAvailable = inventory(db, worldId, itemGate.item_id);
    }
  }
  const itemUnlocked = !itemGate || itemAvailable >= Number(itemGate.qty);
  const unlocked = radioLevel >= requiredRadioLevel && itemUnlocked;
  const blockReasons: string[] = [];
  if (radioLevel < requiredRadioLevel) blockReasons.push(`Cần nâng Trạm Radio lên cấp ${requiredRadioLevel} (hiện cấp ${radioLevel}).`);
  if (itemGate && itemAvailable < Number(itemGate.qty)) blockReasons.push(`Cần có ${itemGate.qty} ${itemGate.item_id} trong kho (hiện có ${itemAvailable}); vật phẩm không bị tiêu hao.`);
  if (Math.min(Number(scav.stamina), staminaCap) < staminaCost) blockReasons.push(`Thể lực chưa đủ: cần ${staminaCost}, hiện có ${scav.stamina}.`);
  if (scav.status !== 'IDLE') blockReasons.push('Nhân sự được chọn chưa sẵn sàng tại Trạm.');
  if (profile.radiationStatus.blocksExpedition) {
    blockReasons.push(`Nguy kịch phóng xạ (${Number(scav.radiation ?? 0)}/100) — cần giải xạ xuống dưới 90 trước khi xuất phát.`);
  }

  const threatEstimate = Math.max(
    0,
    Math.min(
      100,
      Math.round(
        threat +
          Math.max(0, 50 - Number(scav.hp)) * 0.35 -
          profile.gearScore * 0.25 -
          profile.evasion * 0.3 -
          profile.radResist * 0.15 -
          profile.riskReductionPct * 0.6
      )
    )
  );

  return {
    zoneId,
    tier: zone.tier,
    durationMin,
    baseDurationMin: zone.duration_min,
    weatherTimePct,
    weatherLootBonusPct,
    weatherModifiers: weather.modifiers,
    weatherCode,
    staminaCost,
    combatPower: profile.combatPower,
    lootBonusPct: profile.lootBonusPct,
    speedPct: profile.speedPct,
    threatEstimate,
    countermeasureAvailable: getZoneCountermeasurePack(db, worldId, zoneId).affordable,
    countermeasurePack: getZoneCountermeasurePack(db, worldId, zoneId),
    traitFit: parsed<string[]>(scav.traits_json, []).map((t: string) => ({
      trait: t,
      fit: ({ CAUTIOUS: zone.tier <= 2, PRAGMATIC: true, RECKLESS: zone.encounter_chance > 0.65, LOYAL: zone.threat_exposure.roaming_raiders > 0 } as any)[t],
    })),
    gearScore: profile.gearScore,
    backgroundId: scav.background_id,
    locks,
    blocked: !unlocked || blockReasons.length > 0,
    blockReasons,
    unlockRequirements: {
      radio_station_level: { required: requiredRadioLevel, current: radioLevel },
      item: itemGate ? { item_id: itemGate.item_id, qty: Number(itemGate.qty), available: Number(itemAvailable), consumed: false } : null,
      unlocked,
    },
    staminaCap,
    effectiveRadGain,
  };
}

export function dispatchExpedition(
  db: GameDatabase,
  worldId: string,
  scavengerId: string,
  zoneId: string,
  nowUtcMs: number,
  weatherCode = 'CLEAR_SIGNAL',
  options?: { bringCountermeasure?: boolean; useMapBoost?: boolean }
) {
  const risk = previewExpedition(db, worldId, scavengerId, zoneId, weatherCode);
  if (risk.blocked) throw new Error(`Dispatch blocked: ${risk.locks.join(',') || 'zone locked by prerequisites'}`);
  return db.transaction(() => {
    const scav = db.db.prepare('SELECT * FROM scavengers WHERE id=? AND world_id=?').get(scavengerId, worldId) as any;
    if (scav.status !== 'IDLE') throw new Error('Scavenger must be IDLE');
    const stamina = Math.min(Number(scav.stamina), risk.staminaCap);
    if (stamina < risk.staminaCost) throw new Error('Insufficient stamina');

    let mapBoostUsed = 0;
    if (options?.useMapBoost) {
      const beforeMap = getInventoryQty(db, worldId, 'map_fragment');
      if (beforeMap < 1) throw new Error('Insufficient item map_fragment');
      db.db.prepare('UPDATE inventory_items SET quantity=quantity-1 WHERE world_id=? AND item_id=? AND quantity>=1').run(worldId, 'map_fragment');
      mapBoostUsed = 1;
      recordSupplyLedger(db, {
        worldId,
        simTimestamp: nowUtcMs,
        sourceType: 'EXPEDITION',
        sourceId: `map-boost-${scavengerId}-${nowUtcMs}`,
        sourceTitle: `Trinh sát bản đồ · ${cfg.zones[zoneId].name} (${scav.name})`,
        spent: [makeItemDelta('map_fragment', -1, beforeMap, beforeMap - 1)],
      });
    }

    const id = `exp-${new DeterministicRng(worldSeed(db, worldId)).uint32('expedition', `${scavengerId}:${nowUtcMs}`, 0).toString(16)}`;
    const duration = risk.durationMin * 60_000;
    const seed = `${worldSeed(db, worldId)}:${id}`;
    db.db
      .prepare('INSERT INTO expeditions(id,world_id,scavenger_id,zone_id,phase,started_at_utc_ms,total_duration_ms,seed,log_json,remaining_trip_ms,eta_return_utc_ms,carried_countermeasure,carried_countermeasure_cost_json,map_boost_used) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(
        id,
        worldId,
        scavengerId,
        zoneId,
        'TRAVELING_OUT',
        nowUtcMs,
        duration,
        seed,
        JSON.stringify([{ at: nowUtcMs, type: 'DISPATCH', risk, weatherCode, mapBoostUsed, scavenger: { hp: Number(scav.hp), stamina: Number(scav.stamina), morale: Number(scav.morale), radiation: Number(scav.radiation) } }]),
        0,
        nowUtcMs + duration,
        0,
        '{}',
        mapBoostUsed
      );
    db.db
      .prepare("UPDATE scavengers SET status='ON_EXPEDITION',stamina=?,updated_at_utc_ms=?,last_recovery_at_utc_ms=?,recovery_hp_rem=0,recovery_stamina_rem=0,recovery_morale_rem=0,recovery_rad_rem=0 WHERE id=?")
      .run(Math.max(0, stamina - risk.staminaCost), nowUtcMs, nowUtcMs, scavengerId);
    const ledger = new EventLedger(db);
    ledger.append({
      worldId,
      eventType: 'EXPEDITION_DISPATCHED',
      actorType: 'COMMANDER',
      occurredAtUtcMs: nowUtcMs,
      seed,
      summaryShort: `Dispatched to ${zoneId}`,
      facts: { expeditionId: id, zoneId, risk },
      outcome: { phase: 'TRAVELING_OUT' },
      consequences: { staminaCost: risk.staminaCost },
    });
    return { expeditionId: id, phase: 'TRAVELING_OUT', risk };
  });
}

function weightedLoot(zone: any, rng: DeterministicRng, seed: string, rollIndex = 0): { item_id: string; qty: number } {
  const loot = zone.loot_table;
  const total = loot.reduce((n: number, x: any) => n + x.weight, 0);
  let roll = rng.next('loot', seed, rollIndex) * total;
  for (const entry of loot) {
    roll -= entry.weight;
    if (roll < 0) return { item_id: entry.item_id, qty: rng.int(entry.min, entry.max, 'loot-qty', seed, rollIndex) };
  }
  const fallback = loot[loot.length - 1];
  return { item_id: fallback.item_id, qty: rng.int(fallback.min, fallback.max, 'loot-qty', seed, rollIndex) };
}

function mergeLootEntries(entries: Array<{ item_id: string; qty: number; source?: string }>): Array<{ item_id: string; qty: number; source?: string }> {
  const map = new Map<string, { item_id: string; qty: number; source?: string }>();
  for (const e of entries) {
    if (!e.item_id || e.qty <= 0) continue;
    const prev = map.get(e.item_id);
    if (prev) prev.qty += e.qty;
    else map.set(e.item_id, { item_id: e.item_id, qty: e.qty, ...(e.source ? { source: e.source } : {}) });
  }
  return [...map.values()];
}

const ITEM_DROP_VALUE: Record<string, number> = {
  scrap_metal: 1,
  cloth: 1,
  clean_water: 2,
  canned_food: 2,
  herbal_medkit: 3,
  mutant_tissue: 3,
  mutant_herb: 3,
  rad_away: 4,
  stim_coffee: 4,
  repair_kit: 4,
  electronic_parts: 5,
  battery_cell: 5,
  alloy_plate: 6,
  map_fragment: 8,
  mutant_crystal: 9,
  story_tape: 10,
  energy_core: 12,
};

function dropLootFraction(
  entries: Array<{ item_id: string; qty: number; source?: string }>,
  dropRatio = 0.35
): { kept: Array<{ item_id: string; qty: number; source?: string }>; dropped: Array<{ item_id: string; qty: number }> } {
  const normalized = mergeLootEntries(entries).sort(
    (a, b) => (ITEM_DROP_VALUE[a.item_id] ?? 3) - (ITEM_DROP_VALUE[b.item_id] ?? 3)
  );
  const totalQty = normalized.reduce((sum, x) => sum + Number(x.qty || 0), 0);
  if (totalQty < 1 || dropRatio <= 0) {
    return { kept: normalized, dropped: [] };
  }
  let toDrop = Math.max(1, Math.round(totalQty * dropRatio));
  const kept: Array<{ item_id: string; qty: number; source?: string }> = [];
  const dropped: Array<{ item_id: string; qty: number }> = [];
  for (const item of normalized) {
    const qty = Number(item.qty || 0);
    if (toDrop <= 0 || qty <= 0) {
      if (qty > 0) kept.push({ ...item });
      continue;
    }
    const take = Math.min(qty, toDrop);
    toDrop -= take;
    if (take > 0) dropped.push({ item_id: item.item_id, qty: take });
    const rem = qty - take;
    if (rem > 0) kept.push({ ...item, qty: rem });
  }
  return { kept, dropped };
}

function rollZoneFieldLoot(
  db: GameDatabase,
  worldId: string,
  e: any,
  zone: any,
  rng: DeterministicRng,
  log: any[],
  worldTier: number
): Array<{ item_id: string; qty: number; source?: string }> {
  const scav = db.db.prepare('SELECT * FROM scavengers WHERE id=?').get(e.scavenger_id) as any;
  const profile = scav ? calcScavengerProfile(db, worldId, scav, { id: e.zone_id, ...zone }) : null;
  const worldLootBonusPct = getWorldTierEffects(worldTier).loot_quality_bonus_pct;
  const baseRolls = Math.max(1, 2 + (profile?.extraLootSlots ?? 0));
  const dispatchEntry = log.find((x: any) => x.type === 'DISPATCH');
  const weatherLootPct = Number(getWeatherModifiers(dispatchEntry?.weatherCode).loot_bonus_pct ?? 0);
  const zoneLoot: Array<{ item_id: string; qty: number; source?: string }> = [];
  for (let r = 0; r < baseRolls; r += 1) {
    const item = weightedLoot(zone, rng, e.id, r);
    const mapLootBonusPct = Number(e.map_boost_used ?? 0) > 0 ? 10 : 0;
    let bonusMult = Math.max(0.5, 1 + (profile?.lootBonusPct ?? 0) / 100 + weatherLootPct / 100 + worldLootBonusPct / 100 + mapLootBonusPct / 100);
    if (ELECTRIC_ITEMS.has(item.item_id) && (profile?.electricLootBonusPct ?? 0) > 0) {
      bonusMult += (profile?.electricLootBonusPct ?? 0) / 100;
    }
    const scaled = Math.max(1, Math.floor(item.qty * bonusMult));
    zoneLoot.push({ item_id: item.item_id, qty: scaled, source: 'zone_loot' });
  }
  return mergeLootEntries(zoneLoot);
}

function applyLegRadiation(
  db: GameDatabase,
  worldId: string,
  scavId: string,
  zone: any,
  weatherCode: string | undefined,
  fraction: number,
  log: any[],
  legKey: string
) {
  if (log.some((x: any) => x.type === 'LEG_RAD' && x.leg === legKey)) return;
  const scav = db.db.prepare('SELECT * FROM scavengers WHERE id=?').get(scavId) as any;
  if (!scav || Number(scav.hp) <= 0) return;
  const profile = calcScavengerProfile(db, worldId, scav, zone);
  const wMod = getWeatherModifiers(weatherCode);
  const rawTotal = Math.max(0, Number(zone?.radiation_gain ?? 0) + Number(wMod.rad_per_leg_delta ?? 0));
  const effectiveTotal = Math.max(0, Math.round(rawTotal * (1 - profile.radResist / 100)));
  const gain = Math.round(effectiveTotal * fraction);
  if (gain > 0) {
    const nextRad = Math.min(100, Number(scav.radiation ?? 0) + gain);
    db.db.prepare('UPDATE scavengers SET radiation=? WHERE id=?').run(nextRad, scavId);
  }
  log.push({ type: 'LEG_RAD', leg: legKey, fraction, gain });
}

export function recordFieldDeathConsequences(
  db: GameDatabase,
  worldId: string,
  scav: any,
  nowUtcMs: number
) {
  adjustUnrest(db, worldId, 10, `${scav.name} đã hy sinh ngoài thực địa.`, nowUtcMs);
  recordPerceptionDecision(db, worldId, 'SCAVENGER_DEATH', { subjectName: scav.name }, nowUtcMs);
  db.db
    .prepare("UPDATE scavengers SET morale=MAX(10,morale-10),updated_at_utc_ms=? WHERE world_id=? AND id<>? AND status NOT IN ('DEAD','DISCHARGED') AND hp>0")
    .run(nowUtcMs, worldId, scav.id);
}

export function advanceExpedition(db: GameDatabase, expeditionId: string, nowUtcMs: number): any {
  const e = db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(expeditionId) as any;
  if (!e) throw new Error(`Unknown expedition ${expeditionId}`);
  if (e.phase === 'WAITING_ORDER' || e.phase === 'ARRIVED_WAIT_CLAIM' || e.phase === 'FAILED_DEAD' || e.phase === 'COMPLETED') return e;

  const started = Number(e.started_at_utc_ms);
  const duration = Number(e.total_duration_ms);
  const outboundAt = started + duration * 0.25;
  const exploreAt = started + duration * 0.55;
  const returnAt = started + duration * 0.82;
  let eta = Number(e.eta_return_utc_ms) || started + duration;
  let phase = String(e.phase);
  const log = parsed<any[]>(e.log_json, []);
  const legEvents = parsed<any[]>(e.leg_events_json, []);
  let stagedLoot = parsed<Array<{ item_id: string; qty: number; source?: string }>>(e.staged_loot_json, []);
  const zone = cfg.zones[e.zone_id];
  const rng = new DeterministicRng(e.seed);
  const worldTier = getWorldTier(db, e.world_id);
  const hasLeg = (leg: string) => legEvents.some((ev: any) => ev.leg === leg);
  const pauseCount = () => legEvents.filter((ev: any) => ev.paused).length;
  const ensureFieldLootBagRolled = (atMs: number) => {
    if (log.some((x: any) => x.type === 'FIELD_LOOT_ROLLED')) return;
    const rolled = rollZoneFieldLoot(db, e.world_id, e, zone, rng, log, worldTier);
    stagedLoot = mergeLootEntries([...stagedLoot, ...rolled]);
    log.push({ at: atMs, type: 'FIELD_LOOT_ROLLED', items: rolled });
  };
  let mutated = false;

  const triggerEncounterPause = (
    leg: 'OUTBOUND' | 'EXPLORE' | 'RETURN',
    resumePhase: 'EXPLORING' | 'RETURNING',
    eventAt: number,
    seedSuffix: string,
  ) => {
    if (leg === 'OUTBOUND') {
      if (stagedLoot.length === 0) {
        const roadItem = rng.pick(['scrap_metal', 'cloth'], 'outbound-enc-seed', e.id, 0);
        stagedLoot = mergeLootEntries([{ item_id: roadItem, qty: 1, source: 'outbound_find' }]);
      }
    } else {
      ensureFieldLootBagRolled(eventAt);
    }
    const dispatchEntry = log.find((x: any) => x.type === 'DISPATCH');
    const wMod = getWeatherModifiers(dispatchEntry?.weatherCode);
    const threatId = rollWeightedThreat(zone, rng, seedSuffix, wMod.threat_bias);
    const species = pickEncounterSpecies(threatId, e.zone_id, worldTier, rng, seedSuffix);
    const enemyRank = rollEnemyMutationRank(Number(zone.tier ?? 1), rng, seedSuffix, worldTier);
    const disc = recordBestiaryEncounter(db, e.world_id, species.id, threatId, enemyRank, e.zone_id, eventAt);
    const deadline = eventAt + 12 * HOUR;
    const remaining = Math.max(0, eta - eventAt);
    const legTitle =
      leg === 'OUTBOUND'
        ? `Phục kích trên đường đi · ${species.name}`
        : leg === 'RETURN'
          ? `Truy kích trên đường về · ${species.name}`
          : `Đụng độ tại điểm thám hiểm · ${species.name}`;
    const legEv = {
      leg,
      kind: leg === 'RETURN' ? 'PURSUIT' : 'ENCOUNTER',
      paused: true,
      at: eventAt,
      title: legTitle,
      detail: `${getEnemyRankLabel(enemyRank, threatId)}${disc.newlyDiscovered ? ' · Mới ghi nhận vào Sổ Tay!' : ''}`,
      speciesId: species.id,
      speciesName: species.name,
      rank: enemyRank,
    };
    legEvents.push(legEv);
    log.push({
      at: eventAt,
      type: 'ENCOUNTER_TRIGGERED',
      leg,
      threatId,
      speciesId: species.id,
      speciesName: species.name,
      enemyRank,
      newlyDiscovered: disc.newlyDiscovered,
    });
    db.db
      .prepare(
        "UPDATE expeditions SET phase='WAITING_ORDER',waiting_type='FIELD',paused_at_utc_ms=?,waiting_deadline_utc_ms=?,remaining_trip_ms=?,eta_return_utc_ms=?,pending_event_json=?,staged_loot_json=?,leg_events_json=?,log_json=? WHERE id=?",
      )
      .run(
        eventAt,
        deadline,
        remaining,
        0,
        JSON.stringify({
          kind: 'ENCOUNTER',
          leg,
          resumePhase,
          zoneId: e.zone_id,
          threatId,
          speciesId: species.id,
          speciesName: species.name,
          newlyDiscovered: disc.newlyDiscovered,
          enemyRank,
          threatExposure: zone.threat_exposure,
        }),
        JSON.stringify(stagedLoot),
        JSON.stringify(legEvents),
        JSON.stringify(log),
        e.id,
      );
    new EventLedger(db).append({
      worldId: e.world_id,
      eventType: 'EXPEDITION_ENCOUNTER',
      actorType: 'SYSTEM',
      occurredAtUtcMs: eventAt,
      seed: e.seed,
      summaryShort: `${legTitle} (${e.zone_id})`,
      facts: { expeditionId: e.id, zoneId: e.zone_id, leg, threatId, speciesId: species.id, enemyRank, deadlineUtcMs: deadline },
      outcome: { waitingType: 'FIELD', newlyDiscovered: disc.newlyDiscovered },
      consequences: {},
    });
    return db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(e.id);
  };

  // LEG 1: OUTBOUND (25% progress) — 35% chance of an event, 65% quiet travel
  if (phase === 'TRAVELING_OUT' && nowUtcMs >= outboundAt && !hasLeg('OUTBOUND')) {
    const dispatchEntry = log.find((x: any) => x.type === 'DISPATCH');
    applyLegRadiation(db, e.world_id, e.scavenger_id, zone, dispatchEntry?.weatherCode, 0.3, log, 'OUTBOUND');
    const leg1Roll = rng.int(1, 100, 'leg1-event', e.id, 0);
    if (leg1Roll <= 12) {
      const roadPool = ['scrap_metal', 'clean_water', 'canned_food', 'cloth'];
      const foundId = rng.pick(roadPool, 'leg1-item', e.id, 1);
      const qty = rng.int(1, 2, 'leg1-qty', e.id, 2);
      stagedLoot = mergeLootEntries([...stagedLoot, { item_id: foundId, qty, source: 'outbound_find' }]);
      const ev = {
        leg: 'OUTBOUND',
        kind: 'DISCOVERY',
        paused: false,
        at: outboundAt,
        title: `Phát hiện hòm tiếp tế ven đường`,
        detail: `Thu nhặt ${itemLabel(foundId)} ×${qty} trên tuyến tiến vào ${zone.name}.`,
        items: [{ item_id: foundId, qty }],
      };
      legEvents.push(ev);
      log.push({ type: 'LEG_EVENT', ...ev });
      phase = 'EXPLORING';
      log.push({ at: outboundAt, type: 'PHASE', phase });
      mutated = true;
    } else if (leg1Roll <= 20 && pauseCount() < 2) {
      return triggerEncounterPause('OUTBOUND', 'EXPLORING', outboundAt, `${e.id}:outbound`);
    } else if (leg1Roll <= 28) {
      const cutMs = Math.round(duration * 0.1);
      eta = Math.max(outboundAt + 60_000, eta - cutMs);
      const ev = {
        leg: 'OUTBOUND',
        kind: 'SHORTCUT',
        paused: false,
        at: outboundAt,
        title: `Tìm thấy lối tắt xuyên hẻm`,
        detail: `Rút ngắn khoảng ${Math.max(1, Math.round(cutMs / 60_000))} phút hành trình tới ${zone.name}.`,
      };
      legEvents.push(ev);
      log.push({ type: 'LEG_EVENT', ...ev });
      phase = 'EXPLORING';
      log.push({ at: outboundAt, type: 'PHASE', phase });
      mutated = true;
    } else if (leg1Roll <= 35) {
      const scav = db.db.prepare('SELECT hp, radiation FROM scavengers WHERE id=?').get(e.scavenger_id) as any;
      if (scav) {
        const nextRad = Math.min(100, Number(scav.radiation ?? 0) + 2);
        const nextHp = Math.max(15, Number(scav.hp ?? 50) - 3);
        db.db.prepare('UPDATE scavengers SET hp=?, radiation=? WHERE id=?').run(nextHp, nextRad, e.scavenger_id);
      }
      const ev = {
        leg: 'OUTBOUND',
        kind: 'HAZARD',
        paused: false,
        at: outboundAt,
        title: `Vượt qua vùng bụi xạ ven đường`,
        detail: `Đường tiến vào ${zone.name} bị sụp một đoạn (-3 HP, +2 Xạ).`,
      };
      legEvents.push(ev);
      log.push({ type: 'LEG_EVENT', ...ev });
      phase = 'EXPLORING';
      log.push({ at: outboundAt, type: 'PHASE', phase });
      mutated = true;
    } else {
      const ev = {
        leg: 'OUTBOUND',
        kind: 'QUIET',
        paused: false,
        at: outboundAt,
        title: `Di chuyển thuận lợi`,
        detail: `Đội đã tiếp cận rìa ngoài ${zone.name} an toàn.`,
      };
      legEvents.push(ev);
      phase = 'EXPLORING';
      log.push({ at: outboundAt, type: 'PHASE', phase });
      mutated = true;
    }
  } else if (phase === 'TRAVELING_OUT' && nowUtcMs >= outboundAt) {
    phase = 'EXPLORING';
    log.push({ at: outboundAt, type: 'PHASE', phase });
    mutated = true;
  }

  // LEG 2: EXPLORING (55% progress) — encounter by zone_chance, vault, or 25% hidden cache; otherwise quiet sweep
  if (phase === 'EXPLORING' && nowUtcMs >= exploreAt && !hasLeg('EXPLORE')) {
    const dispatchEntry = log.find((x: any) => x.type === 'DISPATCH');
    applyLegRadiation(db, e.world_id, e.scavenger_id, zone, dispatchEntry?.weatherCode, 0.4, log, 'EXPLORE');
    if (pauseCount() < 2 && rng.next('encounter', e.id, 0) < zone.encounter_chance) {
      return triggerEncounterPause('EXPLORE', 'RETURNING', exploreAt, e.id);
    }
    const vault = pauseCount() < 2 ? discoverBlindVault(db, e.world_id, e.id, zone.tier, exploreAt, Boolean(e.map_boost_used)) : null;
    if (vault) {
      ensureFieldLootBagRolled(exploreAt);
      const deadline = exploreAt + 24 * HOUR;
      const remaining = Math.max(0, eta - exploreAt);
      const ev = {
        leg: 'EXPLORE',
        kind: 'BLIND_VAULT',
        paused: true,
        at: exploreAt,
        title: `Phát hiện Kho Bí Mật tại ${zone.name}`,
        detail: `Cần chỉ thị chiến lược của Trạm trưởng để mở khóa hồ sơ hiện trường.`,
      };
      legEvents.push(ev);
      log.push({ type: 'LEG_EVENT', ...ev });
      db.db
        .prepare(
          "UPDATE expeditions SET phase='WAITING_ORDER',waiting_type='STRATEGIC',paused_at_utc_ms=?,waiting_deadline_utc_ms=?,remaining_trip_ms=?,eta_return_utc_ms=?,pending_event_json=?,staged_loot_json=?,leg_events_json=?,log_json=? WHERE id=?",
        )
        .run(
          exploreAt,
          deadline,
          remaining,
          0,
          JSON.stringify({ kind: 'BLIND_VAULT', leg: 'EXPLORE', resumePhase: 'RETURNING', entryId: vault.id }),
          JSON.stringify(stagedLoot),
          JSON.stringify(legEvents),
          JSON.stringify(log),
          e.id,
        );
      return db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(e.id);
    }
    const leg2BonusRoll = rng.int(1, 100, 'leg2-bonus', e.id, 0);
    if (leg2BonusRoll <= 25) {
      const bonusItem = weightedLoot(zone, rng, `${e.id}:explore-bonus`, 9);
      stagedLoot = mergeLootEntries([...stagedLoot, { item_id: bonusItem.item_id, qty: 1, source: 'explore_find' }]);
      const ev = {
        leg: 'EXPLORE',
        kind: 'DISCOVERY',
        paused: false,
        at: exploreAt,
        title: `Khảo sát khoang khuất tại ${zone.name}`,
        detail: `Tìm thấy thêm ${itemLabel(bonusItem.item_id)} ×1.`,
        items: [{ item_id: bonusItem.item_id, qty: 1 }],
      };
      legEvents.push(ev);
      log.push({ type: 'LEG_EVENT', ...ev });
    } else {
      legEvents.push({
        leg: 'EXPLORE',
        kind: 'QUIET',
        paused: false,
        at: exploreAt,
        title: `Thu gom ổn định tại ${zone.name}`,
        detail: `Không phát sinh biến cố tại điểm thám hiểm.`,
      });
    }
    phase = 'RETURNING';
    log.push({ at: exploreAt, type: 'PHASE', phase });
    mutated = true;
  } else if (phase === 'EXPLORING' && nowUtcMs >= exploreAt) {
    phase = 'RETURNING';
    log.push({ at: exploreAt, type: 'PHASE', phase });
    mutated = true;
  }

  // LEG 3: RETURNING (82% progress) — 30% chance of an event, 70% quiet return
  if (phase === 'RETURNING' && nowUtcMs >= returnAt && !hasLeg('RETURN')) {
    const dispatchEntry = log.find((x: any) => x.type === 'DISPATCH');
    applyLegRadiation(db, e.world_id, e.scavenger_id, zone, dispatchEntry?.weatherCode, 0.3, log, 'RETURN');
    const leg3Roll = rng.int(1, 100, 'leg3-event', e.id, 0);
    if (leg3Roll <= 12) {
      if (pauseCount() < 2) {
        return triggerEncounterPause('RETURN', 'RETURNING', returnAt, `${e.id}:return`);
      }
      const ev = {
        leg: 'RETURN',
        kind: 'HAZARD',
        paused: false,
        at: returnAt,
        title: `Cắt đuôi truy kích trên đường về`,
        detail: `Đội tận dụng địa hình khuất để tránh nhóm truy đuổi về Trạm 09.`,
      };
      legEvents.push(ev);
      log.push({ type: 'LEG_EVENT', ...ev });
      mutated = true;
    } else if (leg3Roll <= 22) {
      const salvagePool = ['clean_water', 'canned_food', 'battery_cell', 'scrap_metal', 'cloth'];
      const salvageId = rng.pick(salvagePool, 'leg3-item', e.id, 1);
      stagedLoot = mergeLootEntries([...stagedLoot, { item_id: salvageId, qty: 1, source: 'return_salvage' }]);
      const ev = {
        leg: 'RETURN',
        kind: 'SALVAGE',
        paused: false,
        at: returnAt,
        title: `Nhặt thêm vật tư trên đường về`,
        detail: `Kiểm tra xe bỏ hoang ven đường, thu thêm ${itemLabel(salvageId)} ×1.`,
        items: [{ item_id: salvageId, qty: 1 }],
      };
      legEvents.push(ev);
      log.push({ type: 'LEG_EVENT', ...ev });
      mutated = true;
    } else if (leg3Roll <= 30) {
      const ev = {
        leg: 'RETURN',
        kind: 'HAZARD',
        paused: false,
        at: returnAt,
        title: `Đổi hướng tránh tuần tra lạ`,
        detail: `Đội đi vòng qua khu nhà sập để bảo toàn chiến lợi phẩm trên đường về Trạm 09.`,
      };
      legEvents.push(ev);
      log.push({ type: 'LEG_EVENT', ...ev });
      mutated = true;
    } else {
      const ev = {
        leg: 'RETURN',
        kind: 'QUIET',
        paused: false,
        at: returnAt,
        title: `Hành trình trở về êm ả`,
        detail: `Tín hiệu dẫn đường Trạm 09 ổn định suốt chặng về.`,
      };
      legEvents.push(ev);
      mutated = true;
    }
  }

  // ARRIVAL
  if (phase === 'RETURNING' && nowUtcMs >= eta) {
    phase = 'ARRIVED_WAIT_CLAIM';
    const alreadyRolled = log.some((x: any) => x.type === 'FIELD_LOOT_ROLLED');
    const merged = alreadyRolled
      ? mergeLootEntries(stagedLoot)
      : mergeLootEntries([...rollZoneFieldLoot(db, e.world_id, e, zone, rng, log, worldTier), ...stagedLoot]);
    db.db
      .prepare('UPDATE expeditions SET phase=?,eta_return_utc_ms=?,staged_loot_json=?,leg_events_json=?,log_json=? WHERE id=?')
      .run(phase, eta, JSON.stringify(merged), JSON.stringify(legEvents), JSON.stringify([...log, { at: eta, type: 'ARRIVED', loot: merged }]), e.id);
    db.db.prepare("UPDATE scavengers SET status='ARRIVED_WAIT_CLAIM',updated_at_utc_ms=? WHERE id=?").run(eta, e.scavenger_id);
    return db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(e.id);
  }

  if (!mutated && phase === e.phase) return e;
  db.db
    .prepare('UPDATE expeditions SET phase=?,eta_return_utc_ms=?,staged_loot_json=?,leg_events_json=?,log_json=? WHERE id=?')
    .run(phase, eta, JSON.stringify(stagedLoot), JSON.stringify(legEvents), JSON.stringify(log), e.id);
  return db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(e.id);
}

export function resolveEncounter(
  db: GameDatabase,
  expeditionId: string,
  action: 'FIGHT' | 'COUNTERMEASURE' | 'RETREAT' | 'NEGOTIATE',
  nowUtcMs: number,
  isAutonomy = false
): any {
  return db.transaction(() => {
    const e = db.db.prepare("SELECT * FROM expeditions WHERE id=? AND phase='WAITING_ORDER'").get(expeditionId) as any;
    if (!e) throw new Error('Expedition is not waiting for an encounter order');
    const scav = db.db.prepare('SELECT * FROM scavengers WHERE id=?').get(e.scavenger_id) as any;
    const zone = { id: e.zone_id, ...cfg.zones[e.zone_id] };
    const pending = parsed<any>(e.pending_event_json, {});
    const threat =
      pending.threatId ||
      (Object.entries(zone.threat_exposure).sort((a: any, b: any) => Number(b[1]) - Number(a[1]))[0][0] as string);
    const profile = calcScavengerProfile(db, e.world_id, scav, zone, threat);
    const rng = new DeterministicRng(e.seed);
    const dispatchLog = parsed<any[]>(e.log_json, []).find((x: any) => x.type === 'DISPATCH');
    const wMod = getWeatherModifiers(dispatchLog?.weatherCode);
    const cm = wMod.combat_modifiers ?? {};
    const baseRating = Number(combat.threat_ratings[threat] ?? 36);
    const weatherCombatPct =
      threat === 'mutant_beast'
        ? Number(cm.beastPowerPct ?? 0)
        : threat === 'roaming_raiders'
          ? Number(cm.raiderAggroPct ?? 0)
          : 0;
    const zoneTier = Number(zone.tier ?? 1);
    const worldTier = getWorldTier(db, e.world_id);
    const enemyRank: EnemyMutationRank =
      pending.enemyRank && pending.enemyRank in ENEMY_MUTATION_RANKS
        ? pending.enemyRank
        : rollEnemyMutationRank(zoneTier, rng, e.id, worldTier);
    const rankDef = ENEMY_MUTATION_RANKS[enemyRank];
    const species = pending.speciesId ? getBestiarySpeciesById(pending.speciesId) : undefined;
    const rating = scaledEnemyRating(threat, zoneTier, weatherCombatPct, enemyRank, worldTier, species?.base_power);
    const crowTrust = Number((db.db.prepare("SELECT trust_score FROM external_npcs WHERE world_id=? AND npc_id='red_crow'").get(e.world_id) as any)?.trust_score ?? 0);
    const weaknessEval = evaluateSpeciesWeakness(species?.id, profile, scav, crowTrust, rating);
    const effectiveProfile = weaknessEval.powerBonusPct > 0
      ? { ...profile, combatPower: Math.round(profile.combatPower * (1 + weaknessEval.powerBonusPct / 100)) }
      : profile;
    const floraWeatherRad =
      threat === 'mutant_flora' && action !== 'NEGOTIATE' && Number(cm.floraRadPct ?? 0) > 0
        ? Math.max(0, Math.round(Number(cm.floraRadPct) * 0.25 * (1 - profile.radResist / 100) * (1 - weaknessEval.radReductionPct / 100)))
        : 0;
    const result: any = {
      action,
      threat,
      leg: pending.leg || 'EXPLORE',
      speciesId: species?.id ?? pending.speciesId ?? null,
      speciesName: species?.name ?? pending.speciesName ?? null,
      enemyRank,
      enemyRankLabel: getEnemyRankLabel(enemyRank, threat),
      hpDelta: 0,
      staminaDelta: 0,
      moraleDelta: 0,
      radiationDelta: floraWeatherRad,
      lootDelta: 0,
      lootMultiplier: 1,
      gearWear: 0,
      threatDelta: 0,
      fightOutcome: null as null | 'VICTORY' | 'DEFEATED' | 'DEAD',
      weaknessApplied: weaknessEval.active,
      bonusLoot: [] as Array<{ item_id: string; qty: number; source: string }>,
      droppedGear: null as any,
    };

    if (action === 'FIGHT') {
      const baseDmg = estimateFightDamage(rating, effectiveProfile, zoneTier);
      const variance = rng.int(-3, 12, 'fight-dmg-var', e.id, 0);
      const critSpike = rating > effectiveProfile.combatPower * 1.15 && rng.next('fight-crit', e.id, 3) < 0.35 ? Math.round(baseDmg * 0.45) : 0;
      const mitigatedRaw = Math.round((baseDmg + variance + critSpike) * (1 - weaknessEval.dmgReductionPct / 100));
      const dmg = Math.max(8, mitigatedRaw);
      result.hpDelta = -dmg;
      result.gearWear = rng.int(gearCfg.durability_wear.combat_extra[0], gearCfg.durability_wear.combat_extra[1], 'gear-combat-wear', e.id, 0) + Math.max(0, zoneTier - 1);

      const fightPower = Math.round(effectiveProfile.combatPower * Number(combat.tactics.FIGHT?.force_mult ?? 1.15));
      const survived = Number(scav.hp) - dmg > 0;
      const defeated = survived && fightPower < rating * 0.72;
      if (!survived) {
        result.fightOutcome = 'DEAD';
        result.lootMultiplier = 0;
        result.threatDelta = 5;
      } else if (defeated) {
        result.fightOutcome = 'DEFEATED';
        result.lootDelta = -2;
        result.lootMultiplier = 0.55;
        result.moraleDelta = -8;
        result.threatDelta = 6;
      } else {
        result.fightOutcome = 'VICTORY';
        result.lootDelta = 2;
        result.lootMultiplier = 1.2;
        result.moraleDelta = 3;
        result.threatDelta = 5;

        const rew = combat.rewards_on_victory?.[threat];
        if (rew) {
          for (const [itemId, [minQty, maxQty]] of Object.entries(rew.items ?? {}) as [string, [number, number]][]) {
            const qty = rng.int(minQty, maxQty, `victory-item-${itemId}`, e.id, 0);
            if (qty > 0) result.bonusLoot.push({ item_id: itemId, qty, source: 'victory' });
          }
          // Mutant crystal drops strictly depend on the enemy's Mutation Rank (COMMON 12% / ELITE 35% / ALPHA 70% / APEX 100%), never Raiders
          if (threat === 'mutant_beast' || threat === 'mutant_flora') {
            const totalChance = Math.min(1, rankDef.crystalChance * (1 + profile.crystalDropBonusPct / 100 + profile.rareFindPct / 200));
            if (rng.next('victory-crystal-roll', e.id, 4) < totalChance) {
              const extraQty = rankDef.bonusSecondCrystalChance > 0 && rng.next('victory-crystal-extra', e.id, 5) < rankDef.bonusSecondCrystalChance ? 1 : 0;
              result.bonusLoot.push({ item_id: 'mutant_crystal', qty: 1 + extraQty, source: 'victory' });
            }
          }
          if (species && (enemyRank === 'ALPHA' || enemyRank === 'APEX') && species.drops.length > 0) {
            const spDrop = rng.pick(species.drops.filter((d) => d !== 'mutant_crystal').length ? species.drops.filter((d) => d !== 'mutant_crystal') : species.drops, 'species-bonus-drop', e.id, 6);
            result.bonusLoot.push({ item_id: spDrop, qty: 1, source: 'species_trophy' });
          }
          const gearDropChance = Number(rew.gear_drop_chance ?? 0) * (1 + profile.rareFindPct / 100);
          if (gearDropChance > 0 && rng.next('victory-gear', e.id, 2) < Math.min(0.85, gearDropChance)) {
            result.droppedGear = rollInstancedGear(rng, `${e.id}:fight-gear`, zoneTier);
          }
        }
      }
    } else if (action === 'COUNTERMEASURE') {
      const currentBag = parsed<Array<{ item_id: string; qty: number }>>(e.staged_loot_json, []);
      const totalBagQty = currentBag.reduce((sum, it) => sum + Number(it?.qty ?? 0), 0);
      if (totalBagQty < 1) {
        throw new Error('Balo đang trống, không có vật tư làm mồi nhử');
      }
      result.hpDelta = -Math.max(2, Math.round(3 * Number(combat.tactics.COUNTERMEASURE.risk_mult ?? 0.6) + 1));
      result.lootDelta = 0;
      result.lootMultiplier = 0.65;
      result.threatDelta = -10;
      result.usedBaloCountermeasure = true;
      result.itemsSpent = {};
      result.powerSpent = 0;
    } else if (action === 'RETREAT') {
      const grazeBase = 6 + (zoneTier - 1) * 3;
      const graze = Math.max(4, Math.round(grazeBase * (1 - Math.min(40, profile.evasion * 0.5) / 100)));
      result.hpDelta = -graze;
      result.staminaDelta = -10;
      result.moraleDelta = -4;
      result.gearWear = rng.int(2, 4, 'gear-retreat-wear', e.id, 0);
      result.lootDelta = -4;
      result.lootMultiplier = Number((profile.retreatLootKeepPct / 100).toFixed(2));
      result.threatDelta = threat === 'mutant_flora' ? 0 : 2;
    } else {
      if (threat !== 'roaming_raiders') throw new Error('NEGOTIATE is only valid against Raiders');
      const currentBag = parsed<Array<{ item_id: string; qty: number }>>(e.staged_loot_json, []);
      const totalBagQty = currentBag.reduce((sum, it) => sum + Number(it?.qty ?? 0), 0);
      const negCost = getNegotiateCost(db, e.world_id, totalBagQty);
      if (!negCost.available) {
        throw new Error('Balo đang trống, cần ít nhất 1 vật tư trong balo để nộp cống');
      }
      result.hpDelta = 0;
      result.lootDelta = 0;
      result.lootMultiplier = Number((1 - negCost.tributeRatio).toFixed(2));
      result.trustDelta = 3;
      result.threatDelta = -8;
      result.negotiateTributeRatio = negCost.tributeRatio;
      result.itemsSpent = {};

      const crow = db.db.prepare("SELECT trust_score,memory_summary_json FROM external_npcs WHERE world_id=? AND npc_id='red_crow'").get(e.world_id) as any;
      if (crow) {
        const nextTrust = Math.min(100, Math.max(-100, Number(crow.trust_score) + 3));
        const nextAtt = nextTrust >= 25 ? 'FRIENDLY' : nextTrust <= -25 ? 'HOSTILE' : 'NEUTRAL';
        const mem = parsed<string[]>(crow.memory_summary_json, []);
        mem.push(`Negotiated passage in ${e.zone_id}`);
        db.db
          .prepare("UPDATE external_npcs SET trust_score=?,attitude=?,memory_summary_json=?,updated_at_utc_ms=? WHERE world_id=? AND npc_id='red_crow'")
          .run(nextTrust, nextAtt, JSON.stringify(mem.slice(-5)), nowUtcMs, e.world_id);
      }
    }

    const damage = applyAutonomyRiskCap(-result.hpDelta, Number(scav.hp), isAutonomy && Number(scav.autonomy_decision_count) === 0, Number(scav.hp) <= 30 || zone.death_zone === true);
    const hp = Math.max(0, Number(scav.hp) - damage);
    const stamina = Math.max(0, Number(scav.stamina) + result.staminaDelta);
    const morale = Math.max(5, Math.min(100, Number(scav.morale ?? 75) + Number(result.moraleDelta ?? 0)));
    const nextRad = Math.min(100, Number(scav.radiation ?? 0) + floraWeatherRad);
    result.hpDelta = hp - Number(scav.hp);
    const injury = hp <= 0 ? 'DEAD' : hp <= 15 ? 'CRITICAL_INJURY' : hp <= 30 ? 'INJURED' : 'NONE';
    const dead = hp <= 0;
    db.db
      .prepare('UPDATE scavengers SET hp=?,stamina=?,morale=?,radiation=?,status=?,injury_state=?,updated_at_utc_ms=? WHERE id=?')
      .run(hp, stamina, morale, nextRad, dead ? 'DEAD' : 'ON_EXPEDITION', injury, nowUtcMs, e.scavenger_id);

    const gear = db.db.prepare('SELECT * FROM gear_items WHERE world_id=? AND is_equipped_by=?').all(e.world_id, e.scavenger_id) as any[];
    applyGearWear(db, e.world_id, e.scavenger_id, result.gearWear, profile.wearReductionPct);

    const ledger = new EventLedger(db);
    const commanderTags = !isAutonomy
      ? ((leadershipMapping[`commander_${action.toLowerCase()}`] ?? []) as any)
      : [];
    if (!isAutonomy) {
      recordPerceptionDecision(db, e.world_id, 'EXPEDITION_ORDER', { subjectName: scav.name, action }, nowUtcMs);
    }
    ledger.append({
      worldId: e.world_id,
      eventType: 'ENCOUNTER_RESOLVED',
      actorType: isAutonomy ? 'SCAVENGER' : 'COMMANDER',
      occurredAtUtcMs: nowUtcMs,
      seed: e.seed,
      summaryShort: `${action} vs ${threat} at ${e.zone_id}`,
      facts: { expeditionId, threat, action, fightOutcome: result.fightOutcome },
      outcome: result,
      consequences: { hp, stamina, morale },
      leadershipTags: commanderTags,
    });

    if (dead) {
      const gearIds = gear.map(g => g.id);
      const beaconId = `beacon-${e.id}`;
      db.db.prepare('UPDATE gear_items SET is_equipped_by=NULL, corpse_beacon_id=? WHERE world_id=? AND is_equipped_by=?').run(beaconId, e.world_id, e.scavenger_id);
      db.db
        .prepare('INSERT INTO corpse_beacons(id,world_id,scavenger_id,scavenger_name,zone_id,gear_ids_json,created_at_utc_ms,active) VALUES(?,?,?,?,?,?,?,1)')
        .run(beaconId, e.world_id, e.scavenger_id, scav.name, e.zone_id, JSON.stringify(gearIds), nowUtcMs);
      db.db
        .prepare("UPDATE expeditions SET phase='FAILED_DEAD',outcome_json=?,waiting_deadline_utc_ms=NULL,pending_event_json=NULL,remaining_trip_ms=0 WHERE id=?")
        .run(JSON.stringify(result), e.id);
      recordFieldDeathConsequences(db, e.world_id, scav, nowUtcMs);
    } else {
      if (action === 'FIGHT' && result.fightOutcome === 'VICTORY' && species) {
        recordBestiaryDefeat(db, e.world_id, species.id, enemyRank, e.zone_id, nowUtcMs);
      }
      const waited = Math.max(0, nowUtcMs - Number(e.paused_at_utc_ms ?? nowUtcMs));
      const remaining = Math.max(0, Number(e.remaining_trip_ms) || Number(e.total_duration_ms) * 0.45);
      const returnDuration = remaining;
      const forceReturn = action === 'RETREAT' || result.fightOutcome === 'DEFEATED';
      const nextPhase = forceReturn ? 'RETURNING' : (pending.resumePhase || (pending.kind === 'BLIND_VAULT' ? 'RETURNING' : 'EXPLORING'));
      const nextStarted = Number(e.started_at_utc_ms) + waited;
      const nextEta = nowUtcMs + returnDuration;
      const prevStagedLoot = parsed<any[]>(e.staged_loot_json, []);
      const prevStagedGear = parsed<any[]>(e.staged_gear_json, []);
      let nextStagedLoot = prevStagedLoot;
      let nextStagedGear = prevStagedGear;
      let nextLegEvents = parsed<any[]>(e.leg_events_json, []);
      if (forceReturn && !nextLegEvents.some((ev: any) => ev.leg === 'EXPLORE')) {
        nextLegEvents = [...nextLegEvents, { leg: 'EXPLORE', kind: 'ABORTED', paused: false, at: nowUtcMs, title: 'Rút khỏi điểm thám hiểm', detail: 'Đội hủy bỏ khảo sát sâu để quay về Trạm 09.' }];
      }
      if (action === 'RETREAT') {
        if (profile.retreatLootKeepPct > 0 && prevStagedLoot.length > 0) {
          const split = dropLootFraction(prevStagedLoot, Math.max(0, 1 - profile.retreatLootKeepPct / 100));
          result.droppedFromBag = split.dropped;
          nextStagedLoot = split.kept;
          nextStagedGear = prevStagedGear;
        } else {
          result.droppedFromBag = prevStagedLoot;
          nextStagedLoot = [];
          nextStagedGear = [];
        }
      } else if (action === 'FIGHT' && result.fightOutcome === 'DEFEATED') {
        const split = dropLootFraction(prevStagedLoot, 0.45);
        result.droppedFromBag = split.dropped;
        nextStagedLoot = split.kept;
        nextStagedGear = prevStagedGear;
      } else if (action === 'COUNTERMEASURE') {
        const split = dropLootFraction(prevStagedLoot, 0.35);
        result.droppedFromBag = split.dropped;
        nextStagedLoot = split.kept;
        nextStagedGear = prevStagedGear;
      } else if (action === 'NEGOTIATE') {
        const tributeRatio = Number(result.negotiateTributeRatio ?? 0);
        if (tributeRatio > 0 && prevStagedLoot.length > 0) {
          const split = dropLootFraction(prevStagedLoot, tributeRatio);
          result.droppedFromBag = split.dropped;
          const spentMap: Record<string, number> = {};
          for (const d of split.dropped) {
            spentMap[d.item_id] = (spentMap[d.item_id] ?? 0) + Number(d.qty ?? 0);
          }
          result.itemsSpent = spentMap;
          nextStagedLoot = split.kept;
        } else {
          result.droppedFromBag = [];
          result.itemsSpent = {};
        }
        nextStagedGear = prevStagedGear;
      } else {
        nextStagedLoot = mergeLootEntries([...prevStagedLoot, ...result.bonusLoot]);
        nextStagedGear = result.droppedGear ? [...prevStagedGear, result.droppedGear] : prevStagedGear;
      }
      const nextLog = [...parsed<any[]>(e.log_json, []), { at: nowUtcMs, type: 'ENCOUNTER_RESOLVED', result }, { at: nowUtcMs, type: 'PHASE', phase: nextPhase }];
      db.db
        .prepare('UPDATE expeditions SET phase=?,started_at_utc_ms=?,eta_return_utc_ms=?,remaining_trip_ms=?,paused_at_utc_ms=NULL,waiting_deadline_utc_ms=NULL,pending_event_json=NULL,outcome_json=?,staged_loot_json=?,staged_gear_json=?,leg_events_json=?,log_json=? WHERE id=?')
        .run(nextPhase, nextStarted, nextEta, returnDuration, JSON.stringify(result), JSON.stringify(nextStagedLoot), JSON.stringify(nextStagedGear), JSON.stringify(nextLegEvents), JSON.stringify(nextLog), e.id);
    }

    if (result.threatDelta > 0) addThreatPressure(db, e.world_id, threat, result.threatDelta, nowUtcMs);
    else if (result.threatDelta < 0) reduceThreatPressure(db, e.world_id, threat, -result.threatDelta, nowUtcMs);

    return { expeditionId, phase: dead ? 'FAILED_DEAD' : (db.db.prepare('SELECT phase FROM expeditions WHERE id=?').get(e.id) as any).phase, result, hp };
  });
}

export function claimExpedition(db: GameDatabase, expeditionId: string, nowUtcMs: number): any {
  return db.transaction(() => {
    const e = db.db.prepare("SELECT * FROM expeditions WHERE id=? AND phase='ARRIVED_WAIT_CLAIM'").get(expeditionId) as any;
    if (!e) throw new Error('Expedition not ready to claim');
    const loot = parsed<any[]>(e.staged_loot_json, []);
    const gainedDeltas: SupplyEntryDelta[] = [];
    for (const entry of loot) {
      if (!entry?.item_id || Number(entry.qty) <= 0) continue;
      const before = getInventoryQty(db, e.world_id, entry.item_id);
      addItem(db, e.world_id, entry.item_id, entry.qty);
      gainedDeltas.push(makeItemDelta(entry.item_id, Number(entry.qty), before, before + Number(entry.qty)));
    }

    const stagedGear = parsed<any[]>(e.staged_gear_json, []);
    const gained_gear: any[] = [];
    for (const g of stagedGear) {
      db.db
        .prepare('INSERT OR IGNORE INTO gear_items(id,world_id,slot,name,rarity,durability,max_durability,affixes_json) VALUES(?,?,?,?,?,?,?,?)')
        .run(g.id, e.world_id, g.slot, g.name, g.rarity, g.durability, g.max_durability, JSON.stringify(g.affixes ?? {}));
      gained_gear.push(g);
      gainedDeltas.push(makeGearDelta(g));
    }

    const scavBefore = db.db.prepare('SELECT * FROM scavengers WHERE id=?').get(e.scavenger_id) as any;
    const zone = { id: e.zone_id, ...cfg.zones[e.zone_id] };
    const profile = calcScavengerProfile(db, e.world_id, scavBefore, zone);
    const wear =
      new DeterministicRng(e.seed).int(gearCfg.durability_wear.normal_trip[0], gearCfg.durability_wear.normal_trip[1], 'gear-normal-wear', e.id, 0) +
      Math.max(0, Number(zone.tier ?? 1) - 1);
    applyGearWear(db, e.world_id, e.scavenger_id, wear, profile.wearReductionPct);

    const raw = parsed<any[]>(e.log_json, []);
    const start = raw.find((x: any) => x.type === 'DISPATCH');
    const weatherCode = String(start?.weatherCode ?? 'CLEAR_SIGNAL');
    const wMod = getWeatherModifiers(weatherCode);
    const maxHp = Math.max(1, Number(scavBefore.max_hp ?? 100));
    const appliedFraction = raw.filter((x: any) => x.type === 'LEG_RAD').reduce((s: number, x: any) => s + Number(x.fraction ?? 0), 0);
    const remainingRadFraction = Math.max(0, 1 - appliedFraction);
    const rawRadGain = Math.max(0, Number(zone.radiation_gain ?? 0) + Number(wMod.rad_per_leg_delta ?? 0));
    const radGain = Math.max(0, Math.round(rawRadGain * (1 - profile.radResist / 100) * remainingRadFraction));
    const nextRad = Math.min(100, Number(scavBefore.radiation ?? 0) + radGain);
    const radHpCapPct = nextRad >= 90 ? 30 : nextRad >= 60 ? 20 : 0;
    const effectiveMaxHp = Math.max(15, Math.round(maxHp * (1 - radHpCapPct / 100)));
    const nextHp = Math.min(effectiveMaxHp, Number(scavBefore.hp ?? 0) + profile.safeTripHpRegen);
    const nextInjury = nextHp <= 0 ? 'DEAD' : nextHp <= 15 ? 'CRITICAL_INJURY' : nextHp <= 30 ? 'INJURED' : 'NONE';
    const moraleGain = BAD_WEATHERS.has(weatherCode) ? profile.badWeatherMoraleBonus : 0;
    const nextMorale = Math.min(100, Number(scavBefore.morale ?? 75) + moraleGain);

    db.db.prepare("UPDATE expeditions SET phase='COMPLETED' WHERE id=?").run(e.id);
    db.db
      .prepare("UPDATE scavengers SET status='IDLE',hp=?,radiation=?,morale=?,injury_state=?,updated_at_utc_ms=?,last_recovery_at_utc_ms=?,recovery_hp_rem=0,recovery_stamina_rem=0,recovery_morale_rem=0,recovery_rad_rem=0 WHERE id=?")
      .run(nextHp, nextRad, nextMorale, nextInjury, nowUtcMs, nowUtcMs, e.scavenger_id);

    const scav = db.db.prepare('SELECT * FROM scavengers WHERE id=?').get(e.scavenger_id) as any;
    const dispatchedAt = Number(start?.at ?? e.started_at_utc_ms);
    const names: Record<string, string> = {
      TRAVELING_OUT: 'Xuất phát',
      EXPLORING: 'Khảo sát hiện trường & tránh vùng nguy hiểm',
      RETURNING: 'Bắt đầu hành trình trở về Trạm 09',
      FIGHT: 'Giao tranh',
      COUNTERMEASURE: 'Dùng đối sách',
      RETREAT: 'Rút lui',
      NEGOTIATE: 'Thương lượng',
    };
    const transitions = raw
      .map((x: any, index: number) => ({ x, index }))
      .filter(({ x }) => x.type === 'PHASE' || x.type === 'LEG_EVENT' || x.type === 'ENCOUNTER_TRIGGERED' || x.type === 'ENCOUNTER_RESOLVED')
      .map(({ x, index }) => ({
        at: Math.max(dispatchedAt, Number(x.at) || dispatchedAt),
        order: index + 1,
        text:
          x.type === 'PHASE'
            ? names[x.phase] || 'Tiếp tục hành trình'
            : x.type === 'LEG_EVENT'
              ? `[${LEG_LABELS[x.leg] || x.leg}] ${x.title}: ${x.detail}`
              : x.type === 'ENCOUNTER_TRIGGERED'
                ? `[${LEG_LABELS[x.leg] || 'Thực địa'}] Phát hiện ${x.speciesName || threatsCfg[x.threatId]?.name || 'mối đe dọa'}${x.newlyDiscovered ? ' (Mới ghi nhận vào Sổ Tay!)' : ''}`
                : (() => {
                    const actName = names[x.result?.action] || 'đối sách';
                    const targetName = x.result?.speciesName ? ` vs ${x.result.speciesName}` : '';
                    const drops = (x.result?.bonusLoot ?? []).map((b: any) => `${itemLabel(b.item_id)} ×${b.qty}`);
                    if (x.result?.droppedGear?.name) drops.push(`Trang bị: ${x.result.droppedGear.name}`);
                    return drops.length
                      ? `${actName}${targetName} (${x.result?.hpDelta ?? 0} HP) · Thu giữ: ${drops.join(', ')}`
                      : `Đã xử lý tình huống: ${actName}${targetName} (${x.result?.hpDelta ?? 0} HP)`;
                  })(),
      }));
    const canonical = [
      { at: dispatchedAt, order: 0, text: `Xuất phát tới ${zone.name}` },
      ...transitions,
      { at: Math.max(dispatchedAt, Number(nowUtcMs)), order: Number.MAX_SAFE_INTEGER, text: 'Về tới Trạm 09 an toàn' },
    ].sort((a, b) => a.at - b.at || a.order - b.order);
    const journey_logs = canonical
      .filter((x, i) => i === 0 || x.text !== canonical[i - 1].text)
      .filter((x, i, a) => a.findIndex(y => y.text === x.text) === i)
      .map(({ at, text }) => ({ at, text }));
    const changes = {
      hp: Number(scav.hp) - Number(start?.scavenger?.hp ?? scav.hp),
      stamina: Number(scav.stamina) - Number(start?.scavenger?.stamina ?? scav.stamina),
      morale: Number(scav.morale) - Number(start?.scavenger?.morale ?? scav.morale),
      radiation: Number(scav.radiation) - Number(start?.scavenger?.radiation ?? scav.radiation),
    };
    const beacon = db.db
      .prepare('SELECT * FROM corpse_beacons WHERE world_id=? AND zone_id=? AND active=1 AND recovered=0 ORDER BY created_at_utc_ms LIMIT 1')
      .get(e.world_id, e.zone_id) as any;
    let recovered_gear: any[] = [];
    if (beacon) {
      const ids = parsed<string[]>(beacon.gear_ids_json, []);
      recovered_gear = ids.map(id => db.db.prepare('SELECT id,name,slot,durability,max_durability FROM gear_items WHERE id=? AND world_id=?').get(id, e.world_id)).filter(Boolean);
      db.db.prepare('UPDATE gear_items SET is_equipped_by=NULL, corpse_beacon_id=NULL WHERE world_id=? AND (corpse_beacon_id=? OR (is_equipped_by IS NULL AND id IN (SELECT value FROM json_each(?))))').run(e.world_id, beacon.id, JSON.stringify(ids));
      db.db.prepare('UPDATE corpse_beacons SET active=0,recovered=1 WHERE id=?').run(beacon.id);
      journey_logs.splice(Math.max(1, journey_logs.length - 1), 0, {
        at: Math.max(dispatchedAt, Number(nowUtcMs) - 1),
        text: `Thu hồi di vật từ tín hiệu của ${beacon.scavenger_name}`,
      });
      for (const rg of recovered_gear) {
        gainedDeltas.push(makeGearDelta(rg, `Di vật của ${beacon.scavenger_name}`));
      }
      journey_logs.sort((a: any, b: any) => a.at - b.at);
    }
    recordSupplyLedger(db, {
      worldId: e.world_id,
      simTimestamp: nowUtcMs,
      sourceType: 'EXPEDITION',
      sourceId: e.id,
      sourceTitle: `Thám hiểm · ${zone.name} (${scav.name})`,
      gained: gainedDeltas,
    });
    const report = {
      scavenger_id: e.scavenger_id,
      scavenger_name: scav.name,
      zone_name: zone.name,
      expedition_id: e.id,
      duration_ms: Math.max(0, nowUtcMs - dispatchedAt),
      leg_events: parsed<any[]>(e.leg_events_json, []),
      journey_logs,
      stat_changes: changes,
      loot,
      loot_empty: loot.length === 0 && gained_gear.length === 0,
      gained_gear,
      recovered_gear,
      recovered_from: beacon?.scavenger_name ?? null,
    };
    db.db
      .prepare('INSERT OR IGNORE INTO return_reports(id,world_id,expedition_id,created_at_utc_ms,report_json) VALUES(?,?,?,?,?)')
      .run(`return-${e.id}`, e.world_id, e.id, nowUtcMs, JSON.stringify(report));
    new EventLedger(db).append({
      worldId: e.world_id,
      eventType: 'EXPEDITION_DEBRIEF',
      actorType: 'SYSTEM',
      occurredAtUtcMs: nowUtcMs,
      seed: e.seed,
      summaryShort: `Expedition returned from ${e.zone_id}`,
      facts: { expeditionId: e.id, zoneId: e.zone_id, loot, gained_gear, recovered_gear },
      outcome: { phase: 'COMPLETED' },
      consequences: { items: loot, gained_gear, recovered_gear },
    });
    return { expeditionId: e.id, phase: 'COMPLETED', loot, gained_gear, recovered_gear };
  });
}

export function recoverCorpseBeacon(db: GameDatabase, worldId: string, scavengerId: string, zoneId: string, nowUtcMs: number): string[] {
  return db.transaction(() => {
    const beacon = db.db.prepare('SELECT * FROM corpse_beacons WHERE world_id=? AND zone_id=? AND active=1 ORDER BY created_at_utc_ms DESC LIMIT 1').get(worldId, zoneId) as any;
    if (!beacon) throw new Error('No active corpse beacon at zone');
    const ids = parsed<string[]>(beacon.gear_ids_json, []);
    const recoveredGearRows: any[] = [];
    for (const id of ids) {
      const g = db.db.prepare('SELECT id,name,rarity FROM gear_items WHERE id=? AND world_id=?').get(id, worldId) as any;
      if (g) recoveredGearRows.push(g);
      db.db.prepare('UPDATE gear_items SET is_equipped_by=NULL, corpse_beacon_id=NULL WHERE id=? AND world_id=? AND (corpse_beacon_id=? OR is_equipped_by IS NULL)').run(id, worldId, beacon.id);
    }
    db.db.prepare('UPDATE corpse_beacons SET active=0,recovered=1 WHERE id=?').run(beacon.id);
    if (recoveredGearRows.length > 0) {
      recordSupplyLedger(db, {
        worldId,
        simTimestamp: nowUtcMs,
        sourceType: 'EXPEDITION',
        sourceId: beacon.id,
        sourceTitle: `Thu hồi di vật của ${beacon.scavenger_name}`,
        gained: recoveredGearRows.map(g => makeGearDelta(g, 'Di vật thu hồi')),
      });
    }
    new EventLedger(db).append({
      worldId,
      eventType: 'CORPSE_BEACON_RECOVERED',
      actorType: 'SCAVENGER',
      occurredAtUtcMs: nowUtcMs,
      seed: beacon.id,
      summaryShort: `Recovered gear at ${zoneId}`,
      facts: { scavengerId, zoneId, gearIds: ids },
      outcome: { gearIds: ids },
      consequences: {},
    });
    return ids;
  });
}

function applyGearWear(db: GameDatabase, worldId: string, scavengerId: string, wear: number, totalReductionPct = 0) {
  if (wear <= 0) return;
  const gear = db.db.prepare('SELECT id FROM gear_items WHERE world_id=? AND is_equipped_by=?').all(worldId, scavengerId) as any[];
  const clampedRedPct = Math.min(75, Math.max(0, totalReductionPct));
  const actualWear = Math.max(0, Math.round(wear * (1 - clampedRedPct / 100)));
  if (actualWear <= 0) return;
  for (const g of gear) {
    db.db.prepare('UPDATE gear_items SET durability=MAX(0,durability-?) WHERE id=?').run(actualWear, g.id);
  }
}

export function applyAutonomyRiskCap(damage: number, hp: number, isFirstAutonomy: boolean, criticalOrDeathZone: boolean): number {
  if (!isFirstAutonomy || criticalOrDeathZone) return damage;
  return Math.min(damage, Math.max(0, hp - 31));
}
