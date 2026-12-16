import React, { useEffect, useState } from 'react';
import { computeSimNow, formatCountdown, formatRealRemaining, subscribeSimTick } from '../hooks/useLiveSimNow';
import { formatDayClock } from '../lib/i18n';

export interface SimClockProps {
  simNowMs: number;
  timeScale: number;
  syncedAtMs: number;
}

function useClockNow(simNowMs: number, timeScale: number, syncedAtMs: number): number {
  const scale = Number.isFinite(timeScale) && timeScale > 0 ? timeScale : 1;
  const [now, setNow] = useState(() => computeSimNow(simNowMs, scale, syncedAtMs));
  useEffect(() => {
    const sample = () => computeSimNow(simNowMs, scale, syncedAtMs);
    setNow(sample());
    return subscribeSimTick(scale > 1, () => setNow(sample()));
  }, [simNowMs, scale, syncedAtMs]);
  return now;
}

interface LiveCountdownProps extends SimClockProps {
  targetMs: number;
  prefix?: string;
  padHours?: boolean;
  /**
   * 'none': countdown only
   * 'dot': ` · ~12s thực ở 20x`
   * 'parens': ` (thực tế ~12s ở 20x)`
   * 'priority': ` · ~12s thực tế ở 20x`
   * 'small-parens': renders `<small className="news-timer-real"> (~12s thực tế ở 20x)</small>`
   */
  realMode?: 'none' | 'dot' | 'parens' | 'priority' | 'small-parens';
}

export const LiveCountdown = React.memo(function LiveCountdown({
  targetMs,
  simNowMs,
  timeScale,
  syncedAtMs,
  prefix = '',
  padHours = false,
  realMode = 'none',
}: LiveCountdownProps) {
  const now = useClockNow(simNowMs, timeScale, syncedAtMs);
  let clockText: string;
  if (padHours) {
    const secs = Math.max(0, Math.ceil((targetMs - now) / 1000));
    clockText = `${String(Math.floor(secs / 3600)).padStart(2, '0')}:${String(Math.floor((secs % 3600) / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;
  } else {
    clockText = formatCountdown(targetMs, now);
  }
  const realText = realMode !== 'none' ? formatRealRemaining(targetMs - now, timeScale) : '';
  if (realMode === 'small-parens') {
    return (
      <>
        {prefix}
        {clockText}
        {realText ? <small className="news-timer-real"> ({realText.replace(' thực', '')} thực tế ở {timeScale}x)</small> : null}
      </>
    );
  }
  let suffix = '';
  if (realText) {
    if (realMode === 'dot') suffix = ` · ${realText} ở ${timeScale}x`;
    else if (realMode === 'parens') suffix = ` (thực tế ${realText.replace(' thực', '')} ở ${timeScale}x)`;
    else if (realMode === 'priority') suffix = ` · ${realText.replace(' thực', '')} thực tế ở ${timeScale}x`;
  }
  return <>{prefix}{clockText}{suffix}</>;
});

interface LiveProgressProps extends SimClockProps {
  startedMs: number;
  targetMs: number;
  totalMs?: number;
}

export const LiveProgress = React.memo(function LiveProgress({
  startedMs,
  targetMs,
  totalMs,
  simNowMs,
  timeScale,
  syncedAtMs,
}: LiveProgressProps) {
  const now = useClockNow(simNowMs, timeScale, syncedAtMs);
  const span = Math.max(1000, totalMs ?? (targetMs - startedMs));
  const pct = Math.min(100, Math.max(0, ((now - startedMs) / span) * 100));
  return <progress max="100" value={pct} />;
});

interface LiveMinutesProps extends SimClockProps {
  targetMs: number;
}

export const LiveMinutes = React.memo(function LiveMinutes({
  targetMs,
  simNowMs,
  timeScale,
  syncedAtMs,
}: LiveMinutesProps) {
  const now = useClockNow(simNowMs, timeScale, syncedAtMs);
  return <>{Math.max(1, Math.ceil((targetMs - now) / 60000))}</>;
});

export const LiveClock = React.memo(function LiveClock({
  simNowMs,
  timeScale,
  syncedAtMs,
}: SimClockProps) {
  const now = useClockNow(simNowMs, timeScale, syncedAtMs);
  return <>{formatDayClock(now)}</>;
});
