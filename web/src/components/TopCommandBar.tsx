import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AmbientMusicToggle } from './AmbientMusicToggle';
import { PwaPushPanel } from './PwaPushPanel';
import { CraftOutputIcon } from './CraftOutputIcon';
import { DAY_PERIOD_LABELS, WeatherAtmosphereLayer, resolveDayPeriod } from './WeatherAtmosphereLayer';
import { LiveClock } from './LiveCountdown';
import { ITEM_FALLBACK_LABELS, WEATHER_SOURCE_LABELS, formatWeatherEffects } from '../lib/i18n';
import { computeSuggestedResupply } from '../lib/resupply';

interface TopCommandBarProps {
  data: any;
  isAdmin: boolean;
  onNavigateAdmin: () => void;
  onNavigateHome: () => void;
  authEnabled?: boolean;
  onLockStation?: () => void;
  busyKey?: string | null;
  onQuickResupply?: () => void;
  onAction?: (key: string, url: string, body: Record<string, any>, successMsg: string) => Promise<void>;
}

const RESOURCE_DEFS = [
  { key: 'water', label: 'Nước', colorClass: 'tone-water', stasisKey: 'water_stasis', maxKey: 'water_max', defaultMax: 100, hasStasis: true },
  { key: 'power', label: 'Điện', colorClass: 'tone-power', stasisKey: 'power_stasis', maxKey: 'power_max', defaultMax: 100, hasStasis: true },
  { key: 'food', label: 'Lương thực', colorClass: 'tone-food', stasisKey: 'food_stasis', maxKey: 'food_max', defaultMax: 100, hasStasis: true },
  { key: 'defense', label: 'Phòng thủ', colorClass: 'tone-defense', stasisKey: '', maxKey: 'defense_max', defaultMax: 100, hasStasis: false },
];

function ResourceIcon({ kind }: { kind: string }) {
  if (kind === 'water') {
    return <svg className="res-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2C8 2 3.5 7.2 3.5 10.2a4.5 4.5 0 0 0 9 0C12.5 7.2 8 2 8 2Z" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>;
  }
  if (kind === 'power') {
    return <svg className="res-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 1.8 3.8 9h4l-1.3 5.2L12.2 7h-4l1.3-5.2Z" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" /></svg>;
  }
  if (kind === 'food') {
    return <svg className="res-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 12.5c2.2-1 4.8-3.8 6.8-8.5M9.5 4.5C7 4.2 5 6.1 4.6 8.5c2.4.2 4.7-1.6 4.9-4Z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>;
  }
  return <svg className="res-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2 3 4v4c0 3 2.1 5.2 5 6 2.9-.8 5-3 5-6V4L8 2Z" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" /></svg>;
}

function ThreatIcon({ kind }: { kind: string }) {
  if (kind === 'mutant_beast') {
    // Claw marks / beast paw icon
    return (
      <svg className="threat-icon" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M4.2 3.2 2.8 11.8M8 2.4 7.3 13.2M11.8 3.2 13.2 11.8" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
      </svg>
    );
  }
  if (kind === 'mutant_flora') {
    // Thorny mutant leaf/vine icon
    return (
      <svg className="threat-icon" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3 13c2.5-1 5.2-3.7 7.4-8.5M10.4 4.5C7.6 4.2 5.4 6.2 5 8.8c2.6.2 5-1.6 5.4-4.3ZM6.5 9.8l2.2 1.8M8.6 6.8l2.1.6" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  // Crosshair / Raider faction icon
  return (
    <svg className="threat-icon" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="M8 1.8v2.4M8 11.8v2.4M1.8 8h2.4M11.8 8h2.4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

const fmtNet = (n: number) => (n > 0 ? `+${n}` : String(n));

export const TopCommandBar = React.memo(function TopCommandBar({
  data,
  isAdmin,
  onNavigateAdmin,
  onNavigateHome,
  authEnabled = false,
  onLockStation,
  busyKey,
  onQuickResupply,
  onAction,
}: TopCommandBarProps) {
  if (typeof window !== 'undefined') {
    const counts = ((window as any).__t09RenderCounts ??= {});
    counts.TopCommandBar = (counts.TopCommandBar || 0) + 1;
  }
  const res = data.station.resources;
  const eco = data.station?.daily_economy ?? null;
  const bd = eco?.breakdown ?? null;
  const weather = data.station.weather;
  const weatherCatalog = data.catalogs?.weather?.[weather?.weather_code];
  const weatherName = weatherCatalog?.name || 'Thời tiết ổn định';
  const weatherBulletin = weather?.web_bulletin || weatherCatalog?.web_bulletin || '';
  const weatherModifiers = weather?.modifiers ?? weatherCatalog?.modifiers ?? {};
  const weatherEffects = formatWeatherEffects(weatherModifiers);
  const weatherSourceLabel = WEATHER_SOURCE_LABELS[weather?.source || 'DETERMINISTIC_FALLBACK'] || 'Cảm biến nội bộ';
  const survivalDay = Number(data.world?.survival_day ?? data.commander_identity?.survival_day ?? 1);
  const unrest = Number(data.world?.unrest ?? data.unrest_state?.unrest ?? 0);
  const unrestCls = unrest >= 70 ? 'is-danger' : unrest >= 35 ? 'is-warn' : 'is-ok';
  const anyStasis = Boolean(res.water_stasis || res.power_stasis || res.food_stasis);
  const dayPeriod = resolveDayPeriod(data.world?.simulatedClockUtcMs, data.world?.day_period);
  const dayPeriodLabel = DAY_PERIOD_LABELS[dayPeriod];

  const urgentPlan = computeSuggestedResupply(data, true);
  const generalPlan = computeSuggestedResupply(data, false);
  const activeResupplyPlan = urgentPlan.items.length ? urgentPlan : generalPlan;

  const itemCat = data.catalogs?.items ?? {};
  const itemName = (id: string) => itemCat[id]?.name || ITEM_FALLBACK_LABELS[id] || id;
  const inventoryMap = useMemo(
    () => new Map<string, number>((data.inventory ?? []).map((i: any) => [i.item_id, Number(i.quantity)])),
    [data.inventory]
  );

  const livingScavs = Number(data.recruitment?.living_count ?? 0);
  const scavCapText = String(data.recruitment?.max_living ?? 3);
  const livingResidents = Number(data.community?.living_count ?? 0);
  const resCapText = String(data.community?.capacity ?? 6);
  const worldTier = Number(data.station?.world_tier ?? 1);
  const maxBuildingLevel = Number(data.station?.max_building_level ?? 10);

  const fortifyConfig = data.catalogs?.station_actions?.fortify ?? {
    cost: { items: { scrap_metal: 3 }, power: 4, defense_gain: 8 },
    defense: Number(res.defense),
    defense_max: Number(res.defense_max),
  };
  const fortifyScrap = inventoryMap.get('scrap_metal') ?? 0;
  const fortifyReason =
    Number(res.defense) >= Number(res.defense_max)
      ? 'Phòng thủ đã đầy.'
      : res.power_stasis
        ? 'Tê liệt Điện khóa gia cố.'
        : fortifyScrap < Number(fortifyConfig.cost.items.scrap_metal)
          ? `Thiếu Phế liệu (${fortifyScrap}/${fortifyConfig.cost.items.scrap_metal}).`
          : Number(res.power) < Number(fortifyConfig.cost.power)
            ? `Thiếu Điện (${res.power}/${fortifyConfig.cost.power}).`
            : null;

  const broadcastCost = Number(data.catalogs?.station_actions?.broadcast_call?.power_cost ?? 6);
  const hasPendingWanderer = (data.priority_queue?.wanderer_arrivals ?? []).length > 0;
  const broadcastReason = hasPendingWanderer
    ? 'Đang có người xin trú chờ duyệt ở Khay Việc Cần Ký.'
    : res.power_stasis
      ? 'Tê liệt Điện khóa phát sóng.'
      : Number(res.power) < broadcastCost
        ? `Thiếu Điện (${res.power}/${broadcastCost}).`
        : null;

  const resupplyEntries = [
    { itemId: 'clean_water', resourceKey: 'water', maxKey: 'water_max', stasisKey: 'water_stasis', resLabel: 'Nước', effectKey: 'base_water' },
    { itemId: 'canned_food', resourceKey: 'food', maxKey: 'food_max', stasisKey: 'food_stasis', resLabel: 'Lương thực', effectKey: 'base_food' },
    { itemId: 'battery_cell', resourceKey: 'power', maxKey: 'power_max', stasisKey: 'power_stasis', resLabel: 'Điện', effectKey: 'base_power' },
    { itemId: 'energy_core', resourceKey: 'power', maxKey: 'power_max', stasisKey: 'power_stasis', resLabel: 'Điện', effectKey: 'base_power' },
  ].filter(entry => Number(itemCat[entry.itemId]?.effects?.[entry.effectKey] ?? 0) > 0);

  const [deviceOpen, setDeviceOpen] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);
  const [weatherOpen, setWeatherOpen] = useState(false);
  const [opsOpen, setOpsOpen] = useState(false);
  const [pressureOpen, setPressureOpen] = useState(false);
  const [manualResupplyOpen, setManualResupplyOpen] = useState(false);
  const deviceRef = useRef<HTMLDivElement | null>(null);
  const legendRef = useRef<HTMLDivElement | null>(null);
  const weatherRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!deviceOpen && !legendOpen && !weatherOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (deviceOpen && deviceRef.current && !deviceRef.current.contains(ev.target as Node)) setDeviceOpen(false);
      if (legendOpen && legendRef.current && !legendRef.current.contains(ev.target as Node)) setLegendOpen(false);
      if (weatherOpen && weatherRef.current && !weatherRef.current.contains(ev.target as Node)) setWeatherOpen(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setDeviceOpen(false);
        setLegendOpen(false);
        setWeatherOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [deviceOpen, legendOpen, weatherOpen]);

  return (
    <header className={`command-bar command-bar-atmo is-${dayPeriod.toLowerCase()}`}>
      <WeatherAtmosphereLayer
        weatherCode={weather?.weather_code}
        simNowMs={data.world?.simulatedClockUtcMs}
        dayPeriod={data.world?.day_period}
      />
      <div className="command-bar-top">
        <div className="brand-block">
          <div className="brand-row">
            <span className="brand-code">HỒ SƠ ĐIỀU HÀNH THỰC ĐỊA</span>
            <span className="survival-day-badge" title="Số ngày sinh tồn liên tục của triều đại hiện tại">
              SINH TỒN: NGÀY THỨ {survivalDay}
            </span>
            <span className={`status-pill ${unrestCls}`} title="Bất mãn ≥35%: bất ổn · ≥70%: Tối hậu thư 24h · 100%: Đảo chính">
              Bất mãn: {unrest}%
            </span>
            <span className={`status-pill ${anyStasis ? 'is-danger' : 'is-ok'}`}>
              {anyStasis ? 'Cạn kiệt (0)' : 'Đang hoạt động'}
            </span>
          </div>
          <h1>TRẠM 09 — BÀN CHỈ HUY</h1>
          <div className="meta-row">
            <span>
              <LiveClock
                simNowMs={Number(data.world?.sim_now_utc_ms ?? data.world?.simulatedClockUtcMs ?? Date.now())}
                timeScale={Number(data.world?.time_scale || 1)}
                syncedAtMs={Number(data.world?.syncedAtMs ?? Date.now())}
              />
            </span>
            <span className={`day-period-badge is-${dayPeriod.toLowerCase()}`}>{dayPeriodLabel}</span>
            <span className="meta-note" title="Nâng Trung Tâm Chỉ Huy Trạm 09 để mở rộng Tầng Thế Giới (1–10)">World Cấp {worldTier}/{maxBuildingLevel}</span>
            {Number(data.world.time_scale || 1) > 1 && <span className="stamp stamp-danger">TỐC ĐỘ MÔ PHỎNG: {data.world.time_scale}x</span>}
            <div className="weather-trigger-wrap" ref={weatherRef}>
              <button
                type="button"
                className={`weather-trigger ${weatherOpen ? 'is-open' : ''}`}
                aria-expanded={weatherOpen}
                aria-controls="weather-effects-popover"
                onClick={() => setWeatherOpen(v => !v)}
              >
                <span>{weatherName}</span>
                <span className="weather-caret" aria-hidden="true">▾</span>
              </button>
              {weatherOpen && (
                <div id="weather-effects-popover" className="weather-popover" role="region" aria-label="Tác động thời tiết hôm nay">
                  <div className="device-popover-head">
                    <strong>{weatherName}</strong>
                    <button type="button" className="toast-close" onClick={() => setWeatherOpen(false)} aria-label="Đóng">×</button>
                  </div>
                  <p className="weather-source-note">{weatherSourceLabel}</p>
                  {weatherBulletin && <p className="weather-popover-desc">{weatherBulletin}</p>}
                  <div className="weather-chips">
                    {weatherEffects.pros.map((p, i) => (
                      <span key={`p-${i}`} className="wchip wchip-pro">▲ {p}</span>
                    ))}
                    {weatherEffects.cons.map((c, i) => (
                      <span key={`c-${i}`} className="wchip wchip-con">▼ {c}</span>
                    ))}
                    {weatherEffects.pros.length === 0 && weatherEffects.cons.length === 0 && (
                      <span className="wchip">Ổn định · Không có biến động mạnh</span>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
          {(weatherBulletin || weatherEffects.pros.length > 0 || weatherEffects.cons.length > 0) && (
            <div className="weather-bulletin-row">
              {weatherBulletin && (
                <p className="weather-bulletin" title={weatherBulletin}>
                  <span className="weather-bulletin-tag">SÓNG NGẮN</span>
                  <span>{weatherBulletin}</span>
                </p>
              )}
              {(weatherEffects.pros.length > 0 || weatherEffects.cons.length > 0) && (
                <div className="weather-inline-chips" aria-label="Tóm tắt lợi hại thời tiết">
                  {weatherEffects.pros.slice(0, 2).map((p, i) => <span key={`ip-${i}`} className="wchip wchip-pro">▲ {p}</span>)}
                  {weatherEffects.cons.slice(0, 2).map((c, i) => <span key={`ic-${i}`} className="wchip wchip-con">▼ {c}</span>)}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="bar-actions">
          <AmbientMusicToggle />
          {!isAdmin && (
            <div className="device-drawer-wrap" ref={deviceRef}>
              <button
                type="button"
                className={`btn btn-device ${deviceOpen ? 'is-open' : ''}`}
                aria-expanded={deviceOpen}
                aria-controls="device-settings-popover"
                onClick={() => setDeviceOpen(v => !v)}
              >
                ⚙ Thiết bị
              </button>
              {deviceOpen && (
                <div id="device-settings-popover" className="device-popover" role="region" aria-label="Cài đặt thiết bị & Thông báo">
                  <div className="device-popover-head">
                    <strong>Thiết bị &amp; Thông báo</strong>
                    <button type="button" className="toast-close" onClick={() => setDeviceOpen(false)} aria-label="Đóng">
                      ×
                    </button>
                  </div>
                  <PwaPushPanel />
                </div>
              )}
            </div>
          )}
          {authEnabled && !isAdmin && <button type="button" className="btn btn-lock-station" onClick={onLockStation}>Khóa Trạm</button>}
          {isAdmin ? (
            <button type="button" className="btn btn-primary" onClick={onNavigateHome}>
              ← Về Bàn chỉ huy
            </button>
          ) : (
            <button type="button" className="btn btn-admin" onClick={onNavigateAdmin}>
              Quản trị &amp; Mô phỏng
            </button>
          )}
        </div>
      </div>

      <div className="resource-bar-head">
        <div className="resource-bar-title-group">
          <span className="resource-bar-label">Tài nguyên &amp; Áp lực Trạm 09</span>
          <span className="resource-pop-pill" title="Xây/nâng Doanh Trại Thực Địa (Cấp 1–10, tối đa 24 Scavenger)">
            Scavenger <strong>{livingScavs}/{scavCapText}</strong>
          </span>
          <span className="resource-pop-pill" title="Xây/nâng Khu Trú Ẩn Dân Cư (Cấp 1–10, tối đa 72 Cư dân · tỷ lệ 1:3)">
            Cư dân <strong>{livingResidents}/{resCapText}</strong>
          </span>
        </div>
        <div className="resource-bar-tools" ref={legendRef}>
          {anyStasis && <span className="legend-warning">⚠ Cạn kiệt (0) — Đói khát &amp; tăng Bất mãn, cần tiếp tế ngay!</span>}
          <button
            type="button"
            className={`legend-help-btn ${legendOpen ? 'is-open' : ''}`}
            aria-label="Chú giải ngưỡng sinh tồn thực"
            aria-expanded={legendOpen}
            title="Cạn kiệt = 0 · Nguy cấp ≤ 10"
            onClick={() => setLegendOpen(v => !v)}
          >
            ?
          </button>
          {legendOpen && (
            <div className="legend-popover" role="tooltip">
              <strong>Luật Thiếu Thốn Thực (M15A)</strong>
              <p><strong>0 (Cạn kiệt):</strong> Rút HP/Thể lực/Tinh thần ở Trạm, tăng mạnh Bất mãn; Điện = 0 tạm dừng công trình &amp; xưởng.</p>
              <p><strong>Anti-Softlock:</strong> Khu vực Cấp 1 &amp; nút Tiếp tế luôn mở để cứu Trạm.</p>
            </div>
          )}
        </div>
      </div>

      <div className="resource-grid unified-resource-grid" aria-label="Tài nguyên Trạm 09">
        {RESOURCE_DEFS.map(def => {
          const value = Number(res[def.key] ?? 0);
          const max = Number(res[def.maxKey] ?? def.defaultMax);
          const isStasis = def.hasStasis && (Boolean(res[def.stasisKey]) || value <= 0);
          const isWarning = def.hasStasis && !isStasis && value <= 10;
          const pct = Math.max(0, Math.min(100, Math.round((value / Math.max(1, max)) * 100)));
          const stasisPos = Math.round((10 / Math.max(1, max)) * 100);

          const statusText = isStasis ? 'Cạn kiệt' : isWarning ? 'Nguy cấp' : 'Ổn định';
          const statusClass = isStasis ? 'is-danger' : isWarning ? 'is-warn' : 'is-ok';

          let dailyBadge: { text: string; cls: string; sub: string } | null = null;
          if (eco) {
            if (def.key === 'water') {
              dailyBadge = {
                text: `${fmtNet(eco.water.net)}/ngày`,
                cls: eco.water.net < 0 ? 'is-deficit' : 'is-surplus',
                sub: `Trạm +${bd?.waterBuildingOut ?? 0} · Dân +${bd?.waterResidentOut ?? 0} · Tiêu -${eco.water.drain}`,
              };
            } else if (def.key === 'food') {
              dailyBadge = {
                text: `${fmtNet(eco.food.net)}/ngày`,
                cls: eco.food.net < 0 ? 'is-deficit' : 'is-surplus',
                sub: `Trạm +${bd?.foodBuildingOut ?? 0} · Dân +${bd?.foodResidentOut ?? 0} · Tiêu -${eco.food.drain}`,
              };
            } else if (def.key === 'power') {
              dailyBadge = {
                text: `${fmtNet(eco.power.net)}/ngày`,
                cls: eco.power.net < 0 ? 'is-deficit' : 'is-surplus',
                sub: `Pin +${bd?.powerBuildingOut ?? 0} · Dân +${bd?.powerResidentOut ?? 0} · Tải -${eco.power.drain}`,
              };
            } else {
              dailyBadge = {
                text: eco.defense.prod > 0 ? `+${eco.defense.prod}/ngày` : 'Thủ công',
                cls: eco.defense.prod > 0 ? 'is-surplus' : '',
                sub: eco.defense.prod > 0 ? 'Tự hồi từ Cư dân / Pháo đài' : 'Gia cố bằng Phế liệu & Điện',
              };
            }
          }

          return (
            <div key={def.key} className={`res-card ${def.colorClass} ${statusClass}`}>
              <div className="res-head">
                <span className="res-label-wrap">
                  <ResourceIcon kind={def.key} />
                  <span className="res-label">{def.label}</span>
                </span>
                <span className={`res-state ${statusClass}`}>{statusText}</span>
              </div>
              <div className="res-value-row">
                <div className="res-value" aria-label={`${def.label}: ${value} trên ${max}`}>
                  <span className="res-num">{value}</span>
                  <span className="res-slash">/</span>
                  <span className="res-max">{max}</span>
                </div>
                {dailyBadge && (
                  <span className={`res-daily-net ${dailyBadge.cls}`}>{dailyBadge.text}</span>
                )}
              </div>
              <div className="res-track" aria-hidden="true">
                <span className={`res-fill ${statusClass}`} style={{ width: `${pct}%` }} />
                {def.hasStasis && (
                  <span className="res-mark res-mark-stasis" style={{ left: `${stasisPos}%` }} title="Ngưỡng nguy cấp: 10" />
                )}
              </div>
              {dailyBadge && <div className="res-eco-sub">{dailyBadge.sub}</div>}
            </div>
          );
        })}
      </div>

      {Array.isArray(data.threats) && data.threats.length > 0 && (() => {
        const threatOrder = [
          { id: 'mutant_beast', fallbackName: 'Thú Biến Dị' },
          { id: 'mutant_flora', fallbackName: 'Thực Vật Đột Biến' },
          { id: 'roaming_raiders', fallbackName: 'Phiến Quân' },
        ];
        const threatList = threatOrder.map((t) => {
          const found = (data.threats ?? []).find((x: any) => x.threat_system === t.id);
          const pressure = Number(found?.pressure ?? 0);
          const maxPressure = Math.max(1, Number(found?.max_pressure ?? 150));
          const pct = Math.min(100, Math.max(0, Math.round((pressure / maxPressure) * 100)));
          const levelCls = pressure >= 125 ? 'is-danger' : pressure >= 90 ? 'is-warn' : 'is-calm';
          return {
            id: t.id,
            name: found?.name || t.fallbackName,
            pressure,
            maxPressure,
            pct,
            levelCls,
            isCritical: pressure >= 125,
          };
        });
        const threatTooltip =
          'Áp lực vây hãm Trạm 09 (0 → 150): Chạm 150 sẽ nổ Khủng hoảng đánh vào Trạm · Tăng khi Giao tranh/Rút lui & qua ngày · Giảm khi Dùng đối sách, Thương lượng hoặc gác Cửa Hầm.';
        return (
          <div className="threat-pressure-strip" aria-label="Áp lực vây hãm Trạm 09 (0 đến 150)">
            <span className="threat-strip-label" title={threatTooltip}>
              <svg className="threat-icon" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M8 2.2 14 13H2L8 2.2Z" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
                <path d="M8 6.2v3.2M8 11.2v.4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
              </svg>
              <span>Áp lực vây Trạm</span>
            </span>
            <div className="threat-pressure-grid">
              {threatList.map((t) => (
                <div
                  key={t.id}
                  className={`threat-pressure-item tone-${t.id} ${t.levelCls}`}
                  title={`${t.name}: ${t.pressure}/${t.maxPressure} — ${threatTooltip}`}
                >
                  <ThreatIcon kind={t.id} />
                  <span className="threat-pressure-name">{t.name}</span>
                  <div className="threat-pressure-track" aria-hidden="true">
                    <span className={`threat-pressure-fill ${t.levelCls}`} style={{ width: `${t.pct}%` }} />
                  </div>
                  <span className="threat-pressure-val">
                    <strong>{t.pressure}</strong>/{t.maxPressure}
                    {t.isCritical && <span className="threat-imminent-tag">Sắp tập kích!</span>}
                  </span>
                </div>
              ))}
            </div>
          </div>
        );
      })()}

      {!isAdmin && onAction && (
        <div className={`station-control-panel unified-ops-bar ${anyStasis ? 'is-urgent' : ''} ${opsOpen ? 'is-expanded' : 'is-collapsed'}`} role="region" aria-label="Điều phối nhanh 4 tài nguyên Trạm 09">
          <button
            type="button"
            className="ops-collapse-trigger"
            aria-expanded={opsOpen}
            onClick={() => setOpsOpen(v => !v)}
          >
            <span className="ops-triangle" aria-hidden="true">{opsOpen ? '▾' : '▸'}</span>
            <span className="ops-trigger-title">
              Thao tác nhanh Trạm 09
              <small className="ops-trigger-hint">
                {anyStasis
                  ? ' · Cần tiếp tế khẩn!'
                  : activeResupplyPlan.items.length > 0
                    ? ` · ${activeResupplyPlan.actionLabel} · Gia cố · Gọi dân`
                    : ' · Tiếp tế · Gia cố · Gọi dân'}
              </small>
            </span>
          </button>

          {opsOpen && (
          <>
          <div className="station-quick-actions">
            {activeResupplyPlan.items.length > 0 && (
              <button
                type="button"
                className={`btn btn-primary btn-sm station-quick-primary ${busyKey === 'quick-resupply' ? 'is-pending' : ''}`.trim()}
                disabled={busyKey === 'quick-resupply'}
                aria-busy={busyKey === 'quick-resupply'}
                onClick={() => {
                  if (urgentPlan.items.length > 0 && onQuickResupply) {
                    onQuickResupply();
                  } else {
                    void onAction(
                      'quick-resupply',
                      '/api/actions/station/resupply',
                      { items: activeResupplyPlan.items.map(i => ({ itemId: i.itemId, quantity: i.quantity })) },
                      `Đã tiếp tế nhanh cho Trạm 09: ${activeResupplyPlan.summaryText}.`
                    );
                  }
                }}
              >
                {busyKey === 'quick-resupply' ? 'Đang nạp...' : activeResupplyPlan.actionLabel}
              </button>
            )}

            <button
              type="button"
              className={`btn btn-sm ${busyKey === 'fortify' ? 'is-pending' : ''}`.trim()}
              disabled={Boolean(fortifyReason) || busyKey === 'fortify'}
              aria-busy={busyKey === 'fortify'}
              title={fortifyReason || `Phế liệu ${fortifyScrap}/${fortifyConfig.cost.items.scrap_metal} · Điện ${res.power}/${fortifyConfig.cost.power}`}
              onClick={() =>
                void onAction('fortify', '/api/actions/station/building', { action: 'fortify' }, 'Đã gia cố phòng thủ Trạm 09.')
              }
            >
              {busyKey === 'fortify' ? 'Đang gia cố...' : `Gia cố phòng thủ (+${fortifyConfig.cost.defense_gain})`}
            </button>

            <button
              type="button"
              className={`btn btn-sm ${busyKey === 'broadcast-call' ? 'is-pending' : ''}`.trim()}
              disabled={Boolean(broadcastReason) || busyKey === 'broadcast-call'}
              aria-busy={busyKey === 'broadcast-call'}
              title={broadcastReason || `Phát sóng Radio (-${broadcastCost} Điện) gọi người sống sót tới cửa hầm`}
              onClick={() =>
                void onAction(
                  'broadcast-call',
                  '/api/actions/station/broadcast-call',
                  {},
                  'Đã phát sóng Radio — một người sống sót đã tới cửa hầm (xem Khay Việc Cần Ký).'
                )
              }
            >
              {busyKey === 'broadcast-call' ? 'Đang phát sóng...' : `Phát sóng gọi dân (-${broadcastCost} Điện)`}
            </button>

            <div className="station-drawer-toggles">
              <button
                type="button"
                className={`btn btn-sm ${pressureOpen ? 'is-open' : ''}`}
                aria-expanded={pressureOpen}
                onClick={() => setPressureOpen(v => !v)}
              >
                {pressureOpen ? 'Ẩn áp lực ▴' : 'Chi tiết áp lực ▾'}
              </button>

              <button
                type="button"
                className={`btn btn-sm station-drawer-toggle ${manualResupplyOpen ? 'is-open' : ''}`}
                aria-expanded={manualResupplyOpen}
                onClick={() => setManualResupplyOpen(v => !v)}
              >
                {manualResupplyOpen ? 'Thu gọn nạp lẻ ▴' : 'Nạp lẻ từng món ▾'}
              </button>
            </div>
          </div>

          {pressureOpen && bd && (
            <div className="pressure-breakdown-grid" role="region" aria-label="Chi tiết áp lực tài nguyên">
              <div className="pressure-col">
                <strong>Tiêu thụ theo đầu người / ngày</strong>
                <span>{bd.livingScavengers} Scavenger + {bd.livingResidents} Cư dân → -{bd.peopleWaterDrain} Nước &amp; -{bd.peopleFoodDrain} Lương (cộng nền -4)</span>
                <small>Mỗi Scavenger tốn 1.5 Nước/Lương · mỗi Cư dân tốn 0.8 Nước/Lương/ngày (tỷ lệ chuẩn 1:3).</small>
              </div>
              <div className="pressure-col">
                <strong>Đóng góp từ Cư dân Trạm</strong>
                <span>Nước +{bd.waterResidentOut} · Lương +{bd.foodResidentOut} · Điện +{bd.powerResidentOut} · Thủ +{eco?.defense?.prod ?? 0}/ngày</span>
                <small>Phân công cư dân vào Vườn &amp; Lọc, Kho Hậu cần, Kỹ thuật ở Tab Đội ngũ.</small>
              </div>
              <div className="pressure-col">
                <strong>Tải điện Công trình &amp; Mở rộng (Cấp 1–10)</strong>
                <span>Tải công trình -{bd.buildingPowerLoad} (+nền -4 = -{eco?.power?.drain ?? 8} Điện/ngày)</span>
                <small>Nâng Trung Tâm Chỉ Huy mở trần Cấp 1–10: Doanh Trại (3 → 24 Scav) · Khu Trú Ẩn (6 → 72 Cư dân).</small>
              </div>
            </div>
          )}

          {manualResupplyOpen && (
            <div className="resupply-drawer">
              <div className="resupply-drawer-meta">
                <span>
                  <strong>Gia cố phòng thủ:</strong>{' '}
                  {fortifyReason ? (
                    <span className="action-lock-reason">{fortifyReason}</span>
                  ) : (
                    <>Phế liệu {fortifyScrap}/{fortifyConfig.cost.items.scrap_metal} · Điện {res.power}/{fortifyConfig.cost.power}</>
                  )}
                </span>
                {broadcastReason && <span className="action-lock-reason">Phát sóng: {broadcastReason}</span>}
              </div>
              <div className="resupply-grid">
                {resupplyEntries.map(entry => {
                  const gain = Number(itemCat[entry.itemId]?.effects?.[entry.effectKey] ?? 0);
                  const have = inventoryMap.get(entry.itemId) ?? 0;
                  const currentVal = Number(res[entry.resourceKey] ?? 0);
                  const maxVal = Number(res[entry.maxKey] ?? 100);
                  const inStasis = Boolean(res[entry.stasisKey]);
                  const isFull = currentVal >= maxVal;
                  const missingToMax = Math.max(0, maxVal - currentVal);
                  const quickQty =
                    have >= 2 && !isFull
                      ? Math.min(
                          have,
                          Math.max(
                            2,
                            currentVal < 20
                              ? Math.ceil((20 - currentVal) / gain)
                              : Math.min(3, Math.ceil(missingToMax / gain))
                          ),
                          Math.max(1, Math.ceil(missingToMax / gain))
                        )
                      : 0;
                  const singleKey = `resupply-${entry.itemId}-1`;
                  const bulkKey = `resupply-${entry.itemId}-${quickQty}`;
                  return (
                    <article className={`resupply-card ${inStasis ? 'is-stasis' : ''}`} key={entry.itemId}>
                      <div className="resupply-card-top">
                        <span className="resupply-item-title">
                          <CraftOutputIcon itemId={entry.itemId} label={itemName(entry.itemId)} size="xs" />
                          <strong>{itemName(entry.itemId)}</strong>
                        </span>
                        <span className="resupply-stock">Trong kho: <strong>{have}</strong></span>
                      </div>
                      <div className="resupply-meter">
                        <span>{entry.resLabel}: <strong>{currentVal}/{maxVal}</strong></span>
                        {inStasis && <span className="resupply-tag-danger">CẠN KIỆT</span>}
                      </div>
                      <div className="resupply-actions">
                        <button
                          type="button"
                          className={`btn btn-sm ${inStasis && have > 0 ? 'btn-primary' : ''}`}
                          disabled={have < 1 || isFull || busyKey === singleKey || busyKey === bulkKey || busyKey === 'quick-resupply'}
                          onClick={() =>
                            void onAction(
                              singleKey,
                              '/api/actions/station/resupply',
                              { itemId: entry.itemId, quantity: 1 },
                              `Đã nạp ${itemName(entry.itemId)} (+${Math.min(missingToMax, gain)} ${entry.resLabel}) cho Trạm 09.`
                            )
                          }
                        >
                          {isFull ? `${entry.resLabel} đã đầy` : `Nạp +${gain} ${entry.resLabel}`}
                        </button>
                        {quickQty >= 2 && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={busyKey === singleKey || busyKey === bulkKey || busyKey === 'quick-resupply'}
                            onClick={() =>
                              void onAction(
                                bulkKey,
                                '/api/actions/station/resupply',
                                { itemId: entry.itemId, quantity: quickQty },
                                `Đã nạp nhanh ${itemName(entry.itemId)} ×${quickQty} (+${Math.min(missingToMax, gain * quickQty)} ${entry.resLabel}).`
                              )
                            }
                          >
                            Nạp ×{quickQty} (+{Math.min(missingToMax, gain * quickQty)})
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          )}
          </>
          )}
        </div>
      )}
    </header>
  );
});
