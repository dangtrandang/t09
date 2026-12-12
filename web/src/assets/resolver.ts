export type SketchCategory =
  | 'station'
  | 'backgrounds'
  | 'zones'
  | 'scavengers'
  | 'npcs'
  | 'threats'
  | 'buildings';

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
  npcs: new Set(['old_hung', 'dr_mai', 'tuan_spark', 'red_crow']),
  threats: new Set(['mutant_beast', 'mutant_flora', 'roaming_raiders']),
  buildings: new Set([
    'radio_station',
    'water_purifier',
    'hydroponic_garden',
    'workbench',
    'solar_grid',
  ]),
};

export function getSketchCandidates(
  category: SketchCategory,
  id: string,
  fallbackId?: string
): string[] {
  const known = KNOWN_SKETCHES[category];
  if (known.has(id)) {
    return [`/assets/sketches/${category}/${id}.webp`];
  }
  if (fallbackId && fallbackId !== id && known.has(fallbackId)) {
    return [`/assets/sketches/${category}/${fallbackId}.webp`];
  }
  return [];
}

export function getPrimarySketchPath(category: SketchCategory, id: string): string {
  return `${category}/${id}.webp`;
}

export function getAspectClass(category: SketchCategory): 'banner' | 'portrait' | 'landscape' {
  if (category === 'station' || category === 'backgrounds') return 'banner';
  if (category === 'scavengers' || category === 'npcs') return 'portrait';
  return 'landscape';
}
