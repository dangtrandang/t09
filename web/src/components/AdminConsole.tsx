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

export function AdminConsole({ data, token, onTokenChange, onRefresh, onFeedback }: AdminConsoleProps) {
  const [ledger, setLedger] = useState<any | null>(null);
  const [configs, setConfigs] = useState<Record<string, string> | null>(null);
  const [threat, setThreat] = useState('roaming_raiders');
  const [confirmReset, setConfirmReset] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [tagFilter, setTagFilter] = useState('');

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

  return (
    <section className="admin-console" aria-label="Quản trị và mô phỏng">
      <div className="dossier-sheet admin-head">
        <h2>Quản trị &amp; Mô phỏng Trạm 09</h2>
        <p className="meta-line">
          Khi chạy môi trường <code>production</code> mà chưa cấu hình <code>ADMIN_TOKEN</code>, máy chủ tự động từ chối mọi yêu cầu quản trị.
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
          onChange={e => onTokenChange(e.target.value)}
        />
      </div>

      <div className="admin-section">
        <h3>Điều khiển thời gian mô phỏng</h3>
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
        <h3>Công cụ kiểm thử kịch bản</h3>
        <div className="inline-actions">
          <button
            type="button"
            className="btn"
            onClick={() => callAdmin('res-w10', '/api/admin/resources', { water: 10 }, 'Đã đặt Nước về 10 (kiểm thử Tê liệt).')}
          >
            Đặt Nước về 10
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => callAdmin('res-f10', '/api/admin/resources', { food: 10 }, 'Đã đặt Lương thực về 10 (khóa Cấp 3–4).')}
          >
            Đặt Lương thực về 10
          </button>
          <button
            type="button"
            className="btn"
            onClick={() =>
              callAdmin('res-p10', '/api/admin/resources', { power: 10 }, 'Đã đặt Điện về 10 (khóa nâng cấp).')
            }
          >
            Đặt Điện về 10
          </button>
          <button
            type="button"
            className="btn"
            onClick={() =>
              callAdmin(
                'res-wake',
                '/api/admin/resources',
                { water: 20, food: 20, power: 20 },
                'Đã hồi phục Nước/Lương thực/Điện lên 20.'
              )
            }
          >
            Hồi phục cả ba về 20
          </button>
        </div>

        <div className="spawn-row">
          <label className="field-label" htmlFor="threat-select">
            Chọn hệ mối đe dọa để tạo khủng hoảng thử nghiệm
          </label>
          <select id="threat-select" className="field-select" value={threat} onChange={e => setThreat(e.target.value)}>
            {THREAT_OPTIONS.map(t => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
          <div className="inline-actions">
            <button
              type="button"
              className="btn"
              onClick={() =>
                callAdmin('spawn-crisis', '/api/admin/spawn-crisis', { threat }, 'Đã tạo khủng hoảng thử nghiệm (Giai đoạn 1).')
              }
            >
              Tạo khủng hoảng thử nghiệm
            </button>
            <button
              type="button"
              className="btn"
              onClick={() =>
                callAdmin('spawn-enc', '/api/admin/trigger-encounter', {}, 'Đã tạo sự cố thử nghiệm (cử nhân sự rảnh).')
              }
            >
              Tạo sự cố thử nghiệm
            </button>
          </div>
        </div>
      </div>

      <div className="admin-section">
        <h3>Sổ cái &amp; Sáu phong cách lãnh đạo</h3>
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
        <h3>Xem 14 hồ sơ YAML</h3>
        <button
          type="button"
          className="btn"
          onClick={() => callAdmin('configs', '/api/admin/configs', undefined, 'Đã tải 14 hồ sơ YAML.', res => setConfigs(res))}
        >
          Tải 14 hồ sơ cấu hình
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
    </section>
  );
}
