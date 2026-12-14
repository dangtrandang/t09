import React, { useEffect, useState } from 'react';
import { formatCountdown, formatRealRemaining } from '../hooks/useLiveSimNow';
import { SketchFrame } from './SketchFrame';

interface InvestigationPanelProps {
  openCases: any[];
  closedCases: any[];
  residents?: any[];
  nowMs: number;
  timeScale: number;
  busyKey: string | null;
  onAction: (key: string, url: string, body: Record<string, any>, successMsg: string) => Promise<void>;
}

function resolveCrimeSceneArt(activeCase: any): { category: 'crimes' | 'buildings'; id: string; label: string } {
  if (activeCase?.crime_type === 'MURDER') {
    return { category: 'crimes', id: 'murder_scene', label: 'Hiện trường Án mạng · Hành Lang Kỹ Thuật Tầng B2' };
  }
  if (activeCase?.crime_type === 'THEFT' || activeCase?.crime_type === 'SABOTAGE') {
    return { category: 'crimes', id: 'sabotage_theft', label: 'Hiện trường · Kho Vật Tư & Phòng Kỹ Thuật' };
  }
  if (activeCase?.crime_type === 'ESPIONAGE') {
    return { category: 'buildings', id: 'radio_station', label: 'Hiện trường · Phòng Máy Phát Sóng Ngắn' };
  }
  return { category: 'crimes', id: 'sabotage_theft', label: 'Hiện trường Vụ việc · Trạm 09' };
}

const STANDARD_SENTENCE_OPTIONS = [
  { id: 'WARNING', label: 'Cảnh cáo', hint: 'Nhắc nhở công khai, giữ nguyên nhân lực.' },
  { id: 'RESTITUTION', label: 'Bồi thường', hint: 'Khắc phục hậu quả và lao động công ích.' },
  { id: 'DETAIN', label: 'Giam giữ', hint: 'Đình chỉ công việc tại khoang biệt giam.' },
  { id: 'EXILE', label: 'Trục xuất', hint: 'Rời khỏi Trạm 09 vĩnh viễn.' },
  { id: 'DISMISS_CASE', label: 'Khép án', hint: 'Chưa đủ chứng cứ, không buộc tội ai.' },
] as const;

const MURDER_SENTENCE_OPTIONS = [
  { id: 'DETAIN', label: 'Giam giữ biệt lập', hint: 'Biệt giam vô thời hạn tại khoang cách ly Trạm 09.' },
  { id: 'EXILE', label: 'Trục xuất khỏi Trạm', hint: 'Tước quyền trú ẩn và đuổi khỏi Trạm 09 vĩnh viễn.' },
  { id: 'EXECUTE', label: 'Xử tử / Đuổi vào tử địa', hint: 'Bản án khắc nghiệt nhất — răn đe tuyệt đối nhưng tăng sợ hãi.' },
  { id: 'DISMISS_CASE', label: 'Khép án (Chưa đủ chứng cứ)', hint: 'Chưa đủ chứng cứ buộc tội; cộng đồng tiếp tục bất an.' },
] as const;

export function InvestigationPanel({
  openCases,
  closedCases,
  residents = [],
  nowMs,
  timeScale,
  busyKey,
  onAction,
}: InvestigationPanelProps) {
  const activeCase = openCases[0] ?? null;
  const suspects: any[] = activeCase?.suspects ?? [];
  const evidence: any[] = activeCase?.evidence ?? [];
  const interviews: any[] = activeCase?.interviews ?? [];
  const isMurderCase = activeCase?.crime_type === 'MURDER';
  const sentenceOptions = isMurderCase ? MURDER_SENTENCE_OPTIONS : STANDARD_SENTENCE_OPTIONS;
  const [accusedId, setAccusedId] = useState<string>(suspects[0]?.resident_id ?? '');
  const [sentence, setSentence] = useState<string>(isMurderCase ? 'DETAIN' : 'RESTITUTION');

  const portraitByResidentId = new Map<string, string>();
  const portraitByResidentName = new Map<string, string>();
  for (const r of residents) {
    if (r?.id && r?.portrait_key) portraitByResidentId.set(r.id, r.portrait_key);
    if (r?.name && r?.portrait_key) portraitByResidentName.set(r.name, r.portrait_key);
  }
  const getPortrait = (s: any) =>
    s?.portrait_key || portraitByResidentId.get(s?.resident_id) || portraitByResidentName.get(s?.resident_name) || 'diverse_01';
  const sceneArt = activeCase ? resolveCrimeSceneArt(activeCase) : null;
  const victimResident = activeCase?.victim_id
    ? residents.find((r) => r.id === activeCase.victim_id) ?? null
    : activeCase?.victim_name
      ? residents.find((r) => r.name === activeCase.victim_name) ?? null
      : null;

  useEffect(() => {
    if (suspects.length > 0 && !suspects.some((s) => s.resident_id === accusedId)) {
      setAccusedId(suspects[0].resident_id);
    }
    const validIds = (activeCase?.crime_type === 'MURDER' ? MURDER_SENTENCE_OPTIONS : STANDARD_SENTENCE_OPTIONS).map((o) => o.id);
    if (!validIds.includes(sentence as any)) {
      setSentence(activeCase?.crime_type === 'MURDER' ? 'DETAIN' : 'RESTITUTION');
    }
  }, [activeCase?.id, activeCase?.crime_type, suspects.length]);

  const isDismiss = sentence === 'DISMISS_CASE';
  const inspectedCount = evidence.filter((e) => e.inspected).length;
  const mainEvent = (activeCase?.timeline ?? [])[1];

  return (
    <div className="tab-section justice-tab">
      <div className="section-toolbar">
        <div>
          <h2>Tư pháp Trạm 09</h2>
          <p className="meta-line">
            Mở tối đa 1 vụ/lần · Hạn xử lý <strong>72 giờ</strong> (quá hạn tự chuyển Án treo).
          </p>
        </div>
        <span className={activeCase ? 'stamp stamp-danger' : 'status-tag is-ok'}>
          {activeCase ? '1 VỤ ĐANG MỞ' : 'Không có án'}
        </span>
      </div>

      {!activeCase ? (
        <section className="dossier-sheet justice-empty">
          <p>Trạm 09 hiện ổn định, không có vụ án cần xét xử.</p>
        </section>
      ) : (
        <article className="dossier-sheet justice-active-case">
          {sceneArt && (
            <div className="justice-scene-banner">
              <SketchFrame
                category={sceneArt.category}
                id={sceneArt.id}
                fallbackId="sabotage_theft"
                title={activeCase.title}
                subtitle={sceneArt.label}
                eager
              />
            </div>
          )}
          <div className="justice-case-header">
            <div className="justice-case-summary">
              <div className="justice-case-badges">
                <span className="stamp stamp-danger">{isMurderCase ? 'ÁN MẠNG NỘI BỘ' : activeCase.crime_label}</span>
                {victimResident && (
                  <div className="justice-victim-chip">
                    <img
                      className="conflict-person-avatar"
                      src={`/assets/sketches/scavengers/${victimResident.portrait_key || 'diverse_01'}.webp`}
                      alt={victimResident.name}
                    />
                    <span>
                      Nạn nhân: <strong>{victimResident.name}</strong> ·{' '}
                      <strong className="is-danger-text">{isMurderCase ? 'ĐÃ BỊ SÁT HẠI' : 'BỊ HẠI'}</strong>
                    </span>
                  </div>
                )}
              </div>
              <h3>{activeCase.title}</h3>
              <p className="card-desc">{activeCase.summary}</p>
              {mainEvent && (
                <p className="meta-line">
                  <strong>Thời điểm:</strong> {mainEvent.time} — {mainEvent.event}
                </p>
              )}
            </div>
            <div className="justice-deadline-box">
              <span className="scav-kpi-label">Thời hiệu (72h)</span>
              <strong>
                {activeCase.deadline_utc_ms
                  ? `Còn ${formatCountdown(activeCase.deadline_utc_ms, nowMs)}`
                  : '72 giờ'}
              </strong>
              {activeCase.deadline_utc_ms && formatRealRemaining(activeCase.deadline_utc_ms - nowMs, timeScale) && (
                <small className="meta-line">
                  {formatRealRemaining(activeCase.deadline_utc_ms - nowMs, timeScale)} ở {timeScale}x
                </small>
              )}
            </div>
          </div>

          <section className="inv-block">
            <h4>1. Vật chứng ({inspectedCount}/{evidence.length})</h4>
            <div className="inv-evidence-list is-wide">
              {evidence.map((ev: any) => {
                const bKey = `inspect-${ev.id}`;
                return (
                  <div className={`inv-card ${ev.inspected ? 'is-inspected' : ''}`} key={ev.id}>
                    <div className="card-head">
                      <strong>{ev.title}</strong>
                      <span className="meta-line">{ev.location}</span>
                    </div>
                    {ev.inspected ? (
                      <p className="inv-clue-text">{ev.detail}</p>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={busyKey === bKey}
                        onClick={() =>
                          onAction(
                            bKey,
                            `/api/actions/cases/${activeCase.id}/inspect`,
                            { evidenceId: ev.id },
                            `Đã giám định: ${ev.title}.`,
                          )
                        }
                      >
                        {busyKey === bKey ? 'Đang giám định...' : 'Giám định'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          <section className="inv-block">
            <h4>2. Đối chất nhanh ({interviews.length}/{suspects.length} người liên quan)</h4>
            <div className="inv-witness-grid is-wide">
              {suspects.map((s: any) => {
                const statement = interviews.find((i) => i.resident_id === s.resident_id);
                const bKey = `question-${activeCase.id}-${s.resident_id}`;
                const portraitId = getPortrait(s);
                return (
                  <div className={`inv-card ${statement ? 'is-inspected' : ''}`} key={s.resident_id}>
                    <div className="inv-witness-head">
                      <SketchFrame
                        category="scavengers"
                        id={portraitId}
                        fallbackId="diverse_01"
                        title={s.resident_name}
                        subtitle={s.role}
                        compact
                      />
                      <div className="inv-witness-id">
                        <strong>{s.resident_name}</strong>
                        <span className="meta-note">{s.role}</span>
                      </div>
                    </div>
                    {statement ? (
                      <>
                        <p className="inv-quote">{statement.statement_text}</p>
                        <span className={`status-tag ${statement.was_present ? 'is-warn' : 'is-ok'}`}>
                          {statement.was_present ? 'Gần hiện trường' : 'Ngoại phạm'}
                        </span>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={busyKey === bKey}
                        onClick={() =>
                          onAction(
                            bKey,
                            `/api/actions/cases/${activeCase.id}/question`,
                            { residentId: s.resident_id },
                            `Đã lấy lời khai của ${s.resident_name}.`,
                          )
                        }
                      >
                        {busyKey === bKey ? 'Đang hỏi...' : 'Lấy lời khai'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          <section className="inv-block inv-verdict-box">
            <h4>3. Phán quyết của Trạm trưởng</h4>
            {!isDismiss && (
              <div className="inv-pill-group">
                <span className="inv-pill-label">Chọn nghi phạm:</span>
                <div className="resident-area-pills">
                  {suspects.map((s: any) => (
                    <button
                      key={s.resident_id}
                      type="button"
                      className={`btn btn-sm inv-suspect-btn ${accusedId === s.resident_id ? 'btn-primary' : ''}`}
                      onClick={() => setAccusedId(s.resident_id)}
                    >
                      <img
                        className="conflict-person-avatar"
                        src={`/assets/sketches/scavengers/${getPortrait(s)}.webp`}
                        alt=""
                        loading="lazy"
                      />
                      <span>{s.resident_name} ({s.role})</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="inv-pill-group">
              <span className="inv-pill-label">Mức án:</span>
              <div className="resident-area-pills">
                {sentenceOptions.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`btn btn-sm ${sentence === opt.id ? 'btn-primary' : ''}`}
                    onClick={() => setSentence(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <small className="meta-line">{sentenceOptions.find((o) => o.id === sentence)?.hint}</small>
            </div>
            <div className="inline-actions" style={{ marginTop: 8 }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busyKey === `verdict-${activeCase.id}` || (!isDismiss && !accusedId)}
                onClick={() =>
                  onAction(
                    `verdict-${activeCase.id}`,
                    `/api/actions/cases/${activeCase.id}/verdict`,
                    { accusedResidentId: isDismiss ? null : accusedId, sentence },
                    'Đã tuyên án và lưu Sổ Tư Pháp.',
                  )
                }
              >
                {busyKey === `verdict-${activeCase.id}` ? 'Đang thi hành...' : 'Tuyên án'}
              </button>
            </div>
          </section>
        </article>
      )}

      {closedCases.length > 0 && (
        <section className="dossier-sheet justice-archive">
          <h3>Án đã khép ({closedCases.length})</h3>
          <div className="justice-archive-list">
            {closedCases.map((cc: any) => {
              const stampCls =
                cc.status === 'CLOSED_CORRECT'
                  ? 'stamp-ok'
                  : cc.status === 'CLOSED_WRONGFUL'
                    ? 'stamp-danger'
                    : 'stamp-warn';
              const stampText =
                cc.status === 'CLOSED_CORRECT'
                  ? 'PHÁ ÁN ĐÚNG'
                  : cc.status === 'CLOSED_WRONGFUL'
                    ? 'KẾT ÁN OAN'
                    : cc.verdict?.expired_cold_case
                      ? 'ÁN TREO (72H)'
                      : 'KHÉP ÁN';
              return (
                <article className="inv-card" key={cc.id}>
                  <div className="card-head">
                    <strong>{cc.title}</strong>
                    <span className={`stamp ${stampCls}`}>{stampText}</span>
                  </div>
                  <p className="meta-line">{cc.verdict?.summary || cc.summary}</p>
                </article>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
