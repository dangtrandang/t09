import React, { useState } from 'react';
import { SketchFrame } from './SketchFrame';

interface FallenVerdictScreenProps {
  data: any;
  busyKey: string | null;
  onAction: (key: string, url: string, body: Record<string, any>, successMsg: string) => Promise<void>;
}

export function FallenVerdictScreen({ data, busyKey, onAction }: FallenVerdictScreenProps) {
  const summary = data.world?.fallen_summary ?? data.unrest_state?.fallen_summary ?? {};
  const dynastyNext = Number(summary.dynasty_number ?? data.world?.dynasty_number ?? 1) + 1;
  const portraits: string[] = data.commander_portraits ?? ['command_desk', 'scav-cautious', 'scav-pragmatic', 'mechanic', 'night_guard'];

  const [newName, setNewName] = useState(`Trạm trưởng Kế nhiệm #${dynastyNext}`);
  const [newPortrait, setNewPortrait] = useState('command_desk');

  const oldPortrait = String(summary.commander_portrait_key || 'command_desk');
  const oldCategory = oldPortrait === 'command_desk' ? 'station' : 'scavengers';

  const handleSucceed = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newName.trim();
    if (!clean) return;
    await onAction(
      'station-succeed',
      '/api/actions/station/succeed',
      { commander_name: clean, commander_portrait_key: newPortrait },
      `Đã bàn giao Trạm 09 cho ${clean} — Triều đại #${dynastyNext} chính thức bắt đầu!`,
    );
  };

  return (
    <section className="fallen-screen" aria-label="Phán quyết Lật đổ Trạm trưởng">
      <div className="fallen-card">
        <div className="fallen-header">
          <span className="stamp stamp-danger">ĐẢO CHÍNH LẬT ĐỔ · TRẠM 09 THẤT THỦ</span>
          <h1>PHÁN QUYẾT LỊCH SỬ — TRIỀU ĐẠI #{summary.dynasty_number ?? 1}</h1>
          <p className="fallen-cause">{summary.cause || 'Bất mãn vượt ngưỡng kiểm soát khiến toàn boong-ke nổi dậy phế truất Trạm trưởng.'}</p>
        </div>

        <div className="fallen-commander-box">
          <SketchFrame
            category={oldCategory}
            id={oldPortrait}
            label={summary.commander_name || 'Trạm trưởng tiền nhiệm'}
            className="fallen-portrait"
            eager
          />
          <div>
            <h2>{summary.commander_name || 'Chỉ huy Trạm 09'}</h2>
            <p className="meta-line">
              Trụ vững được <strong>{summary.survival_days ?? data.world?.survival_day ?? 1} ngày sinh tồn</strong> trước khi bị tước quyền chỉ huy.
            </p>
            <p className="meta-line">
              Tổng kết: <strong>{summary.stats?.decisions_signed ?? 0}</strong> lệnh đã ký ·{' '}
              <strong>{summary.stats?.crises_resolved ?? 0}</strong> khủng hoảng ·{' '}
              <strong>{summary.stats?.fallen_scavengers ?? 0}</strong> Scavenger hy sinh ·{' '}
              <strong>{summary.stats?.departed_residents ?? 0}</strong> cư dân mất/rời đi.
            </p>
          </div>
        </div>

        <div className="fallen-verdicts">
          <h3>Ba Góc Nhìn Kết Án</h3>
          <div className="fallen-verdict-grid">
            {(summary.verdicts_by_group ?? []).map((v: any) => (
              <article key={v.group_id} className="fallen-verdict-item">
                <div className="fallen-verdict-head">
                  <strong>{v.group_name}</strong>
                  <span className="status-tag">{v.archetype_label}</span>
                </div>
                <p>“{v.verdict}”</p>
                <small>Tin cậy: {v.trust} · Sợ hãi: {v.fear}</small>
              </article>
            ))}
          </div>
        </div>

        {summary.key_mistakes?.length > 0 && (
          <div className="fallen-mistakes">
            <h3>Các Dấu Mốc Dẫn Tới Sụp Đổ (Trích Sổ Nhật Ký Trạm Trưởng)</h3>
            <ul>
              {summary.key_mistakes.map((m: string, i: number) => (
                <li key={i}>{m}</li>
              ))}
            </ul>
          </div>
        )}

        <form className="fallen-succession-form" onSubmit={(e) => void handleSucceed(e)}>
          <h3>Bàn Giao Quyền Chỉ Huy — Triều Đại #{dynastyNext}</h3>
          <p className="meta-line">
            Mọi <strong>Băng ghi âm đã giải mã</strong> và <strong>Sổ Tay Sinh Vật (Bestiary)</strong> sẽ được bảo toàn cho người kế nhiệm.
          </p>
          <div className="commander-edit-row">
            <label className="field-label" htmlFor="successor-name-input">
              Tên Trạm trưởng kế nhiệm
              <input
                id="successor-name-input"
                className="field-input"
                maxLength={48}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                required
              />
            </label>
            <label className="field-label" htmlFor="successor-portrait-select">
              Chọn chân dung kế nhiệm
              <select
                id="successor-portrait-select"
                className="field-select"
                value={newPortrait}
                onChange={(e) => setNewPortrait(e.target.value)}
              >
                {portraits.map((pk) => (
                  <option key={pk} value={pk}>
                    {pk}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <button type="submit" className="btn btn-primary" disabled={busyKey === 'station-succeed'}>
            {busyKey === 'station-succeed' ? 'Đang bàn giao Trạm 09...' : 'Bàn giao cho Chỉ huy kế nhiệm'}
          </button>
        </form>
      </div>
    </section>
  );
}
