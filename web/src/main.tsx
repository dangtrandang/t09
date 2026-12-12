import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { apiRequest } from './lib/api';
import { TopCommandBar } from './components/TopCommandBar';
import { PriorityDesk } from './components/PriorityDesk';
import { ActivityDossier, type DossierTab } from './components/ActivityDossier';
import { AdminConsole } from './components/AdminConsole';
import './style.css';

type MobileView = 'desk' | DossierTab;

function App() {
  const [data, setData] = useState<any | null>(null);
  const [loadError, setLoadError] = useState('');
  const [isAdmin, setIsAdmin] = useState(window.location.pathname === '/admin');
  const [desktopTab, setDesktopTab] = useState<DossierTab>('station');
  const [mobileView, setMobileView] = useState<MobileView>('desk');
  const [token, setToken] = useState(() => localStorage.getItem('t09-admin-token') || '');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const requestSeqRef = useRef(0);
  const pendingActionsRef = useRef(0);
  const isSubmittingRef = useRef(false);

  const showFeedback = useCallback((type: 'ok' | 'err', msg: string) => {
    setFeedback({ type, msg });
  }, []);

  const refresh = useCallback(async (force = false) => {
    if (isSubmittingRef.current && !force) return;
    const seq = ++requestSeqRef.current;
    try {
      const next = await apiRequest('/api/state');
      if (seq !== requestSeqRef.current) return;
      setData({ ...next, world: { ...next.world, syncedAtMs: Date.now() } });
      setLoadError('');
    } catch (err: any) {
      if (seq === requestSeqRef.current) setLoadError(err.message);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      if (!isSubmittingRef.current) void refresh();
    }, Number(data?.world?.time_scale || 1) > 1 ? 1800 : 15000);
    return () => window.clearInterval(timer);
  }, [refresh, data?.world?.time_scale]);

  useEffect(() => {
    let lastSync = 0;
    const syncOnDeadline = () => {
      const now = Date.now();
      if (now - lastSync < 800) return;
      lastSync = now;
      void refresh();
    };
    window.addEventListener('t09:sync-state', syncOnDeadline);
    return () => window.removeEventListener('t09:sync-state', syncOnDeadline);
  }, [refresh]);

  useEffect(() => {
    const onPop = () => { setIsAdmin(window.location.pathname === '/admin'); if (window.location.pathname !== '/admin') void refresh(true); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    if (!feedback || feedback.type === 'err') return;
    const t = window.setTimeout(() => setFeedback(null), 5000);
    return () => window.clearTimeout(t);
  }, [feedback]);

  const navigate = (path: '/' | '/admin') => {
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    setIsAdmin(path === '/admin');
    if (path === '/') void refresh(true);
  };

  const handleAction = async (
    key: string,
    url: string,
    body: Record<string, any>,
    successMsg: string
  ) => {
    pendingActionsRef.current += 1;
    isSubmittingRef.current = true;
    ++requestSeqRef.current;
    setBusyKey(key);
    try {
      await apiRequest(url, { method: 'POST', body, token });
      showFeedback('ok', successMsg);
    } catch (err: any) {
      showFeedback('err', err.message);
    } finally {
      pendingActionsRef.current = Math.max(0, pendingActionsRef.current - 1);
      isSubmittingRef.current = pendingActionsRef.current > 0;
      setBusyKey(null);
      if (!isSubmittingRef.current) await refresh(true);
    }
  };

  const handleTokenChange = (next: string) => {
    setToken(next);
    if (next) localStorage.setItem('t09-admin-token', next);
    else localStorage.removeItem('t09-admin-token');
  };

  if (!data) {
    return (
      <main className="dossier loading-screen">
        <h1>TRẠM 09 — BÀN CHỈ HUY</h1>
        <p>{loadError || 'Đang mở hồ sơ vận hành...'}</p>
        {loadError && (
          <button type="button" className="btn" onClick={() => void refresh()}>
            Thử kết nối lại
          </button>
        )}
      </main>
    );
  }

  const pq = data.priority_queue;
  const urgentCount =
    (pq.crises?.length ?? 0) +
    (pq.waiting_orders?.length ?? 0) +
    (pq.pending_debriefs?.length ?? 0) +
    (pq.return_reports?.filter((r:any) => !r.acknowledged).length ?? 0) +
    (pq.external_npc_offers?.length ?? 0);

  const currentTab: DossierTab = mobileView === 'desk' ? desktopTab : mobileView;

  return (
    <main className="dossier">
      <TopCommandBar
        data={data}
        isAdmin={isAdmin}
        onNavigateAdmin={() => navigate('/admin')}
        onNavigateHome={() => navigate('/')}
      />

      {feedback && (
        <div className={`toast-banner ${feedback.type === 'err' ? 'is-error' : 'is-ok'}`} role="status">
          <span>{feedback.msg}</span>
          <button type="button" className="toast-close" onClick={() => setFeedback(null)} aria-label="Đóng thông báo">
            ×
          </button>
        </div>
      )}

      {loadError && (
        <div className="toast-banner is-error" role="alert">
          <span>Chưa đồng bộ được dữ liệu mới: {loadError}</span>
        </div>
      )}

      {isAdmin ? (
        <AdminConsole
          data={data}
          token={token}
          onTokenChange={handleTokenChange}
          onRefresh={refresh}
          onFeedback={showFeedback}
        />
      ) : (
        <div className={`workspace ${mobileView === 'desk' ? 'm-desk' : 'm-content'}`}>
          <PriorityDesk data={data} busyKey={busyKey} onAction={handleAction} />
          <ActivityDossier
            data={data}
            activeTab={currentTab}
            onSelectTab={tab => {
              setDesktopTab(tab);
              setMobileView(tab);
            }}
            busyKey={busyKey}
            onAction={handleAction}
          />
        </div>
      )}

      {!isAdmin && (
        <nav className="mobile-bottom-nav" aria-label="Điều hướng di động">
          <button
            type="button"
            className={mobileView === 'desk' ? 'is-active' : ''}
            onClick={() => setMobileView('desk')}
          >
            Cần ký{urgentCount > 0 ? ` (${urgentCount})` : ''}
          </button>
          <button
            type="button"
            className={mobileView === 'station' ? 'is-active' : ''}
            onClick={() => {
              setDesktopTab('station');
              setMobileView('station');
            }}
          >
            Trạm 09
          </button>
          <button
            type="button"
            className={mobileView === 'roster' ? 'is-active' : ''}
            onClick={() => {
              setDesktopTab('roster');
              setMobileView('roster');
            }}
          >
            Đội ngũ
          </button>
          <button
            type="button"
            className={mobileView === 'zones' ? 'is-active' : ''}
            onClick={() => {
              setDesktopTab('zones');
              setMobileView('zones');
            }}
          >
            Khu vực
          </button>
          <button type="button" className={mobileView === 'craft' ? 'is-active' : ''} onClick={() => { setDesktopTab('craft'); setMobileView('craft'); }}>
            Chế tạo
          </button>
          <button
            type="button"
            className={mobileView === 'world' ? 'is-active' : ''}
            onClick={() => {
              setDesktopTab('world');
              setMobileView('world');
            }}
          >
            Hồ sơ
          </button>
        </nav>
      )}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
