export type SketchCategory =
  | 'station'
  | 'backgrounds'
  | 'zones'
  | 'scavengers'
  | 'residents'
  | 'npcs'
  | 'threats'
  | 'bestiary'
  | 'buildings'
  | 'crimes'
  | 'events';

const KNOWN_SKETCHES: Record<SketchCategory, ReadonlySet<string>> = {
  station: new Set(['command_desk']),
  backgrounds: new Set([]),
  zones: new Set([
    'old_tenement',
    'abandoned_market',
    'field_hospital',
    'power_substation',
    'flooded_metro',
    'container_port',
    'research_lab',
    'broadcast_tower',
  ]),
  scavengers: new Set([
    'scav-cautious',
    'scav-pragmatic',
    'scav-reckless',
    'scav-loyal',
    'electrician',
    'courier',
    'field_medic',
    'mechanic',
    'night_guard',
    'diverse_01',
    'diverse_02',
    'diverse_03',
    'diverse_04',
    'diverse_05',
    'diverse_06',
    'diverse_07',
    'diverse_08',
    'diverse_09',
    'diverse_10',
  ]),
  residents: new Set(['elder_male', 'elder_female']),
  npcs: new Set([
    'old_hung',
    'dr_mai',
    'tuan_spark',
    'red_crow',
    'ba_bay_hat',
    'thay_minh_xa',
    'co_vy_shipper',
    'ong_tu_ren',
  ]),
  threats: new Set(['mutant_beast', 'mutant_flora', 'roaming_raiders']),
  bestiary: new Set([
    'rad_hound',
    'iron_scorpion',
    'urban_stalker',
    'core_behemoth',
    'blood_vine',
    'spore_shroom',
    'marsh_maw',
    'resonance_tree',
    'scrap_looters',
    'port_mercs',
    'dust_commandos',
    'iron_juggernaut',
  ]),
  buildings: new Set([
    'command_core',
    'radio_station',
    'water_purifier',
    'hydroponic_garden',
    'workbench',
    'solar_grid',
    'living_quarters',
    'barracks',
    'medical_bay',
    'storage_depot',
    'bunker_fortification',
  ]),
  crimes: new Set(['murder_scene', 'murder_poison', 'murder_electrocution', 'murder_suffocation', 'sabotage_theft']),
  events: new Set(['sealed_vault', 'ultimatum_protest', 'internal_conflict', 'wanderer_gate', 'social_gathering']),
};

const SKETCH_ASSET_VERSIONS: Record<string, string> = {
  'station/command_desk': '2',
  'crimes/murder_poison': '2',
  'crimes/murder_electrocution': '2',
  'crimes/murder_suffocation': '2',
};

function sketchUrl(category: SketchCategory, id: string): string {
  const ver = SKETCH_ASSET_VERSIONS[`${category}/${id}`];
  return `/assets/sketches/${category}/${id}.webp${ver ? `?v=${ver}` : ''}`;
}

export function getSketchCandidates(
  category: SketchCategory,
  id: string,
  fallbackId?: string
): string[] {
  const known = KNOWN_SKETCHES[category];
  if (known.has(id)) {
    return [sketchUrl(category, id)];
  }
  if (category === 'scavengers' && KNOWN_SKETCHES.residents.has(id)) {
    return [sketchUrl('residents', id)];
  }
  if (category === 'buildings' && id === 'command_core') {
    return [sketchUrl('station', 'command_desk')];
  }
  if (category === 'bestiary' && fallbackId && KNOWN_SKETCHES.threats.has(fallbackId)) {
    return [sketchUrl('threats', fallbackId)];
  }
  if (category === 'events' && fallbackId && KNOWN_SKETCHES.zones.has(fallbackId)) {
    return [sketchUrl('zones', fallbackId)];
  }
  if (fallbackId && fallbackId !== id && known.has(fallbackId)) {
    return [sketchUrl(category, fallbackId)];
  }
  return [];
}

export function getPrimarySketchPath(category: SketchCategory, id: string): string {
  return `${category}/${id}.webp`;
}

export function scavengerPortraitKey(scavenger: { portrait_key?: string | null; id?: string | null } | null | undefined): string {
  return String(scavenger?.portrait_key || scavenger?.id || 'scav-pragmatic');
}

export function resolvePortraitUrl(portraitKey: string | null | undefined, fallbackId = 'diverse_01'): string {
  const id = String(portraitKey || fallbackId).trim() || fallbackId;
  if (KNOWN_SKETCHES.npcs.has(id)) {
    return sketchUrl('npcs', id);
  }
  if (KNOWN_SKETCHES.residents.has(id)) {
    return sketchUrl('residents', id);
  }
  if (KNOWN_SKETCHES.scavengers.has(id)) {
    return sketchUrl('scavengers', id);
  }
  return sketchUrl('scavengers', fallbackId);
}

export function getAspectClass(category: SketchCategory): 'banner' | 'portrait' | 'landscape' {
  if (category === 'station' || category === 'backgrounds') return 'banner';
  if (category === 'scavengers' || category === 'residents' || category === 'npcs') return 'portrait';
  return 'landscape';
}
