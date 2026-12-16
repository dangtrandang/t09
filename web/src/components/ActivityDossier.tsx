import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { apiRequest } from '../lib/api';
import {
  ATTITUDE_LABELS,
  AWAKENING_ROMAN,
  BUILDING_STATUS_LABELS,
  CONDITION_LABELS,
  GEAR_RARITY_LABELS,
  GEAR_SLOT_LABELS,
  formatGearAffixes,
  normalizeSlotKey,
  ITEM_FALLBACK_LABELS,
  LEADERSHIP_LABELS,
  NEWS_SOURCE_LABELS,
  RECIPE_LABELS,
  SCAVENGER_RARITY_LABELS,
  STATUS_LABELS,
  SUPPLY_SOURCE_LABELS,
  TIER_LABELS,
  TRAIT_AUTONOMY_HINT,
  TRAIT_LABELS,
  formatDayClock,
  formatRemainingHours,
  formatSpeedLabel,
  formatSupplyDelta,
  formatWeatherEffects,
  localizeGearName,
} from '../lib/i18n';
import { scavengerPortraitKey } from '../assets/resolver';
import { SketchFrame } from './SketchFrame';
import { CraftOutputIcon, GearSlotIcon } from './CraftOutputIcon';
import type { DialogueOpenRequest } from './DialogueModal';

const InvestigationPanel = lazy(() => import('./InvestigationPanel').then(m => ({ default: m.InvestigationPanel })));
const ChroniclePanel = lazy(() => import('./ChroniclePanel').then(m => ({ default: m.ChroniclePanel })));
import { computeSuggestedResupply } from '../lib/resupply';
import { computeSimNow, formatCountdown, formatRealRemaining, useDeadlineWatcher } from '../hooks/useLiveSimNow';
import { LiveCountdown, LiveMinutes, LiveProgress } from './LiveCountdown';
import { cleanJourneyLogs } from '../lib/journey';

export type DossierTab = 'station' | 'roster' | 'zones' | 'craft' | 'justice' | 'chronicle' | 'world';

interface ActivityDossierProps {
  data: any;
  activeTab: DossierTab;
  onSelectTab: (tab: DossierTab) => void;
  busyKey: string | null;
  onAction: (key: string, url: string, body: Record<string, any>, successMsg: string) => Promise<void>;
  onOpenDialogue?: (req: DialogueOpenRequest) => void;
}

const ZONE_MAP_COORDS: Record<string, { x: number; y: number }> = {
  old_tenement: { x: 19, y: 27 },
  abandoned_market: { x: 44, y: 31 },
  field_hospital: { x: 33, y: 53 },
  power_substation: { x: 64, y: 38 },
  flooded_metro: { x: 50, y: 73 },
  container_port: { x: 80, y: 60 },
  research_lab: { x: 16, y: 78 },
  broadcast_tower: { x: 79, y: 18 },
};

const STATION_ROOM_PINS: Array<{
  id: string;
  shortLabel: string;
  x: number;
  y: number;
}> = [
  { id: 'bunker_fortification', shortLabel: 'Cửa Hầm', x: 18, y: 27 },
  { id: 'solar_grid', shortLabel: 'Lưới Pin', x: 47, y: 27 },
  { id: 'radio_station', shortLabel: 'Đài Radio', x: 84, y: 27 },
  { id: 'workbench', shortLabel: 'Bàn Chế Tạo', x: 18, y: 55 },
  { id: 'command_core', shortLabel: 'Chỉ Huy', x: 39, y: 55 },
  { id: 'medical_bay', shortLabel: 'Trạm Xá', x: 61, y: 55 },
  { id: 'living_quarters', shortLabel: 'Khu Dân Cư', x: 82, y: 55 },
  { id: 'water_purifier', shortLabel: 'Lọc Nước', x: 18, y: 81 },
  { id: 'hydroponic_garden', shortLabel: 'Thủy Canh', x: 39, y: 81 },
  { id: 'storage_depot', shortLabel: 'Kho Dự Trữ', x: 61, y: 81 },
  { id: 'barracks', shortLabel: 'Doanh Trại', x: 82, y: 81 },
];

const GEAR_RARITY_SCORE_CLIENT: Record<string, number> = {
  LEGENDARY: 40,
  EPIC: 28,
  RARE: 18,
  UNCOMMON: 10,
  COMMON: 0,
};

function scoreGearClient(g: any): number {
  const dur = Number(g?.durability ?? 0);
  if (dur <= 0) return -1;
  const maxDur = Math.max(1, Number(g?.max_durability ?? dur));
  let aff: Record<string, unknown> = {};
  try {
    aff = typeof g.affixes_json === 'string' ? JSON.parse(g.affixes_json || '{}') : (g.affixes_json || {});
  } catch {
    aff = {};
  }
  let statScore = 0;
  for (const [k, v] of Object.entries(aff)) {
    const n = Number(v ?? 0);
    if (!Number.isFinite(n)) continue;
    if (k === 'combat_power') statScore += n * 3;
    else if (k === 'evasion' || k === 'rad_resist') statScore += n * 2;
    else if (k === 'hp_bonus' || k === 'stamina_bonus') statScore += n * 0.5;
    else statScore += n * 1.5;
  }
  const rarScore = GEAR_RARITY_SCORE_CLIENT[String(g?.rarity || 'COMMON').toUpperCase()] ?? 0;
  return statScore + rarScore + (dur / maxDur) * 4;
}

export const ActivityDossier = React.memo(function ActivityDossier({
  data,
  activeTab,
  onSelectTab,
  busyKey,
  onAction,
  onOpenDialogue,
}: ActivityDossierProps) {
  if (typeof window !== 'undefined') {
    const counts = ((window as any).__t09RenderCounts ??= {});
    counts.ActivityDossier = (counts.ActivityDossier || 0) + 1;
  }
  const res = data.station.resources;
  const scavengers: any[] = data.roster.scavengers ?? [];
  const livingScavengers = scavengers.filter(s => s.status !== 'DEAD' && s.status !== 'DISCHARGED' && Number(s.hp) > 0);
  const deceasedScavengers = scavengers.filter(s => s.status !== 'DISCHARGED' && (s.status === 'DEAD' || Number(s.hp) <= 0));
  const idleScavengers = livingScavengers.filter(s => s.status === 'IDLE');
  const zones: any[] = data.zones ?? [];
  const activeExpeditions: any[] = (data.expeditions ?? []).filter(
    (e: any) => !['COMPLETED', 'FAILED_DEAD'].includes(e.phase)
  );
  const beacons: any[] = (data.corpse_beacons ?? []).filter((b:any)=>b.active);
  const buildingCat = data.catalogs?.buildings ?? {};
  const itemCat = data.catalogs?.items ?? {};
  const bgCat = data.catalogs?.backgrounds ?? {};
  const perkCat = data.catalogs?.perks ?? {};
  const npcCat = data.catalogs?.npcs ?? {};

  const [selectedScavId, setSelectedScavId] = useState<string>(scavengers[0]?.id ?? '');
  const [selectedZoneId, setSelectedZoneId] = useState<string>(zones[0]?.id ?? '');
  const [dispatchScavId, setDispatchScavId] = useState<string>(idleScavengers[0]?.id ?? '');
  const [zoneView, setZoneView] = useState<'list' | 'map'>(() =>
    typeof window === 'undefined' || window.innerWidth >= 640 ? 'map' : 'list'
  );
  const [stationMapOpen, setStationMapOpen] = useState<boolean>(() =>
    typeof window === 'undefined' || window.innerWidth >= 640
  );
  const [buildingsListOpen, setBuildingsListOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.innerWidth < 640
  );
  const [highlightedBuildingId, setHighlightedBuildingId] = useState<string | null>(null);
  const [dispatchOpen, setDispatchOpen] = useState(false);
  const [useMapBoost, setUseMapBoost] = useState(false);
  const [riskPreview, setRiskPreview] = useState<any | null>(null);
  const [riskError, setRiskError] = useState<string>('');
  const [equipSlotPicker, setEquipSlotPicker] = useState<'weapon' | 'helmet' | 'armor' | 'boots' | 'accessory' | null>(null);
  const [gearFilter, setGearFilter] = useState<'stored' | 'equipped' | 'damaged' | 'all'>('stored');
  const [craftQtyByRecipe, setCraftQtyByRecipe] = useState<Record<string, number>>({});
  const [rosterView, setRosterView] = useState<'active' | 'residents' | 'recruit' | 'legacy'>('active');
  const [dischargeConfirmId,setDischargeConfirmId]=useState<string>('');
  const [supplyFilter, setSupplyFilter] = useState<'ALL' | 'RSS_SIGNAL' | 'EXPEDITION' | 'CRAFT' | 'NPC_TRADE' | 'STATION_VAULT'>('ALL');
  const [bestiaryFilter, setBestiaryFilter] = useState<'ALL' | 'mutant_beast' | 'mutant_flora' | 'roaming_raiders'>('ALL');
  const [confirmCoreUpgrade, setConfirmCoreUpgrade] = useState(false);
  const [scrollToSupply, setScrollToSupply] = useState(false);
  const [manualResupplyOpen, setManualResupplyOpen] = useState(false);
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [broadcastText, setBroadcastText] = useState('');

  useEffect(() => {
    if (!scrollToSupply || activeTab !== 'world') return;
    setScrollToSupply(false);
    window.requestAnimationFrame(() => {
      document.getElementById('supply-ledger-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }, [scrollToSupply, activeTab]);

  const supplyHistory: any[] = Array.isArray(data.supply_history) ? data.supply_history : [];
  const filteredSupplyHistory = useMemo(() => {
    if (supplyFilter === 'ALL') return supplyHistory;
    if (supplyFilter === 'STATION_VAULT') {
      return supplyHistory.filter((e: any) => e.source_type === 'STATION' || e.source_type === 'VAULT');
    }
    return supplyHistory.filter((e: any) => e.source_type === supplyFilter);
  }, [supplyHistory, supplyFilter]);

  const jumpToSupplyLedger = () => {
    setSupplyFilter('ALL');
    setScrollToSupply(true);
    onSelectTab('world');
  };

  const recruitmentPool: any = data.recruit_pool ?? { candidates: [], next_refresh_at_sim_ms: 0 };
  const recruitCandidates: any[] = recruitmentPool.candidates ?? [];
  const allGear: any[] = data.gear ?? [];
  const inventoryMap = useMemo(
    () => new Map<string, number>((data.inventory ?? []).map((i: any) => [i.item_id, Number(i.quantity)])),
    [data.inventory]
  );
  const itemName = (id: string) => itemCat[id]?.name || ITEM_FALLBACK_LABELS[id] || id;
  const radioLevel=Number((data.station.buildings??[]).find((b:any)=>b.building_id==='radio_station')?.level??0);
  const zoneUnlockReasons=(zone:any)=>{const req=zone.unlock_requires??{};const reasons:string[]=[];const required=Number(req.radio_station_level??0);if(radioLevel<required)reasons.push(`Nâng Trạm Radio lên cấp ${required} (hiện cấp ${radioLevel}).`);const gate=req.require_item??req.consume_or_have_item;if(gate){const decodedCount=Number(data.story_tapes_summary?.decoded_count??(data.story_tapes??[]).length);const available=Number(zone.unlock?.item_requirement?.available??(gate.item_id==='story_tape'?(inventoryMap.get('story_tape')??0)+decodedCount:gate.item_id==='filter_mask'?(inventoryMap.get('filter_mask')??0)+(inventoryMap.get('rad_suit')??0):(inventoryMap.get(gate.item_id)??0)));if(available<Number(gate.qty))reasons.push(`Cần có ${gate.qty} ${itemName(gate.item_id)}${gate.item_id==='story_tape'?' (hoặc đã giải mã)':gate.item_id==='filter_mask'?' (hoặc Bộ đồ chống xạ)':''} trong kho (hiện có ${available}).`);}return reasons;};
  const zoneDispatchReasons=(zone:any,scav:any)=>{const reasons=zoneUnlockReasons(zone);if(!scav)reasons.push('Cần có ít nhất một nhân sự còn sống và đang rảnh tại Trạm.');else{if(scav.status!=='IDLE')reasons.push('Nhân sự được chọn chưa sẵn sàng tại Trạm.');if(Number(scav.stamina)<Number(zone.stamina_cost))reasons.push(`Thể lực chưa đủ: cần ${zone.stamina_cost}, hiện có ${scav.stamina}.`);}return reasons;};
  const workbenchLevel = Number(
    (data.station.buildings ?? []).find((b: any) => b.building_id === 'workbench')?.level ?? 1
  );
  const healItems = Object.entries(itemCat as Record<string, any>).filter(
    ([id, def]) =>
      def?.effects &&
      (def.effects.hp !== undefined ||
        def.effects.stamina !== undefined ||
        def.effects.radiation !== undefined ||
        def.effects.morale !== undefined) &&
      (inventoryMap.get(id) ?? 0) > 0
  );
  const repairKitCount = inventoryMap.get('repair_kit') ?? 0;
  const repairGearGain = Number(itemCat['repair_kit']?.effects?.repair_gear_durability ?? 45);
  const workbenchDiscountPct = Number(data.station?.workbench_repair_discount_pct ?? 0);
  const formatMaterialCost = (items: Record<string, number> | null | undefined) =>
    Object.entries(items ?? {})
      .map(([id, qty]) => `${itemName(id)} ×${qty}`)
      .join(', ');
  const canPayMaterials = (items: Record<string, number> | null | undefined) =>
    Boolean(items) && Object.entries(items ?? {}).every(([id, qty]) => (inventoryMap.get(id) ?? 0) >= Number(qty));
  const resupplyEntries = [
    { itemId: 'clean_water', resourceKey: 'water', maxKey: 'water_max', stasisKey: 'water_stasis', resLabel: 'Nước', effectKey: 'base_water' },
    { itemId: 'canned_food', resourceKey: 'food', maxKey: 'food_max', stasisKey: 'food_stasis', resLabel: 'Lương thực', effectKey: 'base_food' },
    { itemId: 'battery_cell', resourceKey: 'power', maxKey: 'power_max', stasisKey: 'power_stasis', resLabel: 'Điện', effectKey: 'base_power' },
    { itemId: 'energy_core', resourceKey: 'power', maxKey: 'power_max', stasisKey: 'power_stasis', resLabel: 'Điện', effectKey: 'base_power' },
  ].filter(entry => Number(itemCat[entry.itemId]?.effects?.[entry.effectKey] ?? 0) > 0);
  const anyStasis = Boolean(res.water_stasis || res.power_stasis || res.food_stasis);
  const anyLowResource = anyStasis || Number(res.water) <= 19 || Number(res.food) <= 19 || Number(res.power) <= 19;
  const suggestedResupply = computeSuggestedResupply(data, false);
  const urgentSuggested = computeSuggestedResupply(data, true);
  const activeResupplyPlan = urgentSuggested.items.length ? urgentSuggested : suggestedResupply;
  const availableGear = allGear.filter(g => !g.is_equipped_by && !g.corpse_beacon_id && Number(g.durability) > 0);
  const storyTapeCount = inventoryMap.get('story_tape') ?? 0;
  const mapFragmentCount = inventoryMap.get('map_fragment') ?? 0;
  const storyTapesSummary = data.story_tapes_summary ?? {
    decoded_count: (data.story_tapes ?? []).length,
    total: Number(data.catalogs?.story_tapes_meta?.total ?? 8),
    decode_cost: data.catalogs?.story_tapes_meta?.decode_cost ?? { power: 2 },
    next_chapter: null,
    tapes: data.story_tapes ?? [],
  };
  const decodePowerCost = Number(storyTapesSummary.decode_cost?.power ?? 2);
  const weatherObj = data.station?.weather;
  const weatherDef = data.catalogs?.weather?.[weatherObj?.weather_code];
  const weatherEffects = formatWeatherEffects(weatherObj?.modifiers ?? weatherDef?.modifiers ?? {});

  useEffect(() => {
    setEquipSlotPicker(null);
  }, [selectedScavId]);

  useEffect(() => {
    if (!livingScavengers.some(s => s.id === selectedScavId)) {
      setSelectedScavId(livingScavengers[0]?.id ?? '');
    }
  }, [livingScavengers, selectedScavId]);

  useEffect(() => {
    if (!idleScavengers.some(s => s.id === dispatchScavId)) {
      setDispatchScavId(idleScavengers[0]?.id ?? '');
    }
  }, [idleScavengers, dispatchScavId]);

  useEffect(() => {
    if (activeTab !== 'zones' || !selectedZoneId || !dispatchScavId) {
      setRiskPreview(null);
      return;
    }
    let alive = true;
    setRiskError('');
    apiRequest(`/api/risk?scavengerId=${encodeURIComponent(dispatchScavId)}&zoneId=${encodeURIComponent(selectedZoneId)}`)
      .then(r => {
        if (alive) setRiskPreview(r);
      })
      .catch(err => {
        if (alive) {
          setRiskPreview(null);
          setRiskError(err.message);
        }
      });
    return () => {
      alive = false;
    };
  }, [activeTab, selectedZoneId, dispatchScavId, res.food_stasis]);

  const selectedScav = livingScavengers.find(s => s.id === selectedScavId) ?? livingScavengers[0] ?? null;
  const selectedZone = zones.find(z => z.id === selectedZoneId) ?? zones[0] ?? null;
  const dispatchScav = idleScavengers.find(s => s.id === dispatchScavId) ?? null;
  const selectedZoneReasons=selectedZone?zoneDispatchReasons(selectedZone,dispatchScav):['Chưa chọn khu vực.'];
  if(riskError)selectedZoneReasons.push(`Không thể xác minh rủi ro: ${riskError}`);
  const zoneById = useMemo(() => new Map(zones.map(z => [z.id, z])), [zones]);
  const scavById = useMemo(() => new Map(scavengers.map(s => [s.id, s])), [scavengers]);
  const activeExpByScav = useMemo(
    () => new Map<string, any>(activeExpeditions.map(e => [e.scavenger_id, e])),
    [activeExpeditions]
  );
  const timeScale = Number(data.world?.time_scale || 1);
  const simNowMs = Number(data.world?.sim_now_utc_ms ?? data.world?.simulatedClockUtcMs ?? Date.now());
  const syncedAtMs = Number(data.world?.syncedAtMs ?? Date.now());
  const activeUpgrade:any=data.station?.active_upgrade??null;const activeCraft:any=data.station?.active_craft??null;
  const countdownTargets = [...activeExpeditions.map((e:any) => e.phase === 'WAITING_ORDER' ? Number(e.waiting_deadline_utc_ms) : Number(e.eta_utc_ms ?? (Number(e.started_at_utc_ms) + Number(e.total_duration_ms)))),Number(recruitmentPool.next_refresh_at_sim_ms),activeUpgrade?.finishes_at_utc_ms,activeCraft?.finishes_at_utc_ms];
  useDeadlineWatcher(simNowMs, timeScale, syncedAtMs, countdownTargets);
  const nowMs = computeSimNow(simNowMs, timeScale, syncedAtMs);
  const poolRefreshMs = Number(recruitmentPool.next_refresh_at_sim_ms || 0);
  const poolCountdownNode = (
    <LiveCountdown targetMs={poolRefreshMs} simNowMs={simNowMs} timeScale={timeScale} syncedAtMs={syncedAtMs} padHours />
  );
  const fortifyConfig=data.catalogs?.station_actions?.fortify??{cost:{items:{scrap_metal:3},power:4,defense_gain:8},defense:Number(res.defense),defense_max:Number(res.defense_max)};
  const fortifyScrap=inventoryMap.get('scrap_metal')??0;
  const fortifyReason=Number(fortifyConfig.defense)>=Number(fortifyConfig.defense_max)?'Phòng thủ đã đạt giới hạn tối đa.':res.power_stasis?'Tê liệt Điện đang khóa gia cố.':fortifyScrap<Number(fortifyConfig.cost.items.scrap_metal)?`Thiếu Phế liệu kim loại: cần ${fortifyConfig.cost.items.scrap_metal}, hiện có ${fortifyScrap}.`:Number(res.power)<Number(fortifyConfig.cost.power)?`Thiếu Điện: cần ${fortifyConfig.cost.power}, hiện có ${res.power}.`:null;

  const formatMissionInfo = (exp: any) => {
    const z = zoneById.get(exp.zone_id);
    const totalMin = Math.max(1, Math.round(Number(exp.total_duration_ms || 0) / 60_000));
    const etaMs = Number(exp.eta_utc_ms ?? (Number(exp.started_at_utc_ms) + Number(exp.total_duration_ms || 0)));
    const targetMs = exp.phase === 'WAITING_ORDER' && exp.waiting_deadline_utc_ms ? Number(exp.waiting_deadline_utc_ms) : etaMs;
    const etaDate = new Date(etaMs);
    const etaClock = `${String(etaDate.getHours()).padStart(2, '0')}:${String(etaDate.getMinutes()).padStart(2, '0')}`;
    const remainingText = (
      <LiveCountdown
        targetMs={targetMs}
        simNowMs={simNowMs}
        timeScale={timeScale}
        syncedAtMs={syncedAtMs}
        prefix={exp.phase === 'WAITING_ORDER' ? 'Đang tạm dừng chờ chỉ thị · Tự quyết sau: ' : 'Còn '}
        realMode="parens"
      />
    );
    const shortRemaining = (
      <LiveCountdown
        targetMs={targetMs}
        simNowMs={simNowMs}
        timeScale={timeScale}
        syncedAtMs={syncedAtMs}
        realMode="parens"
      />
    );
    return {
      zoneName: z?.name || exp.zone_id,
      tier: z?.tier,
      phaseLabel: STATUS_LABELS[exp.phase] || exp.phase,
      totalMin,
      remainingText,
      etaText: exp.phase === 'WAITING_ORDER' ? 'Tạm dừng chờ chỉ thị' : `${etaClock} · ${formatDayClock(etaMs).split(' · ')[0]}`,
      shortRemaining,
      speedLabel: timeScale > 1 ? `Đang chạy tốc độ ${timeScale}x` : 'Tốc độ thực 1x',
    };
  };

  const renderScavengerDetail = (s: any) => {
    const trait = s.traits?.[0];
    const bgName = bgCat[s.background_id]?.name || 'Nhân sự Trạm 09';
    const equippedList: any[] = s.gear ?? [];
    const hpVal = Number(s.hp ?? 0);
    const maxHp = Math.max(1, Number(s.max_hp ?? 100));
    const staminaVal = Number(s.stamina ?? 0);
    const maxStamina = Math.max(1, Number(s.max_stamina ?? 100));
    const moraleVal = Number(s.morale ?? 0);
    const radVal = Number(s.radiation ?? 0);
    const rarity = String(s.rarity || 'R');
    const awakeningStage = Number(s.awakening_stage ?? 0);
    const awaken = s.awakening_preview ?? null;
    const perks: string[] = s.perks ?? [];
    const activeExp = activeExpByScav.get(s.id);
    const mission = activeExp ? formatMissionInfo(activeExp) : null;
    const isAway = s.status !== 'IDLE';
    const restWaterCost = s.background_id === 'mechanic' ? 3 : 2;

    const radStatus = s.radiation_status ?? (
      radVal >= 90
        ? { tier: 'CRITICAL', label: 'Nguy kịch phóng xạ (Khóa xuất phát)', summary: 'Khóa xuất phát thám hiểm — cần giải xạ dưới 90.' }
        : radVal >= 60
          ? { tier: 'SEVERE', label: 'Nhiễm xạ nặng (-30% Lực)', summary: '-30% Chiến lực · -20% trần Máu · -50% hồi thể lực.' }
          : radVal >= 30
            ? { tier: 'MILD', label: 'Nhiễm xạ nhẹ (-15% Lực)', summary: '-15% Chiến lực thực chiến · -30% hồi thể lực.' }
            : { tier: 'SAFE', label: 'An toàn', summary: 'Không phạt chiến đấu (ngưỡng phạt bắt đầu từ ≥30).' }
    );
    const statRows = [
      { key: 'hp', label: 'Máu', value: hpVal, text: `${hpVal} / ${maxHp}`, pct: Math.min(100, Math.round((hpVal / maxHp) * 100)), warn: hpVal < Math.round(maxHp * 0.4), cls: 'stat-hp', title: '' },
      { key: 'stamina', label: 'Thể lực', value: staminaVal, text: `${staminaVal} / ${maxStamina}`, pct: Math.min(100, Math.round((staminaVal / maxStamina) * 100)), warn: staminaVal < 35, cls: 'stat-stamina', title: '' },
      { key: 'morale', label: 'Tinh thần', value: moraleVal, text: `${moraleVal} / 100`, pct: Math.min(100, moraleVal), warn: false, cls: 'stat-morale', title: '' },
      {
        key: 'radiation',
        label: `Nhiễm xạ · ${radStatus.label}`,
        value: radVal,
        text: `${radVal} / 100`,
        pct: Math.min(100, radVal),
        warn: radVal >= 30,
        cls: 'stat-rad',
        title: radStatus.summary,
      },
    ];

    const lastReport = (data.priority_queue?.return_reports ?? []).find(
      (r: any) => r.scavenger_id === s.id || r.scavenger_name === s.name
    );

    return (
      <div className="detail-panel scav-dossier">
        {/* Tầng 1: Header mở rộng toàn chiều ngang (Ảnh chân dung + Tên + KPI + 4 thanh 2x2) */}
        <div className="scav-hero">
          <div className="scav-portrait-wrap">
            <SketchFrame
              category="scavengers"
              id={scavengerPortraitKey(s)}
              fallbackId={s.background_id}
              title={s.name}
              subtitle={bgName}
            />
          </div>

          <div className="scav-hero-main">
            <div className="card-head">
              <div className="name-with-rarity">
                <span className={`rarity-badge rarity-${rarity.toLowerCase()}`}>{SCAVENGER_RARITY_LABELS[rarity] || rarity}</span>
                <h3>{s.name}</h3>
                {awakeningStage > 0 && (
                  <span className="awakening-badge">✦ THỨC TỈNH {AWAKENING_ROMAN[awakeningStage] || awakeningStage}</span>
                )}
              </div>
              <span className={`status-tag ${s.status === 'IDLE' ? 'is-ok' : 'is-warn'}`}>
                {STATUS_LABELS[s.status] || s.status}
              </span>
            </div>

            <div className="scav-identity-row">
              <strong>{bgName}</strong>
              <span className="scav-sep">·</span>
              <span className="gender-pill">{s.gender === 'female' ? 'Nữ' : 'Nam'}</span>
              <span className="scav-sep">·</span>
              <span>
                Tính cách: <strong>{(s.traits ?? []).map((t: string) => TRAIT_LABELS[t] || t).join(', ')}</strong>
              </span>
              {trait && TRAIT_AUTONOMY_HINT[trait] && (
                <span className="muted">({TRAIT_AUTONOMY_HINT[trait]})</span>
              )}
              {onOpenDialogue && s.status !== 'DEAD' && s.status !== 'DISCHARGED' && (
                <>
                  <button
                    type="button"
                    className="btn btn-sm scav-chat-btn"
                    title="Động viên hồi +4..6 Tinh thần và nhận manh mối thực địa (1 lần/ngày)"
                    onClick={() =>
                      onOpenDialogue({
                        sessionType: 'SCAVENGER_CHAT',
                        targetId: s.id,
                        portraitKey: s.portrait_key || s.id,
                        subtitle: `Scavenger · ${bgName} · +4..6 Tinh thần & Manh mối (1 lần/ngày)`,
                      })
                    }
                  >
                    Trò chuyện (+Tinh thần &amp; Manh mối)
                  </button>
                  {s.chatted_today && (
                    <span className="status-tag is-ok chatted-today-tag">Đã tiếp chuyện hôm nay</span>
                  )}
                </>
              )}
            </div>

            {s.passive_recovery?.active && (
              <div className="scav-recovery-pill" title="Tự hồi phục chậm theo thời gian khi ở tại Trạm; xưởng cũng tự bảo dưỡng dần đồ còn độ bền (>0) nếu kho dư trên 5 Phế liệu.">
                <span className="scav-recovery-dot" aria-hidden="true" />
                <strong>Hồi tự nhiên:</strong>{' '}
                +{s.passive_recovery.rates.stamina_per_hour} TL/h (trần {s.passive_recovery.stamina_cap}) · +{s.passive_recovery.rates.hp_per_hour} Máu/h · +{s.passive_recovery.rates.morale_per_hour} TT/h
                {s.passive_recovery.rates.rad_per_hour > 0 ? ` · -${s.passive_recovery.rates.rad_per_hour} Xạ/h` : ' · Tạm dừng giải xạ'}
                {Number(s.passive_recovery.rates.maintenance_per_hour ?? 0) > 0 && ` · Bảo trì +${s.passive_recovery.rates.maintenance_per_hour}đ/h`}
              </div>
            )}

            {(() => {
              const eff = s.effective_stats ?? {};
              const totalPow = Number(eff.combat_power ?? s.base_combat_power ?? 20);
              const basePow = Number(eff.base_combat_power ?? s.base_combat_power ?? 20);
              const perkPow = Number(eff.perk_combat_power ?? 0);
              const gearPow = Number(eff.gear_combat_power ?? 0);
              const totalSpeed = Number(eff.speed_pct ?? s.speed_pct ?? 0);
              const totalLoot = Number(eff.loot_bonus_pct ?? s.loot_bonus_pct ?? 0);
              const powParts = [`Nền ${basePow}`];
              if (perkPow > 0) powParts.push(`Nội tại +${perkPow}`);
              if (gearPow > 0) powParts.push(`Đồ +${gearPow}`);
              return (
                <div className="scav-kpi-row">
                  <div className="scav-kpi-box" title="Tổng chiến lực thực chiến bao gồm nền, nội tại và trang bị còn độ bền.">
                    <span className="scav-kpi-label">Chiến lực thực chiến</span>
                    <strong>{totalPow}</strong>
                    <small className="scav-kpi-sub">{powParts.join(' · ')}</small>
                  </div>
                  <div className="scav-kpi-box">
                    <span className="scav-kpi-label">Tốc độ</span>
                    <strong>{formatSpeedLabel(totalSpeed)}</strong>
                    {(Number(eff.evasion ?? 0) > 0 || Number(eff.rad_resist ?? 0) > 0) && (
                      <small className="scav-kpi-sub">Né {eff.evasion ?? 0} · Kháng xạ {eff.rad_resist ?? 0}</small>
                    )}
                  </div>
                  <div className="scav-kpi-box">
                    <span className="scav-kpi-label">Thưởng Loot</span>
                    <strong>+{totalLoot}%</strong>
                    {Number(eff.crystal_drop_bonus_pct ?? 0) > 0 && (
                      <small className="scav-kpi-sub">+{eff.crystal_drop_bonus_pct}% tỉ lệ Tinh thạch</small>
                    )}
                  </div>
                </div>
              );
            })()}

            <dl className="stat-grid stat-grid-2col">
              {statRows.map(st => (
                <div key={st.key} className={`stat-row ${st.cls} ${st.warn ? 'is-alert' : ''}`}>
                  <div className="stat-row-head">
                    <dt>{st.label}</dt>
                    <dd>{st.text}</dd>
                  </div>
                  <div className="stat-bar" aria-hidden="true">
                    <span className="stat-bar-fill" style={{ width: `${st.pct}%` }} />
                  </div>
                </div>
              ))}
            </dl>

            {mission && (
              <div className="mission-box scav-mission-banner">
                <div className="mission-box-title">Đang ngoài hiện trường · {mission.zoneName}{mission.tier ? ` (Cấp ${mission.tier})` : ''}</div>
                <div className="scav-mission-meta">
                  <span>Pha: <strong>{mission.phaseLabel}</strong></span>
                  <span>Thời lượng: {mission.totalMin} phút · <strong>{mission.remainingText}</strong></span>
                  <span>Dự kiến về: <strong>{mission.etaText}</strong></span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Tầng 2: Thân 2 cột cân bằng (Nội tại & Thức Tỉnh | Trang bị & Hồi phục) */}
        <div className="scav-body-grid">
          <div className="scav-col">
            <section className="scav-card">
              <div className="sub-label">Nội tại riêng (Perks)</div>
              {perks.length > 0 ? (
                <ul className="scav-perk-list">
                  {perks.map(pid => (
                    <li key={pid}>
                      <strong>{perkCat[pid]?.name || pid}</strong>
                      {perkCat[pid]?.description && <p>{perkCat[pid].description}</p>}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">Chưa kích hoạt nội tại riêng.</p>
              )}
            </section>

            {awaken && (
              <section className="scav-card scav-awaken-card">
                <div className="awakening-head">
                  <div className="sub-label">Người Thức Tỉnh ({awaken.stage}/{awaken.max_stage})</div>
                  {awaken.stage > 0 && <span className="status-tag is-ok">Đã thức tỉnh</span>}
                </div>
                {awaken.next_stage ? (
                  <>
                    <div className="scav-awaken-title">{awaken.title}</div>
                    <div className="scav-chip-row">
                      <span className="scav-chip is-bonus">+{awaken.bonuses.max_hp} Max HP</span>
                      <span className="scav-chip is-bonus">+{awaken.bonuses.max_stamina} Max TL</span>
                      <span className="scav-chip is-bonus">+{awaken.bonuses.base_combat_power} Chiến lực</span>
                      <span className="scav-chip is-bonus">+{awaken.bonuses.loot_bonus_pct}% Loot</span>
                      {awaken.unlock_perk_name && (
                        <span className="scav-chip is-perk">Mở nội tại: {awaken.unlock_perk_name}</span>
                      )}
                    </div>
                    <div className="scav-awaken-costs">
                      <span className="scav-cost-title">
                        Tỉ lệ thành công: <strong>{awaken.success_chance_pct ?? 70}%</strong>
                        {awaken.chance_breakdown && (
                          <span className="muted">
                            {' '}(Nền {awaken.chance_breakdown.basePct}%
                            {awaken.chance_breakdown.medicalBayBonusPct > 0 ? ` + Trạm Xá ${awaken.chance_breakdown.medicalBayBonusPct}%` : ''}
                            {awaken.chance_breakdown.rarityBonusPct > 0 ? ` + Phẩm chất ${awaken.chance_breakdown.rarityBonusPct}%` : ''}
                            {awaken.chance_breakdown.pityBonusPct > 0 ? ` + Tích lũy ${awaken.chance_breakdown.pityBonusPct}%` : ''})
                          </span>
                        )}
                      </span>
                      <small className="muted">
                        Nếu thất bại: tiêu hao toàn bộ nguyên liệu, chịu phản phệ (-18 HP, +12 Xạ, -6 Tinh thần) nhưng tích lũy +8% cho lần thử sau. Xây/nâng Trạm Xá Boong-ke (+3%/cấp, tối đa +30%) để tăng độ an toàn; bậc tối đa mở theo cấp Trung Tâm Chỉ Huy (hiện Cấp {awaken.world_tier ?? data.station?.world_tier ?? 1}/10).
                      </small>
                    </div>
                    <div className="scav-awaken-costs">
                      <span className="scav-cost-title">Chi phí đột phá:</span>
                      <div className="scav-chip-row">
                        {Object.entries(awaken.cost?.items ?? {}).map(([id, qty]: any) => {
                          const have = inventoryMap.get(id) ?? 0;
                          const short = have < Number(qty);
                          return (
                            <span key={id} className={`scav-chip ${short ? 'is-short' : 'is-ok'}`}>
                              {itemName(id)} {have}/{qty}
                            </span>
                          );
                        })}
                        {Number(awaken.cost?.power ?? 0) > 0 && (
                          <span className={`scav-chip ${Number(res.power) < Number(awaken.cost.power) ? 'is-short' : 'is-ok'}`}>
                            Điện {res.power}/{awaken.cost.power}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="inline-actions scav-awaken-actions">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={!awaken.can_awaken || busyKey === `awaken-${s.id}`}
                        onClick={() =>
                          onAction(
                            `awaken-${s.id}`,
                            '/api/actions/station/awaken',
                            { scavengerId: s.id },
                            `${s.name} đã đột phá ${awaken.title}!`
                          )
                        }
                      >
                        {busyKey === `awaken-${s.id}` ? 'Đang đột phá...' : `Đột phá Bậc ${AWAKENING_ROMAN[awaken.next_stage] || awaken.next_stage}`}
                      </button>
                      {awaken.reason && <small className="action-lock-reason">{awaken.reason}</small>}
                    </div>
                  </>
                ) : (
                  <p className="muted">Đã đạt đỉnh Thức Tỉnh ({awaken.stage}/{awaken.max_stage}).</p>
                )}
              </section>
            )}
          </div>

          <div className="scav-col">
            <section className="scav-card">
              {(() => {
                const bySlot = new Map<string, any>();
                for (const g of equippedList) bySlot.set(normalizeSlotKey(g.slot), g);
                const filledCount = bySlot.size;
                const pickerItems = equipSlotPicker
                  ? availableGear.filter((g) => normalizeSlotKey(g.slot) === equipSlotPicker)
                  : [];

                const GEAR_ROWS: Array<{ key: 'weapon' | 'helmet' | 'armor' | 'boots' | 'accessory'; label: string }> = [
                  { key: 'weapon', label: 'Vũ khí' },
                  { key: 'helmet', label: 'Mũ / Mặt nạ' },
                  { key: 'armor', label: 'Giáp / Áo' },
                  { key: 'boots', label: 'Giày / Ủng' },
                  { key: 'accessory', label: 'Phụ kiện' },
                ];

                let quickEquipUpgrades = 0;
                for (const { key } of GEAR_ROWS) {
                  const pool = availableGear
                    .filter((x) => normalizeSlotKey(x.slot) === key)
                    .sort((a, b) => scoreGearClient(b) - scoreGearClient(a));
                  if (pool.length === 0) continue;
                  const cur = bySlot.get(key) ?? null;
                  if (!cur || Number(cur.durability) <= 0 || scoreGearClient(pool[0]) > scoreGearClient(cur)) {
                    quickEquipUpgrades += 1;
                  }
                }
                const quickEquipKey = `quick-equip-${s.id}`;
                const unequipAllKey = `unequip-all-${s.id}`;

                return (
                  <>
                    <div className="card-head gear-ledger-head">
                      <div className="sub-label">Trang bị mang theo ({filledCount}/5)</div>
                      {isAway ? (
                        <span className="meta-note">Ngoài hiện trường</span>
                      ) : (
                        <div className="gear-quick-actions">
                          {(() => {
                            const wornEquipped = equippedList
                              .filter((x: any) => Number(x.durability) < Number(x.max_durability))
                              .sort(
                                (a: any, b: any) =>
                                  Number(a.durability) / Math.max(1, Number(a.max_durability)) -
                                  Number(b.durability) / Math.max(1, Number(b.max_durability))
                              );
                            const repairSetTarget = wornEquipped[0] ?? null;
                            const repairSetKey = `repair-set-${s.id}`;
                            return repairSetTarget ? (
                              <button
                                type="button"
                                className="btn btn-sm"
                                disabled={repairKitCount < 1 || busyKey === repairSetKey}
                                title={
                                  repairKitCount < 1
                                    ? 'Thiếu Bộ đồ nghề trong kho để sửa nhanh cả bộ.'
                                    : `Dùng 1 Bộ đồ nghề (+${repairGearGain}đ độ bền) san đều cho toàn bộ ${wornEquipped.length} món đang mặc bị mòn (có ${repairKitCount} bộ).`
                                }
                                onClick={() =>
                                  onAction(
                                    repairSetKey,
                                    '/api/actions/station/repair-gear',
                                    { gearId: repairSetTarget.id },
                                    `Đã dùng 1 Bộ đồ nghề sửa nhanh cả bộ trang bị của ${s.name}.`
                                  )
                                }
                              >
                                {busyKey === repairSetKey ? 'Đang sửa...' : `Sửa cả bộ (${repairKitCount})`}
                              </button>
                            ) : null;
                          })()}
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={quickEquipUpgrades === 0 || busyKey === quickEquipKey}
                            title={
                              quickEquipUpgrades > 0
                                ? `Tự động mặc ${quickEquipUpgrades} món tốt nhất còn độ bền từ kho vào các ô trống hoặc nâng cấp đồ yếu hơn.`
                                : 'Đã mang trang bị tốt nhất hiện có trong kho.'
                            }
                            onClick={async () => {
                              await onAction(
                                quickEquipKey,
                                '/api/actions/station/quick-equip',
                                { scavengerId: s.id },
                                `Đã mặc nhanh trang bị tốt nhất cho ${s.name}.`
                              );
                              setEquipSlotPicker(null);
                            }}
                          >
                            {busyKey === quickEquipKey
                              ? 'Đang mặc...'
                              : quickEquipUpgrades > 0
                                ? `Mặc nhanh (+${quickEquipUpgrades})`
                                : 'Mặc nhanh'}
                          </button>
                          {filledCount > 0 && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={busyKey === unequipAllKey}
                              title="Tháo toàn bộ trang bị đang mang trả về kho Trạm 09"
                              onClick={async () => {
                                await onAction(
                                  unequipAllKey,
                                  '/api/actions/station/unequip-all',
                                  { scavengerId: s.id },
                                  `Đã tháo toàn bộ trang bị của ${s.name} về kho.`
                                );
                                setEquipSlotPicker(null);
                              }}
                            >
                              {busyKey === unequipAllKey ? 'Đang tháo...' : 'Tháo hết'}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="gear-ledger-list">
                      {GEAR_ROWS.map(({ key, label }) => {
                        const g = bySlot.get(key) ?? null;
                        const matchingInWarehouse = availableGear.filter((x) => normalizeSlotKey(x.slot) === key).length;
                        const needsRepair = g ? Number(g.durability) < Number(g.max_durability) : false;
                        const broken = g ? Number(g.durability) <= 0 : false;
                        const durPct = g ? Math.max(0, Math.min(100, Math.round((Number(g.durability) / Math.max(1, Number(g.max_durability))) * 100))) : 0;
                        const rarityCls = g ? `rarity-edge-${String(g.rarity || 'common').toLowerCase()}` : '';
                        const affixes = g ? formatGearAffixes(g.affixes_json) : [];
                        const repairGearKey = g ? `repair-gear-${g.id}` : '';
                        const isPicking = equipSlotPicker === key;
                        return (
                          <div className={`gear-ledger-row ${g ? 'is-filled' : 'is-empty'} ${rarityCls} ${broken ? 'is-broken' : ''} ${isPicking ? 'is-picking' : ''}`} key={key}>
                            <div className="gear-ledger-slot">
                              <GearSlotIcon slot={key} />
                              <span className="gear-slot-label">{label}</span>
                            </div>

                            <div className="gear-ledger-item">
                              {g ? (
                                <>
                                  <div className="gear-ledger-item-head">
                                    <strong className="gear-slot-name">{localizeGearName(g.name)}</strong>
                                    <span className={`gear-dur-tag ${broken ? 'is-broken' : needsRepair ? 'is-worn' : ''}`}>
                                      {broken ? 'HỎNG' : `${g.durability}/${g.max_durability}`}
                                    </span>
                                  </div>
                                  {!broken && durPct < 25 && (
                                    <span className="dur-warn-pill">Mòn &lt;25% · -25% chỉ số</span>
                                  )}
                                  <div className="gear-dur-bar" aria-hidden="true">
                                    <span
                                      className={`gear-dur-fill ${durPct <= 25 ? 'is-low' : durPct <= 60 ? 'is-mid' : 'is-high'}`}
                                      style={{ width: `${durPct}%` }}
                                    />
                                  </div>
                                  {affixes.length > 0 && (
                                    <div className="gear-ledger-affixes">{affixes.join(' · ')}</div>
                                  )}
                                  {needsRepair && !broken && g.direct_repair_cost?.items && (
                                    <div className="gear-repair-hint">
                                      Sửa: {formatMaterialCost(g.direct_repair_cost.items)}
                                      {workbenchDiscountPct > 0 ? ` (-${workbenchDiscountPct}%)` : ''}
                                    </div>
                                  )}
                                  {broken && (
                                    <div className="gear-repair-hint is-broken">Hỏng hoàn toàn · Cần 1 Bộ đồ nghề để phục hồi</div>
                                  )}
                                </>
                              ) : (
                                <span className="gear-ledger-empty">Chưa trang bị</span>
                              )}
                            </div>

                            <div className="gear-ledger-actions">
                              {g ? (
                                <>
                                  {needsRepair && !broken && g.direct_repair_cost?.items && (
                                    <button
                                      type="button"
                                      className="btn btn-sm"
                                      disabled={isAway || !canPayMaterials(g.direct_repair_cost.items) || busyKey === `direct-repair-${g.id}`}
                                      title={`Sửa đầy ngay bằng nguyên liệu (${workbenchDiscountPct > 0 ? `giảm ${workbenchDiscountPct}%` : 'giá gốc'}): ${formatMaterialCost(g.direct_repair_cost.items)}`}
                                      onClick={() =>
                                        onAction(
                                          `direct-repair-${g.id}`,
                                          '/api/actions/station/repair-gear-direct',
                                          { gearId: g.id },
                                          `Đã sửa đầy độ bền ${localizeGearName(g.name)}.`
                                        )
                                      }
                                    >
                                      Sửa
                                    </button>
                                  )}
                                  {broken && (
                                    <button
                                      type="button"
                                      className="btn btn-sm"
                                      disabled={isAway || repairKitCount < 1 || busyKey === repairGearKey}
                                      title={`Phục hồi đồ hỏng bằng 1 Bộ đồ nghề (+${repairGearGain}đ, tự san phần dư sang các món đang mặc bị mòn).`}
                                      onClick={() =>
                                        onAction(
                                          repairGearKey,
                                          '/api/actions/station/repair-gear',
                                          { gearId: g.id },
                                          `Đã phục hồi ${localizeGearName(g.name)} bằng Bộ đồ nghề.`
                                        )
                                      }
                                    >
                                      Phục hồi
                                    </button>
                                  )}
                                  {matchingInWarehouse > 0 && !isAway && (
                                    <button type="button" className="btn btn-sm" onClick={() => setEquipSlotPicker(isPicking ? null : key)}>
                                      {isPicking ? 'Đóng' : `Đổi (${matchingInWarehouse})`}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    disabled={isAway || busyKey === `unequip-${g.id}`}
                                    onClick={() =>
                                      onAction(
                                        `unequip-${g.id}`,
                                        '/api/actions/station/equip',
                                        { scavengerId: s.id, gearId: g.id, unequip: true },
                                        `Đã tháo ${localizeGearName(g.name)} về kho.`
                                      )
                                    }
                                  >
                                    Tháo
                                  </button>
                                </>
                              ) : matchingInWarehouse > 0 ? (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  disabled={isAway}
                                  onClick={() => setEquipSlotPicker(isPicking ? null : key)}
                                >
                                  {isPicking ? 'Đóng' : `Gắn (${matchingInWarehouse})`}
                                </button>
                              ) : (
                                <span className="gear-ledger-none">Kho trống</span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {equipSlotPicker && (
                      <div className="slot-picker-panel">
                        <div className="card-head">
                          <strong>Chọn {GEAR_SLOT_LABELS[equipSlotPicker]} từ kho Trạm ({pickerItems.length})</strong>
                          <button type="button" className="btn btn-sm" onClick={() => setEquipSlotPicker(null)}>Đóng</button>
                        </div>
                        {pickerItems.length === 0 ? (
                          <p className="muted">Không còn món {GEAR_SLOT_LABELS[equipSlotPicker]} rảnh trong kho.</p>
                        ) : (
                          <div className="slot-picker-list">
                            {pickerItems.map((item) => {
                              const aff = formatGearAffixes(item.affixes_json);
                              const eqKey = `equip-${item.id}`;
                              return (
                                <div className="slot-picker-item" key={item.id}>
                                  <div>
                                    <strong>{localizeGearName(item.name)}</strong>{' '}
                                    <span className="muted">({GEAR_RARITY_LABELS[item.rarity] || item.rarity} · Bền {item.durability}/{item.max_durability})</span>
                                    {aff.length > 0 && (
                                      <div className="gear-affix-chips">
                                        {aff.map((a, idx) => <span key={idx} className="affix-chip">{a}</span>)}
                                      </div>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-sm"
                                    disabled={isAway || busyKey === eqKey}
                                    onClick={async () => {
                                      await onAction(
                                        eqKey,
                                        '/api/actions/station/equip',
                                        { scavengerId: s.id, gearId: item.id },
                                        `Đã gắn ${localizeGearName(item.name)} cho ${s.name}.`
                                      );
                                      setEquipSlotPicker(null);
                                    }}
                                  >
                                    Gắn vào ô
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                );
              })()}
            </section>

            <section className="scav-card scav-care-card">
              <div className="sub-label">Điều trị nhanh &amp; Nghỉ ngơi (bấm 1 chạm để dùng)</div>
              {healItems.length === 0 ? (
                <p className="muted">Kho hiện không còn vật tư hồi phục.</p>
              ) : (
                <div className="care-item-grid">
                  {healItems.map(([id, def]: [string, any]) => {
                    const qty = inventoryMap.get(id) ?? 0;
                    const eff = def.effects ?? {};
                    const effectBits: string[] = [];
                    if (eff.hp) effectBits.push(`+${eff.hp} HP`);
                    if (eff.radiation) effectBits.push(`${eff.radiation} Xạ`);
                    if (eff.stamina) effectBits.push(`+${eff.stamina} TL`);
                    if (eff.morale) effectBits.push(`+${eff.morale} TT`);
                    const healKey = `heal-${s.id}-${id}`;
                    return (
                      <button
                        key={id}
                        type="button"
                        className="care-item-btn"
                        disabled={isAway || busyKey === healKey}
                        onClick={() =>
                          onAction(
                            healKey,
                            '/api/actions/station/heal',
                            { scavengerId: s.id, itemId: id },
                            `Đã dùng ${def.name} cho ${s.name}.`,
                          )
                        }
                      >
                        <CraftOutputIcon itemId={id} label={def.name} size="xs" />
                        <span className="care-item-text">
                          <strong>{def.name}</strong>
                          <small>{effectBits.join(' · ')} · còn ×{qty}</small>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {(() => {
                const staminaCap = res.food_stasis ? Math.min(70, maxStamina) : maxStamina;
                const staminaGain = Math.max(0, Math.min(30, staminaCap - staminaVal));
                const staminaFull = staminaVal >= staminaCap;
                return (
                  <>
                    <p className="scav-rest-hint">
                      <strong>Nghỉ ngơi:</strong> hồi <strong>tức thì +30 Thể lực</strong> (không tốn thời gian chờ, vẫn sẵn sàng xuất phát ngay · tốn {restWaterCost} Nước &amp; 2 Lương{res.food_stasis ? ' · trần tạm thời 70 TL do Tê liệt Lương' : ''}).
                    </p>
                    <div className="scav-care-footer">
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={isAway || Boolean(res.water_stasis) || staminaFull || busyKey === 'rest'}
                        title={
                          res.water_stasis
                            ? 'Tê liệt Nước đang khóa hành động hồi phục.'
                            : staminaFull
                              ? `Thể lực đã đạt trần (${staminaVal}/${staminaCap}).`
                              : `Hồi tức thì +${staminaGain} Thể lực (tối đa +30 TL), không mất thời gian chờ.`
                        }
                        onClick={() =>
                          onAction(
                            'rest',
                            '/api/actions/station/rest',
                            { scavengerId: s.id },
                            `${s.name} đã nghỉ ngơi tức thì (+${staminaGain} thể lực, tốn ${restWaterCost} Nước & 2 Lương thực).`
                          )
                        }
                      >
                        {res.water_stasis
                          ? 'Khóa (Tê liệt Nước)'
                          : staminaFull
                            ? `Thể lực đã đầy (${staminaVal}/${staminaCap})`
                            : `Nghỉ ngơi tức thì (+${staminaGain} TL · -${restWaterCost} Nước / -2 Lương)`}
                      </button>

                      {dischargeConfirmId !== s.id && (
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          disabled={s.status !== 'IDLE' || livingScavengers.length <= 1 || busyKey === `discharge-${s.id}`}
                          title={
                            s.status !== 'IDLE'
                              ? 'Chỉ giải ngũ được nhân sự đang ở Trạm.'
                              : livingScavengers.length <= 1
                                ? 'Phải giữ lại tối thiểu một nhân sự còn sống.'
                                : 'Giải ngũ nhân sự này khỏi Trạm 09'
                          }
                          onClick={() => setDischargeConfirmId(s.id)}
                        >
                          Cho rời trạm
                        </button>
                      )}
                    </div>
                  </>
                );
              })()}

              {dischargeConfirmId === s.id && (
                <div className="discharge-controls is-confirming">
                  <p className="discharge-confirm-text" role="alert">
                    Xác nhận giải ngũ <strong>{s.name}</strong>? Trang bị đang mang sẽ được tháo trả về kho Trạm 09.
                  </p>
                  <div className="discharge-confirm-actions">
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      disabled={busyKey === `discharge-${s.id}`}
                      onClick={() => {
                        setDischargeConfirmId('');
                        void onAction(
                          `discharge-${s.id}`,
                          '/api/actions/station/discharge',
                          { scavengerId: s.id },
                          `${s.name} đã rời Trạm; trang bị đã được trả về kho.`
                        );
                      }}
                    >
                      Xác nhận giải ngũ
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => setDischargeConfirmId('')}>
                      Hủy
                    </button>
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>

        {/* Tầng 3: Chuyến đi gần nhất thu gọn 1 dòng, bấm để xem chi tiết */}
        {lastReport && (
          <details className="scav-recent-trip">
            <summary>
              <span className="scav-recent-title">Chuyến đi gần nhất · <strong>{lastReport.zone_name}</strong></span>
              <span className="scav-recent-loot">
                {lastReport.loot_empty
                  ? 'Không có vật phẩm'
                  : (lastReport.loot || []).map((x: any) => `${itemName(x.item_id)} ×${x.qty}`).join(', ')}
              </span>
            </summary>
            <div className="scav-recent-body">
              <ul className="journey-log">
                {cleanJourneyLogs(lastReport.journey_logs || []).slice(-4).map((log: any, i: number) => (
                  <li key={i}>{log.text}</li>
                ))}
              </ul>
            </div>
          </details>
        )}
      </div>
    );
  };

  return (
    <section className="activity-dossier" aria-label="Hồ sơ hoạt động">
      <nav className="folder-tabs" aria-label="Nhóm hồ sơ">
        {(
          [
            ['station', 'Trạm 09', 0],
            ['roster', 'Đội ngũ', 0],
            ['zones', 'Khu vực', 0],
            ['craft', 'Chế tạo', 0],
            ['justice', 'Tư pháp', data.priority_queue?.crime_cases?.length ?? 0],
            ['chronicle', 'Nhật ký Trạm', 0],
            ['world', 'Thế giới & Sổ cái', 0],
          ] as [DossierTab, string, number][]
        ).map(([id, label, badge]) => (
          <button
            key={id}
            type="button"
            className={`folder-tab ${activeTab === id ? 'is-active' : ''}`}
            aria-pressed={activeTab === id}
            onClick={() => onSelectTab(id)}
          >
            <span>{label}</span>
            {badge > 0 && <span className="folder-tab-badge">{badge > 9 ? '9+' : badge}</span>}
          </button>
        ))}
      </nav>

      <div className="dossier-body">
        {activeTab === 'station' && (() => {
          const allBuildings: any[] = data.station.buildings ?? [];
          const builtCount = allBuildings.filter((b: any) => Number(b.level) > 0).length;
          const totalBuildings = allBuildings.length;
          const maxBuildingLevel = Number(data.station?.max_building_level ?? 10);
          const worldTier = Number(data.station?.world_tier ?? 1);
          const worldTierEffects = data.station?.world_tier_effects ?? { world_tier: worldTier, max_building_level: worldTier, max_awakening_stage: worldTier, enemy_scale_pct: 0, loot_quality_bonus_pct: 0 };
          const coreBuilding = allBuildings.find((b: any) => b.building_id === 'command_core') ?? null;
          const otherBuildings = allBuildings.filter((b: any) => b.building_id !== 'command_core');
          const effectLabels: Record<string, string> = {
            world_tier: 'Tầng Thế Giới',
            max_building_level: 'Trần Công trình',
            max_awakening_stage: 'Trần Thức Tỉnh',
            enemy_scale_pct: 'Sức mạnh Quái/Địch',
            loot_quality_bonus_pct: 'Chất lượng Loot',
            water_per_day: 'Nước/ngày',
            food_per_day: 'Lương thực/ngày',
            power_per_day: 'Điện/ngày',
            defense_per_day: 'Phòng thủ hồi/ngày',
            power_upkeep_per_day: 'Tải điện/ngày',
            hidden_signal_bonus_pct: 'Tín hiệu bí mật',
            wanderer_chance_bonus_pct: 'Tỷ lệ người xin trú',
            rad_clean_per_hour: 'Khử xạ/giờ',
            max_recipe_tier: 'Cấp công thức tối đa',
            defense_max_bonus: 'Trần Phòng thủ',
            repair_discount_pct: 'Giảm chi phí sửa chữa',
            resident_capacity_bonus: 'Chỗ ở Cư dân',
            community_trust_per_day: 'Niềm tin cộng đồng/ngày',
            scavenger_capacity_bonus: 'Quân số Scavenger',
            passive_stamina_per_hour_bonus: 'Hồi Thể lực tại Trạm/giờ',
            passive_hp_per_hour_bonus: 'Hồi Máu tại Trạm/giờ',
            med_heal_bonus_pct: 'Hiệu quả thuốc/sơ cứu',
            awaken_success_bonus_pct: 'Tỉ lệ thành công Thức Tỉnh',
            resource_cap_bonus: 'Trần kho Nước/Lương/Điện',
          };
          const formatEffectText = (nextEffects: Record<string, any> | undefined) =>
            Object.entries(nextEffects ?? {})
              .filter(([, v]: any) => Number(v.delta) !== 0)
              .map(([key, v]: any) => {
                if (key === 'unlock_tier') return `Mở khóa khu vực cấp ${v.to}`;
                if (key === 'max_recipe_tier') return `Mở khóa công thức cấp ${v.to}`;
                if (key === 'power_upkeep_per_day') return `Tải điện -${v.delta}/ngày`;
                if (key === 'world_tier' || key === 'max_building_level' || key === 'max_awakening_stage') {
                  return `${effectLabels[key]} → Cấp ${v.to}`;
                }
                return `${effectLabels[key] ?? key} ${Number(v.delta) > 0 ? '+' : ''}${v.delta}${key.includes('_pct') ? '%' : ''}`;
              })
              .join(' · ') || 'Không có hiệu quả tăng thêm';

          const buildingById = new Map<string, any>(allBuildings.map((b: any) => [b.building_id, b]));
          const jumpToBuilding = (buildingId: string) => {
            setHighlightedBuildingId(buildingId);
            if (typeof window !== 'undefined') {
              window.requestAnimationFrame(() => {
                const el = document.getElementById(`bldg-${buildingId}`);
                if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
              });
            }
          };

          return (
          <div className="tab-section">
            <div className="section-toolbar">
              <h2>Sơ đồ phòng ban Trạm 09 ({builtCount}/{totalBuildings} đang vận hành)</h2>
              <button
                type="button"
                className="btn"
                onClick={() => setStationMapOpen(v => !v)}
              >
                {stationMapOpen ? 'Ẩn sơ đồ boong-ke' : 'Hiện sơ đồ boong-ke'}
              </button>
            </div>

            {stationMapOpen && (
              <div className="survey-map bunker-map" role="region" aria-label="Sơ đồ mặt cắt 11 phòng ban Trạm 09">
                <div className="survey-map-grid bunker-map-grid">
                  <img
                    src="/assets/sketches/station/bunker_cutaway_map.jpg"
                    alt="Mặt cắt kiến trúc boong-ke Trạm 09 gồm 3 tầng và 11 phòng ban"
                    className="survey-map-bg"
                    draggable={false}
                  />
                  <div className="bunker-map-vignette" aria-hidden="true" />
                  {STATION_ROOM_PINS.map((room) => {
                    const b = buildingById.get(room.id);
                    const lv = Number(b?.level ?? 0);
                    const isUnbuilt = lv <= 0;
                    const isUpgrading = activeUpgrade?.target_id === room.id;
                    const cond = String(b?.condition ?? 'INTACT');
                    const isAlert = !isUnbuilt && (cond === 'DAMAGED' || cond === 'CONTAMINATED');
                    const fullName = buildingCat[room.id]?.name || room.shortLabel;
                    const isHighlighted = highlightedBuildingId === room.id;
                    return (
                      <button
                        key={room.id}
                        type="button"
                        className={`bunker-room-pin ${isUnbuilt ? 'is-unbuilt' : ''} ${isUpgrading ? 'is-upgrading' : ''} ${isAlert ? 'is-alert' : ''} ${isHighlighted ? 'is-selected' : ''}`}
                        style={{ left: `${room.x}%`, top: `${room.y}%` }}
                        title={`${fullName} · ${isUnbuilt ? 'Chưa xây' : `Cấp ${lv}/${maxBuildingLevel}`}${isUpgrading ? ' · Đang thi công' : ''}${isAlert ? ` · ${CONDITION_LABELS[cond] || cond}` : ''} — Bấm để xem & thao tác`}
                        onClick={() => jumpToBuilding(room.id)}
                      >
                        <span className="bunker-room-lv">{isUnbuilt ? '—' : `C${lv}`}</span>
                        <span className="bunker-room-name">
                          {room.shortLabel}
                          {isUpgrading ? ' ⚒' : isAlert ? ' ⚠' : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="survey-map-legend">
                  <span><strong>Mặt đất</strong> · Tầng hầm B1 · Tầng hầm B2</span>
                  <span><span className="legend-dot" /> Bấm vào phòng để đi tới thẻ xây / nâng cấp</span>
                  <span><strong className="legend-lock">Viền đỏ</strong> Hư hại / Nhiễm xạ</span>
                </div>
              </div>
            )}

            {coreBuilding && (() => {
              const coreDef = buildingCat['command_core'];
              const coreName = coreDef?.name || 'Trung Tâm Chỉ Huy Trạm 09';
              const coreLevel = Number(coreBuilding.level ?? 1);
              const coreIsMax = coreLevel >= maxBuildingLevel;
              const coreUpgradeKey = 'upgrade-command_core';
              const coreCost = coreBuilding.upgrade_cost ?? null;
              const coreItems = Object.entries(coreCost?.items ?? {}).map(([id, qty]) => ({ id, qty: Number(qty), have: inventoryMap.get(id) ?? 0 }));
              const coreShortages = coreItems.filter(x => x.have < x.qty);
              const corePower = Number(coreCost?.power ?? 0);
              const lockedByActive = Boolean(activeUpgrade && activeUpgrade.target_id !== 'command_core');
              const activeRem = activeUpgrade ? formatCountdown(Number(activeUpgrade.finishes_at_utc_ms), nowMs) : '';
              const coreReason = coreIsMax
                ? `Đã đạt cấp tối đa ${maxBuildingLevel}/${maxBuildingLevel}.`
                : lockedByActive
                  ? `Đang thi công ${buildingCat[activeUpgrade.target_id]?.name || activeUpgrade.target_id} (còn ${activeRem}).`
                  : activeUpgrade
                    ? 'Trung Tâm Chỉ Huy đang được nâng cấp.'
                    : res.power_stasis
                      ? 'Tê liệt Điện đang khóa nâng cấp.'
                      : coreShortages.length
                        ? `Thiếu ${coreShortages.map(x => `${itemName(x.id)} ×${x.qty - x.have}`).join(', ')}.`
                        : Number(res.power) < corePower
                          ? `Thiếu Điện: cần ${corePower}, hiện có ${res.power}.`
                          : null;
              const nextEnemyScale = Number(coreBuilding.next_effects?.enemy_scale_pct?.to ?? worldTierEffects.enemy_scale_pct);
              const nextLootBonus = Number(coreBuilding.next_effects?.loot_quality_bonus_pct?.to ?? worldTierEffects.loot_quality_bonus_pct);

              return (
                <article
                  id="bldg-command_core"
                  className={`folio-entry command-core-card ${highlightedBuildingId === 'command_core' ? 'is-room-highlighted' : ''}`}
                  key="command_core"
                >
                  <div className="command-core-top">
                    <SketchFrame category="buildings" id="command_core" title={coreName} compact />
                    <div className="command-core-head">
                      <div>
                        <span className="card-kicker">LÕI ĐIỀU HÀNH · TIẾN TRÌNH THẾ GIỚI</span>
                        <h3>{coreName}</h3>
                      </div>
                      <span className="meta-note">World Cấp {coreLevel}/{maxBuildingLevel}</span>
                    </div>
                  </div>
                  <div className="command-core-stats">
                    <span className="bonus-chip">Trần Công trình: <strong>Cấp {worldTierEffects.max_building_level}/{maxBuildingLevel}</strong></span>
                    <span className="bonus-chip">Trần Thức Tỉnh: <strong>Bậc {AWAKENING_ROMAN[worldTierEffects.max_awakening_stage] || worldTierEffects.max_awakening_stage}</strong></span>
                    <span className="bonus-chip is-cost">Sức mạnh Địch ngoài vùng: <strong>+{worldTierEffects.enemy_scale_pct}%</strong></span>
                    <span className="bonus-chip">Thưởng chất lượng Loot: <strong>+{worldTierEffects.loot_quality_bonus_pct}%</strong></span>
                  </div>
                  {!coreIsMax && (
                    <div className="upgrade-preview command-core-preview">
                      <strong>Nâng lên World Cấp {coreBuilding.next_level}:</strong>
                      <span>
                        Mở trần Công trình &amp; Thức Tỉnh Cấp {coreBuilding.next_level} · Loot +{nextLootBonus}% ·{' '}
                        {Number(coreBuilding.upgrade_duration_minutes) >= 60 ? `${Number(coreBuilding.upgrade_duration_minutes) / 60} giờ` : `${coreBuilding.upgrade_duration_minutes} phút`}
                      </span>
                      <span className="world-tier-warn">
                        ⚠ Lưu ý: Khi hoàn tất nâng Trung Tâm Chỉ Huy lên Cấp {coreBuilding.next_level}, toàn bộ Quái/Thực vật/Phiến quân ngoài vùng sẽ mạnh thêm +{nextEnemyScale}% và mở khóa sinh vật bậc cao mới.
                      </span>
                      <strong>Chi phí:</strong>
                      <div className="candidate-cost-pills">
                        {coreItems.map(x => (
                          <span key={x.id} className={`cost-pill has-icon ${Number(x.have) < Number(x.qty) ? 'is-short' : 'is-ok'}`}>
                            <CraftOutputIcon itemId={x.id} label={itemName(x.id)} size="xs" />
                            <span>{itemName(x.id)} ×{x.qty} ({x.have})</span>
                          </span>
                        ))}
                        {corePower > 0 && (
                          <span className={`cost-pill has-icon ${Number(res.power) < corePower ? 'is-short' : 'is-ok'}`}>
                            <CraftOutputIcon itemId="battery_cell" label="Điện" size="xs" />
                            <span>Điện ×{corePower} ({res.power})</span>
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                  {activeUpgrade?.target_id === 'command_core' && (
                    <div className="station-job-banner">
                      <strong>ĐANG NÂNG CẤP TRUNG TÂM CHỈ HUY → WORLD CẤP {activeUpgrade.target_level}</strong>
                      <span><LiveCountdown targetMs={Number(activeUpgrade.finishes_at_utc_ms)} simNowMs={simNowMs} timeScale={timeScale} syncedAtMs={syncedAtMs} prefix="Còn " realMode="dot" /></span>
                      <LiveProgress startedMs={Number(activeUpgrade.started_at_utc_ms)} targetMs={Number(activeUpgrade.finishes_at_utc_ms)} simNowMs={simNowMs} timeScale={timeScale} syncedAtMs={syncedAtMs} />
                    </div>
                  )}
                  <div className="inline-actions">
                    {!confirmCoreUpgrade ? (
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={Boolean(coreReason) || busyKey === coreUpgradeKey}
                        onClick={() => setConfirmCoreUpgrade(true)}
                      >
                        {coreIsMax
                          ? `Đã đạt World Cấp ${maxBuildingLevel}`
                          : res.power_stasis
                            ? 'Khóa do Tê liệt'
                            : coreShortages.length > 0 || Number(res.power) < corePower
                              ? 'Thiếu vật tư'
                              : `Nâng Trung Tâm Chỉ Huy → World Cấp ${coreBuilding.next_level}`}
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="btn btn-danger"
                          disabled={Boolean(coreReason) || busyKey === coreUpgradeKey}
                          onClick={async () => {
                            setConfirmCoreUpgrade(false);
                            await onAction(
                              coreUpgradeKey,
                              '/api/actions/station/building',
                              { action: 'upgrade', buildingId: 'command_core' },
                              `Đã khởi công nâng Trung Tâm Chỉ Huy lên World Cấp ${coreBuilding.next_level}.`
                            );
                          }}
                        >
                          Xác nhận nâng World Cấp {coreBuilding.next_level} (Địch +{nextEnemyScale}%)
                        </button>
                        <button type="button" className="btn" onClick={() => setConfirmCoreUpgrade(false)}>
                          Hủy
                        </button>
                      </>
                    )}
                    {coreReason && !coreIsMax && !res.power_stasis && coreShortages.length === 0 && Number(res.power) >= corePower && (
                      <small className="action-lock-reason">{coreReason}</small>
                    )}
                  </div>
                </article>
              );
            })()}

            <div className="section-toolbar">
              <h2>Công trình Trạm 09 ({builtCount}/{totalBuildings} đang vận hành · Trần hiện tại Cấp {worldTier}/{maxBuildingLevel})</h2>
              <div className="inline-actions">
                {!buildingsListOpen && highlightedBuildingId && highlightedBuildingId !== 'command_core' && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setHighlightedBuildingId(null)}
                  >
                    Bỏ chọn phòng
                  </button>
                )}
                <button
                  type="button"
                  className="btn"
                  onClick={() => setBuildingsListOpen(v => !v)}
                >
                  {buildingsListOpen ? 'Thu gọn danh sách' : `Mở toàn bộ (${otherBuildings.length})`}
                </button>
              </div>
            </div>

            {Boolean(res.power_stasis) && (
              <div className="lock-banner">
                <span className="stamp stamp-danger">KHÓA DO TÊ LIỆT ĐIỆN</span>
                <span>Cần hồi phục Điện lên từ 20 trở lên để xây dựng hoặc nâng cấp công trình.</span>
              </div>
            )}

            {(() => {
              const visibleBuildings = buildingsListOpen
                ? otherBuildings
                : otherBuildings.filter(
                    (b: any) =>
                      b.building_id === highlightedBuildingId ||
                      activeUpgrade?.target_id === b.building_id ||
                      (Number(b.level) > 0 && b.condition && b.condition !== 'INTACT')
                  );
              if (visibleBuildings.length === 0) {
                return (
                  <p className="muted" style={{ margin: '6px 0 14px' }}>
                    Danh sách {otherBuildings.length} công trình đang thu gọn — bấm trực tiếp vào từng phòng trên <strong>Sơ đồ phòng ban Trạm 09</strong> phía trên để mở thao tác nhanh, hoặc bấm <strong>Mở toàn bộ ({otherBuildings.length})</strong>.
                  </p>
                );
              }
              return (
            <div className="cards-grid">
              {visibleBuildings.map((b: any) => {
                const def = buildingCat[b.building_id];
                const name = def?.name || 'Công trình';
                const upgradeKey = `upgrade-${b.building_id}`;
                const repairKey = `repair-${b.building_id}`;
                const levelNum = Number(b.level);
                const isNotBuilt = levelNum <= 0;
                const isMax = levelNum >= maxBuildingLevel;
                const requiresCoreLv = b.requires_command_core_level ? Number(b.requires_command_core_level) : null;
                const upgradeCost=b.upgrade_cost??null;
                const upgradeItems=Object.entries(upgradeCost?.items??{}).map(([id,qty])=>({id,qty:Number(qty),have:inventoryMap.get(id)??0}));
                const upgradeShortages=upgradeItems.filter(x=>x.have<x.qty);
                const upgradePower=Number(upgradeCost?.power??0);
                const lockedByActiveUpgrade=Boolean(activeUpgrade&&activeUpgrade.target_id!==b.building_id);const activeUpgradeRemaining=activeUpgrade?formatCountdown(Number(activeUpgrade.finishes_at_utc_ms),nowMs):'';const activeUpgradeReal=activeUpgrade?formatRealRemaining(Number(activeUpgrade.finishes_at_utc_ms)-nowMs,timeScale):'';
                const upgradeReason=isMax?`Đã đạt cấp tối đa ${maxBuildingLevel}/${maxBuildingLevel}.`:requiresCoreLv?`Cần nâng Trung Tâm Chỉ Huy lên Cấp ${requiresCoreLv} trước.`:lockedByActiveUpgrade?`Đang thi công ${buildingCat[activeUpgrade.target_id]?.name||activeUpgrade.meta?.building_name||activeUpgrade.target_id} — còn ${activeUpgradeRemaining}${activeUpgradeReal?` (${activeUpgradeReal} ở ${timeScale}x)`:''}.`:activeUpgrade?'Công trình này đang được thi công.':res.power_stasis?'Tê liệt Điện đang khóa xây/nâng cấp.':upgradeShortages.length?`Thiếu ${upgradeShortages.map(x=>`${itemName(x.id)} ×${x.qty-x.have}`).join(', ')}.`:Number(res.power)<upgradePower?`Thiếu Điện: cần ${upgradePower}, hiện có ${res.power}.`:null;
                const repairCost=b.repair_cost??null;
                const repairItems=Object.entries(repairCost?.items??{}).map(([id,qty])=>({id,qty:Number(qty),have:inventoryMap.get(id)??0}));
                const repairShortages=repairItems.filter(x=>x.have<x.qty);
                const repairPower=Number(repairCost?.power??0);
                const repairReason=repairShortages.length?`Thiếu ${repairShortages.map(x=>`${itemName(x.id)} ×${x.qty-x.have}`).join(', ')}.`:Number(res.power)<repairPower?`Thiếu Điện: cần ${repairPower}, hiện có ${res.power}.`:null;
                const effectText=formatEffectText(b.next_effects);
                return (
                  <article
                    id={`bldg-${b.building_id}`}
                    className={`folio-entry building-card ${isNotBuilt ? 'is-unbuilt' : ''} ${highlightedBuildingId === b.building_id ? 'is-room-highlighted' : ''}`}
                    key={b.building_id}
                  >
                    <SketchFrame category="buildings" id={b.building_id} title={name} compact />
                    <div className="building-body">
                      <div className="card-head">
                        <h3>{name}</h3>
                        <span className={isNotBuilt ? 'status-tag' : 'meta-note'}>
                          {isNotBuilt ? 'Chưa xây' : `Cấp ${b.level}/${maxBuildingLevel}`}
                        </span>
                      </div>
                      <p className="meta-line">
                        Trạng thái: <strong>{BUILDING_STATUS_LABELS[b.status] || b.status}</strong>
                        {!isNotBuilt && <> · Tình trạng: <strong>{CONDITION_LABELS[b.condition] || b.condition}</strong></>}
                      </p>
                      {!isMax && <div className="upgrade-preview"><strong>{isNotBuilt ? 'Xây Cấp 1:' : `Cấp ${b.next_level}:`}</strong><span>{effectText} · {Number(b.upgrade_duration_minutes)>=60?`${Number(b.upgrade_duration_minutes)/60} giờ`:`${b.upgrade_duration_minutes} phút`}</span><strong>Chi phí:</strong><div className="candidate-cost-pills">{upgradeItems.map(x=><span key={x.id} className={`cost-pill has-icon ${Number(x.have)<Number(x.qty)?'is-short':'is-ok'}`}><CraftOutputIcon itemId={x.id} label={itemName(x.id)} size="xs" /><span>{itemName(x.id)} ×{x.qty} ({x.have})</span></span>)}{upgradePower>0&&<span className={`cost-pill has-icon ${Number(res.power)<upgradePower?'is-short':'is-ok'}`}><CraftOutputIcon itemId="battery_cell" label="Điện" size="xs" /><span>Điện ×{upgradePower} ({res.power})</span></span>}</div></div>}
                      {activeUpgrade?.target_id===b.building_id&&<div className="station-job-banner"><strong>{activeUpgrade.target_level === 1 ? 'ĐANG XÂY DỰNG · CẤP 1' : `ĐANG THI CÔNG NÂNG CẤP · CẤP ${activeUpgrade.target_level}`}</strong><span><LiveCountdown targetMs={Number(activeUpgrade.finishes_at_utc_ms)} simNowMs={simNowMs} timeScale={timeScale} syncedAtMs={syncedAtMs} prefix="Còn " realMode="dot" /></span><LiveProgress startedMs={Number(activeUpgrade.started_at_utc_ms)} targetMs={Number(activeUpgrade.finishes_at_utc_ms)} simNowMs={simNowMs} timeScale={timeScale} syncedAtMs={syncedAtMs} /></div>}
                      {isMax && <p className="muted">Công trình đã đạt cấp tối đa {maxBuildingLevel}/{maxBuildingLevel}.</p>}
                      <div className="inline-actions">
                        <button
                          type="button"
                          className={`btn ${isNotBuilt && !upgradeReason ? 'btn-primary' : ''}`}
                          disabled={Boolean(upgradeReason) || busyKey === upgradeKey}
                          onClick={() =>
                            onAction(
                              upgradeKey,
                              '/api/actions/station/building',
                              { action: isNotBuilt ? 'build' : 'upgrade', buildingId: b.building_id },
                              isNotBuilt ? `Đã khởi công xây dựng ${name}.` : `Đã khởi công nâng cấp ${name}.`
                            )
                          }
                        >
                          {isMax ? 'Đã tối đa' : requiresCoreLv ? `Cần Trung Tâm Chỉ Huy Cấp ${requiresCoreLv}` : res.power_stasis ? 'Hết Điện (0)' : upgradeShortages.length||Number(res.power)<upgradePower ? 'Thiếu vật tư' : isNotBuilt ? 'Xây dựng' : 'Nâng cấp'}
                        </button>
                        {upgradeReason && !isMax && !requiresCoreLv && !res.power_stasis && upgradeShortages.length === 0 && Number(res.power) >= upgradePower && (
                          <small className="action-lock-reason">{upgradeReason}</small>
                        )}
                        {!isNotBuilt && b.condition !== 'INTACT' && (<>
                          <button
                            type="button"
                            className="btn"
                            disabled={Boolean(repairReason) || busyKey === repairKey}
                            onClick={() =>
                              onAction(
                                repairKey,
                                '/api/actions/station/building',
                                { action: 'repair', buildingId: b.building_id },
                                `Đã sửa chữa ${name}.`
                              )
                            }
                          >
                            Sửa chữa
                          </button>
                          <small className="action-cost">Chi phí sửa: {repairItems.map(x=>`${itemName(x.id)} ×${x.qty} (có ${x.have})`).join(' · ')}{repairPower>0?` · Điện ×${repairPower} (có ${res.power})`:''}</small>
                          {repairReason && <small className="action-lock-reason">{repairReason}</small>}
                        </>)}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
              );
            })()}
          </div>
          );
        })()}

        {activeTab === 'craft' && (
          <div className="tab-section crafting-tab">
            <div className="craft-hero-header">
              <SketchFrame
                category="buildings"
                id="workbench"
                title="Xưởng chế tạo Trạm 09"
                subtitle={`Bàn chế tạo Cấp ${workbenchLevel}/${data.station?.max_building_level ?? 10}`}
                compact
              />
              <div className="craft-hero-info">
                <div className="card-head">
                  <h2>Xưởng chế tạo · Bàn cấp {workbenchLevel}/{data.station?.max_building_level ?? 10}</h2>
                  <span className="meta-note">{activeCraft ? 'Đang vận hành' : 'Sẵn sàng chế tạo'}</span>
                </div>
                <p className="meta-line">
                  Chế tạo vật tư y tế, đồ nghề sửa chữa và trang bị thực địa từ nguồn phế liệu thu hồi. Nâng cấp Bàn Chế Tạo để mở công thức bậc cao và giảm chi phí sửa đồ.
                </p>
              </div>
            </div>
            {activeCraft&&<div className="station-job-banner"><strong>XƯỞNG ĐANG CHẾ TẠO · {RECIPE_LABELS[activeCraft.target_id]||itemName(activeCraft.meta?.output_item||activeCraft.target_id)}{Number(activeCraft.quantity??1)>1?` (×${activeCraft.quantity})`:''}</strong><span><LiveCountdown targetMs={Number(activeCraft.finishes_at_utc_ms)} simNowMs={simNowMs} timeScale={timeScale} syncedAtMs={syncedAtMs} prefix="Còn " realMode="dot" /></span><LiveProgress startedMs={Number(activeCraft.started_at_utc_ms)} targetMs={Number(activeCraft.finishes_at_utc_ms)} simNowMs={simNowMs} timeScale={timeScale} syncedAtMs={syncedAtMs} /></div>}
            <div className="ledger-section">
              <div className="inventory-head-row">
                <h3>Kho vật tư tại Trạm</h3>
                <button
                  type="button"
                  className="btn btn-sm supply-jump-btn"
                  onClick={jumpToSupplyLedger}
                >
                  Xem nhật ký nhập/xuất kho →
                </button>
              </div>
              <div className="inventory-grid">
                {(data.inventory ?? [])
                  .filter((i: any) => Number(i.quantity) > 0)
                  .map((i: any) => (
                    <div className="inventory-chip has-icon" key={i.item_id}>
                      <CraftOutputIcon itemId={i.item_id} label={itemName(i.item_id)} size="xs" />
                      <span className="inventory-chip-name">{itemName(i.item_id)}</span>
                      <strong>{i.quantity}</strong>
                    </div>
                  ))}
              </div>
              {(() => {
                const storedGear = allGear.filter((g) => !g.is_equipped_by && !g.corpse_beacon_id);
                const equippedGearAll = allGear.filter((g) => Boolean(g.is_equipped_by));
                const damagedEligible = allGear.filter((g) => {
                  if (g.corpse_beacon_id) return false;
                  if (Number(g.durability) >= Number(g.max_durability)) return false;
                  const holder = g.is_equipped_by ? scavById.get(g.is_equipped_by) : null;
                  return !holder || holder.status === 'IDLE';
                });
                const damagedAll = allGear.filter((g) => !g.corpse_beacon_id && Number(g.durability) < Number(g.max_durability));
                const filteredGear =
                  gearFilter === 'stored'
                    ? storedGear
                    : gearFilter === 'equipped'
                      ? equippedGearAll
                      : gearFilter === 'damaged'
                        ? damagedAll
                        : allGear;
                return (
                  <div className="warehouse-gear-block">
                    <div className="warehouse-gear-head">
                      <h4>Kho Trang bị ({allGear.length} món)</h4>
                      <button
                        type="button"
                        className={`btn btn-primary btn-sm ${busyKey === 'repair-all-gear' ? 'is-pending' : ''}`.trim()}
                        disabled={damagedEligible.length === 0 || repairKitCount < 1 || busyKey === 'repair-all-gear'}
                        aria-busy={busyKey === 'repair-all-gear'}
                        title={
                          damagedEligible.length === 0
                            ? 'Không có trang bị hư hại nào đang ở Trạm.'
                            : repairKitCount < 1
                              ? 'Thiếu Bộ đồ nghề sửa trang bị trong kho.'
                              : `Dùng tối đa ${repairKitCount} Bộ đồ nghề để sửa nhanh các trang bị hư hại tại Trạm.`
                        }
                        onClick={() =>
                          onAction(
                            'repair-all-gear',
                            '/api/actions/station/repair-all-gear',
                            {},
                            'Đã sửa hàng loạt trang bị hư hại tại Trạm 09.'
                          )
                        }
                      >
                        {busyKey === 'repair-all-gear'
                          ? 'Đang sửa...'
                          : `Sửa tất cả trang bị (${damagedEligible.length} hư · có ${repairKitCount} đồ nghề)`}
                      </button>
                    </div>
                    <div className="warehouse-filter-bar" role="tablist" aria-label="Lọc kho trang bị">
                      <button type="button" role="tab" aria-selected={gearFilter === 'stored'} className={`btn btn-sm ${gearFilter === 'stored' ? 'is-active' : ''}`} onClick={() => setGearFilter('stored')}>
                        Trong kho ({storedGear.length})
                      </button>
                      <button type="button" role="tab" aria-selected={gearFilter === 'equipped'} className={`btn btn-sm ${gearFilter === 'equipped' ? 'is-active' : ''}`} onClick={() => setGearFilter('equipped')}>
                        Đang mang ({equippedGearAll.length})
                      </button>
                      <button type="button" role="tab" aria-selected={gearFilter === 'damaged'} className={`btn btn-sm ${gearFilter === 'damaged' ? 'is-active' : ''}`} onClick={() => setGearFilter('damaged')}>
                        Cần sửa ({damagedAll.length})
                      </button>
                      <button type="button" role="tab" aria-selected={gearFilter === 'all'} className={`btn btn-sm ${gearFilter === 'all' ? 'is-active' : ''}`} onClick={() => setGearFilter('all')}>
                        Tất cả ({allGear.length})
                      </button>
                    </div>
                    {filteredGear.length === 0 ? (
                      <p className="muted">Không có trang bị nào trong nhóm này.</p>
                    ) : (
                      <div className="warehouse-gear-grid">
                        {filteredGear.map((g) => {
                          const holder = g.is_equipped_by ? scavById.get(g.is_equipped_by) : null;
                          const holderAway = Boolean(holder && holder.status !== 'IDLE');
                          const onCorpse = Boolean(g.corpse_beacon_id);
                          const needsRepair = Number(g.durability) < Number(g.max_durability);
                          const broken = Number(g.durability) <= 0;
                          const affixes = formatGearAffixes(g.affixes_json);
                          const repairGearKey = `repair-gear-store-${g.id}`;
                          return (
                            <article className={`warehouse-gear-card ${broken ? 'is-broken' : ''}`} key={g.id}>
                              <div className="card-head">
                                <strong>{localizeGearName(g.name)}</strong>
                                <span className={`gear-loc-badge ${onCorpse ? 'is-broken' : holder ? 'is-equipped' : 'is-stored'}`}>
                                  {onCorpse ? 'THẤT LẠC (TÍN HIỆU XÁC)' : holder ? `Mang: ${holder.name}` : 'TRONG KHO'}
                                </span>
                              </div>
                              <div className="meta-line">
                                {GEAR_SLOT_LABELS[normalizeSlotKey(g.slot)] || g.slot} · {GEAR_RARITY_LABELS[g.rarity] || g.rarity} · Độ bền{' '}
                                <strong className={broken ? 'cost-shortage' : ''}>{g.durability}/{g.max_durability}</strong>
                                {!broken && Number(g.durability) / Math.max(1, Number(g.max_durability)) < 0.25 && (
                                  <span className="dur-warn-pill"> · Mòn &lt;25% (-25% chỉ số)</span>
                                )}
                              </div>
                              {affixes.length > 0 && (
                                <div className="gear-affix-chips">
                                  {affixes.map((a, idx) => <span key={idx} className="affix-chip">{a}</span>)}
                                </div>
                              )}
                              {needsRepair && !broken && g.direct_repair_cost?.items && (
                                <div className="gear-repair-hint">
                                  Sửa: {formatMaterialCost(g.direct_repair_cost.items)}
                                  {workbenchDiscountPct > 0 ? ` (-${workbenchDiscountPct}%)` : ''}
                                </div>
                              )}
                              <div className="inline-actions warehouse-gear-actions">
                                {needsRepair && !broken && g.direct_repair_cost?.items && (
                                  <button
                                    type="button"
                                    className={`btn btn-sm ${busyKey === `direct-repair-store-${g.id}` ? 'is-pending' : ''}`.trim()}
                                    disabled={onCorpse || holderAway || !canPayMaterials(g.direct_repair_cost.items) || busyKey === `direct-repair-store-${g.id}`}
                                    title={`Sửa đầy bằng nguyên liệu thô (${workbenchDiscountPct > 0 ? `giảm ${workbenchDiscountPct}%` : 'giá gốc'}): ${formatMaterialCost(g.direct_repair_cost.items)}`}
                                    onClick={() =>
                                      onAction(
                                        `direct-repair-store-${g.id}`,
                                        '/api/actions/station/repair-gear-direct',
                                        { gearId: g.id },
                                        `Đã sửa đầy ${localizeGearName(g.name)}.`
                                      )
                                    }
                                  >
                                    {onCorpse ? 'Cần thu hồi xác' : holderAway ? 'Đang thực địa' : 'Sửa'}
                                  </button>
                                )}
                                {broken && (
                                  <button
                                    type="button"
                                    className={`btn btn-sm ${busyKey === repairGearKey ? 'is-pending' : ''}`.trim()}
                                    disabled={onCorpse || holderAway || repairKitCount < 1 || busyKey === repairGearKey}
                                    aria-busy={busyKey === repairGearKey}
                                    title={`Dùng 1 Bộ đồ nghề để phục hồi trang bị đã hỏng (+${repairGearGain}đ).`}
                                    onClick={() =>
                                      onAction(
                                        repairGearKey,
                                        '/api/actions/station/repair-gear',
                                        { gearId: g.id },
                                        `Đã phục hồi ${localizeGearName(g.name)} bằng Bộ đồ nghề.`
                                      )
                                    }
                                  >
                                    {onCorpse ? 'Cần thu hồi xác' : holderAway ? 'Đang thực địa' : 'Phục hồi'}
                                  </button>
                                )}
                                {!holder && !onCorpse && (
                                  <button
                                    type="button"
                                    className={`btn btn-sm btn-salvage ${busyKey === `salvage-${g.id}` ? 'is-pending' : ''}`.trim()}
                                    disabled={busyKey === `salvage-${g.id}`}
                                    title={`Tháo rã thu về: ${formatMaterialCost(g.salvage_yield)}`}
                                    onClick={() =>
                                      onAction(
                                        `salvage-${g.id}`,
                                        '/api/actions/station/salvage',
                                        { gearId: g.id },
                                        `Đã tháo rã ${localizeGearName(g.name)} thu về ${formatMaterialCost(g.salvage_yield)}.`
                                      )
                                    }
                                  >
                                    Tháo rã
                                  </button>
                                )}
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
            <div className="dossier-sheet">
              <h3>Xưởng chế tạo (Bàn Chế Tạo cấp {workbenchLevel})</h3>
              <div className="recipe-list">
                {Object.entries((data.catalogs?.recipes ?? {}) as Record<string, any>).map(([recipeId, recipe]) => {
                  const lockedByActiveCraft = Boolean(activeCraft);
                  const craftRemaining = activeCraft ? formatCountdown(Number(activeCraft.finishes_at_utc_ms), nowMs) : '';
                  const unitPower = Number(recipe.power_cost ?? 0);
                  const lockedByPower = Boolean(res.power_stasis) && unitPower > 0;
                  const lockedByTier = workbenchLevel < Number(recipe.workbench_tier);
                  let maxByResources = 20;
                  for (const [id, qty] of Object.entries(recipe.ingredients ?? {})) {
                    const need = Math.max(1, Number(qty));
                    maxByResources = Math.min(maxByResources, Math.floor((inventoryMap.get(id) ?? 0) / need));
                  }
                  if (unitPower > 0) {
                    maxByResources = Math.min(maxByResources, Math.floor(Number(res.power ?? 0) / unitPower));
                  }
                  const maxAllowed = Math.max(1, Math.min(20, maxByResources));
                  const batchCount = Math.max(1, Math.min(20, Number(craftQtyByRecipe[recipeId] ?? 1)));
                  const totalPower = unitPower * batchCount;
                  const totalMin = Number(recipe.craft_duration_minutes) * batchCount;
                  const totalOutQty = Number(recipe.output_qty ?? 1) * batchCount;
                  const ingText = Object.entries(recipe.ingredients ?? {})
                    .map(([id, qty]) => `${itemName(id)} ×${Number(qty) * batchCount} (có ${inventoryMap.get(id) ?? 0})`)
                    .join(' · ');
                  const enough =
                    Object.entries(recipe.ingredients ?? {}).every(
                      ([id, qty]) => (inventoryMap.get(id) ?? 0) >= Number(qty) * batchCount
                    ) && (totalPower <= 0 || Number(res.power ?? 0) >= totalPower);
                  const setQty = (next: number) =>
                    setCraftQtyByRecipe(prev => ({ ...prev, [recipeId]: Math.max(1, Math.min(20, next)) }));
                  return (
                    <div className="recipe-row" key={recipeId}>
                      <CraftOutputIcon
                        itemId={recipe.output_item}
                        gearId={recipe.output_gear}
                        label={RECIPE_LABELS[recipeId] || itemName(recipe.output_item)}
                      />
                      <div className="recipe-copy">
                        <strong>
                          {RECIPE_LABELS[recipeId] || itemName(recipe.output_item)}
                          {batchCount > 1 && <span className="recipe-batch-tag"> → ×{totalOutQty}</span>}
                        </strong>
                        <small className="recipe-meta">
                          {ingText}
                          {totalPower > 0 ? ` · Điện ×${totalPower}` : ''} · {totalMin} phút
                          {lockedByTier ? ` · Cần Bàn cấp ${recipe.workbench_tier}` : ''}
                          {lockedByActiveCraft ? ` · Xưởng đang bận (${craftRemaining})` : ''}
                        </small>
                      </div>
                      <div className="recipe-controls">
                        {!lockedByTier && !lockedByActiveCraft && (
                          <div className="craft-qty-stepper" aria-label="Số lượng chế tạo">
                            <button
                              type="button"
                              className="btn btn-sm craft-qty-btn"
                              disabled={batchCount <= 1}
                              onClick={() => setQty(batchCount - 1)}
                              aria-label="Giảm số lượng"
                            >
                              −
                            </button>
                            <span className="craft-qty-val">×{batchCount}</span>
                            <button
                              type="button"
                              className="btn btn-sm craft-qty-btn"
                              disabled={batchCount >= 20 || (maxByResources > 0 && batchCount >= maxAllowed)}
                              onClick={() => setQty(batchCount + 1)}
                              aria-label="Tăng số lượng"
                            >
                              +
                            </button>
                            {maxByResources > 1 && batchCount !== maxAllowed && (
                              <button
                                type="button"
                                className="btn btn-sm craft-qty-max"
                                onClick={() => setQty(maxAllowed)}
                                title={`Chọn tối đa có thể chế (${maxAllowed} lần)`}
                              >
                                Max
                              </button>
                            )}
                          </div>
                        )}
                        <button
                          type="button"
                          className="btn btn-sm recipe-action"
                          disabled={lockedByPower || lockedByTier || !enough || lockedByActiveCraft || busyKey === `craft-${recipeId}`}
                          onClick={async () => {
                            await onAction(
                              `craft-${recipeId}`,
                              '/api/actions/station/craft',
                              { recipeId, count: batchCount },
                              `Đã khởi chạy chế tạo ${itemName(recipe.output_item)} ×${totalOutQty}.`
                            );
                            setQty(1);
                          }}
                        >
                          {lockedByPower
                            ? 'Khóa (Tê liệt Điện)'
                            : lockedByTier
                              ? `Cần cấp ${recipe.workbench_tier}`
                              : lockedByActiveCraft
                                ? 'Xưởng đang bận'
                                : batchCount > 1
                                  ? `Chế tạo ×${batchCount}`
                                  : 'Chế tạo'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

          </div>
        )}



        {activeTab === 'roster' && (
          <div className="tab-section roster-section">
            <h2>Đội ngũ Trạm 09</h2>
            <div className="roster-capacity-banner" role="region" aria-label="Sức chứa nhân sự và cách mở rộng">
              <div>
                <strong>Scavenger: {livingScavengers.length}/{data.recruitment?.max_living ?? 3}</strong>
                <span className="muted"> · Khởi đầu 2/3 người · Xây &amp; nâng Doanh Trại Thực Địa (Cấp 1→10, theo cấp Trung Tâm Chỉ Huy) mở rộng tới tối đa 24 Scavenger.</span>
              </div>
              <div>
                <strong>Cư dân Trạm: {data.community?.living_count ?? 0}/{data.community?.capacity ?? 6}</strong>
                <span className="muted"> · Tỷ lệ chuẩn 1:3 (khởi đầu 6/6) · Xây &amp; nâng Khu Trú Ẩn Dân Cư (Cấp 1→10) tới tối đa 72 Cư dân; bấm &ldquo;Phát sóng gọi dân&rdquo; trên thanh đầu để gọi thêm.</span>
              </div>
            </div>
            <div className="roster-subtabs" role="tablist" aria-label="Hồ sơ đội ngũ">
              <button type="button" role="tab" aria-selected={rosterView==='active'} className={rosterView==='active'?'is-active':''} onClick={()=>setRosterView('active')}>
                <svg className="subtab-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.8 2.8 4v3.8c0 3.2 2.2 5.4 5.2 6.4 3-1 5.2-3.2 5.2-6.4V4L8 1.8Z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round"/></svg>
                <span>Đội hình hiện tại ({livingScavengers.length}/{data.recruitment?.max_living ?? 3})</span>
              </button>
              <button type="button" role="tab" aria-selected={rosterView==='residents'} className={rosterView==='residents'?'is-active':''} onClick={()=>setRosterView('residents')}>
                <svg className="subtab-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="6" cy="5.5" r="2.2" fill="none" stroke="currentColor" strokeWidth="1.4"/><path d="M2 13.5c.5-2.3 2-3.5 4-3.5s3.5 1.2 4 3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/><circle cx="11.2" cy="6.2" r="1.7" fill="none" stroke="currentColor" strokeWidth="1.3"/><path d="M10.7 10.2c1.5.3 2.7 1.3 3.3 3.3" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/></svg>
                <span>Cư dân Trạm ({data.community?.living_count??0}/{data.community?.capacity??6}){(data.community?.wanderer_arrivals?.length??0)>0?` · +${data.community.wanderer_arrivals.length}`:''}</span>
              </button>
              <button type="button" role="tab" aria-selected={rosterView==='recruit'} className={rosterView==='recruit'?'is-active':''} onClick={()=>setRosterView('recruit')}>
                <svg className="subtab-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="6.2" cy="5.5" r="2.3" fill="none" stroke="currentColor" strokeWidth="1.4"/><path d="M2 13.5c.6-2.4 2.1-3.6 4.2-3.6 1.5 0 2.7.6 3.5 1.8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/><path d="M12.2 5.5v4.5M10 7.75h4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>
                <span>Ứng viên chiêu mộ ({recruitCandidates.length})</span>
              </button>
              <button type="button" role="tab" aria-selected={rosterView==='legacy'} className={`${rosterView==='legacy'?'is-active':''} ${deceasedScavengers.length?'has-deceased':''}`} onClick={()=>setRosterView('legacy')}>
                <svg className="subtab-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.2v11.6M4.8 5.6h6.4M4 13.8h8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/></svg>
                <span>Di sản · Đã hy sinh ({deceasedScavengers.length})</span>
              </button>
            </div>
            {rosterView==='active' ? <>
              <div className="roster-layout roster-layout-wide">
                <div className="roster-strip" role="listbox" aria-label="Đội hình còn sống">
                  {livingScavengers.map(s => {
                    const bgName = bgCat[s.background_id]?.name || 'Nhân sự';
                    const active = selectedScav?.id === s.id;
                    const exp = activeExpByScav.get(s.id);
                    const mission = exp ? formatMissionInfo(exp) : null;
                    const rar = String(s.rarity || 'R');
                    const maxHp = Number(s.max_hp ?? 100);
                    const maxStam = Number(s.max_stamina ?? 100);
                    const lowHp = Number(s.hp) < maxHp * 0.5;
                    const lowStam = Number(s.stamina) < maxStam * 0.35;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        role="option"
                        aria-selected={active}
                        className={`roster-card ${active ? 'is-selected' : ''}`}
                        onClick={() => setSelectedScavId(s.id)}
                      >
                        <div className="roster-card-head">
                          <span className="name-with-rarity">
                            <span className={`rarity-badge rarity-${rar.toLowerCase()}`}>{rar}</span>
                            <strong>{s.name}</strong>
                            {Number(s.awakening_stage || 0) > 0 && (
                              <span className="awakening-dot" title={`Thức Tỉnh Bậc ${s.awakening_stage}`}>✦</span>
                            )}
                          </span>
                          <span className={`roster-status ${s.status === 'IDLE' ? 'is-ok' : 'is-warn'}`}>
                            {mission ? mission.shortRemaining : s.status === 'IDLE' ? 'Rảnh' : STATUS_LABELS[s.status] || s.status}
                          </span>
                        </div>
                        <div className="roster-card-sub">
                          {mission ? `${bgName} · ${mission.zoneName}` : `${bgName} · Lực ${s.base_combat_power ?? 20}`}
                        </div>
                        <div className="roster-card-vitals">
                          <span className={lowHp ? 'is-low' : ''}>HP {s.hp}/{maxHp}</span>
                          <span className={lowStam ? 'is-low' : ''}>TL {s.stamina}/{maxStam}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
                {selectedScav && renderScavengerDetail(selectedScav)}
              </div>
            </> : rosterView==='residents' ? (() => {
              const community = data.community ?? { residents: [], relationships: [], capacity: 4, max_capacity: 8, living_count: 0, assigned_guard_count: 0, role_bonuses: {}, wanderer_arrivals: [], roles_catalog: {} };
              const residentsList: any[] = community.residents ?? [];
              const rels: any[] = community.relationships ?? [];
              const rolesCat: Record<string, { name: string; summary: string }> = community.roles_catalog ?? {};
              const bonuses = community.role_bonuses ?? {};
              const personalityLabels: Record<string, string> = {
                STEADY: 'Điềm tĩnh',
                COMPASSIONATE: 'Nhân hậu',
                PRAGMATIC: 'Thực dụng',
                STERN: 'Cứng rắn',
                ANXIOUS: 'Lo âu',
                IDEALIST: 'Lý tưởng',
              };
              const relLabels: Record<string, string> = {
                ALLY: 'Thân thiết',
                MENTOR: 'Dìu dắt',
                NEUTRAL: 'Bình thường',
                TENSE: 'Căng thẳng',
                RIVAL: 'Đối đầu',
                PARTNER: 'Bạn đời',
                PARENT: 'Cha / Mẹ',
                CHILD: 'Con cái',
              };
              const lifeStageLabels: Record<string, string> = {
                INFANT: 'Trẻ nhỏ',
                CHILD: 'Thiếu niên',
                ADULT: 'Trưởng thành',
                ELDER: 'Cao tuổi',
              };
              const departedStatusLabels: Record<string, string> = {
                DEAD: 'Đã mất',
                MURDERED: 'Bị sát hại',
                EXILED: 'Trục xuất',
                LEFT: 'Đã rời',
                MISSING: 'Mất tích',
              };
              const resNameById = new Map<string, string>();
              for (const [id, label] of Object.entries(community.resident_name_map ?? {})) {
                resNameById.set(id, String(label));
              }
              for (const r of residentsList) {
                if (!resNameById.has(r.id)) resNameById.set(r.id, r.name);
              }
              for (const dr of community.departed_residents ?? []) {
                if (!resNameById.has(dr.id)) {
                  const stLbl = departedStatusLabels[dr.status] || 'Đã rời';
                  resNameById.set(dr.id, `${dr.name} (${stLbl})`);
                }
              }
              const medkitHave = inventoryMap.get('herbal_medkit') ?? 0;
              const detoxHave = inventoryMap.get('rad_detox') ?? 0;
              const worldUnrest = Number(data.world?.unrest ?? 0);
              const broadcastState = community.bunker_broadcast ?? { can_broadcast_today: true, last_broadcast_day: null, last_result: null };
              const lastBroadcast = broadcastState.last_result;
              const sortedResidents = [...residentsList].sort((a: any, b: any) => {
                if (Boolean(b.wants_meeting) !== Boolean(a.wants_meeting)) return b.wants_meeting ? 1 : -1;
                return 0;
              });
              return (
                <section className="residents-section" aria-label="Cư dân boong-ke Trạm 09">
                  <div className="residents-summary dossier-sheet">
                    <div className="residents-summary-head">
                      <div>
                        <h3>Cộng đồng Boong-ke Trạm 09</h3>
                        <p className="meta-line">
                          Sĩ số: <strong>{community.living_count}/{community.capacity}</strong> chỗ ở · Bảo vệ thủ Trạm: <strong>{community.assigned_guard_count}</strong>
                        </p>
                      </div>
                      <div className="inline-actions">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm bunker-broadcast-toggle"
                          disabled={!broadcastState.can_broadcast_today}
                          onClick={() => setBroadcastOpen((v) => !v)}
                        >
                          {broadcastState.can_broadcast_today
                            ? (broadcastOpen ? 'Ẩn Loa Boong-ke' : 'Phát biểu qua Loa Boong-ke')
                            : `Đã phát biểu Ngày #${broadcastState.last_broadcast_day ?? community.survival_day}`}
                        </button>
                        <span className={`status-tag ${worldUnrest >= 70 ? 'is-danger' : worldUnrest >= 35 ? 'is-warn' : 'is-ok'}`}>
                          {worldUnrest >= 70 ? `Báo động · Bất mãn ${worldUnrest}%` : worldUnrest >= 35 ? `Bất ổn · Bất mãn ${worldUnrest}%` : `Ổn định · Bất mãn ${worldUnrest}%`}
                        </span>
                      </div>
                    </div>

                    {broadcastOpen && broadcastState.can_broadcast_today && (
                      <form
                        className="bunker-broadcast-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const clean = broadcastText.trim();
                          if (clean.length < 4) return;
                          void onAction(
                            'bunker-broadcast',
                            '/api/actions/bunker/broadcast',
                            { message: clean },
                            'Đã phát biểu qua Loa Boong-ke tới toàn thể cư dân Trạm 09.',
                          ).then(() => {
                            setBroadcastText('');
                            setBroadcastOpen(false);
                          });
                        }}
                      >
                        <label className="meta-line" htmlFor="bunker-broadcast-input">
                          <strong>Loa Boong-ke toàn Trạm (1 lần/ngày sinh tồn):</strong> Gửi 1 thông điệp trấn an, công bố khẩu phần hoặc siết kỷ luật — phản ứng của dân sẽ phụ thuộc trực tiếp vào Uy tín Chỉ huy.
                        </label>
                        <div className="bunker-broadcast-row">
                          <input
                            id="bunker-broadcast-input"
                            type="text"
                            className="field-input"
                            maxLength={320}
                            placeholder="VD: Anh chị em yên tâm, tôi cam kết chia khẩu phần công bằng và bảo vệ boong-ke..."
                            value={broadcastText}
                            onChange={(e) => setBroadcastText(e.target.value)}
                            disabled={busyKey === 'bunker-broadcast'}
                          />
                          <button
                            type="submit"
                            className="btn btn-primary btn-sm"
                            disabled={busyKey === 'bunker-broadcast' || broadcastText.trim().length < 4}
                          >
                            {busyKey === 'bunker-broadcast' ? 'Đang phát...' : 'Phát loa'}
                          </button>
                        </div>
                      </form>
                    )}

                    {lastBroadcast && (
                      <div className="bunker-broadcast-result">
                        <div className="card-head">
                          <strong>Phản hồi Loa Boong-ke (Ngày #{lastBroadcast.survival_day})</strong>
                          <span className="status-tag is-steel">
                            Tin cậy {lastBroadcast.trust_delta >= 0 ? `+${lastBroadcast.trust_delta}` : lastBroadcast.trust_delta} · Trung thành {lastBroadcast.loyalty_delta >= 0 ? `+${lastBroadcast.loyalty_delta}` : lastBroadcast.loyalty_delta} · Bất mãn {lastBroadcast.unrest_delta >= 0 ? `+${lastBroadcast.unrest_delta}` : lastBroadcast.unrest_delta}%
                          </span>
                        </div>
                        <p className="meta-line">“{lastBroadcast.message}”</p>
                        <ul className="broadcast-reaction-list">
                          {(lastBroadcast.reactions ?? []).map((rx: any, idx: number) => (
                            <li key={idx}>
                              <strong>{rx.group}:</strong> {rx.response}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="residents-bonus-chips">
                      <span className="bonus-chip">Điện +{bonuses.maintenancePowerBonus ?? 0}/ngày</span>
                      <span className="bonus-chip">Nước +{(bonuses.farmWaterBonus ?? 0) + (bonuses.logisticsWaterSave ?? 0)}/ngày</span>
                      <span className="bonus-chip">Lương thực +{(bonuses.farmFoodBonus ?? 0) + (bonuses.logisticsFoodSave ?? 0)}/ngày</span>
                      <span className="bonus-chip">Phòng thủ +{(bonuses.maintenanceDefenseBonus ?? 0) + (bonuses.guardDefenseRecovery ?? 0)}/ngày</span>
                      <span className="bonus-chip">Giảm drift đe dọa -{bonuses.guardThreatDriftReduction ?? 0}</span>
                      {(Number(bonuses.extraWaterDrain ?? 0) > 0 || Number(bonuses.extraFoodDrain ?? 0) > 0) && (
                        <span className="bonus-chip is-cost">Phụ phí dân &gt;4: -{bonuses.extraWaterDrain} Nước / -{bonuses.extraFoodDrain} Lương thực</span>
                      )}
                    </div>
                  </div>

                  <div className="residents-grid">
                    {sortedResidents.map((r: any) => {
                      const myRels = rels
                        .filter((rel: any) => rel.resident_a_id === r.id || rel.resident_b_id === r.id)
                        .slice(0, 3)
                        .map((rel: any) => {
                          const isA = rel.resident_a_id === r.id;
                          const otherId = isA ? rel.resident_b_id : rel.resident_a_id;
                          const otherName =
                            (isA ? rel.resident_b_name : rel.resident_a_name) ||
                            resNameById.get(otherId) ||
                            'Cư dân cũ';
                          return `${otherName} (${relLabels[rel.relation_label] || rel.relation_label})`;
                        });
                      const busyId = `assign-res-${r.id}`;
                      const isDetained = r.status === 'DETAINED';
                      const isSick = r.illness_state === 'SICK' || r.illness_state === 'CRITICAL';
                      return (
                        <article className={`resident-card dossier-sheet ${r.illness_state === 'CRITICAL' ? 'is-critical-ill' : ''} ${r.wants_meeting ? 'is-wants-meeting' : ''}`.trim()} key={r.id}>
                          <div className="resident-card-top">
                            <SketchFrame
                              category="scavengers"
                              id={r.portrait_key || 'mechanic'}
                              fallbackId="mechanic"
                              title={r.name}
                              subtitle={rolesCat[r.job_role]?.name || r.job_role}
                              compact
                            />
                            <div className="resident-card-meta">
                              <div className="card-head">
                                <h4>
                                  {r.name} · {r.gender === 'female' ? 'Nữ' : 'Nam'} · {r.age}t ({lifeStageLabels[r.life_stage] || 'Trưởng thành'})
                                </h4>
                                <span className={`status-tag ${isDetained || r.illness_state === 'CRITICAL' ? 'is-danger' : isSick || r.status === 'INJURED' ? 'is-warn' : 'is-ok'}`}>
                                  {isDetained
                                    ? 'ĐANG GIAM GIỮ'
                                    : r.illness_state === 'CRITICAL'
                                      ? 'NGUY KỊCH'
                                      : r.illness_state === 'SICK'
                                        ? 'LÂM BỆNH'
                                        : r.status === 'ACTIVE'
                                          ? 'HOẠT ĐỘNG'
                                          : 'BỊ THƯƠNG'}
                                </span>
                              </div>
                              <p className="meta-line">
                                Sức khỏe: <strong>{r.health ?? 100}/100</strong> · Tính cách: <strong>{personalityLabels[r.personality] || r.personality}</strong> ·{' '}
                                <span title="Tin cậy thấp dễ phát sinh xung đột nội bộ & phản ứng tiêu cực">Tin cậy <strong>{r.trust}</strong></span> ·{' '}
                                <span title="Trung thành ≥ 60 quyết định Bảo vệ đứng về phía Chỉ huy khi đàn áp Tối hậu thư & tăng hiệu quả Hòa giải">Trung thành <strong>{r.loyalty}</strong></span>
                              </p>
                              <div className="resident-lifecycle-tags">
                                {r.wants_meeting && (
                                  <span className="status-tag is-warn resident-meeting-badge" title={r.meeting_topic || 'Có việc cần trao đổi với Chỉ huy'}>
                                    Muốn gặp Chỉ huy
                                  </span>
                                )}
                                {r.chatted_today && (
                                  <span className="status-tag is-ok chatted-today-tag">Đã tiếp chuyện hôm nay</span>
                                )}
                                {isDetained && (
                                  <span className="status-tag is-danger resident-detain-tag">
                                    {r.detained_until_day
                                      ? `Mãn hạn Ngày #${r.detained_until_day} (còn ${r.detained_days_remaining ?? 0} ngày)`
                                      : 'Đang bị biệt giam'}
                                  </span>
                                )}
                              </div>
                              {r.wants_meeting && r.meeting_topic && (
                                <p className="resident-meeting-topic">Chủ đề: {r.meeting_topic}</p>
                              )}
                              <p className="resident-origin">{r.origin}</p>
                            </div>
                          </div>

                          {isSick && (
                            <div className="resident-treat-row">
                              <span className="action-lock-reason">
                                {r.illness_state === 'CRITICAL'
                                  ? 'Bệnh nguy kịch — cần điều trị ngay kẻo tử vong!'
                                  : 'Đang mắc bệnh — nên cấp thuốc sớm tránh chuyển nặng.'}
                              </span>
                              <div className="inline-actions">
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  disabled={medkitHave < 1 || busyKey === `treat-${r.id}`}
                                  onClick={() =>
                                    onAction(
                                      `treat-${r.id}`,
                                      `/api/actions/residents/${r.id}/treat`,
                                      { itemId: 'herbal_medkit' },
                                      `Đã điều trị khỏi bệnh cho ${r.name}.`,
                                    )
                                  }
                                >
                                  Điều trị (-Bộ sơ cứu · có {medkitHave})
                                </button>
                                {detoxHave > 0 && (
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    disabled={busyKey === `treat-${r.id}`}
                                    onClick={() =>
                                      onAction(
                                        `treat-${r.id}`,
                                        `/api/actions/residents/${r.id}/treat`,
                                        { itemId: 'rad_detox' },
                                        `Đã giải xạ & điều trị cho ${r.name}.`,
                                      )
                                    }
                                  >
                                    Dùng Thuốc giải xạ ({detoxHave})
                                  </button>
                                )}
                              </div>
                            </div>
                          )}

                          <div className="resident-assign-inline">
                            {isDetained ? (
                              <>
                                <small className="action-lock-reason">
                                  Đang bị giam giữ — khóa phân công lao động &amp; bảo vệ cho tới khi mãn hạn hoặc được ân xá.
                                </small>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-primary resident-pardon-btn"
                                  disabled={busyKey === `pardon-${r.id}`}
                                  onClick={() =>
                                    void onAction(
                                      `pardon-${r.id}`,
                                      `/api/actions/residents/${r.id}/pardon`,
                                      {},
                                      `Đã ân xá phóng thích sớm cho ${r.name}.`,
                                    )
                                  }
                                >
                                  {busyKey === `pardon-${r.id}` ? 'Đang thả...' : 'Ân xá / Phóng thích sớm'}
                                </button>
                              </>
                            ) : r.status === 'INJURED' || r.illness_state === 'CRITICAL' ? (
                              <small className="action-lock-reason">Đang điều dưỡng — tạm dừng phân công công việc cho tới khi hồi phục.</small>
                            ) : (
                              <>
                                <label className="resident-assign-label" htmlFor={`role-select-${r.id}`}>
                                  <span>Phân công:</span>
                                  <select
                                    id={`role-select-${r.id}`}
                                    className="field-select compact-select"
                                    value={r.job_role}
                                    disabled={busyKey === busyId || r.status !== 'ACTIVE'}
                                    onChange={(e) => {
                                      const nextRole = e.target.value;
                                      const roleDef = rolesCat[nextRole];
                                      void onAction(
                                        busyId,
                                        `/api/actions/residents/${r.id}/assign`,
                                        { jobRole: nextRole },
                                        `Đã điều chuyển ${r.name} sang ${roleDef?.name || nextRole}.`,
                                      );
                                    }}
                                  >
                                    {(['MAINTENANCE', 'MEDICAL', 'LOGISTICS', 'FARM_WATER', 'GUARD'] as const).map((roleKey) => (
                                      <option key={roleKey} value={roleKey}>
                                        {rolesCat[roleKey]?.name || roleKey}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                                <small className="meta-line">{rolesCat[r.job_role]?.summary || ''}</small>
                              </>
                            )}
                            {onOpenDialogue && (
                              <button
                                type="button"
                                className={`btn btn-sm resident-chat-btn ${r.wants_meeting ? 'btn-primary' : ''}`.trim()}
                                onClick={() =>
                                  onOpenDialogue({
                                    sessionType: 'RESIDENT_CHAT',
                                    targetId: r.id,
                                    portraitKey: r.portrait_key || 'mechanic',
                                    subtitle: r.meeting_topic
                                      ? `${r.name} · ${r.meeting_topic}`
                                      : `${r.name} · ${rolesCat[r.job_role]?.name || r.job_role}`,
                                  })
                                }
                              >
                                {r.wants_meeting ? 'Tiếp chuyện (Có việc cần gặp)' : r.chatted_today ? 'Trò chuyện lại' : 'Trò chuyện'}
                              </button>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                  {(community.departed_residents ?? []).length > 0 && (
                    <div className="departed-residents-sheet dossier-sheet" aria-label="Hồ sơ cư dân đã rời hoặc đã khuất">
                      <h4>Hồ sơ cư dân đã rời / đã khuất ({community.departed_residents.length})</h4>
                      <div className="departed-residents-list">
                        {community.departed_residents.map((dr: any) => {
                          const depLabels: Record<string, string> = {
                            DEAD: 'Đã mất',
                            MURDERED: 'Bị sát hại',
                            EXILED: 'Bị trục xuất',
                            LEFT: 'Đã rời Trạm',
                            MISSING: 'Mất tích',
                          };
                          const lastMem = Array.isArray(dr.memories) && dr.memories.length > 0 ? dr.memories[dr.memories.length - 1] : '';
                          return (
                            <div key={dr.id} className="departed-resident-row">
                              <span className="status-tag is-danger">{depLabels[dr.status] || dr.status}</span>
                              <strong>{dr.name}</strong>
                              {lastMem && <span className="meta-note">· {lastMem}</span>}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </section>
              );
            })() : rosterView==='recruit' ? (() => {
              const maxLiving = Number(data.recruitment?.max_living ?? 3);
              const rosterFull = livingScavengers.length >= maxLiving;
              return (
                <section className="recruit-pool" aria-label="Ứng viên chiêu mộ">
                  <div className="recruit-pool-heading">
                    <div>
                      <h3>Ứng viên chiêu mộ · Trạm Radio</h3>
                      <p>Làm mới đợt ứng viên sau: <strong>{poolCountdownNode}</strong></p>
                    </div>
                    <span className="meta-note">{recruitCandidates.length} hồ sơ</span>
                  </div>
                  <div className={`recruit-status-bar ${rosterFull ? 'is-full' : ''}`}>
                    <strong>Quân số: {livingScavengers.length}/{maxLiving}</strong>
                    <span>
                      {rosterFull
                        ? 'Đã đầy quân số — hãy xây hoặc nâng cấp Doanh Trại Thực Địa (Tab Trạm 09) để mở thêm chỗ.'
                        : 'Xây/nâng Doanh Trại Thực Địa (Cấp 1–10, tối đa 24 Scavenger) · Chi phí lấy từ kho Trạm.'}
                    </span>
                  </div>
                  {recruitCandidates.length === 0 ? (
                    <p className="muted">Đợt hiện tại đã được tiếp nhận hết. Hồ sơ mới sau {poolCountdownNode}.</p>
                  ) : (
                    <div className="candidate-grid">
                      {recruitCandidates.map((candidate: any) => {
                        const cost = candidate.cost ?? { water: 0, food: 0, items: {} };
                        const waterShort = Number(res.water) < Number(cost.water);
                        const foodShort = Number(res.food) < Number(cost.food);
                        const missingItems = Object.entries(cost.items ?? {}).filter(([id, qty]) => (inventoryMap.get(id) ?? 0) < Number(qty));
                        const itemShortages: string[] = [];
                        if (res.water_stasis) itemShortages.push('Tê liệt Nước');
                        if (res.food_stasis) itemShortages.push('Tê liệt Lương thực');
                        if (waterShort) itemShortages.push(`Thiếu Nước ×${Number(cost.water) - Number(res.water)}`);
                        if (foodShort) itemShortages.push(`Thiếu Lương ×${Number(cost.food) - Number(res.food)}`);
                        if (missingItems.length) {
                          itemShortages.push(`Thiếu ${missingItems.map(([id, qty]) => `${itemName(id)} ×${Number(qty) - (inventoryMap.get(id) ?? 0)}`).join(', ')}`);
                        }
                        const isBlocked = rosterFull || itemShortages.length > 0;
                        const reqKey = `recruit-${candidate.id}`;
                        const cRar = String(candidate.rarity || 'R');
                        const cPerks: string[] = candidate.perks ?? [];
                        const bgName = bgCat[candidate.background_id]?.name || candidate.background_id;
                        const traitNames = (candidate.traits ?? []).map((t: string) => TRAIT_LABELS[t] || t).join(', ');
                        return (
                          <article className={`candidate-card dossier-sheet rarity-edge-${cRar.toLowerCase()}`} key={candidate.id} title={candidate.intro || ''}>
                            <div className="candidate-top">
                              <SketchFrame
                                category="scavengers"
                                id={candidate.portrait_key || candidate.id}
                                fallbackId={candidate.background_id}
                                title={candidate.name}
                                subtitle={bgName}
                                compact
                              />
                              <div className="candidate-identity">
                                <div className="name-with-rarity">
                                  <span className={`rarity-badge rarity-${cRar.toLowerCase()}`}>{cRar}</span>
                                  <h3>{candidate.name}</h3>
                                  <span className="gender-pill">{candidate.gender === 'female' ? 'Nữ' : 'Nam'}</span>
                                </div>
                                <div className="candidate-role-line">
                                  <strong>{bgName}</strong> · <span>{traitNames}</span>
                                </div>
                                {cPerks.length > 0 && (
                                  <div className="candidate-perk-chips">
                                    {cPerks.map(pid => (
                                      <span key={pid} className="scav-chip is-perk" title={perkCat[pid]?.description || ''}>
                                        ✦ {perkCat[pid]?.name || pid}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>

                            <div className="candidate-kpi-grid" aria-label="Chỉ số ứng viên">
                              <div className="candidate-kpi">
                                <span>Chiến lực</span>
                                <strong>{candidate.stats.base_combat_power ?? 20}</strong>
                              </div>
                              <div className="candidate-kpi">
                                <span>Máu / TL</span>
                                <strong>{candidate.stats.max_hp ?? 100}/{candidate.stats.max_stamina ?? 100}</strong>
                              </div>
                              <div className="candidate-kpi">
                                <span>Tốc độ</span>
                                <strong>{formatSpeedLabel(candidate.stats.speed_pct ?? 0)}</strong>
                              </div>
                              <div className="candidate-kpi">
                                <span>Loot</span>
                                <strong>+{candidate.stats.loot_bonus_pct ?? 0}%</strong>
                              </div>
                            </div>

                            <div className="candidate-cost-pills" aria-label="Chi phí tiếp nhận">
                              <span className={`cost-pill has-icon ${waterShort ? 'is-short' : ''}`}>
                                <CraftOutputIcon itemId="clean_water" label="Nước" size="xs" />
                                <span>Nước ×{cost.water}{waterShort ? ` (${res.water})` : ''}</span>
                              </span>
                              <span className={`cost-pill has-icon ${foodShort ? 'is-short' : ''}`}>
                                <CraftOutputIcon itemId="canned_food" label="Lương thực" size="xs" />
                                <span>Lương ×{cost.food}{foodShort ? ` (${res.food})` : ''}</span>
                              </span>
                              {Object.entries(cost.items ?? {}).map(([id, qty]) => {
                                const have = inventoryMap.get(id) ?? 0;
                                const short = have < Number(qty);
                                return (
                                  <span key={id} className={`cost-pill has-icon ${short ? 'is-short' : ''}`}>
                                    <CraftOutputIcon itemId={id} label={itemName(id)} size="xs" />
                                    <span>{itemName(id)} ×{String(qty)}{short ? ` (${have})` : ''}</span>
                                  </span>
                                );
                              })}
                            </div>

                            <div className="candidate-footer">
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                disabled={isBlocked || busyKey === reqKey}
                                onClick={() =>
                                  onAction(
                                    reqKey,
                                    '/api/actions/station/recruit',
                                    { candidateId: candidate.id },
                                    `Đã tiếp nhận ${candidate.name} vào Trạm 09.`
                                  )
                                }
                              >
                                {busyKey === reqKey ? 'Đang tiếp nhận...' : rosterFull ? 'Đã đầy quân số' : 'Tiếp nhận vào Trạm'}
                              </button>
                              {itemShortages.length > 0 && (
                                <small className="action-lock-reason">{itemShortages.join(' · ')}</small>
                              )}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })() : <section className="legacy-grid" aria-label="Hồ sơ tưởng niệm">
              {deceasedScavengers.length===0?<p className="muted">Chưa có nhân sự hy sinh. Mong rằng hồ sơ này sẽ luôn trống.</p>:deceasedScavengers.map((f:any)=><article className="legacy-card dossier-sheet" key={f.id}><SketchFrame category="scavengers" id={scavengerPortraitKey(f)} fallbackId={f.background_id} title={f.name} subtitle={bgCat[f.background_id]?.name||'Nhân sự'} compact/><div className="legacy-content"><div className="card-head"><h3>{f.name}</h3><span className="stamp stamp-danger">ĐÃ HY SINH</span></div><p><strong>Nghề nghiệp:</strong> {bgCat[f.background_id]?.name||'Nhân sự'}</p><p><strong>Nơi tử nạn:</strong> {f.zone_name||'Chưa xác định'}</p><p><strong>Thời điểm:</strong> {f.died_at_utc_ms?formatDayClock(Number(f.died_at_utc_ms)):'Chưa ghi nhận'}</p><p><strong>Chuyến đi cuối:</strong> {f.cause||f.last_trip||'Chưa rõ nguyên nhân'}</p><p><strong>Nguyên nhân / ghi nhận:</strong> {f.last_trip||'Không có báo cáo chi tiết'}</p><div className="legacy-beacon"><strong>Di vật:</strong> {f.beacon?.recovered?'Đã thu hồi về kho Trạm 09':f.beacon?.active?<>Đang phát tín hiệu tại {f.zone_name}: {(f.gear??[]).map((g:any)=>localizeGearName(g.name)).join(', ')||'không còn trang bị' } — cử người tới để thu hồi.</>:'Không còn tín hiệu di vật.'}</div></div></article>)}
            </section>}
          </div>
        )}

        {activeTab === 'zones' && (
          <div className="tab-section">
            <div className="section-toolbar">
              <h2>Khu vực thực địa (8 vùng)</h2>
              <button
                type="button"
                className="btn"
                onClick={() => setZoneView(v => (v === 'list' ? 'map' : 'list'))}
              >
                {zoneView === 'list' ? 'Hiện bản đồ địa hình' : 'Ẩn bản đồ địa hình'}
              </button>
            </div>

            {activeExpeditions.length > 0 && (
              <div className="desk-slip active-exp-box">
                <h3>Chuyến thám hiểm đang diễn ra ({activeExpeditions.length})</h3>
                <ul className="exp-list">
                  {activeExpeditions.map(e => {
                    const m = formatMissionInfo(e);
                    return (
                      <li key={e.id}>
                        <strong>{scavById.get(e.scavenger_id)?.name || 'Nhân sự'}</strong> →{' '}
                        <span>{m.zoneName}</span> ·{' '}
                        <span className="status-tag is-warn">{m.phaseLabel}</span> ·{' '}
                        <strong>{m.remainingText}</strong>{' '}
                        {e.phase !== 'WAITING_ORDER' && <span className="muted">(về ~{m.etaText})</span>}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {zoneView === 'map' && (
              <div className="survey-map" role="region" aria-label="Bản đồ thực địa 8 khu vực quanh Trạm 09">
                <div className="survey-map-grid">
                  <img
                    src="/assets/sketches/zones/tactical_field_map.jpg"
                    alt="Bản đồ địa hình thực địa Thành phố Cảng"
                    className="survey-map-bg"
                    draggable={false}
                  />
                  <div className="survey-map-vignette" aria-hidden="true" />
                  <div className="map-station-marker" style={{ left: '50%', top: '50%' }} title="Căn cứ boong-ke Trạm 09">
                    <span className="map-station-dot" aria-hidden="true">★</span>
                    <span>Trạm 09</span>
                  </div>
                  {zones.map(z => {
                    const pos = ZONE_MAP_COORDS[z.id] ?? { x: 50, y: 50 };
                    const hasBeacon = beacons.some(b => b.zone_id === z.id);
                    const unlockReasons=zoneUnlockReasons(z);const stasisLocked=Boolean(res.food_stasis)&&z.tier>=3;const locked=unlockReasons.length>0||stasisLocked;
                    const active = selectedZone?.id === z.id;
                    const activeTeamCount = activeExpeditions.filter(e => e.zone_id === z.id).length;
                    return (
                      <button
                        key={z.id}
                        type="button"
                        className={`map-pin ${active ? 'is-selected' : ''} ${locked ? 'is-locked' : ''} ${activeTeamCount > 0 ? 'has-expedition' : ''}`}
                        style={{ left: `${pos.x}%`, top: `${pos.y}%` }}
                        onClick={() => {setSelectedZoneId(z.id);setDispatchOpen(true)}}
                      >
                        <span className="pin-dot">{z.tier}</span>
                        <span className="pin-label">
                          {z.name}
                          {activeTeamCount > 0 ? ` · ${activeTeamCount} đội` : ''}
                          {hasBeacon ? ' ✕' : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="survey-map-legend">
                  <span><strong className="legend-star">★</strong> Căn cứ Trạm 09</span>
                  <span><span className="legend-dot" /> Bấm vào địa điểm để lập lệnh xuất phát</span>
                  <span><strong className="legend-lock">Viền đỏ</strong> Chưa mở khóa / Tê liệt</span>
                </div>
              </div>
            )}

            <div className="zones-grid">
              {zones.map(z => {
                const unlockReasons=zoneUnlockReasons(z);const stasisLocked=Boolean(res.food_stasis)&&z.tier>=3;const locked=unlockReasons.length>0||stasisLocked;
                const beacon = beacons.find(b => b.zone_id === z.id);
                const lootList = (z.loot_table ?? [])
                  .slice(0, 3)
                  .map((l: any) => itemCat[l.item_id]?.name || l.item_id)
                  .join(', ');
                const isSelected = selectedZone?.id === z.id;
                const estThreat = Math.round(
                  Object.values(z.threat_exposure ?? {}).reduce((a: number, v: any) => a + Number(v), 0)
                );

                return (
                  <article
                    key={z.id}
                    className={`folio-entry zone-card ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => {setSelectedZoneId(z.id);setDispatchOpen(true)}}
                  >
                    <SketchFrame category="zones" id={z.id} title={z.name} />
                    <div className="card-head">
                      <h3>{z.name}</h3>
                      {unlockReasons.length>0&&<span className="status-tag">Chưa mở khóa</span>}{!unlockReasons.length&&stasisLocked&&<span className="stamp stamp-danger">KHÓA DO TÊ LIỆT</span>}
                    </div>
                    <p className="zone-tier">{TIER_LABELS[z.tier] || `Cấp ${z.tier}`}</p>
                    {unlockReasons.length>0&&<div className="zone-unlock-warning"><strong>Điều kiện mở khóa:</strong> {unlockReasons.join(' ')}</div>}
                    {stasisLocked&&<div className="zone-unlock-warning">Tê liệt Lương thực đang khóa khu vực cấp 3–4; cần hồi phục lên từ 20.</div>}
                    <dl className="zone-facts">
                      <div><dt>Ước lượng rủi ro</dt><dd>{estThreat} điểm</dd></div>
                      <div><dt>Thời gian đi</dt><dd>{z.duration_min} phút</dd></div>
                      <div><dt>Chiến lợi phẩm</dt><dd>{lootList || 'Chưa ghi nhận'}</dd></div>
                    </dl>
                    {beacon && (
                      <div className="beacon-alert"><strong>✕ Di vật của {beacon.scavenger_name}</strong><div>{(beacon.gear??[]).map((g:any)=>localizeGearName(g.name)).join(', ')||'Không còn trang bị'}</div><small>Hoàn tất chuyến đi tới đây để tự động thu hồi di vật.</small></div>
                    )}
                                                            <button
                      type="button"
                      className="btn"
                      onClick={ev => {
                        ev.stopPropagation();
                        setSelectedZoneId(z.id);setDispatchOpen(true);
                      }}
                    >
                      Chọn & Lập lệnh xuất phát
                    </button>
                  </article>
                );
              })}
            </div>

            {dispatchOpen && selectedZone && createPortal(
              <>
                <div className="dispatch-backdrop" onClick={()=>setDispatchOpen(false)} />
                <div className="dossier-sheet dispatch-panel" role="dialog" aria-modal="true" aria-label="Lập Lệnh Thám Hiểm">
                <button type="button" className="btn" onClick={()=>setDispatchOpen(false)}>Đóng ×</button>
                <h3>Lập Lệnh Thám Hiểm · {selectedZone.name}</h3>
                                <p className="meta-line">{TIER_LABELS[selectedZone.tier] || `Cấp ${selectedZone.tier}`}</p>{(()=>{const b=beacons.find((x:any)=>x.zone_id===selectedZone.id);return b?<div className="beacon-alert"><strong>Di vật của {b.scavenger_name}</strong><div>{(b.gear??[]).map((g:any)=>localizeGearName(g.name)).join(', ')||'Không còn trang bị'}</div><small>Hoàn tất chuyến đi tới đây để tự động thu hồi di vật.</small></div>:null;})()}
                {idleScavengers.length === 0 ? (
                  <p className="muted">Hiện không có nhân sự rảnh tại trạm.</p>
                ) : (
                  <>
                    <p className="field-label">Chọn nhân sự sẵn sàng tại Trạm ({idleScavengers.length})</p>
                    <div className="dispatch-roster-cards">
                      {[...idleScavengers]
                        .sort((a, b) => Number(b.effective_stats?.combat_power ?? b.base_combat_power ?? 20) - Number(a.effective_stats?.combat_power ?? a.base_combat_power ?? 20))
                        .map(s => {
                          const rar = String(s.rarity || 'R');
                          const pow = Number(s.effective_stats?.combat_power ?? s.base_combat_power ?? 20);
                          return (
                            <button
                              type="button"
                              key={s.id}
                              className={`dispatch-person ${dispatchScavId === s.id ? 'is-picked' : ''}`}
                              onClick={() => setDispatchScavId(s.id)}
                            >
                              <SketchFrame category="scavengers" id={scavengerPortraitKey(s)} fallbackId={s.background_id} title={s.name} compact />
                              <span>
                                <span className="name-with-rarity">
                                  <span className={`rarity-badge rarity-${rar.toLowerCase()}`}>{rar}</span>
                                  <strong>{s.name}</strong>
                                </span>
                                <small>{bgCat[s.background_id]?.name || 'Nhân sự'} · Sẵn sàng</small>
                                <small>Máu {s.hp}/{s.max_hp ?? 100} · Thể lực {s.stamina}/{s.max_stamina ?? 100} · Lực {pow}</small>
                                <small>
                                  {(s.traits ?? []).map((t: string) => TRAIT_LABELS[t] || t).join(', ')} · {s.gear?.map((g: any) => g.name).join(', ') || 'Chưa có trang bị'}
                                </small>
                              </span>
                            </button>
                          );
                        })}
                    </div>

                    {(() => {
                      const awayScavs = livingScavengers.filter(s => s.status !== 'IDLE');
                      if (awayScavs.length === 0) return null;
                      return (
                        <div className="dispatch-away-list" aria-label="Nhân sự đang ngoài thực địa">
                          <span className="dispatch-away-label">Đang ngoài thực địa ({awayScavs.length}):</span>
                          <div className="dispatch-away-chips">
                            {awayScavs.map(s => {
                              const exp = activeExpByScav.get(s.id);
                              const etaMs = Number(exp?.eta_utc_ms ?? exp?.eta_return_utc_ms ?? (Number(exp?.started_at_utc_ms || 0) + Number(exp?.total_duration_ms || 0)));
                              const statusNode =
                                exp?.phase === 'WAITING_ORDER'
                                  ? 'Đang chờ chỉ thị'
                                  : exp?.phase === 'RETURNING'
                                    ? <>Đang quay về · còn <LiveMinutes targetMs={etaMs} simNowMs={simNowMs} timeScale={timeScale} syncedAtMs={syncedAtMs} /> phút</>
                                    : exp?.phase === 'TRAVELING_OUT' || exp?.phase === 'EXPLORING'
                                      ? <>Đang thám hiểm · còn <LiveMinutes targetMs={etaMs} simNowMs={simNowMs} timeScale={timeScale} syncedAtMs={syncedAtMs} /> phút</>
                                      : 'Đang ngoài thực địa';
                              const rar = String(s.rarity || 'R');
                              return (
                                <span key={s.id} className="dispatch-away-item">
                                  <span className={`rarity-badge rarity-${rar.toLowerCase()}`}>{rar}</span>
                                  <strong>{s.name}</strong>
                                  <span>· {statusNode}</span>
                                </span>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}

                    {dispatchScav && (
                      <div className="dispatch-summary">
                        <p>
                          <span className={`rarity-badge rarity-${String(dispatchScav.rarity||'R').toLowerCase()}`}>{dispatchScav.rarity||'R'}</span>{' '}
                          <strong>{dispatchScav.name}</strong> — {bgCat[dispatchScav.background_id]?.name || 'Nhân sự'} · Máu{' '}
                          <strong>{dispatchScav.hp}/{dispatchScav.max_hp??100}</strong> · Lực{' '}
                          <strong>{riskPreview?.combatPower ?? dispatchScav.base_combat_power ?? 20}</strong>
                        </p>
                      </div>
                    )}

                    {riskError && <p className="inline-error">{riskError}</p>}
                    {(weatherEffects.pros.length > 0 || weatherEffects.cons.length > 0) && (
                      <div className="weather-dispatch-strip" aria-label="Ảnh hưởng thời tiết lên chuyến đi">
                        <strong>Thời tiết ({weatherDef?.name || weatherObj?.weather_code || 'Ổn định'}):</strong>
                        <div className="weather-chips">
                          {weatherEffects.pros.map((p, i) => <span key={`dp-${i}`} className="wchip wchip-pro">▲ {p}</span>)}
                          {weatherEffects.cons.map((c, i) => <span key={`dc-${i}`} className="wchip wchip-con">▼ {c}</span>)}
                        </div>
                      </div>
                    )}
                    {riskPreview && (
                      <div className="risk-box">
                        <div>
                          Ước lượng rủi ro: <strong>{riskPreview.threatEstimate}/100</strong> · Thời gian:{' '}
                          <strong>{riskPreview.durationMin} phút</strong> · Tốn thể lực: <strong>{riskPreview.staminaCost}</strong>
                        </div>
                        <div>
                          Thưởng Loot: <strong>+{Number(riskPreview.lootBonusPct ?? 0) + Number(riskPreview.weatherLootBonusPct ?? 0)}%</strong> · Xạ dự kiến:{' '}
                          <strong>+{riskPreview.effectiveRadGain ?? 0}</strong>
                        </div>
                      </div>
                    )}

                    {mapFragmentCount > 0 && (
                      <label className="dispatch-map-boost-toggle">
                        <input
                          type="checkbox"
                          checked={useMapBoost}
                          onChange={ev => setUseMapBoost(ev.target.checked)}
                        />
                        <span>
                          Dùng 1 <strong>Mảnh bản đồ</strong> (đang có {mapFragmentCount}) · +15% cơ hội gặp Kho Bí Mật &amp; +10% loot
                        </span>
                      </label>
                    )}

                    {selectedZoneReasons.length > 0 && (
                      <div className="dispatch-block-reasons">
                        <strong>{busyKey === 'dispatch' ? 'Đang gửi lệnh:' : 'Không thể cử đi:'}</strong>
                        <ul>{selectedZoneReasons.map((reason: string, i: number) => <li key={i}>{reason}</li>)}</ul>
                      </div>
                    )}
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={!dispatchScavId || selectedZoneReasons.length > 0 || busyKey === 'dispatch'}
                      onClick={async () => {
                        const usedBoost = useMapBoost && mapFragmentCount > 0;
                        await onAction(
                          'dispatch',
                          '/api/actions/dispatch',
                          {
                            scavengerId: dispatchScavId,
                            zoneId: selectedZone.id,
                            useMapBoost: usedBoost,
                          },
                          `Đã cử ${dispatchScav?.name || 'nhân sự'} xuất phát tới ${selectedZone.name}.`
                        );
                        setUseMapBoost(false);
                      }}
                    >
                      {busyKey === 'dispatch' ? 'Đang gửi lệnh xuất phát...' : 'Cử đi thám hiểm'}
                    </button>
                  </>
                )}
                </div>
              </>
            , document.body)}
          </div>
        )}

        {activeTab === 'justice' && (
          <Suspense fallback={<div className="tab-section"><p className="muted">Đang mở hồ sơ Tư pháp...</p></div>}>
            <InvestigationPanel
              openCases={data.priority_queue?.crime_cases ?? []}
              closedCases={data.community?.closed_cases ?? []}
              residents={data.community?.residents ?? []}
              simNowMs={simNowMs}
              syncedAtMs={syncedAtMs}
              timeScale={timeScale}
              busyKey={busyKey}
              onAction={onAction}
              onOpenDialogue={onOpenDialogue}
            />
          </Suspense>
        )}

        {activeTab === 'chronicle' && (
          <Suspense fallback={<div className="tab-section"><p className="muted">Đang mở Nhật ký Trạm 09...</p></div>}>
            <ChroniclePanel data={data} busyKey={busyKey} onAction={onAction} />
          </Suspense>
        )}

        {activeTab === 'world' && (
          <div className="tab-section">
            {(() => {
              const bestiary = data.bestiary ?? { discovered_count: 0, total_count: 12, ranks: {}, entries: [] };
              const allEntries: any[] = bestiary.entries ?? [];
              const shownEntries = bestiaryFilter === 'ALL' ? allEntries : allEntries.filter((x: any) => x.threat_system === bestiaryFilter);
              const threatGroupName: Record<string, string> = {
                mutant_beast: 'Thú Biến Dị',
                mutant_flora: 'Thực Vật Biến Dị',
                roaming_raiders: 'Phiến Quân',
              };
              const rankMeta = bestiary.ranks ?? data.catalogs?.bestiary_ranks ?? {};
              return (
                <section id="bestiary-section" className="bestiary-sheet dossier-sheet" aria-label="Sổ Tay Sinh Vật và Địch Thủ">
                  <div className="card-head">
                    <div>
                      <h2>Sổ Tay Sinh Vật &amp; Địch Thủ</h2>
                      <p className="meta-line">
                        Ghi nhận thực địa theo cơ chế Sương mù (Fog-of-War): chỉ mở hồ sơ đặc tính, điểm yếu và vật phẩm rơi sau khi đội Scavenger chạm trán ngoài thực địa.
                      </p>
                    </div>
                    <span className="meta-note">Đã khám phá {bestiary.discovered_count}/{bestiary.total_count}</span>
                  </div>
                  <div className="supply-filter-bar" role="tablist" aria-label="Lọc chủng loại Sổ Tay">
                    {(
                      [
                        { id: 'ALL', label: `Tất cả (${allEntries.length})` },
                        { id: 'mutant_beast', label: `Thú Biến Dị (${allEntries.filter((e: any) => e.threat_system === 'mutant_beast').length})` },
                        { id: 'mutant_flora', label: `Thực Vật Biến Dị (${allEntries.filter((e: any) => e.threat_system === 'mutant_flora').length})` },
                        { id: 'roaming_raiders', label: `Phiến Quân (${allEntries.filter((e: any) => e.threat_system === 'roaming_raiders').length})` },
                      ] as const
                    ).map(tab => (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={bestiaryFilter === tab.id}
                        className={`btn btn-sm supply-filter-btn ${bestiaryFilter === tab.id ? 'is-active' : ''}`}
                        onClick={() => setBestiaryFilter(tab.id)}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                  <div className="bestiary-grid">
                    {shownEntries.map((sp: any) => {
                      const groupLabel = threatGroupName[sp.threat_system] || sp.threat_system;
                      if (!sp.discovered) {
                        return (
                          <article className="bestiary-card is-locked" key={sp.id}>
                            <div className="bestiary-locked-art" aria-hidden="true">
                              <span>?</span>
                            </div>
                            <div className="bestiary-card-body">
                              <div className="card-head">
                                <h3>??? · Chưa ghi nhận</h3>
                                <span className="meta-note">{groupLabel}</span>
                              </div>
                              <p className="meta-line">Xuất hiện từ World Cấp {sp.min_world_tier}</p>
                              <p className="muted">Chưa có dữ liệu thực địa. Hãy cử Scavenger thám hiểm để khám phá chủng loài, đặc tính và điểm yếu.</p>
                            </div>
                          </article>
                        );
                      }
                      const rankObj = sp.highest_rank_seen ? rankMeta[sp.highest_rank_seen] : null;
                      const rankLabel = rankObj
                        ? (sp.threat_system === 'roaming_raiders' ? rankObj.raider_label : rankObj.label)
                        : sp.highest_rank_seen;
                      return (
                        <article className="bestiary-card is-discovered" key={sp.id}>
                          <SketchFrame
                            category="bestiary"
                            id={sp.id}
                            fallbackId={sp.threat_system}
                            title={sp.name}
                            subtitle={groupLabel}
                            compact
                          />
                          <div className="bestiary-card-body">
                            <div className="card-head">
                              <h3>{sp.name}</h3>
                              <span className="meta-note">{groupLabel}</span>
                            </div>
                            <div className="bestiary-stats-row">
                              <span>World <strong>{sp.min_world_tier}+</strong></span>
                              <span>Lực nền <strong>{sp.base_power}</strong></span>
                              <span>Gặp <strong>{sp.encounters_count}</strong> · Hạ <strong>{sp.defeats_count}</strong></span>
                              {rankLabel ? <span>Cao nhất: <strong>{rankLabel}</strong></span> : null}
                            </div>
                            <p className="bestiary-lore">{sp.lore}</p>
                            <dl className="bestiary-facts">
                              {sp.traits?.length > 0 && (
                                <div className="bestiary-fact-row">
                                  <dt>Đặc tính</dt>
                                  <dd>
                                    <ul className="bestiary-traits">
                                      {sp.traits.map((t: string, idx: number) => <li key={idx}>{t}</li>)}
                                    </ul>
                                  </dd>
                                </div>
                              )}
                              <div className="bestiary-fact-row is-weakness">
                                <dt>Điểm yếu</dt>
                                <dd>{sp.weakness}</dd>
                              </div>
                              <div className="bestiary-fact-row">
                                <dt>Địa bàn</dt>
                                <dd>{sp.habitat}</dd>
                              </div>
                              {sp.drop_names?.length > 0 && (
                                <div className="bestiary-fact-row">
                                  <dt>Vật phẩm rơi</dt>
                                  <dd className="bestiary-drops">{sp.drop_names.join(' · ')}</dd>
                                </div>
                              )}
                            </dl>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </section>
              );
            })()}

            <section id="supply-ledger-section" className="supply-ledger-sheet dossier-sheet" aria-label="Sổ Kiểm Kê Vật Tư và Tài Nguyên">
              <div className="card-head">
                <h2>Sổ Kiểm Kê Vật Tư &amp; Tài Nguyên</h2>
                <span className="meta-note">{filteredSupplyHistory.length} ghi nhận</span>
              </div>
              <p className="meta-line">
                Nhật ký đối soát mọi biến động vật tư, trang bị và tài nguyên đã nhập/xuất kho theo giờ mô phỏng.
              </p>
              <div className="supply-filter-bar" role="tablist" aria-label="Lọc nguồn Sổ Kiểm Kê">
                {(
                  [
                    { id: 'ALL', label: 'Tất cả' },
                    { id: 'RSS_SIGNAL', label: 'Sóng ngắn' },
                    { id: 'EXPEDITION', label: 'Thám hiểm' },
                    { id: 'CRAFT', label: 'Chế tạo' },
                    { id: 'NPC_TRADE', label: 'Giao dịch' },
                    { id: 'STATION_VAULT', label: 'Trạm & Kho' },
                  ] as const
                ).map(tab => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={supplyFilter === tab.id}
                    className={`btn btn-sm supply-filter-btn ${supplyFilter === tab.id ? 'is-active' : ''}`}
                    onClick={() => setSupplyFilter(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              {filteredSupplyHistory.length === 0 ? (
                <p className="muted supply-empty">
                  Chưa có biến động vật tư nào khớp bộ lọc này. Khi hoàn tất Sóng ngắn, Thám hiểm, Chế tạo hoặc Giao dịch, kho sẽ tự ghi đối soát tại đây.
                </p>
              ) : (
                <ul className="supply-log-list">
                  {filteredSupplyHistory.slice(0, 40).map((entry: any) => {
                    const spentList: any[] = Array.isArray(entry.spent) ? entry.spent : [];
                    const gainedList: any[] = Array.isArray(entry.gained) ? entry.gained : [];
                    return (
                      <li className="supply-log-row" key={entry.id}>
                        <div className="supply-log-head">
                          <span className="supply-log-time">{formatDayClock(Number(entry.sim_timestamp || 0))}</span>
                          <span className={`supply-source-tag src-${String(entry.source_type || 'STATION').toLowerCase()}`}>
                            {SUPPLY_SOURCE_LABELS[entry.source_type] || entry.source_type}
                          </span>
                          <strong className="supply-log-title">{entry.source_title}</strong>
                        </div>
                        <div className="supply-log-deltas">
                          {spentList.length > 0 && (
                            <div className="supply-delta-band">
                              <span className="supply-delta-kind is-cost">Tiêu hao</span>
                              <div className="supply-delta-chips">
                                {spentList.map((d: any, idx: number) => (
                                  <span key={`s-${idx}`} className="supply-chip is-cost">
                                    {formatSupplyDelta(d)}
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}
                          {gainedList.length > 0 && (
                            <div className="supply-delta-band">
                              <span className="supply-delta-kind is-gain">Thực nhận</span>
                              <div className="supply-delta-chips">
                                {gainedList.map((d: any, idx: number) => (
                                  <span key={`g-${idx}`} className="supply-chip is-gain">
                                    {formatSupplyDelta(d)}
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}
                          {entry.note && <span className="supply-log-note">{entry.note}</span>}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <h2>Bản sắc Trạm 09 &amp; Sáu phong cách lãnh đạo</h2>
            {data.station_identity && (
              <section className="identity-banner dossier-sheet" aria-label="Bản sắc Trạm 09">
                <div className="card-head">
                  <div>
                    <h3>{data.station_identity.name}</h3>
                    <p className="meta-line">{data.station_identity.tagline}</p>
                  </div>
                  <span className="meta-note">
                    {data.station_identity.total_decisions} quyết định · Niềm tin TB {data.station_identity.average_resident_trust}
                  </span>
                </div>
                <div className="identity-effects">
                  {(data.station_identity.pros ?? []).map((p: string, i: number) => (
                    <span key={`ip-${i}`} className="wchip wchip-pro">▲ {p}</span>
                  ))}
                  {(data.station_identity.cons ?? []).map((c: string, i: number) => (
                    <span key={`ic-${i}`} className="wchip wchip-con">▼ {c}</span>
                  ))}
                </div>
              </section>
            )}
            <div className="ledger-section">
              {Object.entries(data.leadership_profile ?? {}).map(([k, v]) => (
                <div className="bar-row" key={k}>
                  <span>{LEADERSHIP_LABELS[k] || k}</span>
                  <div className="bar-track">
                    <span className="bar-fill" style={{ width: `${Math.min(100, Number(v) * 12)}%` }} />
                  </div>
                  <strong>{String(v)}</strong>
                </div>
              ))}
            </div>

            {data.broadcast_endings && (
              <section className="endings-sheet dossier-sheet" aria-label="Hồi kết Tháp Phát Sóng">
                <div className="card-head">
                  <h2>Hồi kết "Ngày Tắt Lưới" · Tháp Phát Sóng</h2>
                  <span className={data.broadcast_endings.completed_ending ? 'stamp stamp-ok' : data.broadcast_endings.ready ? 'stamp stamp-warn' : 'meta-note'}>
                    {data.broadcast_endings.completed_ending
                      ? 'ĐÃ PHÁT TẦN SỐ CUỐI'
                      : data.broadcast_endings.ready
                        ? 'SẴN SÀNG PHÁT SÓNG'
                        : `RADIO LV${data.broadcast_endings.radio_level}/4 · BĂNG ${data.broadcast_endings.decoded_tapes}/${data.broadcast_endings.total_tapes}`}
                  </span>
                </div>
                {data.broadcast_endings.completed_ending && (
                  <div className="ending-completed-box">
                    <strong>{data.broadcast_endings.completed_ending.title}</strong>
                    <p>{data.broadcast_endings.completed_ending.epilogue}</p>
                    <small className="meta-line">
                      Bản sắc lúc phát sóng: {data.broadcast_endings.completed_ending.station_identity_name} — Trạm 09 vẫn tiếp tục vận hành sau hồi kết.
                    </small>
                  </div>
                )}
                <div className="endings-grid">
                  {(data.broadcast_endings.endings ?? []).map((ed: any) => {
                    const busyId = `ending-${ed.id}`;
                    const isCurrent = data.broadcast_endings.completed_ending?.ending_id === ed.id;
                    return (
                      <article className={`ending-card ${ed.unlocked ? 'is-unlocked' : 'is-locked'}`} key={ed.id}>
                        <h4>{ed.title}</h4>
                        <p className="meta-line">{ed.summary}</p>
                        {!ed.unlocked ? (
                          <small className="action-lock-reason">{ed.requirement}</small>
                        ) : (
                          <button
                            type="button"
                            className={`btn ${isCurrent ? '' : 'btn-primary'}`}
                            disabled={busyKey === busyId}
                            onClick={() =>
                              onAction(
                                busyId,
                                '/api/actions/station/ending-broadcast',
                                { endingId: ed.id },
                                `Đã phát sóng Tần Số Cuối: ${ed.title}.`,
                              )
                            }
                          >
                            {busyKey === busyId ? 'Đang phát sóng...' : isCurrent ? 'Phát lại thông điệp này' : 'Phát sóng từ Tháp Phát Sóng'}
                          </button>
                        )}
                      </article>
                    );
                  })}
                </div>
              </section>
            )}

            <h2>Nhân vật bên ngoài (NPC)</h2>
            <div className="cards-grid">
              {(data.external_npcs ?? []).map((n: any) => {
                const def = npcCat[n.npc_id];
                const zoneName = zoneById.get(n.current_zone_id)?.name || 'Đang di chuyển';
                return (
                  <article className="folio-entry npc-card" key={n.npc_id}>
                    <SketchFrame
                      category="npcs"
                      id={n.npc_id}
                      title={def?.name || 'Khách ngoài trạm'}
                      subtitle={def?.role}
                      compact
                    />
                    <div className="npc-body">
                      <h3>{def?.name || 'Khách ngoài trạm'}</h3>
                      <p className="detail-sub">{def?.role || 'Người sống sót độc lập'}</p>
                      <p className="meta-line">
                        Thái độ: <strong>{ATTITUDE_LABELS[n.attitude] || n.attitude}</strong> · Tin cậy:{' '}
                        <strong>{n.trust_score}</strong>
                      </p>
                      <p className="meta-line">Vị trí hiện tại: {zoneName}</p>
                    </div>
                  </article>
                );
              })}
            </div>

            <h2>Hồ sơ giải mật (Blind Vault &amp; Băng ghi âm)</h2>
            <div className="dossier-sheet">
              <p className="meta-line">
                Mảnh bản đồ trong kho: <strong>{mapFragmentCount}</strong> · Băng ghi âm chưa giải mã: <strong>{storyTapeCount}</strong>
              </p>

              {(data.blind_vault ?? []).length > 0 && (
                <div className="sub-block">
                  <div className="sub-label">Kho bí mật đã phát hiện</div>
                  {(data.blind_vault ?? []).map((v: any) => {
                    let payload: any = null;
                    try { payload = JSON.parse(v.payload_json || '{}'); } catch {}
                    return (
                      <div className="vault-item" key={v.id}>
                        <p className="meta-line">
                          <strong>{v.kind === 'vault_lore_fragment' ? 'Hộp đen nhật ký' : v.kind === 'vault_radio_signal' ? 'Tín hiệu cứu hộ' : 'Tủ sắt niêm phong'}</strong>{' '}
                          <span className={`status-tag ${v.status === 'CLAIMED' ? 'is-ok' : 'is-steel'}`}>
                            {v.status === 'CLAIMED' ? 'Đã mở' : 'Chờ giải mã'}
                          </span>
                        </p>
                        {payload?.pages && <p className="card-desc">{payload.pages.join(' ')}</p>}
                        {v.status === 'DISCOVERED' && payload?.choices && (
                          <div className="inline-actions">
                            {payload.choices.map((c: any) => (
                                                                      <button
                                key={c.id}
                                type="button"
                                className="btn btn-sm"
                                disabled={busyKey === `vault-${v.id}-${c.id}`}
                                onClick={() =>
                                  onAction(
                                    `vault-${v.id}-${c.id}`,
                                    '/api/actions/vault/decode',
                                    { entryId: v.id, choiceId: c.id },
                                    `Đã xử lý kho bí mật: ${c.label}.`
                                  )
                                }
                              >
                                {c.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="sub-block story-tapes-block">
                <div className="story-tape-head">
                  <div className="sub-label">
                    Kho Băng ghi âm Cốt truyện ({storyTapesSummary.decoded_count}/{storyTapesSummary.total} chương)
                  </div>
                  <div className="story-tape-progress" aria-hidden="true">
                    <span style={{ width: `${Math.min(100, Math.round((storyTapesSummary.decoded_count / Math.max(1, storyTapesSummary.total)) * 100))}%` }} />
                  </div>
                </div>
                {storyTapesSummary.next_chapter ? (
                  <div className="story-decode-bar">
                    <div className="story-decode-meta">
                      <strong>Chương tiếp theo: #{storyTapesSummary.next_chapter.chapter} — {storyTapesSummary.next_chapter.title}</strong>
                      <small className="muted">
                        Chi phí: 1 Băng ghi âm (có {storyTapeCount}) · {decodePowerCost} Điện (có {res.power})
                      </small>
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={storyTapeCount < 1 || Number(res.power) < decodePowerCost || busyKey === 'decode-tape'}
                      onClick={() =>
                        onAction(
                          'decode-tape',
                          '/api/actions/vault/decode',
                          {},
                          `Đã giải mã Chương #${storyTapesSummary.next_chapter.chapter}: ${storyTapesSummary.next_chapter.title}.`
                        )
                      }
                    >
                      {busyKey === 'decode-tape' ? 'Đang giải mã...' : `Giải mã băng (#${storyTapesSummary.next_chapter.chapter})`}
                    </button>
                  </div>
                ) : (
                  <p className="muted">Đã giải mã toàn bộ {storyTapesSummary.total} chương hồ sơ mật của Trạm 09.</p>
                )}

                {(storyTapesSummary.tapes ?? []).length > 0 && (
                  <div className="story-tapes-list">
                    {(storyTapesSummary.tapes ?? []).map((t: any) => (
                      <article className="story-tape-card" key={t.tape_id}>
                        <div className="card-head">
                          <strong>CHƯƠNG {String(t.chapter || 0).padStart(2, '0')} · {t.title}</strong>
                          {t.zone_hint && <span className="meta-note">{t.zone_hint}</span>}
                        </div>
                        {t.speaker && <p className="story-tape-speaker">Nguồn ghi âm: {t.speaker}</p>}
                        <p className="story-tape-body">{t.lore_text}</p>
                      </article>
                    ))}
                  </div>
                )}
              </div>

              {(data.world_news_history ?? []).length > 0 && (
                <div className="sub-block">
                  <div className="sub-label">Lưu trữ Sóng ngắn Đài 09</div>
                  <div className="news-archive-list">
                    {(data.world_news_history ?? []).map((n: any) => (
                      <div className="vault-item" key={n.id}>
                        <p className="meta-line">
                          <strong>{n.radio_headline}</strong>{' '}
                          <span className={`status-tag ${n.status === 'RESOLVED' ? 'is-ok' : 'is-steel'}`}>
                            {NEWS_SOURCE_LABELS[n.source] || n.source}
                          </span>
                        </p>
                        <p className="card-desc">{n.radio_body}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {(data.blind_vault ?? []).length === 0 && (storyTapesSummary.tapes ?? []).length === 0 && storyTapeCount === 0 && (
                <p className="muted">Chưa phát hiện kho bí mật hoặc băng ghi âm nào. Hãy cử nhân sự thám hiểm các khu vực cấp cao hơn.</p>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
});
