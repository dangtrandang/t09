import React, { useMemo, useState } from 'react';
import { SketchFrame } from './SketchFrame';
import { resolvePortraitUrl } from '../assets/resolver';
import { LEADERSHIP_LABELS, formatDayClock } from '../lib/i18n';

interface ChroniclePanelProps {
  data: any;
  busyKey: string | null;
  onAction: (key: string, url: string, body: Record<string, any>, successMsg: string) => Promise<void>;
}

const CATEGORY_FILTERS = [
  { id: 'ALL', label: 'Tất cả' },
  { id: 'DYNASTY', label: 'Triều đại & Bất mãn' },
  { id: 'SOCIETY', label: 'Xã hội' },
  { id: 'JUSTICE', label: 'Tư pháp' },
  { id: 'CRISIS', label: 'Khủng hoảng' },
  { id: 'EXPEDITION', label: 'Thực địa' },
  { id: 'WORLD', label: 'Thế giới' },
] as const;

const CATEGORY_LABELS: Record<string, string> = {
  DYNASTY: 'Triều đại',
  SOCIETY: 'Xã hội',
  JUSTICE: 'Tư pháp',
  CRISIS: 'Khủng hoảng',
  EXPEDITION: 'Thực địa',
  WORLD: 'Thế giới',
  STATION: 'Trạm 09',
};

const PORTRAIT_LABELS: Record<string, string> = {
  diverse_01: 'Chân dung 01',
  diverse_02: 'Chân dung 02',
  diverse_03: 'Chân dung 03',
  diverse_04: 'Chân dung 04',
  diverse_05: 'Chân dung 05',
  diverse_06: 'Chân dung 06',
  diverse_07: 'Chân dung 07',
  diverse_08: 'Chân dung 08',
  diverse_09: 'Chân dung 09',
  diverse_10: 'Chân dung 10',
  'scav-cautious': 'Mai An',
  'scav-pragmatic': 'Trọng',
  mechanic: 'Thợ máy',
  night_guard: 'Bảo vệ đêm',
  electrician: 'Thợ điện',
  field_medic: 'Y tá dã chiến',
  courier: 'Giao liên',
};

const RANDOM_SURNAMES = ['Trần', 'Nguyễn', 'Lê', 'Phạm', 'Hoàng', 'Vũ', 'Đặng', 'Bùi', 'Đỗ', 'Phan', 'Ngô', 'Trương', 'Hồ', 'Lý'];
const RANDOM_MIDDLES = ['Hải', 'Minh', 'Quốc', 'Thùy', 'Gia', 'Hoàng', 'Lan', 'Nhật', 'Khánh', 'Đức', 'Quang', 'Thảo', 'Thành', 'Thanh'];
const RANDOM_GIVENS = ['Đăng', 'Khuê', 'Bảo', 'Dương', 'Huy', 'Nam', 'Anh', 'Minh', 'Linh', 'Khải', 'Vy', 'Đạt', 'Châu', 'Kiên', 'Phương', 'Tuấn'];

function rollRandomCommanderName(): string {
  const s = RANDOM_SURNAMES[Math.floor(Math.random() * RANDOM_SURNAMES.length)];
  const m = RANDOM_MIDDLES[Math.floor(Math.random() * RANDOM_MIDDLES.length)];
  let g = RANDOM_GIVENS[Math.floor(Math.random() * RANDOM_GIVENS.length)];
  if (g === m) g = RANDOM_GIVENS[(RANDOM_GIVENS.indexOf(g) + 1) % RANDOM_GIVENS.length];
  return `${s} ${m} ${g}`;
}

export function ChroniclePanel({ data, busyKey, onAction }: ChroniclePanelProps) {
  const identity = data.commander_identity ?? {
    commander_name: data.world?.commander_name || 'Chỉ huy Trạm 09',
    commander_portrait_key: data.world?.commander_portrait_key || 'command_desk',
    dynasty_number: data.world?.dynasty_number ?? 1,
    survival_day: data.world?.survival_day ?? 1,
    unrest: data.world?.unrest ?? 0,
  };
  const perceptions: any[] = data.commander_perceptions ?? [];
  const chronicle = data.captain_chronicle ?? { entries: [], stats: {} };
  const stats = chronicle.stats ?? {};
  const rawPortraits: string[] = data.commander_portraits ?? Object.keys(PORTRAIT_LABELS);
  const portraits: string[] = rawPortraits.filter((pk) => pk && pk !== 'command_desk');
  const defaultPortrait = portraits[0] || 'diverse_01';

  const [editingProfile, setEditingProfile] = useState(false);
  const [nameInput, setNameInput] = useState(String(identity.commander_name || ''));
  const [portraitInput, setPortraitInput] = useState(() => {
    const k = String(identity.commander_portrait_key || '');
    return portraits.includes(k) ? k : defaultPortrait;
  });
  const [catFilter, setCatFilter] = useState<string>('ALL');
  const [toggledDays, setToggledDays] = useState<Record<number, boolean>>({});

  const filteredEntries = useMemo(() => {
    const list: any[] = chronicle.entries ?? [];
    if (catFilter === 'ALL') return list;
    return list.filter((e) => e.category === catFilter);
  }, [chronicle.entries, catFilter]);

  const groupedByDay = useMemo(() => {
    const map = new Map<number, any[]>();
    for (const e of filteredEntries) {
      const d = Number(e.day || 1);
      if (!map.has(d)) map.set(d, []);
      map.get(d)!.push(e);
    }
    return [...map.entries()].sort((a, b) => b[0] - a[0]);
  }, [filteredEntries]);

  const isDayExpanded = (day: number, index: number) => {
    if (day in toggledDays) return Boolean(toggledDays[day]);
    // Default: expand ONLY the 2 most recent days so older days stay collapsed cleanly
    return index < 2;
  };

  const toggleDay = (day: number, currentlyExpanded: boolean) => {
    setToggledDays((prev) => ({ ...prev, [day]: !currentlyExpanded }));
  };

  const rawPortraitKey = String(identity.commander_portrait_key || '');
  const portraitKey = portraits.includes(rawPortraitKey) ? rawPortraitKey : defaultPortrait;

  const saveIdentity = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = nameInput.trim();
    if (!clean) return;
    await onAction(
      'commander-identity',
      '/api/actions/commander/identity',
      { commander_name: clean, commander_portrait_key: portraitInput },
      `Đã cập nhật hồ sơ Trạm trưởng: ${clean}.`,
    );
    setEditingProfile(false);
  };

  return (
    <div className="chronicle-view">
      <section className="chronicle-hero" aria-label="Hồ sơ Triều đại & Trạm trưởng">
        <div className="chronicle-hero-top">
          <div className="chronicle-commander-media">
            <SketchFrame
              category="scavengers"
              id={editingProfile ? portraitInput : portraitKey}
              title={identity.commander_name}
              className="chronicle-portrait-frame"
              compact
            />
          </div>
          <div className="chronicle-commander-info">
            <div className="chronicle-title-row">
              <span className="status-tag">TRIỀU ĐẠI #{identity.dynasty_number}</span>
              <span className="stamp">NGÀY SINH TỒN THỨ {identity.survival_day}</span>
              <span className={`status-tag ${Number(identity.unrest) >= 70 ? 'is-danger' : Number(identity.unrest) >= 35 ? 'is-warn' : 'is-ok'}`}>
                Bất mãn: {identity.unrest}%
              </span>
            </div>
            <h2>{identity.commander_name}</h2>
            <p className="meta-line">
              Định danh Trạm 09: <strong>{data.station_identity?.name || 'Đang định hình'}</strong> — {data.station_identity?.tagline || ''}
            </p>
            <div className="chronicle-stats-strip">
              <span><strong>{stats.survival_days ?? identity.survival_day}</strong> ngày trụ vững</span>
              <span><strong>{stats.decisions_signed ?? 0}</strong> lệnh đã ký</span>
              <span><strong>{stats.crises_resolved ?? 0}</strong> khủng hoảng</span>
              <span><strong>{stats.cases_resolved ?? 0}</strong> vụ án</span>
              <span><strong>{stats.fallen_scavengers ?? 0}</strong> Scav hy sinh</span>
              <span><strong>{stats.departed_residents ?? 0}</strong> dân rời/mất</span>
            </div>
            <div className="inline-actions">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setNameInput(String(identity.commander_name || rollRandomCommanderName()));
                  setPortraitInput(portraitKey);
                  setEditingProfile((v) => !v);
                }}
              >
                {editingProfile ? 'Đóng chỉnh sửa' : 'Đổi tên & Chân dung Trạm trưởng'}
              </button>
            </div>
          </div>
        </div>

        {editingProfile && (
          <form className="commander-edit-form" onSubmit={(e) => void saveIdentity(e)}>
            <div className="commander-name-field">
              <label className="field-label" htmlFor="commander-name-input">
                Danh xưng Trạm trưởng
              </label>
              <div className="commander-name-input-row">
                <input
                  id="commander-name-input"
                  className="field-input"
                  maxLength={48}
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  placeholder="Nhập tên Trạm trưởng..."
                  required
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  title="Tạo ngẫu nhiên một tên Trạm trưởng mới"
                  onClick={() => setNameInput(rollRandomCommanderName())}
                >
                  🎲 Tên ngẫu nhiên
                </button>
              </div>
            </div>

            <div className="commander-portrait-field">
              <div className="commander-portrait-head">
                <span className="field-label">Chọn chân dung Trạm trưởng ({portraits.length})</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    const others = portraits.filter((p) => p !== portraitInput);
                    const pool = others.length > 0 ? others : portraits;
                    setPortraitInput(pool[Math.floor(Math.random() * pool.length)] || defaultPortrait);
                  }}
                >
                  🎲 Ảnh ngẫu nhiên
                </button>
              </div>
              <div className="commander-portrait-grid" role="radiogroup" aria-label="Danh sách chân dung Trạm trưởng">
                {portraits.map((pk) => {
                  const selected = portraitInput === pk;
                  const label = PORTRAIT_LABELS[pk] || pk;
                  return (
                    <button
                      key={pk}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={`commander-portrait-option ${selected ? 'is-selected' : ''}`}
                      title={label}
                      onClick={() => setPortraitInput(pk)}
                    >
                      <img src={resolvePortraitUrl(pk)} alt={label} loading="lazy" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="inline-actions commander-edit-actions">
              <button type="submit" className="btn btn-primary btn-sm" disabled={busyKey === 'commander-identity'}>
                {busyKey === 'commander-identity' ? 'Đang lưu...' : 'Lưu hồ sơ Trạm trưởng'}
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setEditingProfile(false)}>
                Hủy
              </button>
            </div>
          </form>
        )}
      </section>

      <section className="perception-section" aria-label="Bạn là ai trong mắt Thế giới?">
        <div className="section-head-line">
          <h3>Bạn là ai trong mắt Thế giới? (3 Góc nhìn Độc lập)</h3>
          <span className="meta-note">Cùng 1 quyết định tạo ký ức &amp; tin đồn khác nhau ở từng nhóm</span>
        </div>
        <div className="perception-grid">
          {perceptions.map((p) => (
            <article key={p.group_id} className="perception-card">
              <div className="perception-card-head">
                <div>
                  <strong>{p.group_name}</strong>
                  <p className="meta-line">{p.group_subtitle}</p>
                </div>
                <span className="status-tag">{p.archetype_label}</span>
              </div>
              <p className="perception-stance">{p.stance_summary}</p>
              <div className="perception-bars">
                {[
                  { label: 'Tin cậy', val: p.trust, cls: 'is-trust' },
                  { label: 'Sợ hãi', val: p.fear, cls: 'is-fear' },
                  { label: 'Công bằng', val: p.fairness, cls: 'is-fair' },
                  { label: 'Thực dụng', val: p.pragmatism, cls: 'is-prag' },
                ].map((m) => (
                  <div key={m.label} className="pbar-row">
                    <span>{m.label}</span>
                    <div className="pbar-track">
                      <span className={`pbar-fill ${m.cls}`} style={{ width: `${m.val}%` }} />
                    </div>
                    <strong>{m.val}</strong>
                  </div>
                ))}
              </div>
              {p.memories?.length > 0 && (
                <div className="perception-notes">
                  <span className="pnote-label">Ký ức gần nhất:</span>
                  <ul>
                    {p.memories.slice(-3).reverse().map((m: string, idx: number) => (
                      <li key={idx}>{m}</li>
                    ))}
                  </ul>
                </div>
              )}
              {p.rumors?.length > 0 && (
                <div className="perception-rumors">
                  <span className="pnote-label">Tin đồn / Hiểu nhầm:</span>
                  <ul>
                    {p.rumors.slice(-2).reverse().map((r: string, idx: number) => (
                      <li key={idx}>“{r}”</li>
                    ))}
                  </ul>
                </div>
              )}
            </article>
          ))}
        </div>
      </section>

      <section className="chronicle-timeline-section" aria-label="Sổ Nhật Ký Trạm Trưởng từng ngày">
        <div className="section-head-line">
          <h3>Sổ Nhật Ký Trạm Trưởng</h3>
          <div className="chip-filter-row" role="tablist" aria-label="Lọc Sổ Nhật Ký Trạm Trưởng">
            {CATEGORY_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                className={`btn btn-sm ${catFilter === f.id ? 'btn-primary' : ''}`}
                onClick={() => setCatFilter(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {groupedByDay.length === 0 ? (
          <p className="muted">Chưa có biến cố chỉ huy trọng yếu nào được ghi vào Sổ Nhật Ký Trạm Trưởng cho bộ lọc này.</p>
        ) : (
          <div className="chronicle-days">
            {groupedByDay.map(([day, list], idx) => {
              const expanded = isDayExpanded(day, idx);
              return (
                <div key={day} className={`chronicle-day-group ${expanded ? 'is-open' : 'is-collapsed'}`}>
                  <button
                    type="button"
                    className="chronicle-day-header chronicle-day-toggle"
                    aria-expanded={expanded}
                    onClick={() => toggleDay(day, expanded)}
                  >
                    <strong>Ngày sinh tồn thứ {day} · {list.length} sự kiện {expanded ? '▾' : '▸'}</strong>
                    <span className="meta-note">{expanded ? 'Thu gọn' : 'Bấm để mở chi tiết'}</span>
                  </button>
                  {expanded && (
                    <div className="chronicle-entries">
                      {list.map((e: any) => (
                        <article key={e.seq} className={`chronicle-entry cat-${String(e.category).toLowerCase()}`}>
                          <div className="chronicle-entry-meta">
                            <span className="status-tag">{CATEGORY_LABELS[e.category] || e.category}</span>
                            <span className="meta-note">{formatDayClock(e.occurred_at_utc_ms)}</span>
                            {(e.leadership_tags ?? []).map((t: string) => (
                              <span key={t} className="meta-note">#{LEADERSHIP_LABELS[t] || t}</span>
                            ))}
                          </div>
                          <div className="chronicle-3layer">
                            <p><strong>Biến cố:</strong> {e.incident}</p>
                            <p><strong>Quyết định:</strong> {e.decision}</p>
                            {e.consequences?.length > 0 && (
                              <p><strong>Hậu quả:</strong> {e.consequences.join(' · ')}</p>
                            )}
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
