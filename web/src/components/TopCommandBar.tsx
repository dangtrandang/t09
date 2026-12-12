import React, { useEffect, useRef, useState } from 'react';
import { AmbientMusicToggle } from './AmbientMusicToggle';
import { PwaPushPanel } from './PwaPushPanel';
import { DAY_PERIOD_LABELS, WeatherAtmosphereLayer, resolveDayPeriod } from './WeatherAtmosphereLayer';
import { WEATHER_SOURCE_LABELS, formatDayClock, formatWeatherEffects } from '../lib/i18n';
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

export function TopCommandBar({ data, isAdmin, onNavigateAdmin, onNavigateHome, authEnabled=false, onLockStation, busyKey, onQuickResupply }: TopCommandBarProps) {
  const res = data.station.resources;
  const weather = data.station.weather;
  const weatherCatalog = data.catalogs?.weather?.[weather?.weather_code];
  const weatherName = weatherCatalog?.name || 'Thời tiết ổn định';
  const weatherBulletin = weather?.web_bulletin || weatherCatalog?.web_bulletin || '';
  const weatherModifiers = weather?.modifiers ?? weatherCatalog?.modifiers ?? {};
  const weatherEffects = formatWeatherEffects(weatherModifiers);
  const weatherSourceLabel = WEATHER_SOURCE_LABELS[weather?.source || 'DETERMINISTIC_FALLBACK'] || 'Cảm biến nội bộ';
  const anyStasis = Boolean(res.water_stasis || res.power_stasis || res.food_stasis);
  const dayPeriod = resolveDayPeriod(data.world?.simulatedClockUtcMs, data.world?.day_period);
  const dayPeriodLabel = DAY_PERIOD_LABELS[dayPeriod];
  const suggested = computeSuggestedResupply(data, true);
  const [deviceOpen, setDeviceOpen] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);
  const [weatherOpen, setWeatherOpen] = useState(false);
  const deviceRef = useRef<HTMLDivElement | null>(null);
  const legendRef = useRef<HTMLDivElement | null>(null);
  const weatherRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!deviceOpen && !legendOpen && !weatherOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (deviceOpen && deviceRef.current && !deviceRef.current.contains(ev.target as Node)) {
        setDeviceOpen(false);
      }
      if (legendOpen && legendRef.current && !legendRef.current.contains(ev.target as Node)) {
        setLegendOpen(false);
      }
      if (weatherOpen && weatherRef.current && !weatherRef.current.contains(ev.target as Node)) {
        setWeatherOpen(false);
      }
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
            <span className={`status-pill ${anyStasis ? 'is-danger' : 'is-ok'}`}>
              {anyStasis ? 'Cảnh báo Tê liệt' : 'Đang hoạt động'}
            </span>
          </div>
          <h1>TRẠM 09 — BÀN CHỈ HUY</h1>
          <div className="meta-row">
            <span>{formatDayClock(data.world.simulatedClockUtcMs)}</span>
            <span className={`day-period-badge is-${dayPeriod.toLowerCase()}`}>{dayPeriodLabel}</span>
            {Number(data.world.time_scale || 1) > 1 && <span className="stamp stamp-danger">TỐC ĐỘ MÔ PHỎNG: {data.world.time_scale}x</span>}
            <span className="meta-sep" aria-hidden="true">·</span>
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
        <span className="resource-bar-label">Tài nguyên Trạm 09</span>
        <div className="resource-bar-tools" ref={legendRef}>
          {anyStasis && <span className="legend-warning">⚠ Đang Tê liệt — nạp lên ≥ 20 để mở khóa</span>}
          <button
            type="button"
            className={`legend-help-btn ${legendOpen ? 'is-open' : ''}`}
            aria-label="Chú giải ngưỡng bảo toàn 10/20"
            aria-expanded={legendOpen}
            title="Tê liệt ≤ 10 · Hồi phục ≥ 20"
            onClick={() => setLegendOpen(v => !v)}
          >
            ?
          </button>
          {legendOpen && (
            <div className="legend-popover" role="tooltip">
              <strong>Ngưỡng bảo toàn Realchill</strong>
              <p><strong>≤ 10 (Tê liệt):</strong> Khóa tạm tác vụ phụ thuộc tài nguyên đó, không giảm thêm.</p>
              <p><strong>≥ 20 (Hồi phục):</strong> Tự động gỡ Tê liệt và bật lại công trình.</p>
            </div>
          )}
        </div>
      </div>

      <div className="resource-grid" aria-label="Tài nguyên Trạm 09">
        {RESOURCE_DEFS.map(def => {
          const value = Number(res[def.key] ?? 0);
          const max = Number(res[def.maxKey] ?? def.defaultMax);
          const isStasis = def.hasStasis && Boolean(res[def.stasisKey]);
          const isWarning = def.hasStasis && !isStasis && value <= 19;
          const pct = Math.max(0, Math.min(100, Math.round((value / Math.max(1, max)) * 100)));
          const stasisPos = Math.round((10 / Math.max(1, max)) * 100);
          const wakePos = Math.round((20 / Math.max(1, max)) * 100);

          const statusText = isStasis ? 'Tê liệt' : isWarning ? 'Cảnh báo' : 'Ổn định';
          const statusClass = isStasis ? 'is-danger' : isWarning ? 'is-warn' : 'is-ok';

          return (
            <div key={def.key} className={`res-card ${def.colorClass} ${statusClass}`}>
              <div className="res-head">
                <span className="res-label-wrap">
                  <ResourceIcon kind={def.key} />
                  <span className="res-label">{def.label}</span>
                </span>
                <span className={`res-state ${statusClass}`}>{statusText}</span>
              </div>
              <div className="res-value" aria-label={`${def.label}: ${value} trên ${max}`}>
                <span className="res-num">{value}</span>
                <span className="res-slash">/</span>
                <span className="res-max">{max}</span>
              </div>
              <div className="res-track" aria-hidden="true">
                <span className={`res-fill ${statusClass}`} style={{ width: `${pct}%` }} />
                {def.hasStasis && (
                  <>
                    <span className="res-mark res-mark-stasis" style={{ left: `${stasisPos}%` }} title="Ngưỡng tê liệt: 10" />
                    <span className="res-mark res-mark-wake" style={{ left: `${wakePos}%` }} title="Ngưỡng hồi phục: 20" />
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {!isAdmin && suggested.items.length > 0 && onQuickResupply && (
        <div className="quick-resupply-bar" role="region" aria-label="Đề xuất tiếp tế nhanh">
          <div className="quick-resupply-copy">
            <span className={`stamp ${anyStasis ? 'stamp-danger' : 'stamp-warn'}`}>
              {anyStasis ? 'CỨU TÊ LIỆT' : 'TIẾP TẾ NHANH'}
            </span>
            <span>
              Kho có sẵn: <strong>{suggested.summaryText}</strong>
            </span>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busyKey === 'quick-resupply'}
            onClick={onQuickResupply}
          >
            {busyKey === 'quick-resupply' ? 'Đang nạp...' : suggested.actionLabel}
          </button>
        </div>
      )}
    </header>
  );
}
