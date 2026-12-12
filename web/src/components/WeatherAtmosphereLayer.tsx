import React from 'react';

export type DayPeriod = 'DAWN' | 'DAY' | 'DUSK' | 'NIGHT';
export type WeatherEffectKind =
  | 'rain'
  | 'storm'
  | 'fog'
  | 'breeze'
  | 'heat'
  | 'dust'
  | 'static'
  | 'anomaly'
  | 'alert'
  | 'lantern'
  | 'sunbeam';

export const DAY_PERIOD_LABELS: Record<DayPeriod, string> = {
  DAWN: 'Bình minh',
  DAY: 'Ban ngày',
  DUSK: 'Hoàng hôn',
  NIGHT: 'Ban đêm',
};

export function resolveDayPeriod(simNowMs?: number, serverPeriod?: string): DayPeriod {
  if (serverPeriod === 'DAWN' || serverPeriod === 'DAY' || serverPeriod === 'DUSK' || serverPeriod === 'NIGHT') {
    return serverPeriod;
  }
  const d = new Date(Number(simNowMs || Date.now()));
  const h = d.getHours() + d.getMinutes() / 60;
  if (h >= 5 && h < 7.5) return 'DAWN';
  if (h >= 7.5 && h < 17.5) return 'DAY';
  if (h >= 17.5 && h < 19.5) return 'DUSK';
  return 'NIGHT';
}

export function resolveWeatherEffect(weatherCode?: string): WeatherEffectKind {
  switch (String(weatherCode || 'CLEAR_SIGNAL').toUpperCase()) {
    case 'ACID_RAIN':
      return 'rain';
    case 'STATIC_STORM':
      return 'storm';
    case 'TOXIC_FOG':
      return 'fog';
    case 'COOL_BREEZE':
      return 'breeze';
    case 'SOLAR_FLARE':
      return 'heat';
    case 'SUPPLY_SCARCITY':
      return 'dust';
    case 'POWER_SURGE':
      return 'static';
    case 'ANOMALY_SPIKE':
      return 'anomaly';
    case 'RAIDER_ALERT':
      return 'alert';
    case 'BLACK_MARKET':
      return 'lantern';
    case 'SCAVENGER_BOOM':
    case 'CLEAR_SIGNAL':
    default:
      return 'sunbeam';
  }
}

interface WeatherAtmosphereLayerProps {
  weatherCode?: string;
  simNowMs?: number;
  dayPeriod?: string;
}

const RAIN_STREAKS = Array.from({ length: 18 }, (_, i) => ({
  left: `${(i * 5.7 + 2) % 98}%`,
  delay: `${((i * 0.37) % 2.1).toFixed(2)}s`,
  duration: `${(1.15 + (i % 4) * 0.18).toFixed(2)}s`,
  height: `${18 + (i % 3) * 8}px`,
}));

const MOTES = Array.from({ length: 14 }, (_, i) => ({
  left: `${(i * 7.3 + 3) % 96}%`,
  top: `${(i * 11 + 8) % 68}%`,
  delay: `${((i * 0.65) % 4.5).toFixed(2)}s`,
  duration: `${(4.6 + (i % 4) * 1.4).toFixed(2)}s`,
  size: `${3 + (i % 3)}px`,
}));

export function WeatherAtmosphereLayer({ weatherCode, simNowMs, dayPeriod }: WeatherAtmosphereLayerProps) {
  const period = resolveDayPeriod(simNowMs, dayPeriod);
  const effect = resolveWeatherEffect(weatherCode);
  const hasRain = effect === 'rain' || effect === 'storm';
  const hasStatic = effect === 'storm' || effect === 'static';
  const hasFog = effect === 'fog' || effect === 'breeze' || effect === 'anomaly';
  const hasMotes = !hasRain;

  return (
    <div
      className={`weather-atmosphere-layer period-${period.toLowerCase()} fx-${effect}`}
      data-day-period={period}
      data-weather-effect={effect}
      data-weather-code={weatherCode || 'CLEAR_SIGNAL'}
      aria-hidden="true"
    >
      <div className="atmo-wash" />
      {period === 'NIGHT' && <div className="atmo-desk-lamp" />}
      {hasFog && <div className="atmo-mist-veil" />}
      {hasStatic && <div className="atmo-static-band" />}
      {hasRain && (
        <div className="atmo-rain-field">
          {RAIN_STREAKS.map((drop, i) => (
            <span
              key={i}
              className="atmo-rain-drop"
              style={{
                left: drop.left,
                height: drop.height,
                animationDelay: drop.delay,
                animationDuration: drop.duration,
              }}
            />
          ))}
        </div>
      )}
      {hasMotes && (
        <div className="atmo-mote-field">
          {MOTES.map((m, i) => (
            <span
              key={i}
              className="atmo-mote"
              style={{
                left: m.left,
                top: m.top,
                width: m.size,
                height: m.size,
                animationDelay: m.delay,
                animationDuration: m.duration,
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
