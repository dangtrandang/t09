export type SketchCategory =
  | 'station'
  | 'backgrounds'
  | 'zones'
  | 'scavengers'
  | 'npcs'
  | 'threats'
  | 'buildings';

const EXTENSIONS = ['webp', 'png', 'jpg'] as const;

export function getSketchCandidates(
  category: SketchCategory,
  id: string,
  fallbackId?: string
): string[] {
  const urls: string[] = [];
  for (const ext of EXTENSIONS) {
    urls.push(`/assets/sketches/${category}/${id}.${ext}`);
  }
  if (fallbackId && fallbackId !== id) {
    for (const ext of EXTENSIONS) {
      urls.push(`/assets/sketches/${category}/${fallbackId}.${ext}`);
    }
  }
  return urls;
}

export function getPrimarySketchPath(category: SketchCategory, id: string): string {
  return `assets/sketches/${category}/${id}.webp`;
}

export function getAspectClass(category: SketchCategory): 'banner' | 'portrait' | 'landscape' {
  if (category === 'station' || category === 'backgrounds') return 'banner';
  if (category === 'scavengers' || category === 'npcs') return 'portrait';
  return 'landscape';
}
