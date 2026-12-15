import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { schemas, type ConfigName } from './schemas.js';
import { validateAll, type Configs } from './validator.js';

export const configFiles: Record<ConfigName, string> = {
  resources: 'resources.yaml', buildings: 'buildings.yaml', items: 'items.yaml', recipes: 'recipes.yaml', zones: 'zones.yaml', gear: 'gear.yaml', backgrounds: 'backgrounds.yaml', weather_p2: 'weather_p2.yaml', threats_p2: 'threats_p2.yaml', combat_p2: 'combat_p2.yaml', external_npcs_p2: 'external_npcs_p2.yaml', blind_vault_fallback: 'blind_vault_fallback.yaml', story_tapes: 'story_tapes.yaml', autonomy_matrix: 'autonomy_matrix.yaml', leadership_tags: 'leadership_tags.yaml', residents_p3: 'residents_p3.yaml', internal_conflicts_p3: 'internal_conflicts_p3.yaml', bestiary: 'bestiary.yaml', world_lore_base: 'world_lore_base.yaml'
};
const configCache = new Map<string, Configs>();

export function clearConfigCache(): void {
  configCache.clear();
}

function readAndValidateConfigs(resolvedDir: string): Configs {
  const loaded = {} as Configs;
  for (const [name, file] of Object.entries(configFiles) as [ConfigName, string][]) {
    const full = path.join(resolvedDir, file);
    if (!fs.existsSync(full)) throw new Error(`Missing config: ${full}`);
    let data: unknown;
    try { data = YAML.parse(fs.readFileSync(full, 'utf8')); } catch (e) { throw new Error(`YAML parse failed (${file}): ${(e as Error).message}`); }
    const parsed = schemas[name].safeParse(data);
    if (!parsed.success) throw new Error(`Schema validation failed (${file}): ${parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    loaded[name] = parsed.data;
  }
  return validateAll(loaded);
}

/** Returns a read-only cached Configs singleton (zero disk I/O after first load). */
export function getCachedConfigs(configDir = path.resolve(process.cwd(), 'config')): Configs {
  const resolvedDir = path.resolve(configDir);
  const cached = configCache.get(resolvedDir);
  if (cached) return cached;
  const validated = readAndValidateConfigs(resolvedDir);
  configCache.set(resolvedDir, validated);
  return validated;
}

export function loadAndValidateAllConfigs(configDir = path.resolve(process.cwd(), 'config')): Configs {
  const defaultDir = path.resolve(process.cwd(), 'config');
  const resolvedDir = path.resolve(configDir);
  if (resolvedDir === defaultDir) {
    return structuredClone(getCachedConfigs(resolvedDir));
  }
  return readAndValidateConfigs(resolvedDir);
}
