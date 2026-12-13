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
  { id: 'WARNING', label: 'Cảnh cáo công khai', hint: 'Giữ nguyên nhân lực lao động tại Trạm.' },
  { id: 'RESTITUTION', label: 'Bồi thường & Lao động công ích', hint: 'Yêu cầu khắc phục hậu quả và phục vụ cộng đồng.' },
  { id: 'DETAIN', label: 'Giam giữ tại khoang biệt giam', hint: 'Tạm đình chỉ mọi công việc của người bị kết án.' },
  { id: 'EXILE', label: 'Trục xuất khỏi Trạm 09', hint: 'Rời khỏi Trạm vĩnh viễn.' },
  { id: 'DISMISS_CASE', label: 'Khép hồ sơ (Thiếu chứng cứ)', hint: 'Không buộc tội ai khi chưa chắc chắn.' },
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

  return (
    <div className="tab-section justice-tab">
      <div className="section-toolbar">
        <div>
          <h2>Hồ sơ Điều tra &amp; Tư pháp Trạm 09</h2>
          <p className="meta-line">
            Mỗi thời điểm chỉ mở tối đa 1 hồ sơ. Nếu quá hạn <strong>72 giờ mô phỏng</strong> chưa kịp xét xử, vụ việc sẽ tự chuyển thành <strong>Án treo</strong> (không làm tắc hay phá Trạm, nhưng niềm tin cộng đồng sẽ sụt giảm).
          </p>
        </div>
        <span className={`stamp ${activeCase ? 'stamp-danger' : 'stamp-ok'}`}>
          {activeCase ? `${openCases.length} VỤ ÁN ĐANG MỞ` : 'KHÔNG CÓ ÁN TỒN'}
        </span>
      </div>

      {!activeCase ? (
        <section className="dossier-sheet justice-empty">
          <p>Hiện không có vụ án hay sự cố nội bộ nghiêm trọng nào cần điều tra.</p>
          <p className="muted">
            Khi căng thẳng cộng đồng dâng cao hoặc xuất hiện dấu hiệu phá hoại/tuồn tin, hồ sơ điều tra sẽ được lập tại đây kèm vật chứng và danh sách nhân chứng để Trạm trưởng tự đối chiếu.
          </p>
        </section>
      ) : (
        <article className="dossier-sheet justice-active-case">
          <div className="justice-case-header">
            <div>
              <span className="stamp stamp-danger">HỒ SƠ TƯ PHÁP · {activeCase.crime_label}</span>
              <h3>{activeCase.title}</h3>
              <p className="card-desc">{activeCase.summary}</p>
            </div>
            <div className="justice-deadline-box">
              <span className="scav-kpi-label">Thời hiệu điều tra (72h)</span>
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
            <h4>1. Mốc thời gian hiện trường</h4>
            <ol className="inv-timeline">
              {(activeCase.timeline ?? []).map((t: any, idx: number) => (
                <li key={idx}>
                  <strong>{t.time}</strong> — {t.event}
                </li>
              ))}
            </ol>
          </section>

          <section className="inv-block">
            <h4>
              2. Giám định bằng chứng hiện trường ({evidence.filter((e) => e.inspected).length}/{evidence.length})
            </h4>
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
                            `Đã giám định vật chứng: ${ev.title}.`,
                          )
                        }
                      >
                        {busyKey === bKey ? 'Đang giám định...' : 'Giám định vật chứng'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          <section className="inv-block">
            <h4>
              3. Lấy lời khai &amp; Đối chất nhân chứng ({interviews.length}/{suspects.length})
            </h4>
            <p className="meta-line">
              Lời khai chỉ phản ánh điều nhân chứng thực sự chứng kiến — hãy so sánh lời khai với bảng giờ và vật chứng để phát hiện mâu thuẫn.
            </p>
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
                        <small className="meta-line">
                          {statement.was_present ? 'Có mặt gần khu vực lúc xảy ra sự việc' : 'Không có mặt tại hiện trường'}
                        </small>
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
                            `Đã ghi nhận lời khai của ${s.resident_name}.`,
                          )
                        }
                      >
                        {busyKey === bKey ? 'Đang hỏi cung...' : 'Gọi lấy lời khai'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          <section className="inv-block inv-verdict-box">
            <h4>4. Tuyên án của Trạm trưởng</h4>
            <p className="meta-line">
              Trạm trưởng tự chịu trách nhiệm với phán quyết cuối cùng: phá đúng án sẽ củng cố trật tự; kết án oan sẽ làm rạn nứt niềm tin cộng đồng và để hung thủ thật tiếp tục lẩn trốn.
            </p>
            <div className="inv-verdict-controls">
              <label>
                <span>Nghi phạm bị buộc tội</span>
                <select
                  className="field-select"
                  value={accusedId}
                  disabled={isDismiss}
                  onChange={(e) => setAccusedId(e.target.value)}
                >
                  {suspects.map((s: any) => (
                    <option key={s.resident_id} value={s.resident_id}>
                      {s.resident_name} ({s.role})
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Mức án / Hướng xử lý</span>
                <select className="field-select" value={sentence} onChange={(e) => setSentence(e.target.value)}>
                  {SENTENCE_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <small className="meta-line">{SENTENCE_OPTIONS.find((o) => o.id === sentence)?.hint}</small>
            <div className="inline-actions" style={{ marginTop: 10 }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busyKey === `verdict-${activeCase.id}` || (!isDismiss && !accusedId)}
                onClick={() =>
                  onAction(
                    `verdict-${activeCase.id}`,
                    `/api/actions/cases/${activeCase.id}/verdict`,
                    { accusedResidentId: isDismiss ? null : accusedId, sentence },
                    'Đã tuyên án và lưu hồ sơ vào Sổ Tư Pháp.',
                  )
                }
              >
                {busyKey === `verdict-${activeCase.id}` ? 'Đang thi hành phán quyết...' : 'Tuyên án chính thức'}
              </button>
            </div>
          </section>
        </article>
      )}

      {closedCases.length > 0 && (
        <section className="dossier-sheet justice-archive">
          <h3>Lưu trữ Án đã khép &amp; Án treo ({closedCases.length})</h3>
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
                      ? 'ÁN TREO (QUÁ 72H)'
                      : 'KHÉP HỒ SƠ';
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
