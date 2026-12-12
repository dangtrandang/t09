import React, { useEffect, useState } from 'react';

interface CraftOutputIconProps { itemId: string; gearId?: string; label: string }
const ICON_KIND: Record<string, string> = {
  herbal_medkit: 'medical', repair_kit: 'repair', stim_coffee: 'coffee', rad_away: 'bottle',
  filter_mask: 'mask', rad_suit: 'suit', clean_water: 'bottle', canned_food: 'can',
};
const KNOWN_ITEM_SKETCHES = new Set<string>([]);
const KNOWN_GEAR_SKETCHES = new Set<string>([]);

export function CraftOutputIcon({ itemId, gearId, label }: CraftOutputIconProps) {
  const paths = [
    ...(itemId && KNOWN_ITEM_SKETCHES.has(itemId) ? [`/assets/sketches/items/${itemId}.webp`] : []),
    ...(gearId && KNOWN_GEAR_SKETCHES.has(gearId) ? [`/assets/sketches/gear/${gearId}.webp`] : []),
  ];
  const pathKey = paths.join('|');
  const [index, setIndex] = useState(0);
  useEffect(() => { setIndex(0); }, [pathKey]);
  if (index < paths.length) return <div className="craft-output-icon"><img src={paths[index]} alt={label} loading="lazy" decoding="async" onError={() => setIndex(i => i + 1)} /></div>;
  const kind = ICON_KIND[itemId] || 'supply';
  return <div className={`craft-output-icon craft-icon-${kind}`} role="img" aria-label={`Minh họa ${label}`}>
    <svg viewBox="0 0 60 60" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {kind === 'medical' && <><path d="M15 19h30v27H15zM23 15h14v4H23z"/><path d="M30 25v15M22.5 32.5h15"/></>}
      {kind === 'coffee' && <><path d="M17 24h24v20H17zM41 28h5a6 6 0 0 1 0 12h-5M23 18c-3-3 2-4 0-7M31 18c-3-3 2-4 0-7M39 18c-3-3 2-4 0-7"/></>}
      {kind === 'repair' && <><path d="M13 28h34v19H13zM20 28v-6h20v6M13 34h34M23 37h14"/><path d="m39 15 7 7m-9-9 4-4 9 9-4 4"/></>}
      {kind === 'bottle' && <><path d="M25 12h10v7l5 5v21H20V24l5-5zM25 19h10M22 31h16M30 31v10M26 36h8"/></>}
      {kind === 'mask' && <><path d="M13 24q17-12 34 0v16q-17 13-34 0zM13 29 7 26v12l7-2M47 29l6-3v12l-7-2M22 30h5v7h-5zM33 30h5v7h-5z"/></>}
      {kind === 'suit' && <><path d="M23 12h14l5 8 8 5-5 9-5-3v18H20V31l-5 3-5-9 8-5zM23 20l7 8 7-8M30 28v21"/><circle cx="30" cy="17" r="4"/></>}
      {kind === 'can' && <><path d="M19 16h22v32H19zM19 22h22M19 42h22M24 31h12v7H24z"/></>}
      {kind === 'supply' && <><path d="M14 20h32v28H14zM20 20v-6h20v6M14 28h32"/><path d="M24 36h12"/></>}
    </svg>
  </div>;
}
