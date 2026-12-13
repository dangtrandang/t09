import React, { useEffect, useState } from 'react';
import { formatCountdown, formatRealRemaining } from '../hooks/useLiveSimNow';

interface InvestigationPanelProps {
  openCases: any[];
  closedCases: any[];
  nowMs: number;
  timeScale: number;
  busyKey: string | null;
  onAction: (key: string, url: string, body: Record<string, any>, successMsg: string) => Promise<void>;
}

const SENTENCE_OPTIONS = [
  { id: 'WARNING', label: 'Cảnh cáo', hint: 'Nhắc nhở công khai, giữ nguyên nhân lực.' },
  { id: 'RESTITUTION', label: 'Bồi thường', hint: 'Khắc phục hậu quả và lao động công ích.' },
  { id: 'DETAIN', label: 'Giam giữ', hint: 'Đình chỉ công việc tại khoang biệt giam.' },
  { id: 'EXILE', label: 'Trục xuất', hint: 'Rời khỏi Trạm 09 vĩnh viễn.' },
  { id: 'DISMISS_CASE', label: 'Khép án', hint: 'Chưa đủ chứng cứ, không buộc tội ai.' },
] as const;

export function InvestigationPanel({
  openCases,
  closedCases,
  nowMs,
  timeScale,
  busyKey,
  onAction,
}: InvestigationPanelProps) {
  const activeCase = openCases[0] ?? null;
  const suspects: any[] = activeCase?.suspects ?? [];
  const evidence: any[] = activeCase?.evidence ?? [];
  const interviews: any[] = activeCase?.interviews ?? [];
  const [accusedId, setAccusedId] = useState<string>(suspects[0]?.resident_id ?? '');
  const [sentence, setSentence] = useState<string>('RESTITUTION');

  useEffect(() => {
    if (suspects.length > 0 && !suspects.some((s) => s.resident_id === accusedId)) {
      setAccusedId(suspects[0].resident_id);
    }
  }, [activeCase?.id, suspects.length]);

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
          <div className="justice-case-header">
            <div>
              <span className="stamp stamp-danger">{activeCase.crime_label}</span>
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
                return (
                  <div className={`inv-card ${statement ? 'is-inspected' : ''}`} key={s.resident_id}>
                    <div className="card-head">
                      <strong>{s.resident_name}</strong>
                      <span className="meta-line">{s.role}</span>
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
                      className={`btn btn-sm ${accusedId === s.resident_id ? 'btn-primary' : ''}`}
                      onClick={() => setAccusedId(s.resident_id)}
                    >
                      {s.resident_name} ({s.role})
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="inv-pill-group">
              <span className="inv-pill-label">Mức án:</span>
              <div className="resident-area-pills">
                {SENTENCE_OPTIONS.map((opt) => (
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
              <small className="meta-line">{SENTENCE_OPTIONS.find((o) => o.id === sentence)?.hint}</small>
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
