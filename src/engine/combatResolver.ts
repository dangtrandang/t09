import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { DeterministicRng } from './rng.js';

const combatCfg = YAML.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'config/combat_p2.yaml'), 'utf8'),
) as any;

export interface EligibleDefender {
  id: string;
  name: string;
  hp: number;
  maxHp: number;
  baseCombatPower: number;
  gearCombatPower: number;
  equippedGearIds: string[];
}

export interface BuildingSlot {
  buildingId: string;
  level: number;
  condition: 'INTACT' | 'DAMAGED' | 'CONTAMINATED';
}

export interface BaseCombatInput {
  seed: string;
  crisisId: string;
  threatSystem: 'mutant_beast' | 'mutant_flora' | 'roaming_raiders' | string;
  severity: number;
  stage: 1 | 2;
  tactic: 'FIGHT' | 'COUNTERMEASURE' | 'RETREAT' | 'NEGOTIATE' | string;
  baseDefense: number;
  preparedMitigationPct: number;
  defenders: EligibleDefender[];
  assignedGuardCount: number;
  medicalResidentCount: number;
  buildings: BuildingSlot[];
  resources: { water: number; food: number; power: number };
}

export interface BaseCombatOutcome {
  outcomeTier: 'PEACEFUL_DEAL' | 'DECISIVE_HOLD' | 'CONTESTED_HOLD' | 'BREACHED_CONTAINED';
  layer1: {
    baseDefense: number;
    rawThreatScore: number;
    preparedMitigationPct: number;
    effectiveThreatScore: number;
    perimeterHoldRatio: number;
    defenseLoss: number;
    breachThreat: number;
  };
  layer2: {
    eligibleScavengerCount: number;
    assignedGuardCount: number;
    medicalResidentCount: number;
    activeDefenseForce: number;
    remainingThreat: number;
  };
  damagedBuilding: { buildingId: string; newCondition: 'DAMAGED' | 'CONTAMINATED' } | null;
  defenderImpacts: Array<{
    scavengerId: string;
    name: string;
    hpBefore: number;
    hpAfter: number;
    hpDelta: number;
    gearWear: number;
  }>;
  injureGuardResident: boolean;
  resourceLosses: Partial<Record<'water' | 'food' | 'power', number>>;
  bonusItems: Record<string, number>;
  summaryShort: string;
}

function tacticDef(tactic: string): { force_mult: number; risk_mult: number } {
  if (tactic === 'RETREAT') {
    return combatCfg.tactics?.RETREAT_FORTIFY ?? { force_mult: 0.75, risk_mult: 0.45 };
  }
  return combatCfg.tactics?.[tactic] ?? { force_mult: 1.0, risk_mult: 1.0 };
}

export function resolveBaseDefenseCombat(input: BaseCombatInput): BaseCombatOutcome {
  const rng = new DeterministicRng(input.seed);
  const hpFloor = Number(combatCfg.base_defender_hp_floor ?? 15);
  const baseRating = Number(combatCfg.threat_ratings?.[input.threatSystem] ?? 36);
  const sevStep = Number(combatCfg.severity_multiplier_step ?? 0.35);
  const severity = Math.max(1, Math.min(3, Math.round(input.severity || 1)));
  const stageMult = input.stage === 2 ? 1.2 : 1.0;
  const mitigationPct = Math.max(0, Math.min(60, Math.round(input.preparedMitigationPct || 0)));

  const rawThreatScore = Math.round(baseRating * (1 + (severity - 1) * sevStep) * stageMult);
  const effectiveThreatScore = Math.max(10, Math.round(rawThreatScore * (1 - mitigationPct / 100)));

  // Peaceful deal (NEGOTIATE) avoids combat completely
  if (input.tactic === 'NEGOTIATE') {
    return {
      outcomeTier: 'PEACEFUL_DEAL',
      layer1: {
        baseDefense: input.baseDefense,
        rawThreatScore,
        preparedMitigationPct: mitigationPct,
        effectiveThreatScore,
        perimeterHoldRatio: 1,
        defenseLoss: 0,
        breachThreat: 0,
      },
      layer2: {
        eligibleScavengerCount: input.defenders.length,
        assignedGuardCount: input.assignedGuardCount,
        medicalResidentCount: input.medicalResidentCount,
        activeDefenseForce: 0,
        remainingThreat: 0,
      },
      damagedBuilding: null,
      defenderImpacts: [],
      injureGuardResident: false,
      resourceLosses: {},
      bonusItems: {},
      summaryShort: 'Đàm phán thành công, cửa hầm an toàn không đổ máu.',
    };
  }

  const tDef = tacticDef(input.tactic);
  const forceMult = Number(tDef.force_mult ?? 1.0);
  const riskMult = Number(tDef.risk_mult ?? 1.0);

  // LAYER 1: Perimeter Defense (base_resources.defense vs effectiveThreatScore — NEVER summed with combat_power)
  const perimeterHoldRatio = Number(Math.min(1.5, input.baseDefense / Math.max(1, effectiveThreatScore)).toFixed(2));
  const rawDefenseLoss = Math.round(
    effectiveThreatScore * 0.2 * riskMult * Math.max(0.45, 1.15 - perimeterHoldRatio * 0.45),
  );
  const defenseLoss = Math.min(input.baseDefense, Math.max(2, rawDefenseLoss));
  const breachThreat = Math.max(0, Math.round(effectiveThreatScore - input.baseDefense * 0.78));

  // LAYER 2: Active Defense (IDLE eligible Scavengers + assignedGuardCount residents)
  const scavengerForce = input.defenders.reduce((sum, d) => sum + d.baseCombatPower + d.gearCombatPower, 0);
  const guardForce = Math.max(0, input.assignedGuardCount) * 14;
  const activeDefenseForce = Math.round((scavengerForce + guardForce) * forceMult);

  let outcomeTier: BaseCombatOutcome['outcomeTier'] = 'DECISIVE_HOLD';
  if (breachThreat > 0) {
    if (activeDefenseForce >= breachThreat * 1.1) {
      outcomeTier = 'DECISIVE_HOLD';
    } else if (activeDefenseForce >= breachThreat * 0.6) {
      outcomeTier = 'CONTESTED_HOLD';
    } else {
      outcomeTier = 'BREACHED_CONTAINED';
    }
  }

  // Building condition check (never lowers level, only INTACT -> DAMAGED / CONTAMINATED)
  let damagedBuilding: BaseCombatOutcome['damagedBuilding'] = null;
  const intactBuildings = input.buildings.filter((b) => b.condition === 'INTACT');
  if (intactBuildings.length > 0 && (perimeterHoldRatio < 0.85 || outcomeTier === 'BREACHED_CONTAINED')) {
    const baseDmgChance =
      outcomeTier === 'BREACHED_CONTAINED'
        ? 0.8
        : outcomeTier === 'CONTESTED_HOLD'
          ? 0.45
          : Math.max(0, (0.85 - perimeterHoldRatio) * 0.65);
    const finalDmgChance = Math.min(0.9, baseDmgChance * riskMult);
    const roll = rng.int(1, 100, 'base_bldg_dmg', input.crisisId, 0) / 100;
    if (roll <= finalDmgChance) {
      const preferredOrder =
        input.threatSystem === 'mutant_flora'
          ? ['water_purifier', 'hydroponic_garden', 'workbench', 'solar_grid', 'radio_station']
          : ['solar_grid', 'water_purifier', 'workbench', 'hydroponic_garden', 'radio_station'];
      const target =
        preferredOrder
          .map((id) => intactBuildings.find((b) => b.buildingId === id))
          .find(Boolean) ?? intactBuildings[0]!;
      damagedBuilding = {
        buildingId: target.buildingId,
        newCondition: input.threatSystem === 'mutant_flora' ? 'CONTAMINATED' : 'DAMAGED',
      };
    }
  }

  // Defender HP & gear impacts (Base Defender Safety: hp >= base_defender_hp_floor = 15)
  const medicReduction = Math.min(0.3, Math.max(0, input.medicalResidentCount) * 0.15);
  const baseInjury =
    outcomeTier === 'DECISIVE_HOLD' ? 4 : outcomeTier === 'CONTESTED_HOLD' ? 12 : 22;
  const defenderImpacts: BaseCombatOutcome['defenderImpacts'] = [];
  for (let i = 0; i < input.defenders.length; i++) {
    const d = input.defenders[i]!;
    const spread = rng.int(-2, 3, 'base_def_hp', input.crisisId, i);
    const rawDmg = Math.max(0, Math.round((baseInjury + spread) * riskMult * (1 - medicReduction)));
    const hpAfter = Math.max(hpFloor, d.hp - rawDmg);
    const hpDelta = hpAfter - d.hp;
    const gearWear =
      d.equippedGearIds.length > 0 && rawDmg > 0
        ? Math.max(2, Math.round((outcomeTier === 'DECISIVE_HOLD' ? 3 : 6) * riskMult))
        : 0;
    defenderImpacts.push({
      scavengerId: d.id,
      name: d.name,
      hpBefore: d.hp,
      hpAfter,
      hpDelta,
      gearWear,
    });
  }

  const injureGuardResident =
    outcomeTier === 'BREACHED_CONTAINED' &&
    input.assignedGuardCount > 0 &&
    rng.int(1, 100, 'guard_inj', input.crisisId, 0) <= Math.round(55 * (1 - medicReduction));

  // Resource losses clamped strictly so resources never go below Realchill Floor 10
  const resourceLosses: Partial<Record<'water' | 'food' | 'power', number>> = {};
  if (outcomeTier === 'CONTESTED_HOLD' || outcomeTier === 'BREACHED_CONTAINED') {
    const lossAmt = outcomeTier === 'BREACHED_CONTAINED' ? 6 : 3;
    const targetKey: 'water' | 'food' | 'power' =
      input.threatSystem === 'mutant_flora'
        ? 'water'
        : input.threatSystem === 'roaming_raiders'
          ? 'food'
          : 'power';
    const maxSafeLoss = Math.max(0, input.resources[targetKey] - 10);
    const actualLoss = Math.min(maxSafeLoss, lossAmt);
    if (actualLoss > 0) resourceLosses[targetKey] = actualLoss;
  }

  // Victory salvage rewards when holding decisively with FIGHT or COUNTERMEASURE
  const bonusItems: Record<string, number> = {};
  if (outcomeTier === 'DECISIVE_HOLD' && (input.tactic === 'FIGHT' || input.tactic === 'COUNTERMEASURE')) {
    const rew = combatCfg.rewards_on_victory?.[input.threatSystem]?.items ?? {};
    for (const [itemId, range] of Object.entries(rew) as [string, [number, number]][]) {
      const min = Number(range[0] ?? 0);
      const max = Number(range[1] ?? min);
      const qty = input.tactic === 'FIGHT' ? rng.int(min, max, 'base_rew', `${input.crisisId}:${itemId}`, 0) : Math.min(1, max);
      if (qty > 0) bonusItems[itemId] = qty;
    }
  }

  const tierVi: Record<BaseCombatOutcome['outcomeTier'], string> = {
    PEACEFUL_DEAL: 'Đàm phán thành công',
    DECISIVE_HOLD: 'Giữ vững tuyến phòng thủ',
    CONTESTED_HOLD: 'Đẩy lùi sau giằng co',
    BREACHED_CONTAINED: 'Vòng ngoài chọc thủng, chặn đứng trong hầm',
  };

  return {
    outcomeTier,
    layer1: {
      baseDefense: input.baseDefense,
      rawThreatScore,
      preparedMitigationPct: mitigationPct,
      effectiveThreatScore,
      perimeterHoldRatio,
      defenseLoss,
      breachThreat,
    },
    layer2: {
      eligibleScavengerCount: input.defenders.length,
      assignedGuardCount: input.assignedGuardCount,
      medicalResidentCount: input.medicalResidentCount,
      activeDefenseForce,
      remainingThreat: breachThreat,
    },
    damagedBuilding,
    defenderImpacts,
    injureGuardResident,
    resourceLosses,
    bonusItems,
    summaryShort: `${tierVi[outcomeTier]} (-${defenseLoss} Phòng thủ${damagedBuilding ? `, công trình ${damagedBuilding.buildingId} bị ${damagedBuilding.newCondition === 'CONTAMINATED' ? 'nhiễm bẩn' : 'hư hại'}` : ''}).`,
  };
}
