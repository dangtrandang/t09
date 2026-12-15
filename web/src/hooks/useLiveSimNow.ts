import { useEffect, useRef, useState } from 'react';

type TickListener = () => void;

const slowListeners = new Set<TickListener>();
const fastListeners = new Set<TickListener>();
let slowTimer: number | null = null;
let fastTimer: number | null = null;

function notify(listeners: Set<TickListener>) {
  if (typeof document !== 'undefined' && document.hidden) return;
  for (const fn of listeners) fn();
}

export function subscribeSimTick(fast: boolean, listener: TickListener): () => void {
  const set = fast ? fastListeners : slowListeners;
  set.add(listener);
  if (fast) {
    if (fastTimer === null && typeof window !== 'undefined') {
      fastTimer = window.setInterval(() => notify(fastListeners), 500);
    }
  } else if (slowTimer === null && typeof window !== 'undefined') {
    slowTimer = window.setInterval(() => notify(slowListeners), 1000);
  }
  return () => {
    set.delete(listener);
    if (fast && fastListeners.size === 0 && fastTimer !== null) {
      window.clearInterval(fastTimer);
      fastTimer = null;
    }
    if (!fast && slowListeners.size === 0 && slowTimer !== null) {
      window.clearInterval(slowTimer);
      slowTimer = null;
    }
  };
}

export function computeSimNow(serverSimNowMs: number, timeScale: number, syncedAtMs: number): number {
  const scale = Number.isFinite(timeScale) && timeScale > 0 ? timeScale : 1;
  return serverSimNowMs + Math.max(0, Date.now() - syncedAtMs) * scale;
}

/**
 * Watches a list of simulation deadlines without triggering React re-renders.
 * Dispatches `t09:sync-state` once per expired deadline.
 */
export function useDeadlineWatcher(
  serverSimNowMs: number,
  timeScale: number,
  syncedAtMs: number,
  deadlines: Array<number | null | undefined> = []
): void {
  const scale = Number.isFinite(timeScale) && timeScale > 0 ? timeScale : 1;
  const expired = useRef(new Set<number>());
  const deadlinesRef = useRef(deadlines);
  deadlinesRef.current = deadlines;

  useEffect(() => {
    const check = () => {
      const list = deadlinesRef.current;
      if (!list.length) return;
      const now = computeSimNow(serverSimNowMs, scale, syncedAtMs);
      for (const deadline of list) {
        if (deadline == null || !Number.isFinite(deadline) || deadline <= 0) continue;
        if (deadline > now) expired.current.delete(deadline);
        else if (!expired.current.has(deadline)) {
          expired.current.add(deadline);
          window.dispatchEvent(new Event('t09:sync-state'));
        }
      }
    };
    check();
    return subscribeSimTick(scale > 1, check);
  }, [serverSimNowMs, syncedAtMs, scale]);
}

export function useLiveSimNow(serverSimNowMs: number, timeScale: number, syncedAtMs: number, deadlines: Array<number | null | undefined> = []) {
  const scale = Number.isFinite(timeScale) && timeScale > 0 ? timeScale : 1;
  const [liveNow, setLiveNow] = useState(() => computeSimNow(serverSimNowMs, scale, syncedAtMs));
  useDeadlineWatcher(serverSimNowMs, scale, syncedAtMs, deadlines);
  useEffect(() => {
    const sample = () => computeSimNow(serverSimNowMs, scale, syncedAtMs);
    setLiveNow(sample());
    return subscribeSimTick(scale > 1, () => setLiveNow(sample()));
  }, [serverSimNowMs, syncedAtMs, scale]);
  return liveNow;
}

export function realRemainingSeconds(simRemainingMs: number, timeScale: number): number {
  return Math.max(0, Math.ceil(simRemainingMs / (1000 * Math.max(1, timeScale))));
}

export function formatRealRemaining(simRemainingMs: number, timeScale: number): string {
  if (timeScale <= 1) return '';
  const seconds = realRemainingSeconds(simRemainingMs, timeScale);
  if (seconds < 60) return `~${seconds}s thực`;
  return `~${String(Math.floor(seconds / 60)).padStart(2, '0')}p ${String(seconds % 60).padStart(2, '0')}s thực`;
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
