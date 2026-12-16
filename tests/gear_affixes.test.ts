import { describe, expect, it } from 'vitest';
import { rollInstancedGear } from '../src/engine/expedition.js';
import { DeterministicRng } from '../src/engine/rng.js';

describe('slot-appropriate dropped gear affixes', () => {
  it('always gives weapons combat power and keeps unrelated utility stats off them', () => {
    for (let i = 0; i < 100; i += 1) {
      const gear = rollInstancedGear(new DeterministicRng(`weapon-${i}`), `weapon-${i}`, 3);
      if (gear.slot !== 'weapon') continue;
      expect(gear.affixes.combat_power).toBeGreaterThan(0);
      expect(gear.affixes).not.toHaveProperty('loot_bonus');
      expect(gear.affixes).not.toHaveProperty('rare_find');
      expect(gear.affixes).not.toHaveProperty('rad_resist');
    }
  });

  it('gives boots evasion or movement speed, never combat power', () => {
    let bootsCount = 0;
    for (let i = 0; i < 200; i += 1) {
      const gear = rollInstancedGear(new DeterministicRng(`boots-${i}`), `boots-${i}`, 3);
      if (gear.slot !== 'boots') continue;
      bootsCount += 1;
      expect(Number(gear.affixes.evasion ?? 0) > 0 || Number(gear.affixes.speed_boost ?? 0) < 0).toBe(true);
      expect(gear.affixes).not.toHaveProperty('combat_power');
    }
    expect(bootsCount).toBeGreaterThan(0);
  });

  it('keeps generated affix count within rarity limits and is deterministic', () => {
    const seed = 'stable-gear-drop';
    const first = rollInstancedGear(new DeterministicRng(seed), seed, 4);
    const second = rollInstancedGear(new DeterministicRng(seed), seed, 4);
    expect(second).toEqual(first);
    const limits: Record<string, [number, number]> = {
      common: [1, 1], uncommon: [2, 2], rare: [2, 3], epic: [3, 4],
    };
    const [min, max] = limits[first.rarity];
    expect(Object.keys(first.affixes).length).toBeGreaterThanOrEqual(min);
    expect(Object.keys(first.affixes).length).toBeLessThanOrEqual(max);
  });
});
