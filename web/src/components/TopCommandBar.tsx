import React from 'react';
import { formatDayClock } from '../lib/i18n';

interface TopCommandBarProps {
  data: any;
  isAdmin: boolean;
  onNavigateAdmin: () => void;
  onNavigateHome: () => void;
}

const RESOURCE_DEFS = [
  { key: 'water', label: 'Nước', stasisKey: 'water_stasis', maxKey: 'water_max', defaultMax: 100, hasStasis: true },
  { key: 'power', label: 'Điện', stasisKey: 'power_stasis', maxKey: 'power_max', defaultMax: 100, hasStasis: true },
  { key: 'food', label: 'Lương thực', stasisKey: 'food_stasis', maxKey: 'food_max', defaultMax: 100, hasStasis: true },
  { key: 'defense', label: 'Phòng thủ', stasisKey: '', maxKey: 'defense_max', defaultMax: 100, hasStasis: false },
];

export function TopCommandBar({ data, isAdmin, onNavigateAdmin, onNavigateHome }: TopCommandBarProps) {
  const res = data.station.resources;
  const weather = data.station.weather;
  const weatherCatalog = data.catalogs?.weather?.[weather?.weather_code];
  const weatherName = weatherCatalog?.name || weather?.web_bulletin || 'Thời tiết ổn định';
  const anyStasis = Boolean(res.water_stasis || res.power_stasis || res.food_stasis);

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
            <span className="meta-sep" aria-hidden="true">·</span>
            <span>{weatherName}</span>
          </div>
        </div>

        <div className="bar-actions">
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
            <div key={def.key} className={`res-card ${statusClass}`}>
              <div className="res-head">
                <span className="res-label">{def.label}</span>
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
    </header>
  );
}
