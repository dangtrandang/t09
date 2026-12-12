import React from 'react';
import { AmbientMusicToggle } from './AmbientMusicToggle';
import { formatDayClock } from '../lib/i18n';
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
  const weatherName = weatherCatalog?.name || weather?.web_bulletin || 'Thời tiết ổn định';
  const anyStasis = Boolean(res.water_stasis || res.power_stasis || res.food_stasis);
  const suggested = computeSuggestedResupply(data, true);

  return (
    <header className="command-bar">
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
            {Number(data.world.time_scale || 1) > 1 && <span className="stamp stamp-danger">TỐC ĐỘ MÔ PHỎNG: {data.world.time_scale}x</span>}
            <span className="meta-sep" aria-hidden="true">·</span>
            <span>{weatherName}</span>
          </div>
        </div>

        <div className="bar-actions">
          <AmbientMusicToggle />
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

      <p className="resource-legend">
        Chú giải ngưỡng bảo toàn: <strong>Tê liệt: 10</strong> · <strong>Hồi phục: 20</strong>
        {anyStasis && (
          <span className="legend-warning">
            — Một số hoạt động đang bị khóa do tài nguyên ở ngưỡng tê liệt; cần hồi phục lên từ 20 trở lên để mở lại.
          </span>
        )}
      </p>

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
