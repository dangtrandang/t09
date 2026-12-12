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
  FIGHT: 'Lợi nhuận cao nhất · Tốn máu, hao trang bị và tăng áp lực đe dọa',
  COUNTERMEASURE: 'An toàn hơn, giảm đe dọa · Tiêu hao vật tư/điện khắc chế',
  RETREAT: 'Bảo toàn lực lượng · Mất phần thưởng và giảm áp lực nhẹ',
  NEGOTIATE: 'Tránh đổ máu, tăng tin cậy · Chỉ dùng được với Phiến Quân, tốn vật tư',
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
  BUILDING_REPAIRED: 'Sửa chữa công trình',
  BASE_FORTIFIED: 'Gia cố phòng thủ',
  ITEM_CRAFTED: 'Chế tạo vật tư',
  GEAR_EQUIPPED: 'Trang bị vật dụng',
  GEAR_UNEQUIPPED: 'Tháo trang bị',
  SCAVENGER_HEALED: 'Điều trị nhân sự',
  SCAVENGER_RESTED: 'Cho nhân sự nghỉ ngơi',
  SCAVENGER_RECRUITED: 'Tuyển nhân sự mới',
  CORPSE_BEACON_RECOVERED: 'Thu hồi tín hiệu thi thể',
  BLIND_VAULT_DISCOVERED: 'Phát hiện kho bí mật',
  BLIND_VAULT_CLAIMED: 'Mở kho bí mật',
  STORY_TAPE_DECODED: 'Giải mã băng ghi âm',
  WORLD_RESET: 'Đặt lại thế giới',
};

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
