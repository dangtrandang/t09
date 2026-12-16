import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { apiRequest } from './lib/api';
import { TopCommandBar } from './components/TopCommandBar';
import { PriorityDesk } from './components/PriorityDesk';
import { ActivityDossier, type DossierTab } from './components/ActivityDossier';
import type { DialogueOpenRequest } from './components/DialogueModal';
import { computeSuggestedResupply } from './lib/resupply';
import './style.css';

const AdminConsole = lazy(() => import('./components/AdminConsole').then(m => ({ default: m.AdminConsole })));
const FallenVerdictScreen = lazy(() => import('./components/FallenVerdictScreen').then(m => ({ default: m.FallenVerdictScreen })));
const DialogueModal = lazy(() => import('./components/DialogueModal').then(m => ({ default: m.DialogueModal })));

type MobileView = 'desk' | DossierTab;

function MobileNavIcon({ kind }: { kind: MobileView | 'more' }) {
  if (kind === 'station') {
    return (
      <svg className="mnav-icon" viewBox="0 0 20 20" aria-hidden="true">
        <path d="M3 9.5 10 3.5l7 6V16.5H3V9.5Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
        <path d="M8 16.5v-4.5h4v4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
    );
  }
  if (kind === 'desk') {
    return (
      <svg className="mnav-icon" viewBox="0 0 20 20" aria-hidden="true">
        <rect x="4" y="3.5" width="12" height="13.5" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <path d="M7.5 3.5V2.5h5v1M7 8.5h6M7 12h4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }
  if (kind === 'roster') {
    return (
      <svg className="mnav-icon" viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="7.5" cy="7" r="2.6" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M3 16c.5-2.6 2.3-4 4.5-4s4 1.4 4.5 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        <circle cx="13.8" cy="7.6" r="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <path d="M13.2 12.2c1.8.3 3.2 1.5 3.8 3.8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }
  if (kind === 'zones') {
    return (
      <svg className="mnav-icon" viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="6.8" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="m12.8 7.2-1.7 4.5-4.5 1.7 1.7-4.5 4.5-1.7Z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      </svg>
    );
  }
  if (kind === 'more') {
    return (
      <svg className="mnav-icon" viewBox="0 0 20 20" aria-hidden="true">
        <path d="M3.5 5.5h13M3.5 10h13M3.5 14.5h13" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      </svg>
    );
  }
  if (kind === 'craft') {
    return (
      <svg className="mnav-icon" viewBox="0 0 20 20" aria-hidden="true">
        <path d="M12.8 4.2a3.3 3.3 0 0 0-3.9 4.5L4.2 13.4a1.6 1.6 0 1 0 2.3 2.3l4.7-4.7a3.3 3.3 0 0 0 4.5-3.9l-2 2-1.8-1.8 1.9-2.1Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
    );
  }
  if (kind === 'justice') {
    return (
      <svg className="mnav-icon" viewBox="0 0 20 20" aria-hidden="true">
        <path d="M10 3.5v13M5.5 6.5h9M5.5 6.5 3.5 11h4l-2-4.5ZM14.5 6.5 12.5 11h4l-2-4.5ZM7 16.5h6" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg className="mnav-icon" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M4.5 3.5h9a2 2 0 0 1 2 2v11h-9a2 2 0 0 0-2 2v-15Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M7.5 7.5h5M7.5 10.8h5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function App() {
  const [data, setData] = useState<any | null>(null);
  const [commanderAuth,setCommanderAuth]=useState<{loaded:boolean;required:boolean;authenticated:boolean}>({loaded:false,required:false,authenticated:false});
  const [lockPassword,setLockPassword]=useState('');const [lockError,setLockError]=useState('');
  const [loadError, setLoadError] = useState('');
  const [isAdmin, setIsAdmin] = useState(window.location.pathname === '/admin');
  const [desktopTab, setDesktopTab] = useState<DossierTab>('station');
  const [mobileView, setMobileView] = useState<MobileView>('station');
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [dialogueRequest, setDialogueRequest] = useState<DialogueOpenRequest | null>(null);
  const [token, setToken] = useState(() => localStorage.getItem('t09-admin-token') || '');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const requestSeqRef = useRef(0);
  const pendingActionsRef = useRef(0);
  const isSubmittingRef = useRef(false);
  const staticCatalogsRef = useRef<Record<string, any> | null>(null);
  const dataRef = useRef<any | null>(null);
  dataRef.current = data;

  const applyServerState = useCallback((next: any) => {
    if (!next) return;
    const incomingCatalogs = next.catalogs ?? {};
    if (!staticCatalogsRef.current && incomingCatalogs.items && incomingCatalogs.buildings) {
      staticCatalogsRef.current = incomingCatalogs;
    }
    const mergedCatalogs = staticCatalogsRef.current
      ? { ...staticCatalogsRef.current, ...incomingCatalogs }
      : incomingCatalogs;
    setData({ ...next, catalogs: mergedCatalogs, world: { ...next.world, syncedAtMs: Date.now() } });
    setLoadError('');
  }, []);

  const showFeedback = useCallback((type: 'ok' | 'err', msg: string) => {
    setFeedback({ type, msg });
  }, []);

  const refresh = useCallback(async (force = false) => {
    if (isSubmittingRef.current && !force) return;
    const seq = ++requestSeqRef.current;
    try {
      if (!staticCatalogsRef.current) {
        const [cats, next] = await Promise.all([
          apiRequest('/api/catalogs').catch(() => null),
          apiRequest('/api/state'),
        ]);
        if (seq !== requestSeqRef.current) return;
        if (cats && cats.items) {
          staticCatalogsRef.current = cats;
          applyServerState(next);
          return;
        }
        // Fallback if /api/catalogs was unavailable
        const full = await apiRequest('/api/state?includeCatalogs=1');
        if (seq !== requestSeqRef.current) return;
        applyServerState(full);
        return;
      }
      const next = await apiRequest('/api/state');
      if (seq !== requestSeqRef.current) return;
      applyServerState(next);
    } catch (err: any) {
      if (seq === requestSeqRef.current) { setLoadError(err.message); if(err.status===401){setCommanderAuth(current=>({...current,required:true,authenticated:false}));setData(null);} }
    }
  }, [applyServerState]);

  useEffect(() => {
    let alive=true;
    apiRequest('/api/auth/status').then((status:any)=>{if(!alive)return;setCommanderAuth({loaded:true,required:Boolean(status.required),authenticated:Boolean(status.authenticated)});if(!status.required||status.authenticated)void refresh(true);}).catch((err:any)=>{if(!alive)return;setCommanderAuth({loaded:true,required:false,authenticated:true});setLoadError(err.message);void refresh(true);});
    return()=>{alive=false;};
  }, [refresh]);

  useEffect(() => {
    if(!commanderAuth.loaded||!commanderAuth.authenticated)return;
    const timer = window.setInterval(() => {
      if (!isSubmittingRef.current) void refresh();
    }, Number(data?.world?.time_scale || 1) > 1 ? 1800 : 15000);
    return () => window.clearInterval(timer);
  }, [refresh, data?.world?.time_scale, commanderAuth.loaded, commanderAuth.authenticated]);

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

  const navigate = useCallback((path: '/' | '/admin') => {
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    setIsAdmin(path === '/admin');
    if (path === '/') void refresh(true);
  }, [refresh]);

  const handleNavigateAdmin = useCallback(() => navigate('/admin'), [navigate]);
  const handleNavigateHome = useCallback(() => navigate('/'), [navigate]);

  const handleAction = useCallback(async (
    key: string,
    url: string,
    body: Record<string, any>,
    successMsg: string
  ) => {
    pendingActionsRef.current += 1;
    isSubmittingRef.current = true;
    const seq = ++requestSeqRef.current;
    setBusyKey(key);
    let inlineState: any = null;
    try {
      const actionHeaders: Record<string, string> = { 'x-t09-include-state': '1' };
      if (!staticCatalogsRef.current) actionHeaders['x-t09-omit-catalogs'] = '0';
      const res: any = await apiRequest(url, { method: 'POST', body, token, headers: actionHeaders });
      const nextState = res?.state ?? res?.__state ?? null;
      if (nextState) inlineState = nextState;
      showFeedback('ok', typeof res?.banner_message === 'string' && res.banner_message.trim() ? res.banner_message : successMsg);
    } catch (err: any) {
      showFeedback('err', err.message);
    } finally {
      pendingActionsRef.current = Math.max(0, pendingActionsRef.current - 1);
      isSubmittingRef.current = pendingActionsRef.current > 0;
      setBusyKey(null);
      if (inlineState && seq === requestSeqRef.current) {
        applyServerState(inlineState);
      } else if (!isSubmittingRef.current) {
        await refresh(true);
      }
    }
  }, [applyServerState, refresh, showFeedback, token]);

  const handleQuickResupply = useCallback(() => {
    const curData = dataRef.current;
    if (!curData) return;
    const plan = computeSuggestedResupply(curData, true);
    if (!plan.items.length) return;
    void handleAction(
      'quick-resupply',
      '/api/actions/station/resupply',
      { items: plan.items.map(i => ({ itemId: i.itemId, quantity: i.quantity })) },
      `Đã tiếp tế nhanh cho Trạm 09: ${plan.summaryText}.`
    );
  }, [handleAction]);

  const handleSelectTab = useCallback((tab: DossierTab) => {
    setDesktopTab(tab);
    setMobileView(tab);
  }, []);

  const handleOpenJustice = useCallback(() => {
    setDesktopTab('justice');
    setMobileView('justice');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleTokenChange = useCallback((next: string) => {
    setToken(next);
    if (next) localStorage.setItem('t09-admin-token', next);
    else localStorage.removeItem('t09-admin-token');
  }, []);

  const loginCommander = async (event:React.FormEvent) => {event.preventDefault();setLockError('');try{const result:any=await apiRequest('/api/auth/login',{method:'POST',body:{password:lockPassword}});setCommanderAuth({loaded:true,required:Boolean(result.required),authenticated:Boolean(result.authenticated)});setLockPassword('');await refresh(true);}catch(err:any){setLockError(err.message||'Không thể mở khóa hồ sơ.');}};
  const lockStation = useCallback(async () => {try{await apiRequest('/api/auth/logout',{method:'POST',body:{}});}finally{setCommanderAuth(current=>({...current,loaded:true,required:true,authenticated:false}));setData(null);setDesktopTab('station');setMobileView('station');}}, []);

  if(!commanderAuth.loaded){
    return <main className="dossier loading-screen"><h1>TRẠM 09 — XÁC THỰC CHỈ HUY</h1><p>Đang kiểm tra trạng thái niêm phong hồ sơ...</p></main>;
  }
  if(commanderAuth.required&&!commanderAuth.authenticated){
    return <main className="dossier commander-lock-screen"><section className="commander-lock-card"><div className="lock-seal" aria-hidden="true">09</div><span className="brand-code">HỒ SƠ NIÊM PHONG · QUYỀN CHỈ HUY</span><h1>TRẠM 09 — XÁC THỰC CHỈ HUY</h1><p>Nhập mật khẩu chỉ huy để mở Bàn chỉ huy và truy cập hồ sơ vận hành.</p><form onSubmit={loginCommander}><label htmlFor="commander-password">Mật khẩu chỉ huy</label><input id="commander-password" type="password" autoComplete="current-password" value={lockPassword} onChange={e=>setLockPassword(e.target.value)} required autoFocus/><button className="btn btn-primary" type="submit">Mở khóa Bàn chỉ huy</button>{lockError&&<p className="auth-error" role="alert">{lockError}</p>}</form><small>Phiên đăng nhập được bảo vệ bằng cookie HttpOnly.</small></section></main>;
  }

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
    (pq.ultimatums?.length ?? 0) +
    (pq.ill_residents?.length ?? 0) +
    (pq.crises?.length ?? 0) +
    (pq.waiting_orders?.length ?? 0) +
    (pq.pending_debriefs?.length ?? 0) +
    (pq.return_reports?.filter((r:any) => !r.acknowledged).length ?? 0) +
    (pq.world_news_signals?.length ?? 0) +
    (pq.world_news_reports?.filter((r:any) => !r.acknowledged).length ?? 0) +
    (pq.wanderer_arrivals?.length ?? 0) +
    (pq.internal_conflicts?.length ?? 0) +
    (pq.crime_cases?.length ?? 0) +
    (pq.social_events?.length ?? 0) +
    (pq.foreshadowing_alerts?.length ?? 0) +
    (pq.external_npc_offers?.length ?? 0);

  const currentTab: DossierTab = mobileView === 'desk' ? desktopTab : mobileView;

  return (
    <main className="dossier">
      <TopCommandBar
        data={data}
        isAdmin={isAdmin}
        onNavigateAdmin={handleNavigateAdmin}
        onNavigateHome={handleNavigateHome}
        authEnabled={commanderAuth.required}
        onLockStation={lockStation}
        busyKey={busyKey}
        onAction={handleAction}
        onQuickResupply={handleQuickResupply}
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
        <Suspense fallback={<div className="loading-screen"><p>Đang mở Bảng Quản trị Trạm 09...</p></div>}>
          <AdminConsole
            data={data}
            token={token}
            onTokenChange={handleTokenChange}
            onRefresh={refresh}
            onFeedback={showFeedback}
          />
        </Suspense>
      ) : data.world?.station_status === 'FALLEN' ? (
        <Suspense fallback={<div className="loading-screen"><p>Đang tải hồ sơ phán quyết...</p></div>}>
          <FallenVerdictScreen data={data} busyKey={busyKey} onAction={handleAction} />
        </Suspense>
      ) : (
        <div className={`workspace ${mobileView === 'desk' ? 'm-desk' : 'm-content'}`}>
          <PriorityDesk
            data={data}
            busyKey={busyKey}
            onAction={handleAction}
            onOpenDialogue={setDialogueRequest}
            onOpenJustice={handleOpenJustice}
          />
          <ActivityDossier
            data={data}
            activeTab={currentTab}
            onSelectTab={handleSelectTab}
            busyKey={busyKey}
            onAction={handleAction}
            onOpenDialogue={setDialogueRequest}
          />
        </div>
      )}

      {!isAdmin && (() => {
        const openCasesCount = pq.crime_cases?.length ?? 0;
        const drawerTabs: Array<{ id: DossierTab; label: string; shortLabel: string; badge?: number }> = [
          { id: 'craft', label: 'Chế tạo', shortLabel: 'Chế tạo' },
          { id: 'justice', label: 'Tư pháp', shortLabel: 'Tư pháp', badge: openCasesCount },
          { id: 'chronicle', label: 'Nhật ký Trạm', shortLabel: 'Nhật ký' },
          { id: 'world', label: 'Thế giới & Sổ cái', shortLabel: 'Sổ cái' },
        ];
        const activeDrawerTab = drawerTabs.find((t) => t.id === mobileView);
        const primaryItems: Array<{ id: MobileView; label: string; badge?: number }> = [
          { id: 'station', label: 'Trạm 09' },
          { id: 'desk', label: 'Cần ký', badge: urgentCount },
          { id: 'roster', label: 'Đội ngũ' },
          { id: 'zones', label: 'Khu vực' },
        ];
        return (
          <>
            {mobileDrawerOpen && (
              <div
                className="mnav-drawer-backdrop"
                onClick={() => setMobileDrawerOpen(false)}
                aria-hidden="true"
              />
            )}
            {mobileDrawerOpen && (
              <div className="mnav-drawer" role="menu" aria-label="Khay hồ sơ mở rộng">
                <div className="mnav-drawer-head">
                  <span className="stamp">HỒ SƠ TRẠM 09</span>
                  <button
                    type="button"
                    className="mnav-drawer-close"
                    onClick={() => setMobileDrawerOpen(false)}
                    aria-label="Đóng khay hồ sơ"
                  >
                    ×
                  </button>
                </div>
                <div className="mnav-drawer-grid">
                  {drawerTabs.map((item) => {
                    const isItemActive = mobileView === item.id;
                    const hasBadge = Boolean(item.badge && item.badge > 0);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="menuitem"
                        className={`mnav-drawer-item ${isItemActive ? 'is-active' : ''} ${hasBadge ? 'has-urgent' : ''}`.trim()}
                        onClick={() => {
                          setDesktopTab(item.id);
                          setMobileView(item.id);
                          setMobileDrawerOpen(false);
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                      >
                        <MobileNavIcon kind={item.id} />
                        <span>{item.label}</span>
                        {hasBadge && (
                          <span className="mnav-drawer-badge" aria-label={`${item.badge} hồ sơ mở`}>
                            {item.badge! > 9 ? '9+' : item.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <nav className="mobile-bottom-nav" aria-label="Điều hướng di động">
              {primaryItems.map((item) => {
                const isActive = mobileView === item.id && !mobileDrawerOpen;
                const hasUrgent = Boolean(item.badge && item.badge > 0);
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`${isActive ? 'is-active' : ''} ${hasUrgent ? 'has-urgent' : ''}`.trim()}
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => {
                      if (item.id !== 'desk') setDesktopTab(item.id);
                      setMobileView(item.id);
                      setMobileDrawerOpen(false);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                  >
                    <span className="mnav-icon-wrap">
                      <MobileNavIcon kind={item.id} />
                      {hasUrgent && (
                        <span className="mnav-badge" aria-label={`${item.badge} việc cần xử lý`}>
                          {item.badge! > 9 ? '9+' : item.badge}
                        </span>
                      )}
                    </span>
                    <span className="mnav-label">{item.label}</span>
                  </button>
                );
              })}
              <button
                type="button"
                className={`mnav-more-btn ${activeDrawerTab || mobileDrawerOpen ? 'is-active' : ''} ${openCasesCount > 0 ? 'has-urgent' : ''}`.trim()}
                aria-expanded={mobileDrawerOpen}
                aria-haspopup="menu"
                onClick={() => setMobileDrawerOpen((v) => !v)}
              >
                <span className="mnav-icon-wrap">
                  <MobileNavIcon kind={activeDrawerTab ? activeDrawerTab.id : 'more'} />
                  {openCasesCount > 0 && (
                    <span className="mnav-badge" aria-label={`${openCasesCount} vụ án đang mở`}>
                      {openCasesCount > 9 ? '9+' : openCasesCount}
                    </span>
                  )}
                </span>
                <span className="mnav-label">
                  {activeDrawerTab ? `${activeDrawerTab.shortLabel} ▾` : 'Hồ sơ'}
                </span>
              </button>
            </nav>
          </>
        );
      })()}

      {dialogueRequest && (
        <Suspense fallback={null}>
          <DialogueModal
            request={dialogueRequest}
            onClose={() => setDialogueRequest(null)}
            onRefresh={refresh}
            onFeedback={showFeedback}
          />
        </Suspense>
      )}
    </main>
  );
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', ev => {
    ev.preventDefault();
    (window as any).__t09DeferredInstallPrompt = ev;
  });
  if ('serviceWorker' in navigator) {
    const registerSw = () => {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
        /* ignore SW registration failure in unsupported contexts */
      });
    };
    if (document.readyState === 'complete') registerSw();
    else window.addEventListener('load', registerSw, { once: true });
  }
}

createRoot(document.getElementById('root')!).render(<App />);
