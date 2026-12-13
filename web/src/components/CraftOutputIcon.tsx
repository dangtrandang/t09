import React, { useEffect, useState } from 'react';

interface CraftOutputIconProps {
  itemId: string;
  gearId?: string;
  label: string;
  size?: 'xs' | 'sm' | 'md';
}

const ICON_KIND: Record<string, string> = {
  clean_water: 'water',
  canned_food: 'can',
  herbal_medkit: 'medical',
  rad_away: 'rad_away',
  stim_coffee: 'coffee',
  scrap_metal: 'scrap',
  cloth: 'cloth',
  electronic_parts: 'circuit',
  battery_cell: 'battery',
  alloy_plate: 'alloy',
  energy_core: 'core',
  filter_mask: 'mask',
  rad_suit: 'suit',
  repair_kit: 'repair',
  map_fragment: 'map',
  story_tape: 'tape',
  mutant_tissue: 'tissue',
  mutant_herb: 'herb',
  mutant_crystal: 'crystal',
};

const KNOWN_ITEM_SKETCHES = new Set<string>([]);
const KNOWN_GEAR_SKETCHES = new Set<string>([]);

export function CraftOutputIcon({ itemId, gearId, label, size = 'md' }: CraftOutputIconProps) {
  const paths = [
    ...(itemId && KNOWN_ITEM_SKETCHES.has(itemId) ? [`/assets/sketches/items/${itemId}.webp`] : []),
    ...(gearId && KNOWN_GEAR_SKETCHES.has(gearId) ? [`/assets/sketches/gear/${gearId}.webp`] : []),
  ];
  const pathKey = paths.join('|');
  const [index, setIndex] = useState(0);
  useEffect(() => {
    setIndex(0);
  }, [pathKey]);

  const sizeCls = size === 'xs' ? 'is-xs' : size === 'sm' ? 'is-sm' : '';
  if (index < paths.length) {
    return (
      <div className={`craft-output-icon ${sizeCls}`}>
        <img src={paths[index]} alt={label} loading="lazy" decoding="async" onError={() => setIndex((i) => i + 1)} />
      </div>
    );
  }
  const kind = ICON_KIND[itemId] || 'supply';
  return (
    <div className={`craft-output-icon craft-icon-${kind} ${sizeCls}`} role="img" aria-label={`Minh họa ${label}`}>
      <svg viewBox="0 0 60 60" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
        {kind === 'medical' && (
          <>
            <rect x="13" y="19" width="34" height="28" rx="3" />
            <path d="M23 19v-5h14v5M30 26v14M23 33h14" />
          </>
        )}
        {kind === 'coffee' && (
          <>
            <path d="M16 25h24v19a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4V25zM40 28h5a5.5 5.5 0 0 1 0 11h-5" />
            <path d="M22 19c-2-2.5 2-4 0-6.5M29 19c-2-2.5 2-4 0-6.5M36 19c-2-2.5 2-4 0-6.5" />
          </>
        )}
        {kind === 'repair' && (
          <>
            <rect x="12" y="27" width="36" height="20" rx="2" />
            <path d="M21 27v-6h18v6M12 34h36M24 37h12" />
            <path d="m38 14 8 8M42 10l8 8" />
          </>
        )}
        {kind === 'water' && (
          <>
            <path d="M25 10h10v6l5 6v25a3 3 0 0 1-3 3H23a3 3 0 0 1-3-3V22l5-6v-6zM25 16h10" />
            <path d="M30 27c4 5 6 8 6 11a6 6 0 1 1-12 0c0-3 2-6 6-11z" />
          </>
        )}
        {kind === 'rad_away' && (
          <>
            <path d="M24 11h12v7l6 7v22a3 3 0 0 1-3 3H21a3 3 0 0 1-3-3V25l6-7v-7zM24 18h12" />
            <circle cx="30" cy="35" r="3" />
            <path d="M30 27v4M23 39l3.5-2M37 39l-3.5-2" />
          </>
        )}
        {kind === 'can' && (
          <>
            <ellipse cx="30" cy="16" rx="13" ry="4" />
            <path d="M17 16v28c0 2.2 5.8 4 13 4s13-1.8 13-4V16" />
            <path d="M17 25c0 2 5.8 3.5 13 3.5S43 27 43 25M17 37c0 2 5.8 3.5 13 3.5S43 39 43 37" />
          </>
        )}
        {kind === 'scrap' && (
          <>
            <path d="M14 22 28 14l18 8-6 22-22 4z" />
            <circle cx="29" cy="30" r="6" />
            <path d="M29 21v3M29 36v3M20 30h3M35 30h3" />
          </>
        )}
        {kind === 'cloth' && (
          <>
            <path d="M16 18h20a8 8 0 0 1 0 16H16z" />
            <ellipse cx="16" cy="26" rx="4" ry="8" />
            <path d="M22 34v13h22V31" />
          </>
        )}
        {kind === 'circuit' && (
          <>
            <rect x="17" y="17" width="26" height="26" rx="3" />
            <rect x="24" y="24" width="12" height="12" />
            <path d="M23 11v6M30 11v6M37 11v6M23 43v6M30 43v6M37 43v6M11 23h6M11 30h6M11 37h6M43 23h6M43 30h6M43 37h6" />
          </>
        )}
        {kind === 'battery' && (
          <>
            <rect x="18" y="16" width="24" height="34" rx="3" />
            <path d="M25 11h10v5H25z" />
            <path d="M31 23l-6 11h6l-2 9 7-12h-6z" />
          </>
        )}
        {kind === 'alloy' && (
          <>
            <polygon points="12,38 22,18 48,18 38,38" />
            <path d="M12 38v6h26l10-20v-6M23 26h16M20 32h14" />
          </>
        )}
        {kind === 'core' && (
          <>
            <polygon points="30,10 47,20 47,40 30,50 13,40 13,20" />
            <circle cx="30" cy="30" r="8" />
            <path d="M30 10v12M30 38v12M13 20l10 6M37 34l10 6M47 20l-10 6M23 34l-10 6" />
          </>
        )}
        {kind === 'mask' && (
          <>
            <path d="M13 24q17-12 34 0v16q-17 13-34 0zM13 29 7 26v12l7-2M47 29l6-3v12l-7-2" />
            <rect x="21" y="29" width="6" height="7" rx="1" />
            <rect x="33" y="29" width="6" height="7" rx="1" />
          </>
        )}
        {kind === 'suit' && (
          <>
            <path d="M23 12h14l5 8 8 5-5 9-5-3v18H20V31l-5 3-5-9 8-5zM23 20l7 8 7-8M30 28v21" />
            <circle cx="30" cy="17" r="4" />
          </>
        )}
        {kind === 'map' && (
          <>
            <polygon points="11,16 23,12 37,17 49,13 49,44 37,48 23,43 11,47" />
            <path d="M23 12v31M37 17v31M18 26l6 4M32 33l6-6" />
          </>
        )}
        {kind === 'tape' && (
          <>
            <rect x="10" y="17" width="40" height="26" rx="3" />
            <circle cx="22" cy="30" r="4.5" />
            <circle cx="38" cy="30" r="4.5" />
            <path d="M22 34.5h16M18 43l3-5h18l3 5" />
          </>
        )}
        {kind === 'tissue' && (
          <>
            <path d="M18 14h24v32H18z" />
            <path d="M22 24c4-4 12-4 16 0s4 12 0 16-12 4-16 0-4-12 0-16z" />
            <circle cx="28" cy="30" r="2.2" />
            <circle cx="34" cy="34" r="1.8" />
          </>
        )}
        {kind === 'herb' && (
          <>
            <path d="M30 49V20" />
            <path d="M30 38c-10-1-15-8-14-16 8 0 14 5 14 16z" />
            <path d="M30 32c10-1 15-8 14-16-8 0-14 5-14 16z" />
            <path d="M30 22c-5-6-3-11 0-13 3 2 5 7 0 13z" />
          </>
        )}
        {kind === 'crystal' && (
          <>
            <polygon points="30,8 43,22 38,49 22,49 17,22" />
            <path d="M30 8v41M17 22h26M22 49l8-27 8 27" />
          </>
        )}
        {kind === 'supply' && (
          <>
            <path d="M14 20h32v28H14zM20 20v-6h20v6M14 28h32M24 36h12" />
          </>
        )}
      </svg>
    </div>
  );
}

export function GearSlotIcon({ slot }: { slot: 'weapon' | 'helmet' | 'armor' | 'boots' | 'accessory' }) {
  return (
    <span className={`gear-slot-svg slot-${slot}`} aria-hidden="true">
      <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
        {slot === 'weapon' && (
          <>
            <path d="M36 9 18 27l-5-1-4 4 7 7 4-4-1-5L37 10z" />
            <path d="M13 35 8 40M23 19l6 6" />
          </>
        )}
        {slot === 'helmet' && (
          <>
            <path d="M10 26a14 14 0 0 1 28 0v6H10v-6z" />
            <path d="M14 32v4a10 10 0 0 0 20 0v-4M17 24h14M24 12v6" />
          </>
        )}
        {slot === 'armor' && (
          <>
            <path d="M16 10h16l6 7-5 5-3-2v18H18V20l-3 2-5-5 6-7z" />
            <path d="M24 18v20M18 26h12" />
          </>
        )}
        {slot === 'boots' && (
          <>
            <path d="M15 11h11v17l9 4v6H13V11h2z" />
            <path d="M13 34h22M15 20h11" />
          </>
        )}
        {slot === 'accessory' && (
          <>
            <rect x="16" y="16" width="16" height="24" rx="3" />
            <path d="M20 16V9M28 16v-4M20 23h8M20 29h8" />
            <circle cx="24" cy="35" r="2" />
          </>
        )}
      </svg>
    </span>
  );
}

export function BuildingSketchIcon({ buildingId, label }: { buildingId: string; label: string }) {
  return (
    <div className={`sketch-frame is-compact building-svg-frame bldg-${buildingId}`} role="img" aria-label={`Sơ đồ ${label}`}>
      <svg viewBox="0 0 80 80" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {buildingId === 'living_quarters' && (
          <>
            <path d="M12 64V34l28-18 28 18v30H12z" />
            <rect x="22" y="42" width="12" height="10" />
            <rect x="46" y="42" width="12" height="10" />
            <path d="M35 64V50h10v14M18 64h44M26 24h28" />
          </>
        )}
        {buildingId === 'barracks' && (
          <>
            <path d="M10 62h60M16 62V30h48v32M12 30l28-14 28 14" />
            <path d="M25 41h30M25 51h30M40 22v6M34 62V46h12v16" />
          </>
        )}
        {buildingId === 'medical_bay' && (
          <>
            <rect x="14" y="20" width="52" height="44" rx="3" />
            <path d="M40 29v26M27 42h26M22 20v-6h36v6" />
          </>
        )}
        {buildingId === 'storage_depot' && (
          <>
            <path d="M12 28 40 16l28 12v36H12V28z" />
            <path d="M12 38h56M24 38v26M56 38v26M34 48h12M34 56h12" />
          </>
        )}
        {buildingId === 'bunker_fortification' && (
          <>
            <path d="M12 64V24h12v8h10v-8h12v8h10v-8h12v40H12z" />
            <path d="M30 64V44a10 10 0 0 1 20 0v20M18 44h6M56 44h6" />
          </>
        )}
      </svg>
    </div>
  );
}

export function TacticalSilhouette({
  gender = 'male',
  filledSlots,
}: {
  gender?: 'male' | 'female';
  filledSlots: Set<string>;
}) {
  return (
    <div className="tactical-silhouette" aria-hidden="true">
      <svg viewBox="0 0 110 170" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        {/* Head / Helmet zone */}
        <circle
          cx="55"
          cy="24"
          r="13"
          className={filledSlots.has('helmet') ? 'sil-part is-equipped' : 'sil-part'}
        />
        {/* Torso / Armor zone */}
        <path
          d={gender === 'female' ? 'M35 44h40l-4 46H39l-4-46z' : 'M31 44h48l-4 48H35l-4-48z'}
          className={filledSlots.has('armor') ? 'sil-part is-equipped' : 'sil-part'}
        />
        {/* Left arm + Weapon slot */}
        <path
          d="M31 46 18 78l7 5 11-26"
          className={filledSlots.has('weapon') ? 'sil-part is-equipped' : 'sil-part'}
        />
        {/* Right arm + Accessory slot */}
        <path
          d="M79 46 92 78l-7 5-11-26"
          className={filledSlots.has('accessory') ? 'sil-part is-equipped' : 'sil-part'}
        />
        {/* Legs */}
        <path d="M40 92 35 134M70 92 75 134M55 92v26" className="sil-part" />
        {/* Boots zone */}
        <path
          d="M30 134h14v20H27v-8l3-12zM66 134h14l3 12v8H66v-20z"
          className={filledSlots.has('boots') ? 'sil-part is-equipped' : 'sil-part'}
        />
      </svg>
      <span className="sil-caption">{filledSlots.size}/5 Ô ĐÃ TRANG BỊ</span>
    </div>
  );
}
