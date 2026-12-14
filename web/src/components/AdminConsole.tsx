import React, { useState } from 'react';
import { apiRequest } from '../lib/api';
import { EVENT_TYPE_LABELS, LEADERSHIP_LABELS } from '../lib/i18n';

interface AdminConsoleProps {
  data: any;
  token: string;
  onTokenChange: (next: string) => void;
  onRefresh: () => Promise<void>;
  onFeedback: (type: 'ok' | 'err', msg: string) => void;
}

const THREAT_OPTIONS = [
  { id: 'roaming_raiders', label: 'Phiến Quân Lang Thang (hạn mềm 36 giờ)' },
  { id: 'mutant_beast', label: 'Thú Biến Dị (hạn mềm 24 giờ)' },
  { id: 'mutant_flora', label: 'Thực Vật Biến Dị (hạn mềm 24 giờ)' },
];

type LlmProvider = 'gemini' | 'openai' | 'openai_compatible';
type AdminTab = 'time' | 'qa' | 'rss_llm' | 'system';

const DEFAULT_BASE_URLS: Record<LlmProvider, string> = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  openai: 'https://api.openai.com/v1',
  openai_compatible: '',
};

const DEFAULT_MODELS: Record<LlmProvider, string> = {
  gemini: 'gemini-2.5-flash',
  openai: 'gpt-4o-mini',
  openai_compatible: '',
};

const VN_RSS_PRESETS = [
  { label: '+ VnExpress', url: 'https://vnexpress.net/rss/tin-moi-nhat.rss' },
  { label: '+ Tuổi Trẻ', url: 'https://tuoitre.vn/rss/tin-moi-nhat.rss' },
  { label: '+ Thanh Niên', url: 'https://thanhnien.vn/rss/home.rss' },
];

export function AdminConsole({ data, token, onTokenChange, onRefresh, onFeedback }: AdminConsoleProps) {
  const [ledger, setLedger] = useState<any | null>(null);
  const [configs, setConfigs] = useState<Record<string, string> | null>(null);
  const [vaultStats, setVaultStats] = useState<any | null>(null);
  const [telemetry, setTelemetry] = useState<any | null>(null);
  const [spawnCrimeType, setSpawnCrimeType] = useState<string>('');
  const [spawnConflictCategory, setSpawnConflictCategory] = useState<string>('IDEOLOGY');
  const [rssEnabled, setRssEnabled] = useState<boolean>(Boolean(data.world?.rss_enabled));
  const [llmEnabled, setLlmEnabled] = useState<boolean>(Boolean(data.world?.llm_enabled));
  const [weatherLocation, setWeatherLocation] = useState<string>(String(data.world?.weather_location || 'Thành phố Cảng (VN)'));
  const [weatherLat, setWeatherLat] = useState<string>(String(data.world?.weather_lat ?? 21.0285));
  const [weatherLon, setWeatherLon] = useState<string>(String(data.world?.weather_lon ?? 105.8542));
  const [rssFeedsText, setRssFeedsText] = useState<string>((data.world?.rss_feeds ?? []).join('\n'));
  const [llmProvider, setLlmProvider] = useState<LlmProvider>('gemini');
  const [llmApiKey, setLlmApiKey] = useState('');
  const [llmBaseUrl, setLlmBaseUrl] = useState(DEFAULT_BASE_URLS.gemini);
  const [llmModel, setLlmModel] = useState(DEFAULT_MODELS.gemini);
  const [llmSystemPrompt, setLlmSystemPrompt] = useState('');
  const [defaultSystemPrompt, setDefaultSystemPrompt] = useState('');
  const [manualModelMode, setManualModelMode] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<Array<{ id: string; label: string; owned_by?: string }>>([]);
  const [modelsStatus, setModelsStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [hasSavedLlmKey, setHasSavedLlmKey] = useState(false);
  const [maskedLlmKey, setMaskedLlmKey] = useState('');
  const [llmTestResult, setLlmTestResult] = useState<any>(null);
  const [rssTestResult, setRssTestResult] = useState<any>(null);
  const [refreshResult, setRefreshResult] = useState<any>(null);
  const [ingestLoaded, setIngestLoaded] = useState(false);
  const [threat, setThreat] = useState('roaming_raiders');
  const [previewWeather, setPreviewWeather] = useState<string>(String(data.station?.weather?.weather_code || 'ACID_RAIN'));
  const [confirmReset, setConfirmReset] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [tagFilter, setTagFilter] = useState('');
  const [authStatus, setAuthStatus] = useState<'checking'|'unknown'|'valid'|'invalid'>('checking');
  const [showTokenEditor, setShowTokenEditor] = useState(false);
  const [adminTab, setAdminTab] = useState<AdminTab>('time');
  const [showTelemetry, setShowTelemetry] = useState(true);
  const [simNow, setSimNow] = useState(Number(data.world?.sim_now_utc_ms ?? data.world?.simulatedClockUtcMs ?? Date.now()));
  React.useEffect(()=>{setSimNow(Number(data.world?.sim_now_utc_ms ?? data.world?.simulatedClockUtcMs ?? Date.now()));const t=window.setInterval(()=>setSimNow(v=>v+1000*Number(data.world?.time_scale||1)),1000);return()=>window.clearInterval(t)},[data.world?.sim_now_utc_ms,data.world?.time_scale]);
  const verifyToken=async()=>{setBusy('verify-token');try{await apiRequest('/api/admin/configs',{token});setAuthStatus('valid');onFeedback('ok','Token quản trị hợp lệ.')}catch{setAuthStatus('invalid');onFeedback('err','Token sai hoặc máy chủ chưa cấu hình ADMIN_TOKEN.')}finally{setBusy(null)}};

  const callAdmin = async (
    key: string,
    path: string,
    body: Record<string, any> | undefined,
    successMsg: string,
    onDone?: (res: any) => void
  ) => {
    setBusy(key);
    try {
      const res = await apiRequest(path, {
        method: body ? 'POST' : 'GET',
        body,
        token,
      });
      if (onDone) onDone(res);
      await onRefresh();
      onFeedback('ok', successMsg);
    } catch (err: any) {
      onFeedback('err', err.message);
    } finally {
      setBusy(null);
    }
  };

  const parseFeeds = () => Array.from(new Set(rssFeedsText.split(/[\n,]/).map(s => s.trim()).filter(Boolean)));

  React.useEffect(() => {
    let active = true;
    setAuthStatus('checking');
    apiRequest('/api/admin/ingest-settings', { token })
      .then((s: any) => {
        if (!active) return;
        const p: LlmProvider =
          s.llm_provider === 'gemini' || s.llm_provider === 'openai_compatible' ? s.llm_provider : 'openai';
        setRssEnabled(Boolean(s.rss_enabled));
        setLlmEnabled(Boolean(s.llm_enabled));
        setWeatherLocation(s.weather_location || 'Thành phố Cảng (VN)');
        setWeatherLat(String(s.weather_lat ?? 21.0285));
        setWeatherLon(String(s.weather_lon ?? 105.8542));
        setRssFeedsText((s.rss_feeds ?? []).join('\n'));
        setLlmProvider(p);
        setLlmBaseUrl(s.llm_base_url || DEFAULT_BASE_URLS[p]);
        setLlmModel(s.llm_model ?? DEFAULT_MODELS[p]);
        setLlmSystemPrompt(String(s.llm_system_prompt || s.default_system_prompt || ''));
        setDefaultSystemPrompt(String(s.default_system_prompt || ''));
        setHasSavedLlmKey(Boolean(s.has_llm_api_key));
        setMaskedLlmKey(s.llm_api_key_masked || '');
        setAuthStatus('valid');
        setShowTokenEditor(false);
        setIngestLoaded(true);
        apiRequest('/api/admin/telemetry', { token })
          .then((t: any) => { if (active) setTelemetry(t); })
          .catch(() => {});
      })
      .catch(() => {
        if (!active) return;
        setAuthStatus(token ? 'invalid' : 'unknown');
        setShowTokenEditor(true);
        setIngestLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [token]);

  const handleProviderChange = (nextProvider: LlmProvider) => {
    setLlmProvider(nextProvider);
    setFetchedModels([]);
    setManualModelMode(false);
    setModelsStatus(null);
    setLlmTestResult(null);
    if (nextProvider === 'gemini') {
      setLlmBaseUrl(DEFAULT_BASE_URLS.gemini);
      if (!llmModel || llmModel === DEFAULT_MODELS.openai) setLlmModel(DEFAULT_MODELS.gemini);
    } else if (nextProvider === 'openai') {
      setLlmBaseUrl(DEFAULT_BASE_URLS.openai);
      if (!llmModel || llmModel === DEFAULT_MODELS.gemini) setLlmModel(DEFAULT_MODELS.openai);
    } else {
      if (llmBaseUrl === DEFAULT_BASE_URLS.gemini || llmBaseUrl === DEFAULT_BASE_URLS.openai) setLlmBaseUrl('');
      if (llmModel === DEFAULT_MODELS.gemini || llmModel === DEFAULT_MODELS.openai) setLlmModel('');
    }
  };

  const addRssPreset = (url: string) => {
    const current = parseFeeds();
    if (!current.includes(url)) setRssFeedsText([...current, url].join('\n'));
  };

  const saveIngest = async (clearApiKey = false) => {
    const feeds = parseFeeds();
    await callAdmin(
      'ingest-settings',
      '/api/admin/ingest-settings',
      {
        rss_enabled: rssEnabled,
        llm_enabled: llmEnabled,
        weather_location: weatherLocation.trim(),
        weather_lat: Number(weatherLat),
        weather_lon: Number(weatherLon),
        rss_feeds: feeds,
        llm_provider: llmProvider,
        llm_base_url: llmBaseUrl.trim(),
        llm_model: llmModel.trim(),
        llm_system_prompt: llmSystemPrompt.trim(),
        ...(llmApiKey.trim() ? { llm_api_key: llmApiKey.trim() } : {}),
        ...(clearApiKey ? { clear_api_key: true } : {}),
      },
      clearApiKey ? 'Đã xóa API key và lưu cấu hình.' : 'Đã lưu cấu hình RSS/LLM vào SQLite.',
      (s: any) => {
        setHasSavedLlmKey(Boolean(s.has_llm_api_key));
        setMaskedLlmKey(s.llm_api_key_masked || '');
        setLlmBaseUrl(s.llm_base_url || DEFAULT_BASE_URLS[llmProvider]);
        setLlmSystemPrompt(String(s.llm_system_prompt || defaultSystemPrompt));
        setLlmApiKey('');
        setIngestLoaded(true);
      }
    );
  };

  const fetchLlmModels = async () => {
    setBusy('llm-models');
    setModelsStatus(null);
    try {
      const result = await apiRequest('/api/admin/llm/models', {
        method: 'POST',
        body: {
          llm_provider: llmProvider,
          llm_api_key: llmApiKey.trim() || undefined,
          llm_base_url: llmBaseUrl.trim(),
        },
        token,
      });
      if (result.ok && Array.isArray(result.models)) {
        setFetchedModels(result.models);
        setManualModelMode(false);
        setModelsStatus({
          ok: true,
          text: `Đã tải ${result.models.length} model từ ${result.base_url_used} (${result.latency_ms} ms).`,
        });
        if (result.models.length > 0 && !result.models.some((m: any) => m.id === llmModel)) {
          setLlmModel(result.models[0].id);
        }
        onFeedback('ok', `Đã tải ${result.models.length} model khả dụng.`);
      } else {
        setFetchedModels([]);
        setModelsStatus({ ok: false, text: String(result.error || 'Không tải được danh sách model.') });
        onFeedback('err', String(result.error || 'Không tải được danh sách model.'));
      }
    } catch (err: any) {
      setFetchedModels([]);
      setModelsStatus({ ok: false, text: err.message });
      onFeedback('err', err.message);
    } finally {
      setBusy(null);
    }
  };

  const testLlm = async () => {
    setBusy('llm-test');
    setLlmTestResult(null);
    try {
      const result = await apiRequest('/api/admin/llm/test', {
        method: 'POST',
        body: {
          llm_provider: llmProvider,
          llm_api_key: llmApiKey.trim() || undefined,
          llm_base_url: llmBaseUrl.trim(),
          llm_model: llmModel.trim(),
        },
        token,
      });
      setLlmTestResult(result);
      onFeedback(
        result.ok ? 'ok' : 'err',
        result.ok ? `LLM kết nối thành công (${result.latency_ms} ms).` : String(result.error || 'LLM test thất bại.')
      );
    } catch (err: any) {
      setLlmTestResult({ ok: false, error: err.message });
      onFeedback('err', err.message);
    } finally {
      setBusy(null);
    }
  };

  const refreshFeedsNow = async () => {
    setBusy('weather-refresh');
    setRefreshResult(null);
    try {
      const res = await apiRequest('/api/admin/weather/refresh', {
        method: 'POST',
        body: { includeNews: true },
        token,
      });
      setRefreshResult(res);
      await onRefresh();
      const weatherLlmErr = res?.weather?.diagnostics?.llm_error;
      const signalLlmErr = res?.signal?.diagnostics?.llm_error;
      const signalDiag = res?.signal?.diagnostics ?? {};
      const llmFailed = Boolean(weatherLlmErr || signalLlmErr);
      const llmExpectedButNotSaved = Boolean(llmEnabled && !signalDiag.llm_enabled);
      const llmExpectedButSkipped = Boolean((llmEnabled || signalDiag.llm_enabled) && res?.signal && res.signal.source !== 'RSS_LLM');
      if (llmExpectedButNotSaved) {
        onFeedback(
          'err',
          'Cảnh báo: Bạn đã bật ô LLM trên giao diện nhưng chưa bấm "Lưu cấu hình" — máy chủ vẫn chạy mẫu dự phòng.'
        );
      } else if (llmFailed) {
        onFeedback(
          'err',
          `Cảnh báo: Đã bật LLM nhưng gọi model thất bại (đã rơi về mẫu dự phòng). Lý do: ${signalLlmErr || weatherLlmErr}`
        );
      } else if (llmExpectedButSkipped) {
        onFeedback(
          'err',
          'Cảnh báo: Đã bật LLM nhưng tín hiệu vừa sinh vẫn rơi về mẫu dự phòng (kiểm tra lại API Key, Base URL & nguồn RSS).'
        );
      } else if (res?.signal?.source === 'RSS_LLM') {
        onFeedback('ok', `Đã sinh bằng AI (${signalDiag.llm_model || llmModel || 'LLM'}) thành công.`);
      } else {
        onFeedback('ok', 'Đã kéo thời tiết & tín hiệu mới thành công cho Trạm 09.');
      }
    } catch (err: any) {
      onFeedback('err', err.message);
    } finally {
      setBusy(null);
    }
  };

  const testRss = async () => {
    setBusy('rss-test');
    setRssTestResult(null);
    try {
      const result = await apiRequest('/api/admin/rss/test', {
        method: 'POST',
        body: { rss_feeds: parseFeeds() },
        token,
      });
      setRssTestResult(result);
      onFeedback(result.ok ? 'ok' : 'err', result.ok ? 'Kiểm tra RSS thành công.' : 'Không đọc được nguồn RSS hợp lệ.');
    } catch (err: any) {
      setRssTestResult({ ok: false, feeds: [{ url: '', ok: false, error: err.message }] });
      onFeedback('err', err.message);
    } finally {
      setBusy(null);
    }
  };

  const isCompactAuthBar = authStatus === 'valid' && !showTokenEditor;

  return (
    <section className="admin-console" aria-label="Quản trị và mô phỏng">
      <div className={`dossier-sheet admin-head ${isCompactAuthBar ? 'is-compact' : ''}`}>
        <div className="admin-subrow">
          <h2>Quản trị &amp; Mô phỏng Trạm 09</h2>
          <div className="inline-actions">
            <strong className={authStatus==='invalid'?'stamp stamp-danger':`status-tag ${authStatus==='valid'?'is-ok':''}`}>
              {authStatus==='checking'?'ĐANG KIỂM TRA...':authStatus==='valid'?'ĐÃ XÁC THỰC HỢP LỆ':authStatus==='invalid'?'TOKEN KHÔNG HỢP LỆ':'CHƯA XÁC THỰC'}
            </strong>
            {authStatus === 'valid' && (
              <button type="button" className="btn btn-sm" onClick={() => setShowTokenEditor(v => !v)}>
                {showTokenEditor ? 'Ẩn ô Token' : 'Đổi / Xóa Token'}
              </button>
            )}
          </div>
        </div>
        {(showTokenEditor || authStatus !== 'valid') && (
          <div className="admin-token-editor">
            <p className="meta-line">
              Trình duyệt tự động xác thực lại <code>ADMIN_TOKEN</code> đã lưu mỗi khi mở trang quản trị.
            </p>
            <label className="field-label" htmlFor="admin-token-input">
              Mã xác thực quản trị (ADMIN_TOKEN)
            </label>
            <input
              id="admin-token-input"
              className="field-input"
              type="password"
              placeholder="Nhập mã nếu máy chủ yêu cầu..."
              value={token}
              onChange={e => {onTokenChange(e.target.value);setAuthStatus('unknown')}}
            />
            <div className="inline-actions">
              <button className="btn btn-primary" type="button" disabled={!token||busy==='verify-token'} onClick={()=>void verifyToken()}>Lưu &amp; Xác thực Token</button>
              <button className="btn" type="button" onClick={()=>{onTokenChange('');setAuthStatus('unknown');setShowTokenEditor(true)}}>Xóa Token</button>
            </div>
          </div>
        )}
      </div>

      <div className="admin-tabs-shell">
        <nav className="folder-tabs admin-folder-tabs" aria-label="Phân mục Quản trị">
          {(
            [
              ['time', 'Thời gian & Thời tiết'],
              ['qa', 'Kịch bản & Cân bằng'],
              ['rss_llm', 'RSS & AI (LLM)'],
              ['system', 'Sổ cái, YAML & Reset'],
            ] as [AdminTab, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`folder-tab ${adminTab === id ? 'is-active' : ''}`}
              aria-pressed={adminTab === id}
              onClick={() => setAdminTab(id)}
            >
              {label}
            </button>
          ))}
        </nav>

        <div className="admin-tab-body">
          {adminTab === 'time' && (
            <>
              <div className="admin-section">
                <h3>Điều khiển tốc độ &amp; Thời gian</h3>
                <p className="meta-line">Tăng tốc đồng hồ mô phỏng để kiểm thử tiến độ; nhảy giờ vẫn dùng các nút tua bên dưới.</p>
                <p className="sim-clock">Đồng hồ mô phỏng: <strong>{new Date(simNow).toLocaleString('vi-VN')}</strong> · hiện tại {data.world?.time_scale||1}x</p>
                <div className="inline-actions">{[1,2,5,20,100].map(scale=><button key={scale} type="button" className={`btn ${Number(data.world?.time_scale||1)===scale?'btn-primary':''}`} disabled={busy==='scale'} onClick={()=>callAdmin('scale','/api/admin/time-scale',{time_scale:scale},`Đã chuyển tốc độ mô phỏng sang ${scale}x.`)}>{scale===1?'1x (Thực)':`${scale}x`}</button>)}</div>
                <div className="inline-actions">
                  {[1, 6, 12, 24, 36].map(h => (
                    <button
                      key={h}
                      type="button"
                      className="btn"
                      disabled={busy === `time-${h}`}
                      onClick={() =>
                        callAdmin(`time-${h}`, '/api/admin/time-advance', { hours: h }, `Đã tua thời gian thêm ${h} giờ.`)
                      }
                    >
                      +{h} giờ
                    </button>
                  ))}
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy === 'heartbeat'}
                    onClick={() => callAdmin('heartbeat', '/api/actions/heartbeat', {}, 'Đã chạy nhịp sinh tồn ngay.')}
                  >
                    Chạy nhịp sinh tồn ngay
                  </button>
                </div>
              </div>

              <div className="admin-section">
                <h3>Kiểm thử trực quan Thời tiết &amp; Chu kỳ Ngày / Đêm</h3>
                <p className="meta-line">
                  Đổi nhanh mã thời tiết hoặc buổi trong ngày để quan sát trực tiếp lớp hiệu ứng khí quyển &amp; hạt sắc nét ở thanh đỉnh Trạm 09.
                </p>
                <div className="admin-weather-row">
                  <select
                    id="admin-weather-override-select"
                    className="field-select compact-select"
                    aria-label="Chọn mã thời tiết kiểm thử"
                    value={previewWeather}
                    onChange={e => setPreviewWeather(e.target.value)}
                  >
                    {Object.entries((data.catalogs?.weather ?? {}) as Record<string, any>).map(([code, def]) => (
                      <option key={code} value={code}>
                        {def?.name || code} ({code})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy === 'weather-override'}
                    onClick={() =>
                      callAdmin(
                        'weather-override',
                        '/api/admin/weather/override',
                        { weather_code: previewWeather },
                        `Đã chuyển thời tiết kiểm thử sang ${data.catalogs?.weather?.[previewWeather]?.name || previewWeather}.`
                      )
                    }
                  >
                    Áp dụng thời tiết
                  </button>
                </div>
                <div className="inline-actions">
                  {[
                    { code: 'ACID_RAIN', label: 'Mưa Axit' },
                    { code: 'SCAVENGER_BOOM', label: 'Vụ Thu Bội' },
                    { code: 'STATIC_STORM', label: 'Bão Nhiễu Sóng' },
                    { code: 'COOL_BREEZE', label: 'Gió Lạnh / Tuyết' },
                    { code: 'SOLAR_FLARE', label: 'Nắng Gắt' },
                  ].map(w => (
                    <button
                      key={w.code}
                      type="button"
                      className={`btn btn-sm ${data.station?.weather?.weather_code === w.code ? 'btn-primary' : ''}`}
                      disabled={busy === `w-${w.code}`}
                      onClick={() => {
                        setPreviewWeather(w.code);
                        void callAdmin(
                          `w-${w.code}`,
                          '/api/admin/weather/override',
                          { weather_code: w.code },
                          `Đã đổi thời tiết sang ${w.label}.`
                        );
                      }}
                    >
                      {w.label}
                    </button>
                  ))}
                </div>
                <div className="inline-actions">
                  {(
                    [
                      { id: 'DAWN', label: 'Bình minh (06:15)' },
                      { id: 'DAY', label: 'Ban ngày (11:30)' },
                      { id: 'DUSK', label: 'Hoàng hôn (18:15)' },
                      { id: 'NIGHT', label: 'Ban đêm (22:00)' },
                    ] as const
                  ).map(p => (
                    <button
                      key={p.id}
                      type="button"
                      className={`btn btn-sm ${data.world?.day_period === p.id ? 'btn-primary' : ''}`}
                      disabled={busy === `p-${p.id}`}
                      onClick={() =>
                        callAdmin(
                          `p-${p.id}`,
                          '/api/admin/weather/override',
                          { day_period: p.id },
                          `Đã chuyển khung giờ mô phỏng sang ${p.label}.`
                        )
                      }
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {adminTab === 'qa' && (
            <>
              <div className="admin-section">
                <h3>Công cụ kiểm thử kịch bản</h3>
                <p className="meta-line">Chia thành 3 nhóm rạch ròi để test nhanh tài nguyên, xã hội/tư pháp và vòng đời thế hệ F2.</p>

                <div className="admin-qa-groups">
                  <div className="admin-qa-group">
                    <h4>1. Tài nguyên &amp; Hiểm họa</h4>
                    <div className="inline-actions">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => callAdmin('res-w0', '/api/admin/resources', { water: 0 }, 'Đã đặt Nước về 0 (kiểm thử Cạn kiệt / Khát).')}
                      >
                        Đặt Nước về 0
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => callAdmin('res-f0', '/api/admin/resources', { food: 0 }, 'Đã đặt Lương thực về 0 (kiểm thử Đói & Anti-Softlock).')}
                      >
                        Đặt Lương thực về 0
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          callAdmin('res-p0', '/api/admin/resources', { power: 0 }, 'Đã đặt Điện về 0 (tạm dừng công trình & xưởng).')
                        }
                      >
                        Đặt Điện về 0
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          callAdmin('res-all0', '/api/admin/resources', { water: 0, food: 0, power: 0 }, 'Đã đặt cả ba tài nguyên về 0 (kiểm thử Cạn kiệt & Anti-Softlock).')
                        }
                      >
                        Đặt cả 3 về 0
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() =>
                          callAdmin(
                            'res-wake',
                            '/api/admin/resources',
                            { water: 30, food: 30, power: 30 },
                            'Đã hồi phục Nước/Lương thực/Điện lên 30.'
                          )
                        }
                      >
                        Hồi phục cả ba về 30
                      </button>
                    </div>
                    <div className="admin-qa-subbar">
                      <select id="threat-select" className="field-select compact-select" aria-label="Chọn hệ mối đe dọa" value={threat} onChange={e => setThreat(e.target.value)}>
                        {THREAT_OPTIONS.map(t => (
                          <option key={t.id} value={t.id}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          callAdmin('add-threat', '/api/admin/add-threat-pressure', { threat, amount: 45 }, 'Đã tăng +45 áp lực mối đe dọa (mở cảnh báo sớm).')
                        }
                      >
                        Tăng áp lực (+45)
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          callAdmin('spawn-crisis', '/api/admin/spawn-crisis', { threat }, 'Đã tạo khủng hoảng thử nghiệm (Giai đoạn 1).')
                        }
                      >
                        Tạo khủng hoảng
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          callAdmin('spawn-enc', '/api/admin/trigger-encounter', {}, 'Đã tạo sự cố thử nghiệm (cử nhân sự rảnh).')
                        }
                      >
                        Tạo sự cố thực địa
                      </button>
                    </div>
                  </div>

                  <div className="admin-qa-group">
                    <h4>2. Xã hội, Xung đột &amp; Tư pháp</h4>
                    <div className="inline-actions">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          callAdmin('unrest-plus25', '/api/admin/set-unrest', { delta: 25 }, 'Đã tăng +25% Bất mãn.')
                        }
                      >
                        Bất mãn +25%
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          callAdmin('unrest-75', '/api/admin/set-unrest', { unrest: 75, spawnUltimatum: true }, 'Đã đặt Bất mãn 75% & kích hoạt Tối hậu thư 24h.')
                        }
                      >
                        Bất mãn 75% + Tối hậu thư 24h
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          callAdmin('unrest-0', '/api/admin/set-unrest', { unrest: 0 }, 'Đã hạ Bất mãn về 0%.')
                        }
                      >
                        Hạ Bất mãn 0%
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          callAdmin('trust-25', '/api/admin/resident-trust', { trust: 25, loyalty: 25 }, 'Đã hạ Trust & Loyalty cư dân về 25% (test phản kháng/án mạng).')
                        }
                      >
                        Trust/Loyalty dân → 25%
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          callAdmin('trust-75', '/api/admin/resident-trust', { trust: 75, loyalty: 75 }, 'Đã nâng Trust & Loyalty cư dân lên 75%.')
                        }
                      >
                        Trust/Loyalty dân → 75%
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          callAdmin('spawn-wanderer', '/api/admin/spawn-wanderer', {}, 'Đã gọi 1 người xin trú tới cửa hầm Trạm 09.')
                        }
                      >
                        Gọi người xin trú
                      </button>
                    </div>
                    <div className="admin-qa-subbar">
                      <select
                        className="field-select compact-select"
                        aria-label="Nhóm xung đột kiểm thử"
                        value={spawnConflictCategory}
                        onChange={e => setSpawnConflictCategory(e.target.value)}
                      >
                        <option value="RESOURCE">Xung đột: Tài nguyên</option>
                        <option value="INTEREST">Xung đột: Lợi ích</option>
                        <option value="RELATIONSHIP">Xung đột: Quan hệ</option>
                        <option value="IDEOLOGY">Xung đột: Tư tưởng</option>
                        <option value="POWER">Xung đột: Quyền lực</option>
                      </select>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          callAdmin('spawn-conflict', '/api/admin/spawn-conflict', { category: spawnConflictCategory }, `Đã kích hoạt 1 xung đột nội bộ (${spawnConflictCategory}).`)
                        }
                      >
                        Tạo xung đột nội bộ
                      </button>
                      <select
                        className="field-select compact-select"
                        aria-label="Loại vụ án kiểm thử"
                        value={spawnCrimeType}
                        onChange={e => setSpawnCrimeType(e.target.value)}
                      >
                        <option value="">Vụ án: Xoay vòng ngẫu nhiên</option>
                        <option value="MURDER">Án mạng nội bộ (MURDER)</option>
                        <option value="THEFT">Trộm cắp kho vật tư</option>
                        <option value="SABOTAGE">Phá hoại thiết bị</option>
                        <option value="ESPIONAGE">Tuồn tin cho Phiến quân</option>
                        <option value="BRAWL">Ẩu đả gây thương tích</option>
                      </select>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          callAdmin(
                            'spawn-case',
                            '/api/admin/spawn-case',
                            spawnCrimeType ? { crimeType: spawnCrimeType } : {},
                            'Đã mở 1 hồ sơ điều tra Case Facts trên Tab Tư pháp.'
                          )
                        }
                      >
                        Mở hồ sơ điều tra
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          callAdmin(
                            'spawn-social-event',
                            '/api/admin/spawn-social-event',
                            {},
                            'Đã tạo 1 Sự kiện Đời sống Boong-ke (AI Social Director) trên Khay Việc Cần Ký.'
                          )
                        }
                      >
                        Tạo sự kiện Đời sống
                      </button>
                    </div>
                  </div>

                  <div className="admin-qa-group">
                    <h4>3. Vòng đời &amp; Thế hệ F2</h4>
                    <div className="inline-actions">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          callAdmin('m16-pair', '/api/admin/lifecycle/pair-pregnant', {}, 'Đã kết đôi Bạn đời (PARTNER) & kích hoạt mang thai (dự sinh +3 ngày).')
                        }
                      >
                        Thúc đẩy Kết đôi &amp; Mang thai
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          callAdmin('m16-birth', '/api/admin/lifecycle/advance-birth', {}, 'Đã sinh bé F2 / hoặc cho trẻ F2 trưởng thành ngay!')
                        }
                      >
                        Đẻ con / Trẻ F2 trưởng thành ngay
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          callAdmin('m16-ill', '/api/admin/lifecycle/trigger-illness', { mode: 'CRITICAL' }, 'Đã gây bệnh nặng (CRITICAL) cho 1 cư dân để kiểm thử.')
                        }
                      >
                        Gây bệnh nặng (CRITICAL)
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          callAdmin('m16-age', '/api/admin/lifecycle/trigger-illness', { mode: 'AGE' }, 'Đã lão hóa thử nghiệm +25 tuổi cho 1 cư dân.')
                        }
                      >
                        Lão hóa cư dân (+25 tuổi)
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <div className="admin-section">
                <div className="admin-subrow">
                  <h3>Tổng quan Vận hành &amp; Tỷ lệ Cân bằng Game</h3>
                  <div className="inline-actions">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setShowTelemetry(v => !v)}
                    >
                      {showTelemetry ? 'Thu gọn ▴' : 'Mở rộng ▾'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busy === 'telemetry'}
                      onClick={() =>
                        callAdmin('telemetry', '/api/admin/telemetry', undefined, 'Đã cập nhật bảng chỉ số vận hành.', res =>
                          setTelemetry(res)
                        )
                      }
                    >
                      {busy === 'telemetry' ? 'Đang tải...' : 'Làm mới chỉ số'}
                    </button>
                  </div>
                </div>
                {showTelemetry && (
                  telemetry ? (
                    <div className="admin-telemetry-grid">
                      <div className="telemetry-card">
                        <h4>Trạng thái Thế giới đang chạy</h4>
                        <ul>
                          <li>Seed: <code>{telemetry.live.world_seed}</code> · Tốc độ: <strong>{telemetry.live.time_scale}x</strong> · World Tier: <strong>Cấp {telemetry.live.world_tier ?? 1}/10</strong> (Địch +{telemetry.live.world_tier_effects?.enemy_scale_pct ?? 0}% · Loot +{telemetry.live.world_tier_effects?.loot_quality_bonus_pct ?? 0}%)</li>
                          <li>Scavenger: <strong>{telemetry.live.scavengers_living}/{telemetry.live.scavengers_cap}</strong> (R: {telemetry.live.scavengers_by_rarity?.R ?? 0} · SR: {telemetry.live.scavengers_by_rarity?.SR ?? 0} · SSR: {telemetry.live.scavengers_by_rarity?.SSR ?? 0}) · Tổng lực: <strong>{telemetry.live.total_combat_power}</strong></li>
                          <li>Cư dân: <strong>{telemetry.live.residents_living}/{telemetry.live.residents_cap}</strong> (Tỷ lệ 1:3) · Niềm tin TB: <strong>{telemetry.live.avg_resident_trust}</strong></li>
                          <li>Công trình: <strong>{telemetry.live.buildings_built}/{telemetry.live.buildings_total}</strong> · Sổ Tay Sinh Vật: <strong>{telemetry.live.bestiary_discovered ?? 0}/{telemetry.live.bestiary_total ?? 12}</strong> · NPC lang thang: <strong>{telemetry.live.external_npcs_count}</strong> · Chuyến hoàn tất/Hy sinh: <strong>{telemetry.live.expeditions_completed}/{telemetry.live.expeditions_fallen}</strong></li>
                          {telemetry.live.daily_economy && (
                            <li>Cân bằng/ngày: Nước <strong>{telemetry.live.daily_economy.water.net > 0 ? `+${telemetry.live.daily_economy.water.net}` : telemetry.live.daily_economy.water.net}</strong> · Lương <strong>{telemetry.live.daily_economy.food.net > 0 ? `+${telemetry.live.daily_economy.food.net}` : telemetry.live.daily_economy.food.net}</strong> · Điện <strong>{telemetry.live.daily_economy.power.net > 0 ? `+${telemetry.live.daily_economy.power.net}` : telemetry.live.daily_economy.power.net}</strong> · Thủ <strong>+{telemetry.live.daily_economy.defense.prod}</strong></li>
                          )}
                        </ul>
                      </div>
                      <div className="telemetry-card">
                        <h4>Tỷ lệ Drop Tinh thạch &amp; Chiêu mộ</h4>
                        <ul>
                          <li>Chiêu mộ 12h: <strong>R {telemetry.balance.recruit_rates?.R ?? 84}% · SR {telemetry.balance.recruit_rates?.SR ?? 13.5}% · SSR {telemetry.balance.recruit_rates?.SSR ?? 2.5}%</strong></li>
                          <li>
                            Rớt Tinh thạch theo <strong>4 Bậc Sinh Vật</strong> (Phiến quân 0%):{' '}
                            <strong>Bậc I {telemetry.balance.enemy_mutation_ranks?.COMMON?.crystal_fight_pct ?? 12}% · Bậc II {telemetry.balance.enemy_mutation_ranks?.ELITE?.crystal_fight_pct ?? 35}% · Bậc III {telemetry.balance.enemy_mutation_ranks?.ALPHA?.crystal_fight_pct ?? 70}% · Bậc IV Ác chủng {telemetry.balance.enemy_mutation_ranks?.APEX?.crystal_fight_pct ?? 100}%</strong> (Ác chủng mở từ World Cấp 3+; Sóng ngắn {telemetry.balance.shortwave_crystal_pct ?? 12}%).
                          </li>
                          <li>
                            Kỳ ngộ 3 chặng: Đường đi (25%) · Điểm thám hiểm (55%) · Đường về (82%) · Tối đa 2 lần tạm dừng chờ chỉ thị/chuyến.
                          </li>
                          <li>Kho Bí Mật (Blind Vault): <strong>{telemetry.balance.event_rates.blind_vault_pct}%</strong> cơ hội nền/chuyến</li>
                          <li>Sự kiện ngày: Người xin trú <strong>{telemetry.balance.event_rates.wanderer_base_pct}%</strong> (+Radio) · Xung đột <strong>{telemetry.balance.event_rates.conflict_pct}%</strong> · Vụ án <strong>{telemetry.balance.event_rates.crime_pct}%</strong> (hạn {telemetry.balance.event_rates.crime_deadline_hours}h)</li>
                        </ul>
                      </div>
                      <div className="telemetry-card">
                        <h4>Đột phá Thức Tỉnh (1–10) &amp; Áp lực Sinh tồn</h4>
                        <ul>
                          <li>
                            Thức Tỉnh <strong>Bậc I → X</strong> (mở theo cấp Trung Tâm Chỉ Huy): <strong>Bậc I {telemetry.balance.awakening_rates?.stage_1_pct ?? 75}% → Bậc V {telemetry.balance.awakening_rates?.stage_5_pct ?? 42}% → Bậc X {telemetry.balance.awakening_rates?.stage_10_pct ?? 15}%</strong>
                          </li>
                          <li>
                            Cộng dồn an toàn (trần {telemetry.balance.awakening_rates?.max_pct ?? 95}%): <strong>+{telemetry.balance.awakening_rates?.medical_bay_per_lv_pct ?? 3}%/cấp Trạm Xá (tối đa +30%)</strong> · <strong>+5%/+10% SR/SSR</strong> · <strong>+{telemetry.balance.awakening_rates?.pity_per_fail_pct ?? 8}% mỗi lần thất bại</strong>. Thất bại chịu phản phệ -18 HP (sàn 15), +12 Xạ, -6 Tinh thần.
                          </li>
                          <li>Hệ số lực Địch: <strong>Bậc I ×{telemetry.balance.enemy_mutation_ranks?.COMMON?.power_mult ?? 1.0} · Bậc II ×{telemetry.balance.enemy_mutation_ranks?.ELITE?.power_mult ?? 1.4} · Bậc III ×{telemetry.balance.enemy_mutation_ranks?.ALPHA?.power_mult ?? 1.85} · Bậc IV ×{telemetry.balance.enemy_mutation_ranks?.APEX?.power_mult ?? 2.4}</strong> (nhân thêm World Tier)</li>
                          <li>Hao mòn trang bị: Chuyến thường <strong>{telemetry.balance.gear_wear.normal_trip?.join('–')}</strong> (+Tier) · Giao tranh <strong>+{telemetry.balance.gear_wear.combat_extra?.join('–')}</strong> (+Tier)</li>
                          <li>Tiêu thụ/ngày: Nước/Lương = <strong>{telemetry.balance.economy_formula.base_water_food_drain} + round(Scav × {telemetry.balance.economy_formula.water_food_per_scavenger ?? 1.5} + Dân × {telemetry.balance.economy_formula.water_food_per_resident ?? 0.8})</strong> · Điện = <strong>{telemetry.balance.economy_formula.base_power_drain} + tải công trình</strong></li>
                        </ul>
                      </div>
                    </div>
                  ) : (
                    <p className="muted">Bấm &ldquo;Làm mới chỉ số&rdquo; hoặc xác thực Admin Token để xem bảng thông số vận hành.</p>
                  )
                )}
              </div>
            </>
          )}

          {adminTab === 'rss_llm' && (
            <div className="admin-section">
              <h3>Thế giới sống — RSS Thời tiết, Tin tức &amp; LLM</h3>
              <p className="meta-line">
                Kết nối thời tiết thật (Open-Meteo), RSS tin tức ngoài đời và LLM chuyển thể văn phong Trạm 09 (Facts-first, luôn có fallback YAML khi tắt hoặc lỗi mạng).
              </p>
              <div className="admin-toggle-row">
                <label className="admin-check">
                  <input type="checkbox" checked={rssEnabled} onChange={e => setRssEnabled(e.target.checked)} />
                  <span>Bật RSS Thời tiết &amp; Tin tức thật</span>
                </label>
                <label className="admin-check">
                  <input type="checkbox" checked={llmEnabled} onChange={e => setLlmEnabled(e.target.checked)} />
                  <span>Bật LLM chuyển thể (lưu trực tiếp trong SQLite, áp dụng ngay không cần restart)</span>
                </label>
              </div>
              <div className="admin-feed-grid">
                <label className="field-label">Thành phố gợi ý
                  <select className="field-select" defaultValue="" onChange={e=>{const v=e.target.value;if(v==='hcm'){setWeatherLocation('TP. Hồ Chí Minh');setWeatherLat('10.8231');setWeatherLon('106.6297')}else if(v==='hanoi'){setWeatherLocation('Hà Nội');setWeatherLat('21.0285');setWeatherLon('105.8542')}else if(v==='danang'){setWeatherLocation('Đà Nẵng');setWeatherLat('16.0544');setWeatherLon('108.2022')}}}>
                    <option value="">Chọn nhanh hoặc nhập tọa độ</option><option value="hcm">TP. Hồ Chí Minh</option><option value="hanoi">Hà Nội</option><option value="danang">Đà Nẵng</option>
                  </select>
                </label>
                <label className="field-label">
                  Địa điểm đo thời tiết
                  <input className="field-input" value={weatherLocation} onChange={e => setWeatherLocation(e.target.value)} />
                </label>
                <label className="field-label">
                  Vĩ độ (lat)
                  <input className="field-input" type="number" step="0.0001" value={weatherLat} onChange={e => setWeatherLat(e.target.value)} />
                </label>
                <label className="field-label">
                  Kinh độ (lon)
                  <input className="field-input" type="number" step="0.0001" value={weatherLon} onChange={e => setWeatherLon(e.target.value)} />
                </label>
              </div>
              <div className="admin-subrow">
                <label className="field-label" htmlFor="admin-rss-feeds">
                  Danh sách URL RSS Tin tức (mỗi dòng 1 URL — hỗ trợ RSS 2.0 &amp; Atom)
                </label>
                <div className="inline-actions">
                  {VN_RSS_PRESETS.map(p => (
                    <button key={p.url} type="button" className="btn btn-sm" onClick={() => addRssPreset(p.url)}>
                      {p.label}
                    </button>
                  ))}
                  <button type="button" className="btn btn-sm" disabled={busy === 'rss-test'} onClick={() => void testRss()}>
                    {busy === 'rss-test' ? 'Đang kiểm tra RSS...' : 'Test nguồn RSS'}
                  </button>
                </div>
              </div>
              <textarea
                id="admin-rss-feeds"
                className="field-input"
                rows={3}
                value={rssFeedsText}
                onChange={e => setRssFeedsText(e.target.value)}
                placeholder="Mỗi dòng một URL RSS, ví dụ https://vnexpress.net/rss/tin-moi-nhat.rss"
              />
              {rssTestResult?.feeds && (
                <div className="admin-diag-box" role="status">
                  {rssTestResult.feeds.map((f: any, idx: number) => (
                    <p key={f.url || idx} className={`meta-line ${f.ok ? 'stamp-ok' : 'action-lock-reason'}`}>
                      {f.ok
                        ? `✓ ${f.url} (${f.item_count} tin) · Ví dụ: "${f.sample_titles?.[0] ?? ''}"`
                        : `✕ ${f.url || '(trống)'} · ${f.error}`}
                    </p>
                  ))}
                </div>
              )}

              <div className="admin-feed-grid admin-llm-grid">
                <label className="field-label">
                  Provider LLM
                  <select
                    className="field-select"
                    value={llmProvider}
                    onChange={e => handleProviderChange(e.target.value as LlmProvider)}
                  >
                    <option value="gemini">Google Gemini (chuẩn Google AI)</option>
                    <option value="openai">OpenAI (chính thức)</option>
                    <option value="openai_compatible">OpenAI-Compatible (9Router / OpenRouter / Ollama / Proxy)</option>
                  </select>
                </label>
                <label className="field-label">
                  Base URL {llmProvider === 'openai_compatible' ? '(bắt buộc — chuẩn /v1)' : '(mặc định chuẩn của hãng)'}
                  <input
                    className="field-input"
                    type="url"
                    value={llmBaseUrl}
                    onChange={e => setLlmBaseUrl(e.target.value)}
                    placeholder={
                      llmProvider === 'gemini'
                        ? DEFAULT_BASE_URLS.gemini
                        : llmProvider === 'openai'
                          ? DEFAULT_BASE_URLS.openai
                          : 'http://127.0.0.1:20128/v1 hoặc https://openrouter.ai/api/v1'
                    }
                  />
                  {llmProvider !== 'openai_compatible' && llmBaseUrl !== DEFAULT_BASE_URLS[llmProvider] && (
                    <button
                      type="button"
                      className="btn-link"
                      onClick={() => setLlmBaseUrl(DEFAULT_BASE_URLS[llmProvider])}
                    >
                      Khôi phục URL chuẩn ({DEFAULT_BASE_URLS[llmProvider]})
                    </button>
                  )}
                </label>
                <label className="field-label">
                  API Key {llmProvider === 'openai_compatible' ? '(tùy chọn nếu server local không auth)' : ''}
                  <input
                    className="field-input"
                    type="password"
                    autoComplete="new-password"
                    value={llmApiKey}
                    onChange={e => setLlmApiKey(e.target.value)}
                    placeholder={hasSavedLlmKey ? 'Nhập API key mới để thay thế...' : 'Nhập API key'}
                  />
                  {hasSavedLlmKey && <small className="muted">Đã lưu key: {maskedLlmKey}</small>}
                </label>
              </div>

              <div className="admin-model-row">
                <div className="admin-subrow">
                  <label className="field-label" htmlFor="admin-llm-model-control">
                    Model LLM {fetchedModels.length > 0 && !manualModelMode ? `(${fetchedModels.length} model đã tải)` : '(nhập ID hoặc tải từ endpoint)'}
                  </label>
                  {fetchedModels.length > 0 && (
                    <button
                      type="button"
                      className="btn-link"
                      onClick={() => setManualModelMode(v => !v)}
                    >
                      {manualModelMode ? `Quay lại danh sách ${fetchedModels.length} model` : 'Nhập ID model thủ công'}
                    </button>
                  )}
                </div>
                <div className="admin-model-controls">
                  {fetchedModels.length > 0 && !manualModelMode ? (
                    <select
                      id="admin-llm-model-control"
                      className="field-select"
                      aria-label="Chọn model LLM"
                      value={fetchedModels.some(m => m.id === llmModel) ? llmModel : '__custom__'}
                      onChange={e => {
                        if (e.target.value === '__custom__') {
                          setManualModelMode(true);
                        } else {
                          setLlmModel(e.target.value);
                        }
                      }}
                    >
                      {fetchedModels.map(m => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                      <option value="__custom__">✎ Nhập ID model thủ công...</option>
                    </select>
                  ) : (
                    <input
                      id="admin-llm-model-control"
                      className="field-input"
                      list="llm-model-suggestions"
                      value={llmModel}
                      onChange={e => setLlmModel(e.target.value)}
                      placeholder={
                        llmProvider === 'gemini'
                          ? 'gemini-2.5-flash'
                          : llmProvider === 'openai'
                            ? 'gpt-4o-mini'
                            : 'Bấm "Tải danh sách Model" hoặc nhập model ID'
                      }
                    />
                  )}
                  <button
                    type="button"
                    className="btn"
                    disabled={busy === 'llm-models'}
                    onClick={() => void fetchLlmModels()}
                  >
                    {busy === 'llm-models' ? 'Đang tải model...' : 'Tải danh sách Model'}
                  </button>
                </div>
                <datalist id="llm-model-suggestions">
                  <option value="gemini-2.5-flash" />
                  <option value="gemini-2.5-pro" />
                  <option value="gpt-4o-mini" />
                </datalist>
              </div>

              <div className="admin-model-row">
                <div className="admin-subrow">
                  <label className="field-label" htmlFor="admin-llm-system-prompt">
                    System Prompt Văn phong &amp; Khung thế giới quan Trạm 09
                  </label>
                  {defaultSystemPrompt && llmSystemPrompt !== defaultSystemPrompt && (
                    <button
                      type="button"
                      className="btn-link"
                      onClick={() => setLlmSystemPrompt(defaultSystemPrompt)}
                    >
                      Khôi phục prompt mặc định Trạm 09
                    </button>
                  )}
                </div>
                <textarea
                  id="admin-llm-system-prompt"
                  className="field-input"
                  rows={5}
                  value={llmSystemPrompt}
                  onChange={e => setLlmSystemPrompt(e.target.value)}
                  placeholder="Nhập hướng dẫn văn phong & luật thế giới quan cho LLM..."
                />
                <small className="muted">
                  An toàn Facts-first: Engine luôn tự khóa JSON Schema + Archetype phần thưởng ở phía sau, nên LLM chỉ viết văn phong và không thể tự bịa vật phẩm hay phá luật game.
                </small>
              </div>

              {!llmEnabled && (hasSavedLlmKey || llmTestResult?.ok) && (
                <p className="meta-line action-lock-reason">
                  Lưu ý: Bạn chưa tick ô <strong>&quot;Bật LLM chuyển thể&quot;</strong> ở trên — hệ thống hiện vẫn đang dùng mẫu fallback nội bộ thay vì gọi LLM.
                </p>
              )}

              {modelsStatus && (
                <p className={`meta-line ${modelsStatus.ok ? 'stamp-ok' : 'action-lock-reason'}`} role="status">
                  {modelsStatus.text}
                </p>
              )}
              {llmTestResult && (
                <p className={`meta-line ${llmTestResult.ok ? 'stamp-ok' : 'action-lock-reason'}`} role="status">
                  {llmTestResult.ok
                    ? `✓ Kết nối thành công · ${llmTestResult.model_used || llmModel} @ ${llmTestResult.base_url_used || llmBaseUrl} · ${llmTestResult.latency_ms} ms · "${llmTestResult.reply_preview}"`
                    : `✕ Test thất bại · ${llmTestResult.error}`}
                </p>
              )}
              <div className="inline-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!ingestLoaded || busy === 'ingest-settings'}
                  onClick={() => void saveIngest(false)}
                >
                  Lưu cấu hình
                </button>
                {hasSavedLlmKey && (
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={busy === 'ingest-settings'}
                    onClick={() => void saveIngest(true)}
                  >
                    Xóa API Key
                  </button>
                )}
                <button type="button" className="btn" disabled={busy === 'llm-test'} onClick={() => void testLlm()}>
                  {busy === 'llm-test' ? 'Đang kiểm tra...' : 'Test kết nối LLM'}
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy === 'weather-refresh'}
                  onClick={() => void refreshFeedsNow()}
                >
                  {busy === 'weather-refresh' ? 'Đang kéo RSS...' : 'Kéo RSS & Sinh tín hiệu ngay'}
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={busy === 'vault-stats'}
                  onClick={() =>
                    callAdmin('vault-stats', '/api/admin/blind-vault/stats', undefined, 'Đã tải thống kê Blind Vault.', res =>
                      setVaultStats(res)
                    )
                  }
                >
                  Thống kê Blind Vault
                </button>
              </div>
              {refreshResult && (
                <div className="admin-diag-box" role="status">
                  {refreshResult.signal?.source === 'RSS_LLM' ? (
                    <div className="admin-llm-alert is-ok">
                      ✓ <strong>Đã sinh bằng AI ({refreshResult.signal.diagnostics?.llm_model || llmModel || 'LLM'})</strong>
                      {refreshResult.signal.diagnostics?.picked_headline && (
                        <span> · Từ bản tin gốc: &ldquo;{refreshResult.signal.diagnostics.picked_headline}&rdquo;</span>
                      )}
                    </div>
                  ) : (llmEnabled || refreshResult.signal?.diagnostics?.llm_enabled) ? (
                    <div className="admin-llm-alert is-error" role="alert">
                      ⚠ <strong>Đã bật LLM nhưng bị rơi về mẫu dự phòng!</strong> Lý do:{' '}
                      {!refreshResult.signal?.diagnostics?.llm_enabled
                        ? 'Chưa bấm "Lưu cấu hình" sau khi bật LLM.'
                        : refreshResult.signal?.diagnostics?.llm_error ||
                          refreshResult.weather?.diagnostics?.llm_error ||
                          'LLM không trả về JSON hợp lệ.'}
                    </div>
                  ) : null}
                  <p className="meta-line">
                    <strong>Thời tiết:</strong> {refreshResult.weather?.weather_code} · Nguồn:{' '}
                    <code>{refreshResult.weather?.source}</code>
                    {refreshResult.weather?.diagnostics?.llm_error && (
                      <span className="action-lock-reason"> · Lỗi LLM thời tiết: {refreshResult.weather.diagnostics.llm_error}</span>
                    )}
                  </p>
                  {refreshResult.signal && (
                    <p className="meta-line">
                      <strong>Sóng ngắn vừa sinh:</strong> <code>{refreshResult.signal.source}</code> ·{' '}
                      {refreshResult.signal.radio_headline}
                      {refreshResult.signal.diagnostics?.rss_fetched_from && (
                        <> (RSS: {refreshResult.signal.diagnostics.rss_fetched_from})</>
                      )}
                      {!refreshResult.signal.diagnostics?.rss_fetched_from &&
                        refreshResult.signal.diagnostics?.rss_errors?.length > 0 && (
                          <span className="action-lock-reason">
                            {' '}
                            · Lỗi RSS: {refreshResult.signal.diagnostics.rss_errors.join(' | ')}
                          </span>
                        )}
                    </p>
                  )}
                </div>
              )}
              {vaultStats && (
                <p className="meta-line">
                  Blind Vault (chỉ đếm, không lộ nội dung niêm phong): Tổng <strong>{vaultStats.total}</strong> · Niêm phong{' '}
                  <strong>{vaultStats.by_status?.SEALED ?? 0}</strong> · Đã phát hiện{' '}
                  <strong>{vaultStats.by_status?.DISCOVERED ?? 0}</strong> · Đã mở{' '}
                  <strong>{vaultStats.by_status?.CLAIMED ?? 0}</strong>
                </p>
              )}
            </div>
          )}

          {adminTab === 'system' && (
            <>
              <div className="admin-section">
                <h3>Sổ cái &amp; Sáu phong cách lãnh đạo</h3>
                <p className="meta-line">Tra cứu lịch sử sự kiện và thống kê quyết định lãnh đạo đã ghi nhận.</p>
                <div className="inline-actions">
                  <select className="field-select compact-select" value={tagFilter} onChange={e => setTagFilter(e.target.value)}>
                    <option value="">Tất cả phong cách</option>
                    {Object.entries(LEADERSHIP_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      callAdmin(
                        'ledger',
                        `/api/admin/ledger?limit=100${tagFilter ? `&tag=${encodeURIComponent(tagFilter)}` : ''}`,
                        undefined,
                        'Đã tải sổ cái sự kiện.',
                        res => setLedger(res)
                      )
                    }
                  >
                    Tải sổ cái
                  </button>
                </div>

                <div className="leader-bars">
                  {Object.entries(ledger?.leadership_tags ?? data.leadership_profile ?? {}).map(([k, v]) => (
                    <div className="bar-row" key={k}>
                      <span>{LEADERSHIP_LABELS[k] || k}</span>
                      <div className="bar-track">
                        <span className="bar-fill" style={{ width: `${Math.min(100, Number(v) * 12)}%` }} />
                      </div>
                      <strong>{String(v)}</strong>
                    </div>
                  ))}
                </div>

                {ledger?.events && (
                  <div className="ledger-list">
                    {ledger.events.map((e: any) => (
                      <details className="ledger-item" key={e.seq}>
                        <summary>
                          <strong>{EVENT_TYPE_LABELS[e.event_type] || e.event_type}</strong> — {e.summary_short}
                        </summary>
                        <pre>{JSON.stringify({ seed: e.seed, tags: e.leadership_tags, facts: e.facts, outcome: e.outcome }, null, 2)}</pre>
                      </details>
                    ))}
                  </div>
                )}
              </div>

              <div className="admin-section">
                <h3>Xem 19 hồ sơ YAML</h3>
                <p className="meta-line">Đọc cấu hình nền máy chủ đang nạp; chế độ xem không chỉnh sửa trực tiếp.</p>
                <button
                  type="button"
                  className="btn"
                  onClick={() => callAdmin('configs', '/api/admin/configs', undefined, 'Đã tải 19 hồ sơ YAML.', res => setConfigs(res))}
                >
                  Tải 19 hồ sơ cấu hình
                </button>
                {configs && (
                  <div className="ledger-list">
                    {Object.entries(configs).map(([name, content]) => (
                      <details className="ledger-item" key={name}>
                        <summary>{name}</summary>
                        <pre>{content}</pre>
                      </details>
                    ))}
                  </div>
                )}
              </div>

              <div className="admin-section danger-zone">
                <h3>Đặt lại thế giới</h3>
                <p className="meta-line">Xóa tiến trình hiện tại và khởi tạo thế giới mới; thao tác này không thể hoàn tác.</p>
                {!confirmReset ? (
                  <button type="button" className="btn btn-danger" onClick={() => setConfirmReset(true)}>
                    Đặt lại thế giới...
                  </button>
                ) : (
                  <div className="confirm-box">
                    <p>Xác nhận lần cuối: toàn bộ tiến trình hiện tại sẽ bị xóa và tạo hạt giống (seed) mới.</p>
                    <div className="inline-actions">
                      <button
                        type="button"
                        className="btn btn-danger"
                        onClick={() =>
                          callAdmin(
                            'reset',
                            '/api/admin/reset',
                            { confirm: 'RESET' },
                            'Đã đặt lại thế giới Trạm 09 với hạt giống mới.',
                            () => setConfirmReset(false)
                          )
                        }
                      >
                        Xác nhận đặt lại
                      </button>
                      <button type="button" className="btn" onClick={() => setConfirmReset(false)}>
                        Hủy
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
