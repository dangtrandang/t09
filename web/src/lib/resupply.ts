export interface SuggestedResupplyItem {
  itemId: string;
  itemName: string;
  quantity: number;
  resourceKey: 'water' | 'food' | 'power';
  resLabel: string;
  gain: number;
}

export interface SuggestedResupplyPlan {
  items: SuggestedResupplyItem[];
  urgent: boolean;
  summaryText: string;
  actionLabel: string;
}

export function computeSuggestedResupply(data: any, onlyWhenLow = true): SuggestedResupplyPlan {
  const res = data?.station?.resources ?? {};
  const itemCat = data?.catalogs?.items ?? {};
  const invMap = new Map<string, number>(
    (data?.inventory ?? []).map((i: any) => [String(i.item_id), Number(i.quantity)])
  );

  const items: SuggestedResupplyItem[] = [];
  let urgent = false;

  const tryPlanResource = (
    resourceKey: 'water' | 'food' | 'power',
    maxKey: string,
    stasisKey: string,
    resLabel: string,
    candidates: Array<{ itemId: string; effectKey: string }>
  ) => {
    const current = Number(res[resourceKey] ?? 0);
    const max = Number(res[maxKey] ?? 100);
    const inStasis = Boolean(res[stasisKey]) || current <= 0;
    const isLow = inStasis || current <= 12;
    if (onlyWhenLow && !isLow) return;
    if (current >= max) return;

    const target = isLow ? Math.min(max, 22) : Math.min(max, current + 1);
    let simulated = current;
    for (const c of candidates) {
      if (simulated >= target) break;
      const have = invMap.get(c.itemId) ?? 0;
      const perUnit = Number(itemCat[c.itemId]?.effects?.[c.effectKey] ?? 0);
      if (have < 1 || perUnit <= 0) continue;
      const needed = Math.max(1, Math.ceil((target - simulated) / perUnit));
      const qty = Math.min(have, needed, Math.max(1, Math.ceil((max - simulated) / perUnit)));
      const gain = Math.min(max - simulated, perUnit * qty);
      if (gain <= 0) continue;
      items.push({
        itemId: c.itemId,
        itemName: itemCat[c.itemId]?.name || c.itemId,
        quantity: qty,
        resourceKey,
        resLabel,
        gain,
      });
      simulated += gain;
      if (isLow) urgent = true;
    }
  };

  tryPlanResource('water', 'water_max', 'water_stasis', 'Nước', [
    { itemId: 'clean_water', effectKey: 'base_water' },
  ]);
  tryPlanResource('food', 'food_max', 'food_stasis', 'Lương thực', [
    { itemId: 'canned_food', effectKey: 'base_food' },
  ]);
  tryPlanResource('power', 'power_max', 'power_stasis', 'Điện', [
    { itemId: 'battery_cell', effectKey: 'base_power' },
    { itemId: 'energy_core', effectKey: 'base_power' },
  ]);

  const summaryText = items
    .map(i => `${i.itemName} ×${i.quantity} (+${i.gain} ${i.resLabel})`)
    .join(' · ');

  const totalGains = [
    items.filter(i => i.resourceKey === 'water').reduce((s, i) => s + i.gain, 0),
    items.filter(i => i.resourceKey === 'food').reduce((s, i) => s + i.gain, 0),
    items.filter(i => i.resourceKey === 'power').reduce((s, i) => s + i.gain, 0),
  ];
  const shortParts = [
    totalGains[0] > 0 ? `+${totalGains[0]} Nước` : '',
    totalGains[1] > 0 ? `+${totalGains[1]} Lương thực` : '',
    totalGains[2] > 0 ? `+${totalGains[2]} Điện` : '',
  ].filter(Boolean);

  return {
    items,
    urgent,
    summaryText,
    actionLabel: shortParts.length ? `Tiếp tế ngay (${shortParts.join(' · ')})` : 'Tiếp tế ngay',
  };
}
