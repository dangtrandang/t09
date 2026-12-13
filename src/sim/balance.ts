import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { DeterministicRng } from '../engine/rng.js';
import { scoreAutonomy, type AutonomyAction } from '../engine/autonomy.js';

const combat = YAML.parse(fs.readFileSync(path.resolve(process.cwd(), 'config/combat_p2.yaml'), 'utf8')) as any;
const actions: AutonomyAction[] = ['FIGHT', 'COUNTERMEASURE', 'RETREAT', 'NEGOTIATE'];
const traits = ['CAUTIOUS', 'PRAGMATIC', 'RECKLESS', 'LOYAL'];
const threats = ['mutant_beast', 'mutant_flora', 'roaming_raiders'] as const;

type Metric = {
  survived: number;
  hpLost: number;
  staminaExtra: number;
  gearDamage: number;
  supplies: number;
  zoneLoot: number;
  exclusiveReward: number;
  threat: number;
  trust: number;
};

function sample(seed: string, index: number, action: AutonomyAction, zoneTier: number, threatLevel: number): Metric {
  const rng = new DeterministicRng(seed);
  const threatId = threats[index % threats.length];
  const tierMult = [1, 1.0, 1.35, 1.75, 2.2][Math.max(1, Math.min(4, zoneTier))] ?? 1.0;
  const rating = Math.round(Number(combat.threat_ratings[threatId] ?? 36) * tierMult);
  const scavPower = 20 + rng.int(0, 14, 'sim-power', String(index), 0);
  const baseZoneLoot = 2 + zoneTier;
  let hpLost = 0;
  let staminaExtra = 0;
  let gearDamage = 0;
  let supplies = 0;
  let zoneLoot = baseZoneLoot;
  let exclusiveReward = 0;
  let pressure = 0;
  let trust = 0;

  if (action === 'FIGHT') {
    const effPower = scavPower * Number(combat.tactics.FIGHT.force_mult ?? 1.15);
    const riskMult = Number(combat.tactics.FIGHT.risk_mult ?? 1.10);
    const deficit = Math.max(0, rating * riskMult - effPower * 0.82);
    const baseFloor = 10 + (zoneTier - 1) * 5;
    hpLost = Math.max(8, Math.round(baseFloor + deficit * 0.72 + rng.int(-3, 12, 'sim-fight-var', String(index), 0)));
    gearDamage = rng.int(5, 9, 'sim-fight-gear', String(index), 0) + (zoneTier - 1);
    supplies = 0;
    zoneLoot = Math.round(baseZoneLoot * 1.2);
    const rew = combat.rewards_on_victory[threatId];
    for (const [k, [mn, mx]] of Object.entries(rew.items ?? {}) as [string, [number, number]][]) {
      exclusiveReward += rng.int(mn, mx, `sim-rew-${k}`, String(index), 0);
    }
    if (rng.next('sim-fight-drop', String(index), 0) < Number(rew.gear_drop_chance ?? 0)) exclusiveReward += 2;
    pressure = 5;
  } else if (action === 'COUNTERMEASURE') {
    hpLost = Math.max(2, Math.round(3 * Number(combat.tactics.COUNTERMEASURE.risk_mult ?? 0.6) + 1));
    gearDamage = 0;
    const cost = combat.tactics.COUNTERMEASURE.costs[threatId];
    supplies = Object.values(cost.items ?? {}).reduce((a: number, v: any) => a + Number(v), 0) + (Number(cost.power ?? 0) > 0 ? 1 : 0);
    zoneLoot = baseZoneLoot;
    exclusiveReward = 1 + (threatId !== 'roaming_raiders' && rng.next('sim-cm-crystal', String(index), 0) < 0.5 ? 1 : 0);
    if (rng.next('sim-cm-drop', String(index), 1) < Number(combat.rewards_on_victory[threatId].gear_drop_chance ?? 0) * 0.5) exclusiveReward += 2;
    pressure = -10;
  } else if (action === 'RETREAT') {
    hpLost = 3 + rng.int(0, 3, 'sim-retreat-hp', String(index), 0);
    staminaExtra = 10;
    gearDamage = 0;
    supplies = 0;
    zoneLoot = Math.floor(baseZoneLoot * 0.25);
    exclusiveReward = 0;
    pressure = threatId === 'mutant_flora' ? 0 : 3;
  } else {
    // NEGOTIATE
    if (threatId !== 'roaming_raiders') {
      // Invalid target penalty when attempting blind negotiation on beasts/flora
      hpLost = 10 + rng.int(0, 8, 'sim-neg-fail', String(index), 0);
      supplies = 1;
      zoneLoot = Math.floor(baseZoneLoot * 0.5);
      exclusiveReward = 0;
      pressure = 4;
    } else {
      hpLost = 0;
      gearDamage = 0;
      supplies = 2; // canned_food + clean_water
      zoneLoot = Math.round(baseZoneLoot * 0.8);
      exclusiveReward = 0;
      pressure = -8;
      trust = 3;
    }
  }

  return {
    survived: hpLost < 100 && threatLevel < 999 ? 1 : 0,
    hpLost,
    staminaExtra,
    gearDamage,
    supplies,
    zoneLoot,
    exclusiveReward,
    threat: pressure,
    trust,
  };
}

function mean(items: Metric[], key: keyof Metric) {
  return items.reduce((n, x) => n + x[key], 0) / items.length;
}

function strategyAudit(count: number) {
  const rows = actions.map(action => {
    const data: Metric[] = [];
    for (let i = 0; i < count; i += 1) {
      const tier = 1 + (i % 4);
      const threat = 5 + ((i * 37) % 80);
      data.push(sample('T09-BALANCE-M12', i, action, tier, threat));
    }
    return {
      action,
      survival: mean(data, 'survived') * 100,
      hp: mean(data, 'hpLost'),
      staminaExtra: mean(data, 'staminaExtra'),
      gear: mean(data, 'gearDamage'),
      supplies: mean(data, 'supplies'),
      zoneLoot: mean(data, 'zoneLoot'),
      exclusive: mean(data, 'exclusiveReward'),
      threat: mean(data, 'threat'),
      trust: mean(data, 'trust'),
    };
  });
  const axes = ['survival', 'hp', 'staminaExtra', 'gear', 'supplies', 'zoneLoot', 'exclusive', 'threat', 'trust'];
  const dominates = (a: any, b: any) =>
    a.survival >= b.survival &&
    a.hp <= b.hp &&
    a.staminaExtra <= b.staminaExtra &&
    a.gear <= b.gear &&
    a.supplies <= b.supplies &&
    a.zoneLoot >= b.zoneLoot &&
    a.exclusive >= b.exclusive &&
    a.threat <= b.threat &&
    a.trust >= b.trust &&
    axes.some(k => a[k] !== b[k]);
  const dominators = rows.filter(a => rows.every(b => a === b || dominates(a, b))).map(x => x.action);
  return { rows, dominators };
}

function autonomyAudit(count: number) {
  return traits.map(trait => {
    const tally: Record<AutonomyAction, number> = { FIGHT: 0, COUNTERMEASURE: 0, RETREAT: 0, NEGOTIATE: 0 };
    let alive = 0;
    let injured = 0;
    let dead = 0;
    for (let i = 0; i < count; i += 1) {
      const hp = 20 + ((i * 17) % 81);
      const threat = (i * 31) % 101;
      const supplies = (i * 7) % 6;
      const threatId = threats[i % threats.length];
      const availableActions: AutonomyAction[] = ['FIGHT', 'RETREAT'];
      if (supplies >= 2) availableActions.push('COUNTERMEASURE');
      if (threatId === 'roaming_raiders' && supplies >= 2) availableActions.push('NEGOTIATE');
      const d = scoreAutonomy({
        trait,
        hp,
        supplies,
        threat,
        directiveBias: {},
        rng: new DeterministicRng('T09-BALANCE-M12'),
        key: `${trait}:${i}`,
        decisionCount: i,
        availableActions,
      });
      tally[d.action] += 1;
      const outcome = sample('T09-BALANCE-M12', i, d.action, 1 + (i % 4), threat);
      if (!outcome.survived) dead += 1;
      else {
        alive += 1;
        if (outcome.hpLost >= 20) injured += 1;
      }
    }
    return {
      trait,
      ...tally,
      alive: (alive / count) * 100,
      injured: (injured / count) * 100,
      dead: (dead / count) * 100,
      approveMorale: +2,
      reprimandMorale: -2,
      approveBias: +1,
      reprimandBias: -1,
    };
  });
}

export function runBalanceSimulation(count = 1000): string {
  const strategy = strategyAudit(count);
  const autonomy = autonomyAudit(count);
  const out: string[] = [];
  out.push(`T09 BALANCE SIMULATOR (M12) — fixed seed T09-BALANCE-M12 — ${count.toLocaleString('en-US')} scenarios per strategy/trait`);
  out.push('STRATEGY COMPARISON');
  out.push('Action           Survival%  Avg HP  Stam-  Gear  Supplies  ZoneLoot  Exclusive  Threat Δ  Trust Δ');
  for (const r of strategy.rows) {
    out.push(
      `${r.action.padEnd(16)} ${r.survival.toFixed(1).padStart(8)} ${r.hp.toFixed(2).padStart(7)} ${r.staminaExtra.toFixed(1).padStart(6)} ${r.gear.toFixed(2).padStart(5)} ${r.supplies.toFixed(2).padStart(9)} ${r.zoneLoot.toFixed(2).padStart(9)} ${r.exclusive.toFixed(2).padStart(10)} ${r.threat.toFixed(2).padStart(9)} ${r.trust.toFixed(2).padStart(8)}`
    );
  }
  out.push(
    `Dominance audit: ${strategy.dominators.length ? `dominant strategy across tracked axes: ${strategy.dominators.join(', ')}` : 'no strategy is dominant across all tracked axes'}`
  );
  out.push('AUTONOMY TRAIT AUDIT');
  out.push('Trait       FIGHT  COUNTER  RETREAT  NEGOTIATE  Alive%  Injured%  Dead%  Approve Morale/Bias  Reprimand Morale/Bias');
  for (const r of autonomy) {
    out.push(
      `${r.trait.padEnd(11)} ${String(r.FIGHT).padStart(5)} ${String(r.COUNTERMEASURE).padStart(8)} ${String(r.RETREAT).padStart(8)} ${String(r.NEGOTIATE).padStart(10)} ${r.alive.toFixed(1).padStart(7)} ${r.injured.toFixed(1).padStart(9)} ${r.dead.toFixed(1).padStart(6)} ${String(r.approveMorale).padStart(9)}/${r.approveBias} ${String(r.reprimandMorale).padStart(10)}/${r.reprimandBias}`
    );
  }
  out.push('Feedback changes: APPROVE morale +2 / selected-action bias +1; REPRIMAND morale -2 / selected-action bias -1; DISMISS 0 / 0.');
  return out.join('\n');
}
