export const TRAIT_LABELS: Record<string, string> = {
  CAUTIOUS: 'Cẩn trọng',
  PRAGMATIC: 'Thực dụng',
  RECKLESS: 'Liều lĩnh',
  LOYAL: 'Trung thành',
};

export const TRAIT_AUTONOMY_HINT: Record<string, string> = {
  CAUTIOUS: 'Ưu tiên rút lui hoặc dùng đối sách an toàn',
  PRAGMATIC: 'Ưu tiên phương án ít tổn thất và hiệu quả tài nguyên',
  RECKLESS: 'Ưu tiên giao tranh trực diện khi gặp mối đe dọa',
  LOYAL: 'Cân bằng giữa bảo vệ kết quả chuyến đi và nghe theo chỉ thị',
};

export const TACTIC_LABELS: Record<string, string> = {
  FIGHT: 'Giao tranh',
  COUNTERMEASURE: 'Dùng đối sách',
  RETREAT: 'Rút lui',
  NEGOTIATE: 'Thương lượng',
};

export const TACTIC_TRADEOFF: Record<string, string> = {
  FIGHT: 'Đánh trực diện · Tốn máu, hao trang bị, tăng đe dọa',
  COUNTERMEASURE: 'Giảm rủi ro · Tốn vật tư/điện khắc chế',
  RETREAT: 'Ưu tiên rút an toàn · Chấp nhận bỏ dở mục tiêu',
  NEGOTIATE: 'Thương lượng với Phiến Quân · Tránh đổ máu',
};

export const PROBLEM_LABELS: Record<string, string> = {
  ENCOUNTER: 'Chạm trán hiện trường',
  FIELD_EVENT: 'Sự cố hiện trường',
  BLIND_VAULT: 'Phát hiện Kho Bí Mật',
  STRATEGIC: 'Sự cố chiến lược',
};

export const FEEDBACK_LABELS: Record<string, { label: string; effect: string }> = {
  APPROVE: { label: 'Duyệt', effect: '+2 Tinh thần · Củng cố xu hướng hành động' },
  REPRIMAND: { label: 'Khiển trách', effect: '-2 Tinh thần · Điều chỉnh xu hướng hành động' },
  DISMISS: { label: 'Lưu hồ sơ', effect: 'Không đổi tinh thần · Đóng báo cáo' },
};

export const STATUS_LABELS: Record<string, string> = {
  IDLE: 'Sẵn sàng tại trạm',
  ON_EXPEDITION: 'Đang thám hiểm',
  WAITING_ORDER: 'Chờ chỉ thị',
  ARRIVED_WAIT_CLAIM: 'Chờ nhận chiến lợi phẩm',
  DEAD: 'Đã hy sinh',
  TRAVELING_OUT: 'Đang hành quân ra ngoài',
  EXPLORING: 'Đang khảo sát khu vực',
  RETURNING: 'Đang quay về trạm',
  COMPLETED: 'Đã hoàn tất',
  FAILED_DEAD: 'Thất bại — hy sinh',
};

export const CONDITION_LABELS: Record<string, string> = {
  INTACT: 'Nguyên vẹn',
  DAMAGED: 'Hư hỏng (50% hiệu suất)',
  CONTAMINATED: 'Nhiễm bẩn (50% hiệu suất)',
};

export const BUILDING_STATUS_LABELS: Record<string, string> = {
  ACTIVE: 'Đang vận hành',
  PAUSED_HIBERNATION: 'Tạm dừng do Tê liệt',
  NOT_BUILT: 'Chưa xây dựng',
};

export const ATTITUDE_LABELS: Record<string, string> = {
  FRIENDLY: 'Thân thiện',
  NEUTRAL: 'Trung lập',
  HOSTILE: 'Thù địch',
};

export const LEADERSHIP_LABELS: Record<string, string> = {
  HUMANE: 'Nhân đạo',
  PRAGMATIC: 'Thực dụng',
  RUTHLESS: 'Cứng rắn',
  CAUTIOUS: 'Thận trọng',
  AGGRESSIVE: 'Quyết liệt',
  DELEGATED: 'Ủy quyền',
};

export const TIER_LABELS: Record<number, string> = {
  1: 'Cấp 1 — Vành đai ngoài',
  2: 'Cấp 2 — Trung bình',
  3: 'Cấp 3 — Nguy hiểm cao',
  4: 'Cấp 4 — Tử địa',
};

export const REPORT_FIELD_LABELS: Record<string, string> = {
  initial_problem: '1. Tình huống phát sinh',
  waited_hours: '2. Thời gian đã chờ chỉ thị',
  reason_for_choice: '3. Căn cứ ra quyết định',
  action_taken: '4. Hành động đã thực thi',
  outcome_and_consequences: '5. Kết quả & Tổn thất',
};

export const WAITING_TYPE_LABELS: Record<string, string> = {
  FIELD: 'Sự cố hiện trường (12 giờ)',
  STRATEGIC: 'Sự cố chiến lược (24 giờ)',
};

export const EVENT_TYPE_LABELS: Record<string, string> = {
  HEARTBEAT: 'Nhịp sinh tồn hằng ngày',
  WEATHER_SELECTED: 'Cập nhật thời tiết',
  NPC_WORLD_TICK: 'Luân chuyển NPC bên ngoài',
  NPC_TRADE: 'Giao dịch với NPC',
  EXPEDITION_DISPATCHED: 'Xuất phát thám hiểm',
  EXPEDITION_ENCOUNTER: 'Chạm trán hiện trường',
  ENCOUNTER_RESOLVED: 'Giải quyết chạm trán',
  EXPEDITION_DEBRIEF: 'Hoàn tất chuyến thám hiểm',
  WAITING_ORDER_STARTED: 'Bắt đầu chờ chỉ thị',
  SCAVENGER_AUTONOMY: 'Nhân sự tự quyết khi hết hạn',
  DEBRIEF_REVIEWED: 'Commander duyệt tường trình',
  CRISIS_CREATED: 'Phát sinh khủng hoảng',
  CRISIS_STAGE_ESCALATED: 'Khủng hoảng leo thang Giai đoạn 2',
  CRISIS_RESOLVED: 'Xử lý khủng hoảng',
  FORESHADOWING_CLUE: 'Dấu hiệu cảnh báo sớm',
  BUILDING_BUILT: 'Xây dựng công trình',
  BUILDING_UPGRADED: 'Nâng cấp công trình',
  BUILDING_UPGRADE_COMPLETED: 'Hoàn tất nâng cấp công trình',
  BUILDING_REPAIRED: 'Sửa chữa công trình',
  RADIO_BROADCAST_SURVIVOR_CALL: 'Phát sóng Radio gọi người sống sót',
  BASE_FORTIFIED: 'Gia cố phòng thủ',
  ITEM_CRAFTED: 'Chế tạo vật tư',
  CRAFT_COMPLETED: 'Hoàn tất chế tạo vật tư',
  GEAR_EQUIPPED: 'Trang bị vật dụng',
  GEAR_UNEQUIPPED: 'Tháo trang bị',
  SCAVENGER_HEALED: 'Điều trị nhân sự',
  SCAVENGER_RESTED: 'Cho nhân sự nghỉ ngơi',
  SCAVENGER_RECRUITED: 'Tuyển nhân sự mới',
  SCAVENGER_DISCHARGED: 'Giải ngũ nhân sự',
  SCAVENGER_AWAKENED: 'Đột phá Người Thức Tỉnh',
  SCAVENGER_AWAKEN_FAILED: 'Đột phá Thức Tỉnh thất bại (phản phệ)',
  BESTIARY_DISCOVERED: 'Ghi nhận sinh vật mới vào Sổ Tay',
  CORPSE_BEACON_RECOVERED: 'Thu hồi tín hiệu thi thể',
  BLIND_VAULT_DISCOVERED: 'Phát hiện kho bí mật',
  BLIND_VAULT_CLAIMED: 'Mở kho bí mật',
  STORY_TAPE_DECODED: 'Giải mã băng ghi âm',
  WORLD_NEWS_SIGNAL: 'Tín hiệu sóng ngắn Đài 09',
  WORLD_NEWS_STARTED: 'Triển khai nhiệm vụ sóng ngắn',
  WORLD_NEWS_RESOLVED: 'Hoàn tất nhiệm vụ sóng ngắn',
  WORLD_RESET: 'Đặt lại thế giới',
};

export const WEATHER_SOURCE_LABELS: Record<string, string> = {
  OPEN_METEO: 'Thời tiết thật (Open-Meteo)',
  OPEN_METEO_LLM: 'Open-Meteo + LLM',
  RSS_KEYWORD: 'RSS Thời tiết',
  RSS_LLM: 'RSS + LLM',
  ADMIN_PREVIEW: 'Xem trước (Quản trị)',
  DETERMINISTIC_FALLBACK: 'Cảm biến nội bộ Trạm 09',
};

export const NEWS_SOURCE_LABELS: Record<string, string> = {
  RSS_LLM: 'TÍN HIỆU THẾ GIỚI',
  RSS_TEMPLATE: 'SÓNG ĐÀI 09 · 7.09 MHz',
  FALLBACK: 'SÓNG ĐÀI 09',
};

export const SIGNAL_CHOICE_LABELS: Record<string, string> = {
  scan_salvage: 'Dò tọa độ gom linh kiện',
  salvage_grid: 'Dò tọa độ gom linh kiện',
  grab_parts: 'Dò tìm linh kiện',
  scavenge_parts: 'Thu hồi phế liệu & mạch điện',
  decode_coords: 'Giải mã bản đồ & tìm dị thường',
  decode_map: 'Giải mã bản đồ & tìm dị thường',
  investigate_signal: 'Trinh sát nguồn phát sóng',
  trace_signal: 'Truy vết nguồn phát sóng',
  brace_bunker: 'Gia cố cửa hầm đề phòng',
  fortify_gate: 'Gia cố cổng hầm đề phòng',
  brace_gate: 'Gia cố cửa hầm đề phòng',
  reinforce: 'Gia cố cửa hầm đề phòng',
  ignore: 'Ghi nhận bản tin vào sổ cái',
  log_signal: 'Ghi nhận bản tin vào sổ cái',
};

const SIGNAL_ARCHETYPE_LABELS: Record<string, string> = {
  SALVAGE: 'Dò tọa độ thu hồi vật tư',
  INVESTIGATE: 'Giải mã bản đồ & tìm dị thường',
  FORTIFY: 'Gia cố cửa hầm đề phòng',
  IGNORE: 'Ghi nhận bản tin vào sổ cái',
};

export function localizeSignalChoice(
  choiceId?: string | null,
  rawLabel?: string | null,
  choices?: Array<{ id?: string; label?: string; archetype?: string }>,
  archetype?: string | null
): string {
  const cleanRaw = String(rawLabel ?? '').trim();
  if (cleanRaw && !/^[a-z0-9_]+$/i.test(cleanRaw)) return cleanRaw;
  const id = String(choiceId ?? '').trim();
  if (id && Array.isArray(choices)) {
    const matched = choices.find(c => c.id === id);
    const ml = String(matched?.label ?? '').trim();
    if (ml && !/^[a-z0-9_]+$/i.test(ml)) return ml;
  }
  if (id && SIGNAL_CHOICE_LABELS[id.toLowerCase()]) {
    return SIGNAL_CHOICE_LABELS[id.toLowerCase()];
  }
  if (archetype && SIGNAL_ARCHETYPE_LABELS[archetype]) {
    return SIGNAL_ARCHETYPE_LABELS[archetype];
  }
  return 'Xử lý tín hiệu sóng ngắn';
}

export const SUPPLY_SOURCE_LABELS: Record<string, string> = {
  RSS_SIGNAL: 'Sóng ngắn',
  EXPEDITION: 'Thám hiểm',
  CRAFT: 'Chế tạo',
  NPC_TRADE: 'Giao dịch',
  STATION: 'Trạm 09',
  VAULT: 'Kho bí mật',
};

export function formatSupplyDelta(d: {
  kind?: string;
  id?: string;
  label?: string;
  delta?: number;
  before?: number;
  after?: number;
  rarity?: string;
  note?: string;
}): string {
  if (!d) return '';
  const label = d.label || (d.id ? ITEM_FALLBACK_LABELS[d.id] || d.id : 'Vật tư');
  if (d.kind === 'gear') {
    return `${label}${d.rarity ? ` (${d.rarity})` : ''} +1${d.note ? ` · ${d.note}` : ''}`;
  }
  const n = Number(d.delta ?? 0);
  const sign = n > 0 ? '+' : '';
  const range = d.before !== undefined && d.after !== undefined ? ` (${d.before} → ${d.after})` : '';
  const note = d.note ? ` · ${d.note}` : '';
  return `${label} ${sign}${n}${range}${note}`;
}

export function formatWeatherEffects(modifiers: any): { pros: string[]; cons: string[] } {
  const pros: string[] = [];
  const cons: string[] = [];
  if (!modifiers || typeof modifiers !== 'object') return { pros, cons };
  const n = (v: any) => Number(v ?? 0);

  if (n(modifiers.power_delta) > 0) pros.push(`+${n(modifiers.power_delta)} Điện/ngày`);
  else if (n(modifiers.power_delta) < 0) cons.push(`${n(modifiers.power_delta)} Điện/ngày`);

  if (n(modifiers.water_delta) > 0) pros.push(`+${n(modifiers.water_delta)} Nước/ngày`);
  else if (n(modifiers.water_delta) < 0) cons.push(`${n(modifiers.water_delta)} Nước/ngày`);

  if (n(modifiers.food_delta) > 0) pros.push(`+${n(modifiers.food_delta)} Lương thực/ngày`);
  else if (n(modifiers.food_delta) < 0) cons.push(`${n(modifiers.food_delta)} Lương thực/ngày`);

  if (n(modifiers.loot_bonus_pct) > 0) pros.push(`+${n(modifiers.loot_bonus_pct)}% Loot`);
  else if (n(modifiers.loot_bonus_pct) < 0) cons.push(`${n(modifiers.loot_bonus_pct)}% Loot`);

  if (n(modifiers.expedition_time_pct) < 0) pros.push(`Di chuyển nhanh +${Math.abs(n(modifiers.expedition_time_pct))}%`);
  else if (n(modifiers.expedition_time_pct) > 0) cons.push(`Di chuyển chậm +${n(modifiers.expedition_time_pct)}%`);

  if (n(modifiers.rad_per_leg_delta) < 0) pros.push(`Giảm ${Math.abs(n(modifiers.rad_per_leg_delta))} Xạ/chuyến`);
  else if (n(modifiers.rad_per_leg_delta) > 0) cons.push(`+${n(modifiers.rad_per_leg_delta)} Xạ/chuyến`);

  if (n(modifiers.stamina_cap_delta) > 0) pros.push(`+${n(modifiers.stamina_cap_delta)} Trần Thể lực`);
  else if (n(modifiers.stamina_cap_delta) < 0) cons.push(`${n(modifiers.stamina_cap_delta)} Trần Thể lực`);

  const cm = modifiers.combat_modifiers ?? {};
  if (n(cm.beastPowerPct) > 0) cons.push(`Thú biến dị +${n(cm.beastPowerPct)}% lực`);
  else if (n(cm.beastPowerPct) < 0) pros.push(`Thú biến dị ${n(cm.beastPowerPct)}% lực`);

  if (n(cm.floraRadPct) > 0) cons.push(`Thực vật +${n(cm.floraRadPct)}% xạ`);
  else if (n(cm.floraRadPct) < 0) pros.push(`Thực vật ${n(cm.floraRadPct)}% xạ`);

  if (n(cm.raiderAggroPct) > 0) cons.push(`Phiến quân +${n(cm.raiderAggroPct)}% lực`);
  else if (n(cm.raiderAggroPct) < 0) pros.push(`Phiến quân ${n(cm.raiderAggroPct)}% lực`);

  return { pros, cons };
}

export const GEAR_NAME_LABELS: Record<string, string> = {
  'Field Knife': 'Dao dã chiến',
  'Waxed Coat': 'Áo khoác sáp',
  'Hand Radio': 'Bộ đàm cầm tay',
};

export const GEAR_SLOT_LABELS: Record<string, string> = {
  WEAPON: 'Vũ khí',
  HELMET: 'Mũ / Mặt nạ',
  ARMOR: 'Giáp / Áo',
  BOOTS: 'Giày / Ủng',
  UTILITY: 'Phụ kiện',
  ACCESSORY: 'Phụ kiện',
  weapon: 'Vũ khí',
  helmet: 'Mũ / Mặt nạ',
  armor: 'Giáp / Áo',
  boots: 'Giày / Ủng',
  accessory: 'Phụ kiện',
};

export function normalizeSlotKey(slot: unknown): 'weapon' | 'helmet' | 'armor' | 'boots' | 'accessory' {
  const s = String(slot ?? '').toLowerCase();
  if (s === 'weapon' || s === 'helmet' || s === 'armor' || s === 'boots' || s === 'accessory') return s;
  return 'accessory';
}

export function formatGearAffixes(raw: unknown): string[] {
  let obj: Record<string, number> = {};
  if (typeof raw === 'string') {
    try { obj = JSON.parse(raw || '{}'); } catch { obj = {}; }
  } else if (raw && typeof raw === 'object') {
    obj = raw as Record<string, number>;
  }
  const out: string[] = [];
  if (Number(obj.combat_power)) out.push(`+${obj.combat_power} Lực`);
  if (Number(obj.evasion)) out.push(`+${obj.evasion} Né`);
  if (Number(obj.rad_resist)) out.push(`+${obj.rad_resist} Kháng xạ`);
  if (Number(obj.loot_bonus)) out.push(`+${obj.loot_bonus}% Loot`);
  if (Number(obj.rare_find)) out.push(`+${obj.rare_find}% Đồ hiếm`);
  if (Number(obj.speed_boost)) out.push(`${Number(obj.speed_boost) < 0 ? 'Nhanh' : 'Chậm'} ${Math.abs(Number(obj.speed_boost))}%`);
  if (Number(obj.durability_save)) out.push(`-${obj.durability_save}% Hao bền`);
  return out;
}

export const GEAR_RARITY_LABELS: Record<string, string> = {
  COMMON: 'Phổ thông',
  UNCOMMON: 'Ít gặp',
  RARE: 'Hiếm',
  EPIC: 'Sử thi',
  common: 'Phổ thông',
  uncommon: 'Ít gặp',
  rare: 'Hiếm',
  epic: 'Sử thi',
};

export const RECIPE_LABELS: Record<string, string> = {
  craft_herbal_medkit: 'Chế bộ sơ cứu thảo dược',
  craft_repair_kit: 'Chế bộ đồ nghề sửa trang bị',
  craft_stim_coffee: 'Pha cà phê đặc dã chiến',
  craft_bio_medkit: 'Chế bộ sơ cứu sinh học (×2)',
  craft_rad_away_bio: 'Chế thuốc giải xạ sinh học',
  craft_filter_mask: 'Chế mặt nạ lọc khí độc',
  craft_rad_suit: 'Chế đồ bảo hộ chống xạ',
};

export const ITEM_FALLBACK_LABELS: Record<string, string> = {
  water: 'Nước',
  food: 'Lương thực',
  power: 'Điện năng',
  defense: 'Phòng thủ',
  clean_water: 'Nước sạch đóng chai',
  canned_food: 'Đồ hộp dự trữ',
  herbal_medkit: 'Bộ sơ cứu thảo dược',
  rad_away: 'Thuốc giải xạ',
  rad_detox: 'Thuốc giải xạ',
  stim_coffee: 'Cà phê đặc dã chiến',
  scrap_metal: 'Phế liệu kim loại',
  cloth: 'Vải bạt & Băng gạc',
  electronic_parts: 'Linh kiện điện tử',
  battery_cell: 'Cell pin lưu trữ',
  alloy_plate: 'Thép hợp kim',
  energy_core: 'Lõi năng lượng',
  filter_mask: 'Mặt nạ lọc khí độc',
  rad_suit: 'Đồ bảo hộ chống xạ',
  repair_kit: 'Bộ đồ nghề sửa trang bị',
  map_fragment: 'Mảnh bản đồ khu vực',
  story_tape: 'Băng ghi âm Ngày Tắt Lưới',
  mutant_tissue: 'Mô sinh học biến dị',
  mutant_herb: 'Thảo dược đột biến',
  mutant_crystal: 'Tinh thạch dị biến',
};

export function localizeItemOrResource(id: string, itemCatalog?: Record<string, any>): string {
  if (!id) return '';
  return itemCatalog?.[id]?.name || ITEM_FALLBACK_LABELS[id] || id;
}

export const SCAVENGER_RARITY_LABELS: Record<string, string> = {
  R: 'R',
  SR: 'SR',
  SSR: 'SSR',
};

export const AWAKENING_ROMAN: Record<number, string> = {
  1: 'I',
  2: 'II',
  3: 'III',
  4: 'IV',
  5: 'V',
  6: 'VI',
  7: 'VII',
  8: 'VIII',
  9: 'IX',
  10: 'X',
};

export function formatSpeedLabel(speedPct: number): string {
  const n = Number(speedPct || 0);
  if (n < 0) return `Nhanh +${Math.abs(n)}%`;
  if (n > 0) return `Chậm -${n}%`;
  return 'Chuẩn';
}

export function localizeGearName(name: string): string {
  return GEAR_NAME_LABELS[name] || name;
}

export function formatDayClock(utcMs: number): string {
  const date = new Date(utcMs);
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `Ngày ${dd}/${mm} · ${hh}:${min}`;
}

export function formatRemainingHours(deadlineMs: number, nowMs: number): string {
  const diffMin = Math.round((deadlineMs - nowMs) / 60_000);
  if (diffMin <= 0) return 'Đã hết hạn';
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  return h > 0 ? `Còn ${h} giờ ${m > 0 ? `${m} phút` : ''}`.trim() : `Còn ${m} phút`;
}
