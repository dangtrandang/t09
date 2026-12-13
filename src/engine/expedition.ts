import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { GameDatabase } from '../db/connection.js';
import { EventLedger } from './ledger.js';
import { DeterministicRng } from './rng.js';
import { getActionLocks } from './heartbeat.js';
import { addThreatPressure, reduceThreatPressure } from './crisis.js';
import { discoverBlindVault } from './world.js';
import { getPerkEffectSum, parsePerks } from './station.js';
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

export type EnemyMutationRank = 'COMMON' | 'ELITE' | 'ALPHA';
export const ENEMY_MUTATION_RANKS: Record<EnemyMutationRank, { label: string; raiderLabel: string; powerMult: number; crystalChance: number; bonusSecondCrystalChance: number }> = {
  COMMON: { label: 'Cá thể Thường', raiderLabel: 'Toán tuần tra', powerMult: 1.0, crystalChance: 0.15, bonusSecondCrystalChance: 0 },
  ELITE: { label: 'Biến dị nặng', raiderLabel: 'Đội tinh nhuệ', powerMult: 1.45, crystalChance: 0.45, bonusSecondCrystalChance: 0 },
  ALPHA: { label: 'Đầu đàn dị biến', raiderLabel: 'Đội xung kích đầu sỏ', powerMult: 1.95, crystalChance: 0.85, bonusSecondCrystalChance: 0.35 },
};
export const ZONE_POLLUTION_RANK_WEIGHTS: Record<number, { common: number; elite: number; alpha: number }> = {
  1: { common: 72, elite: 23, alpha: 5 },
  2: { common: 50, elite: 36, alpha: 14 },
  3: { common: 28, elite: 44, alpha: 28 },
  4: { common: 15, elite: 38, alpha: 47 },
};
const ZONE_HAZARD_MULT: Record<number, number> = { 1: 1.0, 2: 1.1, 3: 1.2, 4: 1.3 };

export function rollEnemyMutationRank(zoneTier: number, rng: DeterministicRng, expId: string): EnemyMutationRank {
  const w = ZONE_POLLUTION_RANK_WEIGHTS[Math.max(1, Math.min(4, Math.round(zoneTier || 1)))] ?? ZONE_POLLUTION_RANK_WEIGHTS[1];
  const roll = rng.int(1, 100, 'enemy-mutation-rank', expId, 0);
  if (roll <= w.common) return 'COMMON';
  if (roll <= w.common + w.elite) return 'ELITE';
  return 'ALPHA';
}
function getEnemyRankLabel(rank: EnemyMutationRank, threatId: string): string {
  const def = ENEMY_MUTATION_RANKS[rank] ?? ENEMY_MUTATION_RANKS.COMMON;
  return threatId === 'roaming_raiders' ? def.raiderLabel : def.label;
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

export function calcScavengerProfile(db: GameDatabase, worldId: string, scav: any, zone?: any, threatId?: string) {
  const gear = db.db.prepare('SELECT * FROM gear_items WHERE world_id=? AND is_equipped_by=? AND durability>0').all(worldId, scav.id) as any[];
  const bgMod = backgrounds[scav.background_id]?.modifiers ?? {};
  const perks = parsePerks(scav.passive_perks_json);

  const affixSum = (key: string) => {
    const cap = Number(gearCfg.affixes?.[key]?.cap ?? 999);
    const total = gear.reduce((n, g) => n + Number(parsed<Record<string, number>>(g.affixes_json, {})[key] ?? 0), 0);
    return cap < 0 ? Math.max(cap, total) : Math.min(cap, total);
  };

  const gearPower = affixSum('combat_power');
  const gearEvasion = affixSum('evasion');
  const gearRadResist = affixSum('rad_resist');
  const gearLoot = affixSum('loot_bonus');
  const gearSpeed = affixSum('speed_boost');
  const gearDurSave = affixSum('durability_save');

  const baseCombatPower = Number(scav.base_combat_power ?? 20);
  const perkCombatPower = getPerkEffectSum(perks, 'flat_combat_power');
  const rawPower = baseCombatPower + gearPower + perkCombatPower;
  let powerPct = Number(bgMod.combat_power_pct ?? 0);
  if (threatId === 'mutant_beast') powerPct += getPerkEffectSum(perks, 'beast_power_pct');
  if (threatId === 'mutant_flora') powerPct += getPerkEffectSum(perks, 'flora_power_pct');
  const combatPower = Math.max(8, Math.round(rawPower * (1 + powerPct / 100)));

  const evasion = Math.min(60, gearEvasion + Number(bgMod.ambush_evasion_pct ?? 0));
  const radResist = Math.max(-20, Math.min(85, gearRadResist + Number(bgMod.bio_rad_resist_pct ?? 0) + getPerkEffectSum(perks, 'bio_rad_resist_pct')));
  const climbingPct = zone?.needs_climbing ? Number(bgMod.climbing_time_pct ?? 0) : 0;
  const speedPct = Math.max(-50, Math.min(40, Number(scav.speed_pct ?? 0) + gearSpeed + Number(bgMod.expedition_time_pct ?? 0) + climbingPct + getPerkEffectSum(perks, 'expedition_time_pct')));
  const lootBonusPct = Math.max(0, Number(scav.loot_bonus_pct ?? 0) + gearLoot + getPerkEffectSum(perks, 'loot_bonus_pct'));
  const electricLootBonusPct = Number(bgMod.electric_loot_bonus_pct ?? 0);
  const extraLootSlots = Number(bgMod.extra_loot_slots ?? 0);
  const substationRiskPct = zone?.id === 'power_substation' ? Number(bgMod.substation_risk_reduction_pct ?? 0) : 0;
  const riskReductionPct = substationRiskPct + getPerkEffectSum(perks, 'risk_reduction_pct');
  const wearReductionPct = Math.min(75, Number(bgMod.durability_wear_reduction_pct ?? 0) + getPerkEffectSum(perks, 'durability_wear_reduction_pct') + gearDurSave);
  const staminaCostReduction = getPerkEffectSum(perks, 'stamina_cost_reduction');
  const crystalDropBonusPct = getPerkEffectSum(perks, 'crystal_drop_bonus_pct');
  const combatDmgReductionPct = getPerkEffectSum(perks, 'combat_damage_reduction_pct');
  const retreatLootKeepPct = Math.min(70, 25 + getPerkEffectSum(perks, 'retreat_loot_keep_pct'));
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
  };
}

function rollWeightedThreat(zone: any, rng: DeterministicRng, key: string): string {
  const entries = Object.entries(zone.threat_exposure ?? {}).filter(([, w]) => Number(w) > 0) as [string, number][];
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
  const affixKeys = Object.keys(gearCfg.affixes);
  const affixCount = rng.int(rDef.affix_min, rDef.affix_max, 'gear-affix-count', seedKey, 2);
  const picked: string[] = [];
  const affixes: Record<string, number> = {};
  for (let i = 0; i < affixCount; i += 1) {
    const pool = affixKeys.filter(k => !picked.includes(k));
    if (!pool.length) break;
    const k = rng.pick(pool, 'gear-affix', seedKey, 10 + i);
    picked.push(k);
    const def = gearCfg.affixes[k];
    affixes[k] = rng.int(def.min, def.max, 'gear-affix-val', seedKey, 20 + i);
  }
  const names = GEAR_NAMES[slot]?.[rarity] ?? ['Trang bị thực địa'];
  const name = rng.pick(names, 'gear-name', seedKey, 3);
  const id = `gear-${rng.uint32('gear-id', seedKey, 4).toString(16)}`;
  return { id, slot, name, rarity, durability: rDef.max_durability, max_durability: rDef.max_durability, affixes };
}

function getNegotiateCost(db: GameDatabase, worldId: string) {
  const base = combat.tactics.NEGOTIATE?.costs?.roaming_raiders ?? { items: { canned_food: 1, clean_water: 1 }, power: 0 };
  const crowTrust = Number((db.db.prepare("SELECT trust_score FROM external_npcs WHERE world_id=? AND npc_id='red_crow'").get(worldId) as any)?.trust_score ?? 0);
  const itemsCost: Record<string, number> = { ...(base.items ?? {}) };
  if (crowTrust >= 25 && itemsCost.clean_water) {
    delete itemsCost.clean_water;
  } else if (crowTrust <= -25) {
    itemsCost.clean_water = (itemsCost.clean_water ?? 0) + 1;
  }
  return { items: itemsCost, power: Number(base.power ?? 0), crowTrust };
}

function scaledEnemyRating(threatId: string, zoneTier: number, weatherCombatPct: number, enemyRank: EnemyMutationRank = 'COMMON'): number {
  const baseRating = Number(combat.threat_ratings[threatId] ?? 36);
  const rankMult = ENEMY_MUTATION_RANKS[enemyRank]?.powerMult ?? 1.0;
  const hazardMult = ZONE_HAZARD_MULT[Math.max(1, Math.min(4, Math.round(zoneTier || 1)))] ?? 1.0;
  return Math.max(12, Math.round(baseRating * rankMult * hazardMult * (1 + weatherCombatPct / 100)));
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
  const enemyRank: EnemyMutationRank =
    pending.enemyRank && pending.enemyRank in ENEMY_MUTATION_RANKS
      ? pending.enemyRank
      : rollEnemyMutationRank(zoneTier, new DeterministicRng(exp.seed || exp.id), exp.id);
  const enemyRankLabel = getEnemyRankLabel(enemyRank, threatId);
  const rating = scaledEnemyRating(threatId, zoneTier, weatherCombatPct, enemyRank);
  const profile = calcScavengerProfile(db, worldId, scav, zone, threatId);
  const enemyCrystalChancePct =
    threatId === 'mutant_beast' || threatId === 'mutant_flora'
      ? Math.min(95, Math.round((ENEMY_MUTATION_RANKS[enemyRank].crystalChance * 100) * (1 + profile.crystalDropBonusPct / 100)))
      : 0;
  const floraWeatherRad =
    threatId === 'mutant_flora' && Number(cm.floraRadPct ?? 0) > 0
      ? Math.max(0, Math.round(Number(cm.floraRadPct) * 0.25 * (1 - profile.radResist / 100)))
      : 0;
  const effectivePower = Math.round(profile.combatPower * Number(combat.tactics.FIGHT?.force_mult ?? 1.15));
  const powerRatioLabel = effectivePower >= rating + 8 ? 'Áp đảo' : effectivePower >= rating - 8 ? 'Ngang sức' : 'Bất lợi';
  const estFightHp = estimateFightDamage(rating, profile, zoneTier);

  const counterCost = combat.tactics.COUNTERMEASURE?.costs?.[threatId] ?? { items: {}, power: 0 };
  const res = db.db.prepare('SELECT power FROM base_resources WHERE world_id=?').get(worldId) as any;
  const counterMissing: string[] = [];
  for (const [id, qty] of Object.entries(counterCost.items ?? {}) as [string, number][]) {
    const have = inventory(db, worldId, id);
    if (have < qty) counterMissing.push(`Thiếu ${itemLabel(id)} (${have}/${qty})`);
  }
  if (Number(counterCost.power ?? 0) > 0 && Number(res?.power ?? 0) < Number(counterCost.power)) {
    counterMissing.push(`Thiếu Điện (${res?.power ?? 0}/${counterCost.power})`);
  }
  const counterCostStr = [
    ...Object.entries(counterCost.items ?? {}).map(([id, q]) => `${itemLabel(id)} ×${q}`),
    ...(Number(counterCost.power ?? 0) > 0 ? [`Điện ×${counterCost.power}`] : []),
  ].join(', ');

  const negCost = getNegotiateCost(db, worldId);
  const negMissing: string[] = [];
  if (threatId !== 'roaming_raiders') negMissing.push('Chỉ áp dụng với Phiến Quân');
  else {
    for (const [id, qty] of Object.entries(negCost.items ?? {}) as [string, number][]) {
      const have = inventory(db, worldId, id);
      if (have < qty) negMissing.push(`Thiếu ${itemLabel(id)} (${have}/${qty})`);
    }
  }
  const negCostStr = Object.entries(negCost.items ?? {}).map(([id, q]) => `${itemLabel(id)} ×${q}`).join(', ');
  const primarySample = threatId === 'mutant_beast' ? itemLabel('mutant_tissue') : threatId === 'mutant_flora' ? itemLabel('mutant_herb') : itemLabel('battery_cell');
  const retreatLostPct = 100 - profile.retreatLootKeepPct;
  const retreatThreatNote = threatId === 'mutant_flora' ? '0 Đe dọa đuổi bám' : '+3 Đe dọa đuổi bám';

  return {
    threatId,
    threatName,
    enemyRank,
    enemyRankLabel,
    enemyCrystalChancePct,
    threatRating: rating,
    scavengerPower: effectivePower,
    powerRatioLabel,
    actions: {
      FIGHT: {
        available: true,
        disabledReason: null,
        rewardSummary: `Thu giữ chiến lợi phẩm từ ${threatName} (tỉ lệ vật tư hiếm tăng theo cấp khu vực)`,
        costRiskSummary: `Không tốn vật tư kho · Nguy cơ thương tích và hao mòn trang bị cao`,
      },
      COUNTERMEASURE: {
        available: counterMissing.length === 0,
        disabledReason: counterMissing[0] ?? null,
        rewardSummary: `Khắc chế trực tiếp ${threatName}, giảm nguy hiểm cho đội`,
        costRiskSummary: `Chi phí: ${counterCostStr || '0'}`,
      },
      RETREAT: {
        available: true,
        disabledReason: null,
        rewardSummary: `Ưu tiên rút đội về an toàn`,
        costRiskSummary: `Mất phần lớn chiến lợi phẩm và tiêu hao thể lực khi thoát thân`,
      },
      NEGOTIATE: {
        available: negMissing.length === 0,
        disabledReason: negMissing[0] ?? null,
        rewardSummary: `Dùng vật tư đổi lấy đường lui hòa bình với Phiến Quân`,
        costRiskSummary: `Chi phí: ${negCostStr || 'Miễn phí'}${negCost.crowTrust >= 25 ? ' (Ưu đãi Quạ Đỏ)' : ''}`,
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
  const threat = Object.entries(zone.threat_exposure).reduce((a, [key, v]) => a + Number(v) + Number(weather.modifiers.threat_bias[key] ?? 0), 0);
  const maxStamina = Math.max(1, Number(scav.max_stamina ?? 100));
  const baseStaminaCap = res.food_stasis ? Math.min(60, maxStamina) : maxStamina;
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
  const itemAvailable = itemGate ? inventory(db, worldId, itemGate.item_id) : 0;
  const itemUnlocked = !itemGate || itemAvailable >= Number(itemGate.qty);
  const unlocked = radioLevel >= requiredRadioLevel && itemUnlocked;
  const blockReasons: string[] = [];
  if (radioLevel < requiredRadioLevel) blockReasons.push(`Cần nâng Trạm Radio lên cấp ${requiredRadioLevel} (hiện cấp ${radioLevel}).`);
  if (itemGate && itemAvailable < Number(itemGate.qty)) blockReasons.push(`Cần có ${itemGate.qty} ${itemGate.item_id} trong kho (hiện có ${itemAvailable}); vật phẩm không bị tiêu hao.`);
  if (res.food_stasis && zone.tier >= 3) blockReasons.push('Tê liệt Lương thực đang khóa khu vực cấp 3–4; cần hồi phục Lương thực lên từ 20.');
  if (Math.min(Number(scav.stamina), staminaCap) < staminaCost) blockReasons.push(`Thể lực chưa đủ: cần ${staminaCost}, hiện có ${scav.stamina}.`);
  if (scav.status !== 'IDLE') blockReasons.push('Nhân sự được chọn chưa sẵn sàng tại Trạm.');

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
    countermeasureAvailable: Object.keys(combat.tactics.COUNTERMEASURE.costs).some(
      t =>
        Number(zone.threat_exposure[t] ?? 0) > 0 &&
        Object.entries(combat.tactics.COUNTERMEASURE.costs[t].items ?? {}).every(([id, q]) => inventory(db, worldId, id) >= Number(q))
    ),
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

export function dispatchExpedition(db: GameDatabase, worldId: string, scavengerId: string, zoneId: string, nowUtcMs: number, weatherCode = 'CLEAR_SIGNAL') {
  const risk = previewExpedition(db, worldId, scavengerId, zoneId, weatherCode);
  if (risk.blocked) throw new Error(`Dispatch blocked: ${risk.locks.join(',') || 'zone locked by prerequisites'}`);
  return db.transaction(() => {
    const scav = db.db.prepare('SELECT * FROM scavengers WHERE id=? AND world_id=?').get(scavengerId, worldId) as any;
    if (scav.status !== 'IDLE') throw new Error('Scavenger must be IDLE');
    const stamina = Math.min(Number(scav.stamina), risk.staminaCap);
    if (stamina < risk.staminaCost) throw new Error('Insufficient stamina');
    const id = `exp-${new DeterministicRng(worldSeed(db, worldId)).uint32('expedition', `${scavengerId}:${nowUtcMs}`, 0).toString(16)}`;
    const duration = risk.durationMin * 60_000;
    const seed = `${worldSeed(db, worldId)}:${id}`;
    db.db
      .prepare('INSERT INTO expeditions(id,world_id,scavenger_id,zone_id,phase,started_at_utc_ms,total_duration_ms,seed,log_json,remaining_trip_ms,eta_return_utc_ms) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
      .run(
        id,
        worldId,
        scavengerId,
        zoneId,
        'TRAVELING_OUT',
        nowUtcMs,
        duration,
        seed,
        JSON.stringify([{ at: nowUtcMs, type: 'DISPATCH', risk, weatherCode, scavenger: { hp: Number(scav.hp), stamina: Number(scav.stamina), morale: Number(scav.morale), radiation: Number(scav.radiation) } }]),
        0,
        nowUtcMs + duration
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

export function advanceExpedition(db: GameDatabase, expeditionId: string, nowUtcMs: number): any {
  const e = db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(expeditionId) as any;
  if (!e) throw new Error(`Unknown expedition ${expeditionId}`);
  if (e.phase === 'WAITING_ORDER' || e.phase === 'ARRIVED_WAIT_CLAIM' || e.phase === 'FAILED_DEAD' || e.phase === 'COMPLETED') return e;
  const started = Number(e.started_at_utc_ms),
    duration = Number(e.total_duration_ms),
    encounterAt = started + duration * 0.3,
    returnAt = started + duration * 0.7,
    eta = Number(e.eta_return_utc_ms) || started + duration,
    log = parsed<any[]>(e.log_json, []);
  let phase = e.phase;

  if (phase === 'TRAVELING_OUT' && nowUtcMs >= encounterAt) {
    phase = 'EXPLORING';
    const zone = cfg.zones[e.zone_id];
    const rng = new DeterministicRng(e.seed);
    if (rng.next('encounter', e.id, 0) < zone.encounter_chance) {
      const threatId = rollWeightedThreat(zone, rng, e.id);
      const enemyRank = rollEnemyMutationRank(Number(zone.tier ?? 1), rng, e.id);
      const deadline = encounterAt + 12 * HOUR;
      const remaining = Math.max(0, eta - encounterAt);
      db.db
        .prepare("UPDATE expeditions SET phase='WAITING_ORDER',waiting_type='FIELD',paused_at_utc_ms=?,waiting_deadline_utc_ms=?,remaining_trip_ms=?,eta_return_utc_ms=?,pending_event_json=?,log_json=? WHERE id=?")
        .run(
          encounterAt,
          deadline,
          remaining,
          0,
          JSON.stringify({ kind: 'ENCOUNTER', zoneId: e.zone_id, threatId, enemyRank, threatExposure: zone.threat_exposure }),
          JSON.stringify([...log, { at: encounterAt, type: 'ENCOUNTER_TRIGGERED', threatId, enemyRank }]),
          e.id
        );
      new EventLedger(db).append({
        worldId: e.world_id,
        eventType: 'EXPEDITION_ENCOUNTER',
        actorType: 'SYSTEM',
        occurredAtUtcMs: encounterAt,
        seed: e.seed,
        summaryShort: `Encounter ${threatId} at ${e.zone_id}`,
        facts: { expeditionId: e.id, zoneId: e.zone_id, threatId, deadlineUtcMs: deadline },
        outcome: { waitingType: 'FIELD' },
        consequences: {},
      });
      return db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(e.id);
    }
  }

  if (phase === 'EXPLORING' && nowUtcMs >= returnAt) {
    phase = 'RETURNING';
    const vault = discoverBlindVault(db, e.world_id, e.id, cfg.zones[e.zone_id].tier, returnAt);
    if (vault) {
      const deadline = returnAt + 24 * HOUR;
      const remaining = Math.max(0, eta - returnAt);
      db.db
        .prepare("UPDATE expeditions SET phase='WAITING_ORDER',waiting_type='STRATEGIC',paused_at_utc_ms=?,waiting_deadline_utc_ms=?,remaining_trip_ms=?,eta_return_utc_ms=?,pending_event_json=? WHERE id=?")
        .run(returnAt, deadline, remaining, 0, JSON.stringify({ kind: 'BLIND_VAULT', entryId: vault.id }), e.id);
      return db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(e.id);
    }
  }

  if (phase === 'RETURNING' && nowUtcMs >= eta) {
    phase = 'ARRIVED_WAIT_CLAIM';
    const zone = cfg.zones[e.zone_id];
    const scav = db.db.prepare('SELECT * FROM scavengers WHERE id=?').get(e.scavenger_id) as any;
    const profile = scav ? calcScavengerProfile(db, e.world_id, scav, { id: e.zone_id, ...zone }) : null;
    const rng = new DeterministicRng(e.seed);
    const encOutcome = parsed<any>(e.outcome_json, null);
    const lootMultiplier = typeof encOutcome?.lootMultiplier === 'number' ? encOutcome.lootMultiplier : 1;
    const existingBonusLoot = parsed<Array<{ item_id: string; qty: number; source?: string }>>(e.staged_loot_json, []);

    const baseRolls = Math.max(1, 2 + (profile?.extraLootSlots ?? 0));
    const dispatchEntry = log.find((x: any) => x.type === 'DISPATCH');
    const weatherLootPct = Number(getWeatherModifiers(dispatchEntry?.weatherCode).loot_bonus_pct ?? 0);
    const zoneLoot: Array<{ item_id: string; qty: number }> = [];
    for (let r = 0; r < baseRolls; r += 1) {
      const item = weightedLoot(zone, rng, e.id, r);
      let bonusMult = Math.max(0.5, 1 + (profile?.lootBonusPct ?? 0) / 100 + weatherLootPct / 100);
      if (ELECTRIC_ITEMS.has(item.item_id) && (profile?.electricLootBonusPct ?? 0) > 0) {
        bonusMult += (profile?.electricLootBonusPct ?? 0) / 100;
      }
      const scaled = Math.floor(item.qty * bonusMult * lootMultiplier);
      if (scaled > 0) zoneLoot.push({ item_id: item.item_id, qty: scaled });
      else if (lootMultiplier >= 0.5) zoneLoot.push({ item_id: item.item_id, qty: 1 });
      else if (lootMultiplier > 0 && r === 0 && rng.next('retreat-scrap', e.id, 0) < lootMultiplier) {
        zoneLoot.push({ item_id: item.item_id, qty: 1 });
      }
    }

    const merged = mergeLootEntries([...zoneLoot, ...existingBonusLoot]);
    db.db
      .prepare('UPDATE expeditions SET phase=?,staged_loot_json=?,log_json=? WHERE id=?')
      .run(phase, JSON.stringify(merged), JSON.stringify([...log, { at: returnAt, type: 'PHASE', phase: 'RETURNING' }, { at: eta, type: 'ARRIVED', loot: merged }]), e.id);
    db.db.prepare("UPDATE scavengers SET status='ARRIVED_WAIT_CLAIM',updated_at_utc_ms=? WHERE id=?").run(eta, e.scavenger_id);
    return db.db.prepare('SELECT * FROM expeditions WHERE id=?').get(e.id);
  }

  if (phase === e.phase) return e;
  db.db.prepare('UPDATE expeditions SET phase=?,log_json=? WHERE id=?').run(phase, JSON.stringify([...log, { at: phase === 'RETURNING' ? returnAt : encounterAt, type: 'PHASE', phase }]), e.id);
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
    const enemyRank: EnemyMutationRank =
      pending.enemyRank && pending.enemyRank in ENEMY_MUTATION_RANKS
        ? pending.enemyRank
        : rollEnemyMutationRank(zoneTier, rng, e.id);
    const rankDef = ENEMY_MUTATION_RANKS[enemyRank];
    const rating = scaledEnemyRating(threat, zoneTier, weatherCombatPct, enemyRank);
    const floraWeatherRad =
      threat === 'mutant_flora' && action !== 'NEGOTIATE' && Number(cm.floraRadPct ?? 0) > 0
        ? Math.max(0, Math.round(Number(cm.floraRadPct) * 0.25 * (1 - profile.radResist / 100)))
        : 0;
    const result: any = {
      action,
      threat,
      enemyRank,
      enemyRankLabel: getEnemyRankLabel(enemyRank, threat),
      hpDelta: 0,
      staminaDelta: 0,
      radiationDelta: floraWeatherRad,
      lootDelta: 0,
      lootMultiplier: 1,
      gearWear: 0,
      threatDelta: 0,
      bonusLoot: [] as Array<{ item_id: string; qty: number; source: string }>,
      droppedGear: null as any,
    };

    if (action === 'FIGHT') {
      const baseDmg = estimateFightDamage(rating, profile, zoneTier);
      const variance = rng.int(-3, 12, 'fight-dmg-var', e.id, 0);
      const critSpike = rating > profile.combatPower * 1.15 && rng.next('fight-crit', e.id, 3) < 0.35 ? Math.round(baseDmg * 0.45) : 0;
      const dmg = Math.max(8, baseDmg + variance + critSpike);
      result.hpDelta = -dmg;
      result.lootDelta = 2;
      result.lootMultiplier = 1.2;
      result.threatDelta = 5;
      result.gearWear = rng.int(gearCfg.durability_wear.combat_extra[0], gearCfg.durability_wear.combat_extra[1], 'gear-combat-wear', e.id, 0) + Math.max(0, zoneTier - 1);

      const rew = combat.rewards_on_victory?.[threat];
      if (rew) {
        for (const [itemId, [minQty, maxQty]] of Object.entries(rew.items ?? {}) as [string, [number, number]][]) {
          const qty = rng.int(minQty, maxQty, `victory-item-${itemId}`, e.id, 0);
          if (qty > 0) result.bonusLoot.push({ item_id: itemId, qty, source: 'victory' });
        }
        // Mutant crystal drops strictly depend on the enemy's Mutation Rank (COMMON 15% / ELITE 45% / ALPHA 85%), never Raiders
        if (threat === 'mutant_beast' || threat === 'mutant_flora') {
          const totalChance = Math.min(0.95, rankDef.crystalChance * (1 + profile.crystalDropBonusPct / 100));
          if (rng.next('victory-crystal-roll', e.id, 4) < totalChance) {
            const extraQty = rankDef.bonusSecondCrystalChance > 0 && rng.next('victory-crystal-extra', e.id, 5) < rankDef.bonusSecondCrystalChance ? 1 : 0;
            result.bonusLoot.push({ item_id: 'mutant_crystal', qty: 1 + extraQty, source: 'victory' });
          }
        }
        if (Number(rew.gear_drop_chance ?? 0) > 0 && rng.next('victory-gear', e.id, 2) < Number(rew.gear_drop_chance)) {
          result.droppedGear = rollInstancedGear(rng, `${e.id}:fight-gear`, zoneTier);
        }
      }
    } else if (action === 'COUNTERMEASURE') {
      const cost = combat.tactics.COUNTERMEASURE.costs[threat];
      if (!cost) throw new Error(`No countermeasure for threat ${threat}`);
      const cmSpent: SupplyEntryDelta[] = [];
      for (const [item, qty] of Object.entries(cost.items ?? {}) as [string, number][]) {
        const before = getInventoryQty(db, e.world_id, item);
        const r = db.db.prepare('UPDATE inventory_items SET quantity=quantity-? WHERE world_id=? AND item_id=? AND quantity>=?').run(qty, e.world_id, item, qty);
        if (!r.changes) throw new Error(`Insufficient ${item}`);
        cmSpent.push(makeItemDelta(item, -qty, before, before - qty));
      }
      if (Number(cost.power ?? 0) > 0) {
        const beforePower = getResourceSnapshot(db, e.world_id).power;
        const p = db.db.prepare('UPDATE base_resources SET power=power-? WHERE world_id=? AND power>=?').run(cost.power, e.world_id, cost.power);
        if (!p.changes) throw new Error('Insufficient power for countermeasure');
        cmSpent.push(makeResourceDelta('power', -Number(cost.power), beforePower, beforePower - Number(cost.power)));
      }
      if (cmSpent.length > 0) {
        recordSupplyLedger(db, {
          worldId: e.world_id,
          simTimestamp: nowUtcMs,
          sourceType: 'EXPEDITION',
          sourceId: e.id,
          sourceTitle: `Đối sách hiện trường · ${zone.name} (${scav.name})`,
          spent: cmSpent,
        });
      }
      result.hpDelta = -Math.max(2, Math.round(3 * Number(combat.tactics.COUNTERMEASURE.risk_mult ?? 0.6) + 1));
      result.lootDelta = 1;
      result.lootMultiplier = 1.0;
      result.threatDelta = -10;
      result.itemsSpent = cost.items;
      result.powerSpent = cost.power ?? 0;

      const primaryItem = threat === 'mutant_beast' ? 'mutant_tissue' : threat === 'mutant_flora' ? 'mutant_herb' : 'battery_cell';
      result.bonusLoot.push({ item_id: primaryItem, qty: 1, source: 'countermeasure' });
      const cmCrystalChance = Math.min(0.85, (rankDef.crystalChance * 0.5) * (1 + profile.crystalDropBonusPct / 100));
      if (threat !== 'roaming_raiders' && rng.next('cm-crystal', e.id, 1) < cmCrystalChance) {
        result.bonusLoot.push({ item_id: 'mutant_crystal', qty: 1, source: 'countermeasure' });
      }
      const gearChance = Number(combat.rewards_on_victory?.[threat]?.gear_drop_chance ?? 0) * 0.5;
      if (gearChance > 0 && rng.next('cm-gear', e.id, 2) < gearChance) {
        result.droppedGear = rollInstancedGear(rng, `${e.id}:cm-gear`, zoneTier);
      }
    } else if (action === 'RETREAT') {
      const grazeBase = 6 + (zoneTier - 1) * 3;
      const graze = Math.max(4, Math.round(grazeBase * (1 - Math.min(40, profile.evasion * 0.5) / 100)));
      result.hpDelta = -graze;
      result.staminaDelta = -10;
      result.gearWear = rng.int(2, 4, 'gear-retreat-wear', e.id, 0);
      result.lootDelta = -2;
      result.lootMultiplier = profile.retreatLootKeepPct / 100;
      result.threatDelta = threat === 'mutant_flora' ? 0 : 3;
    } else {
      if (threat !== 'roaming_raiders') throw new Error('NEGOTIATE is only valid against Raiders');
      const negCost = getNegotiateCost(db, e.world_id);
      const negSpent: SupplyEntryDelta[] = [];
      for (const [item, qty] of Object.entries(negCost.items ?? {}) as [string, number][]) {
        const before = getInventoryQty(db, e.world_id, item);
        const r = db.db.prepare('UPDATE inventory_items SET quantity=quantity-? WHERE world_id=? AND item_id=? AND quantity>=?').run(qty, e.world_id, item, qty);
        if (!r.changes) throw new Error(`Insufficient ${item}`);
        negSpent.push(makeItemDelta(item, -qty, before, before - qty));
      }
      if (negSpent.length > 0) {
        recordSupplyLedger(db, {
          worldId: e.world_id,
          simTimestamp: nowUtcMs,
          sourceType: 'EXPEDITION',
          sourceId: e.id,
          sourceTitle: `Thương lượng Phiến Quân · ${zone.name} (${scav.name})`,
          spent: negSpent,
        });
      }
      result.hpDelta = 0;
      result.lootDelta = 0;
      result.lootMultiplier = 0.8;
      result.trustDelta = 3;
      result.threatDelta = -8;
      result.itemsSpent = negCost.items;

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
    const nextRad = Math.min(100, Number(scav.radiation ?? 0) + floraWeatherRad);
    result.hpDelta = hp - Number(scav.hp);
    const injury = hp <= 0 ? 'DEAD' : hp <= 15 ? 'CRITICAL_INJURY' : hp <= 30 ? 'INJURED' : 'NONE';
    const dead = hp <= 0;
    db.db
      .prepare('UPDATE scavengers SET hp=?,stamina=?,radiation=?,status=?,injury_state=?,updated_at_utc_ms=? WHERE id=?')
      .run(hp, stamina, nextRad, dead ? 'DEAD' : 'ON_EXPEDITION', injury, nowUtcMs, e.scavenger_id);

    const gear = db.db.prepare('SELECT * FROM gear_items WHERE world_id=? AND is_equipped_by=?').all(e.world_id, e.scavenger_id) as any[];
    applyGearWear(db, e.world_id, e.scavenger_id, result.gearWear, profile.wearReductionPct);

    const ledger = new EventLedger(db);
    const commanderTags = !isAutonomy
      ? ((leadershipMapping[`commander_${action.toLowerCase()}`] ?? []) as any)
      : [];
    ledger.append({
      worldId: e.world_id,
      eventType: 'ENCOUNTER_RESOLVED',
      actorType: isAutonomy ? 'SCAVENGER' : 'COMMANDER',
      occurredAtUtcMs: nowUtcMs,
      seed: e.seed,
      summaryShort: `${action} vs ${threat} at ${e.zone_id}`,
      facts: { expeditionId, threat, action },
      outcome: result,
      consequences: { hp, stamina },
      leadershipTags: commanderTags,
    });

    if (dead) {
      const gearIds = gear.map(g => g.id);
      db.db.prepare('UPDATE gear_items SET is_equipped_by=NULL WHERE world_id=? AND is_equipped_by=?').run(e.world_id, e.scavenger_id);
      db.db
        .prepare('INSERT INTO corpse_beacons(id,world_id,scavenger_id,scavenger_name,zone_id,gear_ids_json,created_at_utc_ms,active) VALUES(?,?,?,?,?,?,?,1)')
        .run(`beacon-${e.id}`, e.world_id, e.scavenger_id, scav.name, e.zone_id, JSON.stringify(gearIds), nowUtcMs);
      db.db
        .prepare("UPDATE expeditions SET phase='FAILED_DEAD',outcome_json=?,waiting_deadline_utc_ms=NULL,pending_event_json=NULL,remaining_trip_ms=0 WHERE id=?")
        .run(JSON.stringify(result), e.id);
    } else {
      const waited = Math.max(0, nowUtcMs - Number(e.paused_at_utc_ms ?? nowUtcMs));
      const remaining = Math.max(0, Number(e.remaining_trip_ms) || Number(e.total_duration_ms) * 0.7);
      // RETREAT no longer receives a 50% speed shortcut
      const returnDuration = remaining;
      const nextPhase = pending.kind === 'BLIND_VAULT' ? 'RETURNING' : 'EXPLORING';
      const nextStarted = Number(e.started_at_utc_ms) + waited;
      const nextEta = nowUtcMs + returnDuration;
      const nextLog = [...parsed<any[]>(e.log_json, []), { at: nowUtcMs, type: 'ENCOUNTER_RESOLVED', result }, { at: nowUtcMs, type: 'PHASE', phase: nextPhase }];
      const prevStagedLoot = parsed<any[]>(e.staged_loot_json, []);
      const prevStagedGear = parsed<any[]>(e.staged_gear_json, []);
      const nextStagedLoot = mergeLootEntries([...prevStagedLoot, ...result.bonusLoot]);
      const nextStagedGear = result.droppedGear ? [...prevStagedGear, result.droppedGear] : prevStagedGear;
      db.db
        .prepare('UPDATE expeditions SET phase=?,started_at_utc_ms=?,eta_return_utc_ms=?,remaining_trip_ms=?,paused_at_utc_ms=NULL,waiting_deadline_utc_ms=NULL,pending_event_json=NULL,outcome_json=?,staged_loot_json=?,staged_gear_json=?,log_json=? WHERE id=?')
        .run(nextPhase, nextStarted, nextEta, returnDuration, JSON.stringify(result), JSON.stringify(nextStagedLoot), JSON.stringify(nextStagedGear), JSON.stringify(nextLog), e.id);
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
    const rawRadGain = Math.max(0, Number(zone.radiation_gain ?? 0) + Number(wMod.rad_per_leg_delta ?? 0));
    const radGain = Math.max(0, Math.round(rawRadGain * (1 - profile.radResist / 100)));
    const nextRad = Math.min(100, Number(scavBefore.radiation ?? 0) + radGain);
    const nextHp = Math.min(maxHp, Number(scavBefore.hp ?? 0) + profile.safeTripHpRegen);
    const moraleGain = BAD_WEATHERS.has(weatherCode) ? profile.badWeatherMoraleBonus : 0;
    const nextMorale = Math.min(100, Number(scavBefore.morale ?? 75) + moraleGain);

    db.db.prepare("UPDATE expeditions SET phase='COMPLETED' WHERE id=?").run(e.id);
    db.db
      .prepare("UPDATE scavengers SET status='IDLE',hp=?,radiation=?,morale=?,updated_at_utc_ms=?,last_recovery_at_utc_ms=?,recovery_hp_rem=0,recovery_stamina_rem=0,recovery_morale_rem=0,recovery_rad_rem=0 WHERE id=?")
      .run(nextHp, nextRad, nextMorale, nowUtcMs, nowUtcMs, e.scavenger_id);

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
      .filter(({ x }) => x.type === 'PHASE' || x.type === 'ENCOUNTER_TRIGGERED' || x.type === 'ENCOUNTER_RESOLVED')
      .map(({ x, index }) => ({
        at: Math.max(dispatchedAt, Number(x.at) || dispatchedAt),
        order: index + 1,
        text:
          x.type === 'PHASE'
            ? names[x.phase] || 'Tiếp tục hành trình'
            : x.type === 'ENCOUNTER_TRIGGERED'
              ? `Phát hiện ${threatsCfg[x.threatId]?.name || 'mối đe dọa'} trên đường đi`
              : (() => {
                  const actName = names[x.result?.action] || 'đối sách';
                  const drops = (x.result?.bonusLoot ?? []).map((b: any) => `${itemLabel(b.item_id)} ×${b.qty}`);
                  if (x.result?.droppedGear?.name) drops.push(`Trang bị: ${x.result.droppedGear.name}`);
                  return drops.length
                    ? `${actName} (${x.result?.hpDelta ?? 0} HP) · Thu giữ: ${drops.join(', ')}`
                    : `Đã xử lý tình huống: ${actName} (${x.result?.hpDelta ?? 0} HP)`;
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
      db.db.prepare('UPDATE gear_items SET is_equipped_by=NULL WHERE world_id=? AND id IN (SELECT value FROM json_each(?))').run(e.world_id, JSON.stringify(ids));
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
      db.db.prepare('UPDATE gear_items SET is_equipped_by=NULL WHERE id=? AND world_id=?').run(id, worldId);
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

function applyGearWear(db: GameDatabase, worldId: string, scavengerId: string, wear: number, extraReductionPct = 0) {
  if (wear <= 0) return;
  const gear = db.db.prepare('SELECT id,affixes_json FROM gear_items WHERE world_id=? AND is_equipped_by=?').all(worldId, scavengerId) as any[];
  for (const g of gear) {
    const aff = parsed<Record<string, number>>(g.affixes_json, {});
    const totalRedPct = Math.min(80, Number(aff.durability_save ?? 0) + extraReductionPct);
    const actualWear = Math.max(0, Math.round(wear * (1 - totalRedPct / 100)));
    db.db.prepare('UPDATE gear_items SET durability=MAX(0,durability-?) WHERE id=?').run(actualWear, g.id);
  }
}

export function applyAutonomyRiskCap(damage: number, hp: number, isFirstAutonomy: boolean, criticalOrDeathZone: boolean): number {
  if (!isFirstAutonomy || criticalOrDeathZone) return damage;
  return Math.min(damage, Math.max(0, hp - 31));
}
