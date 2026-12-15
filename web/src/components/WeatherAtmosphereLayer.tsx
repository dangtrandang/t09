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

const RAIN_STREAKS = Array.from({ length: 26 }, (_, i) => ({
  left: `${(i * 3.9 + 1.5) % 98}%`,
  delay: `${((i * 0.29) % 1.9).toFixed(2)}s`,
  duration: `${(1.05 + (i % 4) * 0.16).toFixed(2)}s`,
  height: `${18 + (i % 3) * 5}px`,
}));

const SNOW_FLAKES = Array.from({ length: 20 }, (_, i) => ({
  left: `${(i * 5.1 + 2) % 96}%`,
  top: `${(i * 9 + 4) % 62}%`,
  delay: `${((i * 0.45) % 4.2).toFixed(2)}s`,
  duration: `${(4.4 + (i % 4) * 1.1).toFixed(2)}s`,
  size: `${3 + (i % 4)}px`,
}));

const MOTES = Array.from({ length: 18 }, (_, i) => ({
  left: `${(i * 5.6 + 2.5) % 96}%`,
  top: `${(i * 11 + 6) % 66}%`,
  delay: `${((i * 0.52) % 4.4).toFixed(2)}s`,
  duration: `${(4.2 + (i % 4) * 1.2).toFixed(2)}s`,
  size: `${3 + (i % 3)}px`,
}));

const RADIO_WAVES = [
  { top: '12px', delay: '0s', duration: '3.8s' },
  { top: '26px', delay: '1.2s', duration: '4.6s' },
  { top: '42px', delay: '2.1s', duration: '3.4s' },
];

export const WeatherAtmosphereLayer = React.memo(function WeatherAtmosphereLayer({ weatherCode, simNowMs, dayPeriod }: WeatherAtmosphereLayerProps) {
  const period = resolveDayPeriod(simNowMs, dayPeriod);
  const effect = resolveWeatherEffect(weatherCode);
  const hasRain = effect === 'rain' || effect === 'storm';
  const hasStatic = effect === 'storm' || effect === 'static';
  const hasSnow = effect === 'breeze';
  const hasSunbeams = effect === 'sunbeam' || effect === 'heat' || effect === 'dust' || effect === 'lantern';
  const hasFog = effect === 'fog' || effect === 'breeze' || effect === 'anomaly';
  const hasMotes = !hasRain && !hasSnow;

  return (
    <div
      className={`weather-atmosphere-layer period-${period.toLowerCase()} fx-${effect}`}
      data-day-period={period}
      data-weather-effect={effect}
      data-weather-code={weatherCode || 'CLEAR_SIGNAL'}
      aria-hidden="true"
    >
      {/* Layer 1 (z-index: 0): Ambient atmosphere & lighting wash (mild blur allowed) */}
      <div className="atmo-ambient-layer">
        <div className="atmo-wash" />
        {period === 'NIGHT' && <div className="atmo-desk-lamp" />}
        {hasFog && <div className="atmo-mist-veil" />}
      </div>

      {/* Layer 2 (z-index: 1): Crisp weather particles & streaks (ZERO blur filter) */}
      <div className="atmo-particles-layer">
        {hasSunbeams && <div className="atmo-sunbeams" />}
        {hasStatic && (
          <div className="atmo-static-field">
            <div className="atmo-static-band" />
            {RADIO_WAVES.map((w, i) => (
              <span
                key={i}
                className="atmo-radio-wave"
                style={{ top: w.top, animationDelay: w.delay, animationDuration: w.duration }}
              />
            ))}
          </div>
        )}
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
        {hasSnow && (
          <div className="atmo-snow-field">
            {SNOW_FLAKES.map((flake, i) => (
              <span
                key={i}
                className="atmo-snowflake"
                style={{
                  left: flake.left,
                  top: flake.top,
                  width: flake.size,
                  height: flake.size,
                  animationDelay: flake.delay,
                  animationDuration: flake.duration,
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
    </div>
  );
});
