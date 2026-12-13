import React, { useState } from 'react';

interface InvestigationModalProps {
  crimeCase: any;
  busyKey: string | null;
  onAction: (key: string, url: string, body: Record<string, any>, successMsg: string) => Promise<void>;
  onClose: () => void;
}

const SENTENCE_OPTIONS = [
  { id: 'WARNING', label: 'Cảnh cáo công khai', hint: 'Nhẹ nhàng, giữ nguyên nhân lực lao động.' },
  { id: 'RESTITUTION', label: 'Bồi thường & Lao động công ích', hint: 'Thu hồi một phần tài nguyên, giữ kỷ luật cân bằng.' },
  { id: 'DETAIN', label: 'Giam giữ tại khoang biệt giam', hint: 'Cư dân tạm ngừng lao động cho tới khi được ân xá.' },
  { id: 'EXILE', label: 'Trục xuất khỏi Trạm 09', hint: 'Cứng rắn, giảm vĩnh viễn nhân sự khỏi Trạm.' },
  { id: 'DISMISS_CASE', label: 'Khép hồ sơ (Thiếu chứng cứ)', hint: 'Không kết tội ai; tránh kết án oan nhưng cộng đồng bất an.' },
] as const;

export function InvestigationModal({ crimeCase, busyKey, onAction, onClose }: InvestigationModalProps) {
  const suspects: any[] = crimeCase.suspects ?? [];
  const evidence: any[] = crimeCase.evidence ?? [];
  const interviews: any[] = crimeCase.interviews ?? [];
  const [accusedId, setAccusedId] = useState<string>(suspects[0]?.resident_id ?? '');
  const [sentence, setSentence] = useState<string>('RESTITUTION');

  const isDismiss = sentence === 'DISMISS_CASE';
  const verdictBusyKey = `verdict-${crimeCase.id}`;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={`Hồ sơ điều tra: ${crimeCase.title}`}>
      <div className="modal-sheet investigation-modal dossier-sheet">
        <div className="modal-head">
          <div>
            <span className="stamp stamp-danger">HỒ SƠ TƯ PHÁP · {crimeCase.crime_label}</span>
            <h3>{crimeCase.title}</h3>
          </div>
          <button type="button" className="btn" onClick={onClose} aria-label="Đóng hồ sơ điều tra">
            Đóng
          </button>
        </div>

        <p className="card-desc">{crimeCase.summary}</p>

        <section className="inv-block">
          <h4>1. Mốc thời gian hiện trường</h4>
          <ol className="inv-timeline">
            {(crimeCase.timeline ?? []).map((t: any, idx: number) => (
              <li key={idx}>
                <strong>{t.time}</strong> — {t.event}
              </li>
            ))}
          </ol>
        </section>

        <section className="inv-block">
          <h4>2. Giám định bằng chứng hiện trường ({evidence.filter((e) => e.inspected).length}/{evidence.length})</h4>
          <div className="inv-evidence-list">
            {evidence.map((ev: any) => {
              const bKey = `inspect-${ev.id}`;
              return (
                <div className="inv-card" key={ev.id}>
                  <div className="card-head">
                    <strong>{ev.title}</strong>
                    <span className="meta-line">{ev.location}</span>
                  </div>
                  {ev.inspected ? (
                    <p className="inv-clue-text">{ev.detail}</p>
                  ) : (
                    <button
                      type="button"
                      className="btn"
                      disabled={busyKey === bKey}
                      onClick={() =>
                        onAction(
                          bKey,
                          `/api/actions/cases/${crimeCase.id}/inspect`,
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
          <h4>3. Lấy lời khai &amp; Đối chất nhân chứng ({interviews.length}/{suspects.length})</h4>
          <p className="meta-line">
            Mọi lời khai chỉ dựa trên điều nhân chứng thực sự thấy — đối chiếu lời khai với bằng chứng để phát hiện mâu thuẫn.
          </p>
          <div className="inv-witness-grid">
            {suspects.map((s: any) => {
              const statement = interviews.find((i) => i.resident_id === s.resident_id);
              const bKey = `question-${crimeCase.id}-${s.resident_id}`;
              return (
                <div className="inv-card" key={s.resident_id}>
                  <div className="card-head">
                    <strong>{s.resident_name}</strong>
                    <span className="meta-line">{s.role}</span>
                  </div>
                  {statement ? (
                    <>
                      <p className="inv-quote">{statement.statement_text}</p>
                      <small className="meta-line">
                        {statement.was_present ? 'Có mặt gần khu vực lúc sự việc xảy ra' : 'Không có mặt tại hiện trường'}
                      </small>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn"
                      disabled={busyKey === bKey}
                      onClick={() =>
                        onAction(
                          bKey,
                          `/api/actions/cases/${crimeCase.id}/question`,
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
          <h4>4. Phán quyết của Trạm trưởng</h4>
          <p className="meta-line">
            Lưu ý: Nếu kết án oan, uy tín Trạm trưởng giảm mạnh, người thân cận mất lòng tin và hung thủ thật vẫn tự do hoạt động ngầm.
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
              disabled={busyKey === verdictBusyKey || (!isDismiss && !accusedId)}
              onClick={async () => {
                await onAction(
                  verdictBusyKey,
                  `/api/actions/cases/${crimeCase.id}/verdict`,
                  { accusedResidentId: isDismiss ? null : accusedId, sentence },
                  'Đã tuyên án và đóng hồ sơ điều tra.',
                );
                onClose();
              }}
            >
              {busyKey === verdictBusyKey ? 'Đang thi hành phán quyết...' : 'Tuyên án chính thức'}
            </button>
            <button type="button" className="btn" onClick={onClose}>
              Để điều tra thêm
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
