import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { GameDatabase } from '../db/connection.js';
import { DeterministicRng } from './rng.js';
import { EventLedger } from './ledger.js';

export type BestiaryRank = 'COMMON' | 'ELITE' | 'ALPHA' | 'APEX';

export interface BestiaryRankDef {
  label: string;
  raider_label: string;
  power_mult: number;
  crystal_fight_pct: number;
  crystal_cm_pct: number;
  bonus_crystal_chance: number;
  min_world_tier: number;
}

export interface BestiarySpeciesDef {
  id: string;
  name: string;
  threat_system: 'mutant_beast' | 'mutant_flora' | 'roaming_raiders';
  min_world_tier: number;
  base_power: number;
  zones: string[];
  traits: string[];
  weakness: string;
  habitat: string;
  drops: string[];
  lore: string;
}

const bestiaryCfg = YAML.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'config/bestiary.yaml'), 'utf8'),
) as { ranks: Record<BestiaryRank, BestiaryRankDef>; species: BestiarySpeciesDef[] };

const itemsCfg = YAML.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'config/items.yaml'), 'utf8'),
).items as Record<string, { name: string }>;

const RANK_ORDER: Record<BestiaryRank, number> = {
  COMMON: 1,
  ELITE: 2,
  ALPHA: 3,
  APEX: 4,
};

export function getBestiaryCatalog() {
  return bestiaryCfg;
}

export function getBestiaryRankDef(rank: BestiaryRank): BestiaryRankDef {
  return bestiaryCfg.ranks[rank] ?? bestiaryCfg.ranks.COMMON;
}

export function getBestiaryRankLabel(rank: BestiaryRank, threatSystem: string): string {
  const def = getBestiaryRankDef(rank);
  return threatSystem === 'roaming_raiders' ? def.raider_label : def.label;
}

export function getBestiarySpeciesById(speciesId: string): BestiarySpeciesDef | undefined {
  return bestiaryCfg.species.find((s) => s.id === speciesId);
}

export function rollEnemyMutationRank(
  zoneTier: number,
  worldTier: number,
  rng: DeterministicRng,
  seedKey: string,
): BestiaryRank {
  const wt = Math.max(1, Math.min(10, Math.floor(worldTier || 1)));
  const zt = Math.max(1, Math.min(4, Math.floor(zoneTier || 1)));
  const apexChance = wt >= 3 ? Math.min(22, (wt - 2) * 3 + Math.max(0, zt - 2) * 3) : 0;
  const alphaChance = Math.min(32, 7 + Math.max(0, zt - 1) * 4 + Math.max(0, wt - 1) * 2);
  const eliteChance = Math.min(42, 24 + Math.max(0, zt - 1) * 3 + Math.floor(wt * 1.2));
  const roll = rng.int(1, 100, 'bestiary-rank', seedKey, wt * 10 + zt);
  if (roll <= apexChance) return 'APEX';
  if (roll <= apexChance + alphaChance) return 'ALPHA';
  if (roll <= apexChance + alphaChance + eliteChance) return 'ELITE';
  return 'COMMON';
}

export function pickEncounterSpecies(
  threatSystem: string,
  zoneId: string,
  worldTier: number,
  rng: DeterministicRng,
  seedKey: string,
): BestiarySpeciesDef {
  const wt = Math.max(1, Math.min(10, Math.floor(worldTier || 1)));
  const bySystem = bestiaryCfg.species.filter((s) => s.threat_system === threatSystem);
  const eligible = bySystem.filter((s) => s.min_world_tier <= wt);
  const basePool = eligible.length > 0 ? eligible : bySystem.length > 0 ? bySystem : bestiaryCfg.species;
  const zoneMatches = basePool.filter((s) => s.zones.includes(zoneId));
  if (zoneMatches.length > 0) {
    // 80% chance to prefer native species of the zone, 20% chance for wandering species unlocked at current world tier
    if (basePool.length === zoneMatches.length || rng.int(1, 100, 'bestiary-zone-pref', seedKey, wt) <= 80) {
      return rng.pick(zoneMatches, 'bestiary-species-zone', seedKey, wt);
    }
  }
  return rng.pick(basePool, 'bestiary-species-any', seedKey, wt);
}

export function recordBestiaryEncounter(
  db: GameDatabase,
  worldId: string,
  speciesId: string,
  threatSystem: string,
  rank: BestiaryRank,
  zoneId: string,
  nowUtcMs: number,
): { newlyDiscovered: boolean; species: BestiarySpeciesDef | undefined } {
  const species = getBestiarySpeciesById(speciesId);
  if (!species) return { newlyDiscovered: false, species: undefined };
  const existing = db.db
    .prepare('SELECT * FROM bestiary_discoveries WHERE world_id=? AND species_id=?')
    .get(worldId, speciesId) as any;

  if (!existing) {
    db.db
      .prepare(
        `INSERT INTO bestiary_discoveries(
          world_id, species_id, threat_system, first_seen_utc_ms,
          encounters_count, defeats_count, highest_rank_seen, last_zone_id
        ) VALUES(?,?,?,?,1,0,?,?)`,
      )
      .run(worldId, speciesId, threatSystem, nowUtcMs, rank, zoneId);

    const worldSeed = String(
      (db.db.prepare('SELECT world_seed FROM worlds WHERE id=?').get(worldId) as any)?.world_seed ?? 'seed',
    );
    new EventLedger(db).append({
      worldId,
      eventType: 'BESTIARY_DISCOVERED',
      actorType: 'SYSTEM',
      occurredAtUtcMs: nowUtcMs,
      seed: worldSeed,
      summaryShort: `Ghi nhận sinh vật mới vào Sổ Tay: ${species.name}`,
      facts: { speciesId, name: species.name, threatSystem, rank, zoneId },
      outcome: { newlyDiscovered: true },
      consequences: {},
    });
    return { newlyDiscovered: true, species };
  }

  const prevRank = (existing.highest_rank_seen || 'COMMON') as BestiaryRank;
  const nextRank = RANK_ORDER[rank] > (RANK_ORDER[prevRank] ?? 1) ? rank : prevRank;
  db.db
    .prepare(
      `UPDATE bestiary_discoveries
       SET encounters_count=encounters_count+1, highest_rank_seen=?, last_zone_id=?
       WHERE world_id=? AND species_id=?`,
    )
    .run(nextRank, zoneId, worldId, speciesId);
  return { newlyDiscovered: false, species };
}

export function recordBestiaryDefeat(
  db: GameDatabase,
  worldId: string,
  speciesId: string,
  rank: BestiaryRank,
  zoneId: string,
  nowUtcMs: number,
): void {
  const species = getBestiarySpeciesById(speciesId);
  if (!species) return;
  const existing = db.db
    .prepare('SELECT highest_rank_seen FROM bestiary_discoveries WHERE world_id=? AND species_id=?')
    .get(worldId, speciesId) as any;
  if (!existing) {
    db.db
      .prepare(
        `INSERT INTO bestiary_discoveries(
          world_id, species_id, threat_system, first_seen_utc_ms,
          encounters_count, defeats_count, highest_rank_seen, last_zone_id
        ) VALUES(?,?,?,?,1,1,?,?)`,
      )
      .run(worldId, speciesId, species.threat_system, nowUtcMs, rank, zoneId);
    return;
  }
  const prevRank = (existing.highest_rank_seen || 'COMMON') as BestiaryRank;
  const nextRank = RANK_ORDER[rank] > (RANK_ORDER[prevRank] ?? 1) ? rank : prevRank;
  db.db
    .prepare(
      `UPDATE bestiary_discoveries
       SET defeats_count=defeats_count+1, highest_rank_seen=?, last_zone_id=?
       WHERE world_id=? AND species_id=?`,
    )
    .run(nextRank, zoneId, worldId, speciesId);
}

export function getBestiaryState(db: GameDatabase, worldId: string) {
  const rows = db.db
    .prepare('SELECT * FROM bestiary_discoveries WHERE world_id=?')
    .all(worldId) as any[];
  const byId = new Map<string, any>(rows.map((r) => [String(r.species_id), r]));

  const entries = bestiaryCfg.species.map((sp) => {
    const rec = byId.get(sp.id);
    if (!rec) {
      return {
        id: sp.id,
        discovered: false,
        name: '???',
        threat_system: sp.threat_system,
        min_world_tier: sp.min_world_tier,
        base_power: null as number | null,
        zones: [] as string[],
        traits: [] as string[],
        weakness: 'Chưa rõ — cần chạm trán thực địa để phân tích.',
        habitat: 'Chưa xác định',
        drops: [] as string[],
        drop_names: [] as string[],
        lore: 'Chưa có dữ liệu thực địa về chủng loài này. Hãy cử đội Scavenger khảo sát thêm các khu vực.',
        first_seen_utc_ms: null as number | null,
        encounters_count: 0,
        defeats_count: 0,
        highest_rank_seen: null as BestiaryRank | null,
        last_zone_id: null as string | null,
      };
    }
    return {
      id: sp.id,
      discovered: true,
      name: sp.name,
      threat_system: sp.threat_system,
      min_world_tier: sp.min_world_tier,
      base_power: sp.base_power,
      zones: sp.zones,
      traits: sp.traits,
      weakness: sp.weakness,
      habitat: sp.habitat,
      drops: sp.drops,
      drop_names: sp.drops.map((d) => itemsCfg[d]?.name || d),
      lore: sp.lore,
      first_seen_utc_ms: Number(rec.first_seen_utc_ms),
      encounters_count: Number(rec.encounters_count ?? 0),
      defeats_count: Number(rec.defeats_count ?? 0),
      highest_rank_seen: (rec.highest_rank_seen || 'COMMON') as BestiaryRank,
      last_zone_id: rec.last_zone_id ? String(rec.last_zone_id) : null,
    };
  });

  const discoveredCount = entries.filter((e) => e.discovered).length;
  return {
    discovered_count: discoveredCount,
    total_count: entries.length,
    ranks: bestiaryCfg.ranks,
    entries,
  };
}
