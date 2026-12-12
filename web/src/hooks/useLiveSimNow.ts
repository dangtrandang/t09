import { useEffect, useRef, useState } from 'react';

export function useLiveSimNow(serverSimNowMs: number, timeScale: number, syncedAtMs: number, deadlines: Array<number | null | undefined> = []) {
  const scale = Number.isFinite(timeScale) && timeScale > 0 ? timeScale : 1;
  const [liveNow, setLiveNow] = useState(() => serverSimNowMs + Math.max(0, Date.now() - syncedAtMs) * scale);
  const expired = useRef(new Set<number>());
  useEffect(() => {
    const sample = () => serverSimNowMs + Math.max(0, Date.now() - syncedAtMs) * scale;
    setLiveNow(sample());
    const timer = window.setInterval(() => setLiveNow(sample()), 250);
    return () => window.clearInterval(timer);
  }, [serverSimNowMs, syncedAtMs, scale]);
  useEffect(() => {
    for (const deadline of deadlines) {
      if (deadline == null || !Number.isFinite(deadline)) continue;
      if (deadline > liveNow) expired.current.delete(deadline);
      else if (!expired.current.has(deadline)) {
        expired.current.add(deadline);
        window.dispatchEvent(new Event('t09:sync-state'));
      }
    }
  }, [liveNow, deadlines]);
  return liveNow;
}

export function formatCountdown(targetUtcMs: number, nowUtcMs: number): string {
  const seconds = Math.max(0, Math.ceil((targetUtcMs - nowUtcMs) / 1000));
  const hh = Math.floor(seconds / 3600);
  const mm = Math.floor((seconds % 3600) / 60);
  const ss = seconds % 60;
  return hh > 0
    ? `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
    : `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}
