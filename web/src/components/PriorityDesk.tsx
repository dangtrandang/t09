import React, { useMemo, useState } from 'react';
import {
  FEEDBACK_LABELS,
  GEAR_RARITY_LABELS,
  ITEM_FALLBACK_LABELS,
  NEWS_SOURCE_LABELS,
  PROBLEM_LABELS,
  REPORT_FIELD_LABELS,
  STATUS_LABELS,
  TACTIC_LABELS,
  TACTIC_TRADEOFF,
  TRAIT_AUTONOMY_HINT,
  TRAIT_LABELS,
  WAITING_TYPE_LABELS,
  formatSupplyDelta,
  localizeItemOrResource,
  localizeSignalChoice,
} from '../lib/i18n';
import { SketchFrame } from './SketchFrame';
import { resolvePortraitUrl, scavengerPortraitKey } from '../assets/resolver';
import { CraftOutputIcon } from './CraftOutputIcon';
import { useDeadlineWatcher } from '../hooks/useLiveSimNow';
import { LiveCountdown, LiveProgress } from './LiveCountdown';
import { cleanJourneyLogs } from '../lib/journey';
import type { DialogueOpenRequest } from './DialogueModal';

interface PriorityDeskProps {
  data: any;
  busyKey: string | null;
  onAction: (key: string, url: string, body: Record<string, any>, successMsg: string) => Promise<void>;
  onOpenJustice?: () => void;
  onOpenDialogue?: (req: DialogueOpenRequest) => void;
}

function formatDebriefOutcome(v: any, itemCat: Record<string, any>): string {
  if (!v || typeof v !== 'object') return String(v ?? '—');
  const outcome = v.outcome ?? {};
  const cons = v.consequences ?? {};
  const parts: string[] = [];
  if (outcome.action) parts.push(`Lệnh: ${TACTIC_LABELS[outcome.action] || outcome.action}`);
  if (typeof outcome.hpDelta === 'number' && outcome.hpDelta !== 0) {
    parts.push(`Máu ${outcome.hpDelta > 0 ? '+' : ''}${outcome.hpDelta}`);
  }
  if (typeof cons.hp === 'number') parts.push(`còn ${cons.hp} HP`);
  if (typeof outcome.gearWear === 'number' && outcome.gearWear > 0) {
    parts.push(`Hao trang bị -${outcome.gearWear}`);
  }
  if (outcome.itemsSpent && typeof outcome.itemsSpent === 'object') {
    const spent = Object.entries(outcome.itemsSpent)
      .filter(([, q]) => Number(q) > 0)
      .map(([id, q]) => `${itemCat[id]?.name || ITEM_FALLBACK_LABELS[id] || id} ×${q}`)
      .join(', ');
    if (spent) parts.push(`Tiêu hao: ${spent}`);
  }
  if (typeof outcome.powerSpent === 'number' && outcome.powerSpent > 0) {
    parts.push(`Điện -${outcome.powerSpent}`);
  }
  if (typeof outcome.threatDelta === 'number' && outcome.threatDelta !== 0) {
    parts.push(`Đe dọa ${outcome.threatDelta > 0 ? '+' : ''}${outcome.threatDelta}`);
  }
  if (typeof outcome.trustDelta === 'number' && outcome.trustDelta !== 0) {
    parts.push(`Tin cậy ${outcome.trustDelta > 0 ? '+' : ''}${outcome.trustDelta}`);
  }
  if (cons.phase) parts.push(`Trạng thái: ${STATUS_LABELS[cons.phase] || cons.phase}`);
  return parts.length > 0 ? parts.join(' · ') : 'Đã hoàn tất xử lý.';
}

export const PriorityDesk = React.memo(function PriorityDesk({ data, busyKey, onAction, onOpenJustice, onOpenDialogue }: PriorityDeskProps) {
  if (typeof window !== 'undefined') {
    const counts = ((window as any).__t09RenderCounts ??= {});
    counts.PriorityDesk = (counts.PriorityDesk || 0) + 1;
  }
  const pending = data.priority_queue;
  const timeScale = Number(data.world?.time_scale || 1);
  const deadlines = [
    ...(pending.ultimatums ?? []).map((x: any) => Number(x.deadline_utc_ms)),
    ...(pending.crises ?? []).map((x: any) => Number(x.soft_deadline_utc_ms)),
    ...(pending.waiting_orders ?? []).map((x: any) => Number(x.waiting_deadline_utc_ms)),
    ...(pending.external_npc_offers ?? []).map((x: any) => Number(x.expires_at_utc_ms)),
    ...(pending.wanderer_arrivals ?? []).map((x: any) => Number(x.expires_at_utc_ms)),
    ...(pending.crime_cases ?? []).map((x: any) => Number(x.deadline_utc_ms)).filter(Boolean),
    ...(pending.world_news_signals ?? [])
      .filter((x: any) => x.resolves_at_utc_ms != null)
      .map((x: any) => Number(x.resolves_at_utc_ms)),
  ];
  const simNowMs = Number(data.world?.sim_now_utc_ms ?? data.world?.simulatedClockUtcMs ?? Date.now());
  const syncedAtMs = Number(data.world?.syncedAtMs ?? Date.now());
  useDeadlineWatcher(simNowMs, timeScale, syncedAtMs, deadlines);
  const threats = data.catalogs?.threats ?? {};
  const npcs = data.catalogs?.npcs ?? {};
  const scavMap = useMemo(() => new Map<string, any>(data.roster.scavengers.map((s: any) => [s.id, s])), [data.roster.scavengers]);
  const zoneMap = useMemo(() => new Map<string, any>(data.zones.map((z: any) => [z.id, z])), [data.zones]);
  const [openBags, setOpenBags] = useState<Record<string, boolean>>({});
  const toggleBag = (id: string) => setOpenBags(prev => ({ ...prev, [id]: !prev[id] }));

  const ultimatums: any[] = pending.ultimatums ?? [];
  const illResidents: any[] = pending.ill_residents ?? [];
  const crises: any[] = pending.crises ?? [];
  const waitingOrders: any[] = pending.waiting_orders ?? [];
  const pendingDebriefs: any[] = pending.pending_debriefs ?? [];
  const npcOffers: any[] = pending.external_npc_offers ?? [];
  const worldNewsSignals: any[] = pending.world_news_signals ?? [];
  const worldNewsReports: any[] = (pending.world_news_reports ?? []).filter((r: any) => !r.acknowledged);
  const wandererArrivals: any[] = pending.wanderer_arrivals ?? [];
  const internalConflicts: any[] = pending.internal_conflicts ?? [];
  const crimeCases: any[] = pending.crime_cases ?? [];
  const socialEvents: any[] = pending.social_events ?? [];
  const foreshadowingAlerts: any[] = pending.foreshadowing_alerts ?? [];
  const returnReports: any[] = (pending.return_reports ?? []).filter((r:any) => !r.acknowledged);
  const telegraph: string | null = data.station.telegraph_esp32 ?? null;
  const itemCat = data.catalogs?.items ?? {};
  const itemLabel = (id: string) => localizeItemOrResource(id, itemCat);
  const hasRealHeadline = (title: unknown) => {
    const t = String(title ?? '').trim();
    return Boolean(t && t !== 'Bản tin dự phòng Trạm 09');
  };

  const formatVaultChoiceHint = (outcome: any) => {
    if (!outcome || typeof outcome !== 'object') return '';
    const parts: string[] = [];
    const items = Object.entries(outcome.items ?? {})
      .filter(([, q]) => Number(q) > 0)
      .map(([id, q]) => `${itemLabel(id)} ×${q}`);
    if (items.length) parts.push(`Thu: ${items.join(', ')}`);
    if (outcome.gear_bonus_rarity) parts.push(`+1 Trang bị (${GEAR_RARITY_LABELS[outcome.gear_bonus_rarity] || outcome.gear_bonus_rarity})`);
    if (Number(outcome.hp_delta ?? 0) < 0) parts.push(`${outcome.hp_delta} HP`);
    if (Number(outcome.radiation_delta ?? 0) > 0) parts.push(`+${outcome.radiation_delta} Xạ`);
    return parts.join(' · ') || 'An toàn, không tổn thất';
  };

  const hasCriticalUrgent =
    ultimatums.length > 0 ||
    crises.length > 0 ||
    crimeCases.length > 0 ||
    waitingOrders.length > 0;

  const hasUrgent =
    hasCriticalUrgent ||
    illResidents.length > 0 ||
    pendingDebriefs.length > 0 ||
    npcOffers.length > 0 ||
    returnReports.length > 0 ||
    worldNewsSignals.length > 0 ||
    worldNewsReports.length > 0 ||
    wandererArrivals.length > 0 ||
    internalConflicts.length > 0 ||
    socialEvents.length > 0 ||
    foreshadowingAlerts.length > 0;

  return (
    <aside className="priority-desk" aria-label="Khay việc cần ký">
      <div className="section-heading">
        <h2>Khay Việc Cần Ký</h2>
        <span className="count-badge">
          {ultimatums.length +
            illResidents.length +
            crises.length +
            waitingOrders.length +
            pendingDebriefs.length +
            npcOffers.length +
            returnReports.length +
            worldNewsSignals.length +
            worldNewsReports.length +
            wandererArrivals.length +
            internalConflicts.length +
            crimeCases.length +
            socialEvents.length +
            foreshadowingAlerts.length}
        </span>
      </div>

      {/* 1. Phiếu Điện Tín mới nhất */}
      <section className="desk-slip telegraph-card">
        <div className="card-kicker">1. Điện tín mới nhất</div>
        <pre className="telegraph-body">
          {telegraph || 'TRẠM 09 · SÓNG ỔN ĐỊNH — Chưa có điện tín khẩn.'}
        </pre>
      </section>

      {ultimatums.length > 0 && (
        <section className="priority-group ultimatum-group" aria-label="Tối hậu thư 24 giờ">
          <div className="group-title is-danger">KHẨN CẤP · TỐI HẬU THƯ 24 GIỜ ({ultimatums.length})</div>
          {ultimatums.map((u: any) => {
            const deadlineMs = Number(u.deadline_utc_ms || 0);
            return (
              <article key={u.id} className="desk-slip ultimatum-card">
                <div className="ultimatum-banner-wrap">
                  <SketchFrame
                    category="events"
                    id="ultimatum_protest"
                    title="Tối hậu thư 24 giờ"
                    subtitle="Phe bất mãn tập trung trước cửa thép Phòng Chỉ huy"
                  />
                </div>
                <div className="slip-head ultimatum-head-row">
                  <span className="stamp stamp-danger">BẤT MÃN {u.unrest_at_trigger}%</span>
                  <span className="meta-note ultimatum-deadline-text">
                    <span>Hạn chót:</span>{' '}
                    <strong>
                      {deadlineMs > 0 ? (
                        <LiveCountdown targetMs={deadlineMs} simNowMs={simNowMs} timeScale={timeScale} syncedAtMs={syncedAtMs} realMode="priority" />
                      ) : (
                        '24:00:00'
                      )}
                    </strong>
                  </span>
                </div>
                <h4>{u.title}</h4>
                <p className="slip-desc">{u.summary}</p>
                <div className="dossier-choice-stack">
                  {onOpenDialogue && (
                    <button
                      type="button"
                      className="dossier-choice-btn is-dialogue"
                      onClick={() =>
                        onOpenDialogue({
                          sessionType: 'ULTIMATUM_NEGOTIATION',
                          targetId: u.id,
                          contextRefId: u.id,
                          subtitle: `Đối thoại trước với phe phản kháng (Bất mãn ${u.unrest_at_trigger}%)`,
                        })
                      }
                    >
                      <span className="dossier-choice-top">
                        <span className="dossier-choice-title">Đối thoại trước với phe phản kháng</span>
                        <span className="dossier-choice-meta">-4% Bất mãn</span>
                      </span>
                      <span className="dossier-choice-desc">
                        Thương lượng trực tiếp qua đối thoại để hạ nhiệt trước khi ra quyết định cuối.
                      </span>
                    </button>
                  )}
                  {(u.options ?? []).map((opt: any) => {
                    const reqKey = `ult-${u.id}-${opt.id}`;
                    const metaTag =
                      opt.id === 'CONCEDE'
                        ? '-30% Bất mãn'
                        : opt.id === 'MEDIATE'
                          ? '-24% Bất mãn'
                          : opt.high_coup_risk
                            ? 'Rủi ro đảo chính'
                            : 'Vũ lực';
                    const toneCls =
                      opt.id === 'CONCEDE'
                        ? 'is-primary'
                        : opt.id === 'CRACKDOWN'
                          ? 'is-danger'
                          : '';
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        className={`dossier-choice-btn ${toneCls} ${opt.high_coup_risk ? 'is-coup-risk' : ''}`.trim()}
                        disabled={busyKey === reqKey}
                        onClick={() =>
                          void onAction(
                            reqKey,
                            `/api/actions/ultimatums/${u.id}/resolve`,
                            { optionId: opt.id },
                            `Đã phản hồi Tối hậu thư: ${opt.label}.`,
                          )
                        }
                      >
                        <span className="dossier-choice-top">
                          <span className="dossier-choice-title">
                            {busyKey === reqKey ? 'Đang thi hành...' : opt.label}
                          </span>
                          <span className="dossier-choice-meta">{metaTag}</span>
                        </span>
                        <span className="dossier-choice-desc">{opt.summary}</span>
                      </button>
                    );
                  })}
                </div>
              </article>
            );
          })}
        </section>
      )}

      {illResidents.length > 0 && (
        <section className="priority-group illness-alerts" aria-label="Cảnh báo y tế cư dân">
          <div className="group-title is-danger">Y TẾ · CƯ DÂN LÂM BỆNH ({illResidents.length})</div>
          {illResidents.map((ir: any) => {
            const medHave = Number((data.inventory ?? []).find((i: any) => i.item_id === 'herbal_medkit')?.quantity ?? 0);
            const detoxHave = Number((data.inventory ?? []).find((i: any) => i.item_id === 'rad_detox')?.quantity ?? 0);
            const reqKey = `pq-treat-${ir.id}`;
            return (
              <article key={ir.id} className="desk-slip illness-alert-card">
                <div className="conflict-media-layout">
                  <SketchFrame
                    category="scavengers"
                    id={ir.portrait_key || 'mechanic'}
                    fallbackId="mechanic"
                    title={ir.name}
                    subtitle={ir.illness_state === 'CRITICAL' ? 'Nguy kịch' : 'Lâm bệnh'}
                    compact
                  />
                  <div className="conflict-media-body">
                    <div className="card-head">
                      <h3>{ir.name} ({ir.age}t)</h3>
                      <span className={`stamp ${ir.illness_state === 'CRITICAL' ? 'stamp-danger' : 'stamp-warn'}`}>
                        {ir.illness_state === 'CRITICAL' ? 'NGUY KỊCH' : 'LÂM BỆNH'}
                      </span>
                    </div>
                    <p className="meta-line">
                      Sức khỏe: <strong>{ir.health ?? 50}/100</strong> · {ir.illness_state === 'CRITICAL' ? 'Có nguy cơ tử vong nếu bỏ mặc sang ngày kế tiếp!' : 'Cần điều trị sớm tránh chuyển nặng.'}
                    </p>
                    <div className="dossier-choice-stack">
                      <button
                        type="button"
                        className="dossier-choice-btn is-primary"
                        disabled={medHave < 1 || busyKey === reqKey}
                        onClick={() =>
                          void onAction(
                            reqKey,
                            `/api/actions/residents/${ir.id}/treat`,
                            { itemId: 'herbal_medkit' },
                            `Đã điều trị khỏi bệnh cho ${ir.name}.`,
                          )
                        }
                      >
                        <span className="dossier-choice-top">
                          <span className="dossier-choice-title">Điều trị bằng Bộ sơ cứu thảo dược</span>
                          <span className="dossier-choice-meta">Có {medHave}</span>
                        </span>
                        <span className="dossier-choice-desc">
                          {medHave < 1 ? 'Thiếu Bộ sơ cứu thảo dược trong kho.' : 'Tiêu hao 1 Bộ sơ cứu · Chữa khỏi bệnh ngay.'}
                        </span>
                      </button>
                      {detoxHave > 0 && (
                        <button
                          type="button"
                          className="dossier-choice-btn"
                          disabled={busyKey === reqKey}
                          onClick={() =>
                            void onAction(
                              reqKey,
                              `/api/actions/residents/${ir.id}/treat`,
                              { itemId: 'rad_detox' },
                              `Đã giải xạ & điều trị cho ${ir.name}.`,
                            )
                          }
                        >
                          <span className="dossier-choice-top">
                            <span className="dossier-choice-title">Điều trị bằng Thuốc giải xạ</span>
                            <span className="dossier-choice-meta">Có {detoxHave}</span>
                          </span>
                          <span className="dossier-choice-desc">Tiêu hao 1 Thuốc giải xạ · Giải độc &amp; hồi phục sức khỏe.</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      )}

      {crimeCases.length > 0 && (
        <section className="priority-group crime-cases priority-cases-top" aria-label="Hồ sơ Điều tra và Án mạng">
          <div className={`group-title ${crimeCases.some((c: any) => c.crime_type === 'MURDER') ? 'is-danger' : ''}`}>
            {crimeCases.some((c: any) => c.crime_type === 'MURDER')
              ? `KHẨN CẤP · ÁN MẠNG & TƯ PHÁP (${crimeCases.length})`
              : `Hồ sơ Điều tra & Tư pháp (${crimeCases.length})`}
          </div>
          {crimeCases.map((cc: any) => {
            const inspected = (cc.evidence ?? []).filter((e: any) => e.inspected).length;
            const totalEv = (cc.evidence ?? []).length;
            const questioned = (cc.interviews ?? []).length;
            const totalSus = (cc.suspects ?? []).length;
            const caseRemaining = cc.deadline_utc_ms ? (
              <LiveCountdown targetMs={Number(cc.deadline_utc_ms)} simNowMs={simNowMs} timeScale={timeScale} syncedAtMs={syncedAtMs} prefix="Còn " realMode="priority" />
            ) : (
              '72 giờ'
            );
            const isMurder = cc.crime_type === 'MURDER';
            const crimeArtId = isMurder ? (cc.scene_art_id || 'murder_scene') : 'sabotage_theft';
            return (
              <article className={`desk-slip crime-case-card ${isMurder ? 'is-murder-alert' : ''}`} key={cc.id}>
                <div className="conflict-media-layout">
                  <SketchFrame
                    category="crimes"
                    id={crimeArtId}
                    fallbackId="sabotage_theft"
                    title={cc.title}
                    subtitle={cc.scene_label || (isMurder ? 'Hiện trường án mạng Trạm 09' : 'Hiện trường vụ án Trạm 09')}
                    compact
                  />
                  <div className="conflict-media-body">
                    <div className="card-head">
                      <h3>{cc.title}</h3>
                      <span className="stamp stamp-danger">{isMurder ? 'ÁN MẠNG NỘI BỘ' : (cc.crime_label || cc.crime_type)}</span>
                    </div>
                    {isMurder && cc.victim_name && (
                      <p className="meta-line">
                        Nạn nhân: <strong>{cc.victim_name}</strong> · <span className="status-tag is-danger">ĐÃ BỊ SÁT HẠI</span>
                      </p>
                    )}
                    <p className="desk-pitch">{cc.summary}</p>
                    <div className="crime-case-foot">
                      <p className="meta-line">
                        Vật chứng <strong>{inspected}/{totalEv}</strong> · Lời khai <strong>{questioned}/{totalSus}</strong> · Thời hiệu <strong>{caseRemaining}</strong>
                      </p>
                      <div className="dossier-choice-stack">
                        <button
                          type="button"
                          className={`dossier-choice-btn ${isMurder ? 'is-danger' : 'is-primary'}`}
                          onClick={() => onOpenJustice?.()}
                        >
                          <span className="dossier-choice-top">
                            <span className="dossier-choice-title">Mở hồ sơ Điều tra &amp; Xét xử →</span>
                            <span className="dossier-choice-meta">{isMurder ? 'Án mạng' : 'Tư pháp'}</span>
                          </span>
                          <span className="dossier-choice-desc">Giám định vật chứng, lấy lời khai nhân chứng và tuyên phán quyết.</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      )}

      {returnReports.length > 0 && (() => {
        const visibleReports = hasCriticalUrgent && returnReports.length > 1 ? returnReports.slice(0, 1) : returnReports;
        const foldedReports = hasCriticalUrgent && returnReports.length > 1 ? returnReports.slice(1) : [];
        const renderReturnReport = (r: any) => {
          const scav =
            (data.scavengers ?? []).find((s: any) => s.id === r.scavenger_id || s.name === r.scavenger_name) ?? null;
          const portraitId = scavengerPortraitKey(scav);
          const logs: any[] = r.journey_logs ?? [];
          const statChanges = r.stat_changes ?? {};
          return (
            <article className="desk-slip return-report-card" key={r.id}>
              <div className="return-report-top">
                <SketchFrame
                  category="scavengers"
                  id={portraitId}
                  fallbackId="courier"
                  title={r.scavenger_name || 'Scavenger'}
                  subtitle={r.zone_name}
                  compact
                />
                <div className="return-report-summary">
                  <div className="card-head">
                    <h3>{r.scavenger_name}</h3>
                    <span className="status-tag is-ok">Đã về trạm</span>
                  </div>
                  <p className="meta-line">
                    Khu vực: <strong>{r.zone_name}</strong> · {Math.round(Number(r.duration_ms || 0) / 60000)} phút
                  </p>
                  <div className="return-stat-strip">
                    <span className={Number(statChanges.hp || 0) < 0 ? 'is-loss' : ''}>
                      Máu {Number(statChanges.hp || 0) >= 0 ? '+' : ''}{statChanges.hp ?? 0}
                    </span>
                    <span className={Number(statChanges.stamina || 0) < 0 ? 'is-loss' : ''}>
                      Thể lực {Number(statChanges.stamina || 0) >= 0 ? '+' : ''}{statChanges.stamina ?? 0}
                    </span>
                    {Number(statChanges.morale || 0) !== 0 && (
                      <span className={Number(statChanges.morale || 0) < 0 ? 'is-loss' : 'is-gain'}>
                        Tinh thần {Number(statChanges.morale || 0) >= 0 ? '+' : ''}{statChanges.morale}
                      </span>
                    )}
                    {Number(statChanges.radiation || 0) !== 0 && (
                      <span className={Number(statChanges.radiation || 0) > 0 ? 'is-loss' : 'is-gain'}>
                        Nhiễm xạ {Number(statChanges.radiation || 0) >= 0 ? '+' : ''}{statChanges.radiation}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="return-loot-block">
                <span className="sub-label">Chiến lợi phẩm</span>
                {r.loot_empty || !(r.loot?.length > 0) ? (
                  <p className="muted">Không thu được vật phẩm nào.</p>
                ) : (
                  <div className="candidate-cost-pills">
                    {(r.loot ?? []).map((x: any, idx: number) => (
                      <span key={`${x.item_id}-${idx}`} className="cost-pill has-icon is-gain">
                        <CraftOutputIcon itemId={x.item_id} label={itemLabel(x.item_id)} size="xs" />
                        <span>{itemLabel(x.item_id)} ×{x.qty}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {r.gained_gear?.length > 0 && (
                <div className="recovered-gear">
                  <strong>Trang bị thu được:</strong> {r.gained_gear.map((g: any) => `${g.name} (${GEAR_RARITY_LABELS[g.rarity] || g.rarity})`).join(', ')}
                </div>
              )}
              {r.recovered_gear?.length > 0 && (
                <div className="recovered-gear">
                  <strong>Di vật đã thu hồi:</strong> {r.recovered_gear.map((g: any) => g.name).join(', ')} (từ tín hiệu của {r.recovered_from})
                </div>
              )}

              {logs.length > 0 && (
                <details className="return-log-fold">
                  <summary>Xem nhật ký hành trình ({logs.length} mốc)</summary>
                  <ol className="journey-log">
                    {logs.map((log: any, i: number) => (
                      <li key={i}>
                        <time>{new Date(Number(log.at)).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>{' '}
                        {log.text}
                      </li>
                    ))}
                  </ol>
                </details>
              )}

              <div className="return-report-foot">
                <button
                  className="btn btn-sm"
                  type="button"
                  disabled={busyKey === `ack-${r.id}`}
                  onClick={() =>
                    onAction(`ack-${r.id}`, `/api/actions/expedition-report/${r.id}/ack`, {}, 'Đã lưu báo cáo hành trình vào sổ.')
                  }
                >
                  Đã xem · Lưu sổ
                </button>
              </div>
            </article>
          );
        };
        return (
          <section className="priority-group return-reports">
            <div className="group-title">Báo cáo chuyến đi vừa về ({returnReports.length})</div>
            {visibleReports.map(renderReturnReport)}
            {foldedReports.length > 0 && (
              <details className="offer-fold">
                <summary>Xem thêm {foldedReports.length} báo cáo chuyến đi khác</summary>
                {foldedReports.map(renderReturnReport)}
              </details>
            )}
          </section>
        );
      })()}

      {!hasUrgent && (
        <div className="empty-desk">
          <span className="status-tag is-ok">Ổn định</span>
          <p>Hiện chưa có sự vụ khẩn chờ ký — Trạm đang vận hành ổn định.</p>
        </div>
      )}

      {worldNewsReports.length > 0 && (
        <section className="priority-group world-news-reports">
          <div className="group-title">Phiếu kết quả xử lý Sóng ngắn ({worldNewsReports.length})</div>
          {worldNewsReports.map((r: any) => {
            const out = r.outcome ?? {};
            const choiceTitle = localizeSignalChoice(
              out.choiceId || r.resolved_choice_id,
              out.choiceLabel,
              r.choices,
              out.archetype
            );
            const deltas: Array<{ kind: string; text: string }> =
              Array.isArray(out.deltas) && out.deltas.length > 0
                ? out.deltas
                : [{ kind: 'info', text: 'Đã xử lý và ghi nhận vào sổ kiểm kê' }];
            const costDeltas = deltas.filter(d => d.kind === 'cost');
            const gainDeltas = deltas.filter(d => d.kind !== 'cost');
            const reqKey = `ack-news-${r.id}`;
            return (
              <article className="desk-slip news-result-card" key={r.id}>
                <div className="card-head">
                  <h3>Phiếu kết quả · {r.encounter_title || r.radio_headline}</h3>
                  <span className="status-tag is-ok">Đã xử lý</span>
                </div>
                <p className="meta-line">
                  Phương án: <strong>{choiceTitle}</strong>
                </p>
                {out.choiceFlavor && <p className="card-desc">{out.choiceFlavor}</p>}

                {costDeltas.length > 0 && (
                  <div className="news-delta-group">
                    <span className="news-delta-label">Tiêu hao</span>
                    <div className="news-delta-chips">
                      {costDeltas.map((d, idx) => (
                        <span key={idx} className="news-delta-chip is-cost">{d.text}</span>
                      ))}
                    </div>
                  </div>
                )}

                {gainDeltas.length > 0 && (
                  <div className="news-delta-group">
                    <span className="news-delta-label">Kết quả &amp; Thu được</span>
                    <div className="news-delta-chips">
                      {gainDeltas.map((d, idx) => (
                        <span key={idx} className={`news-delta-chip is-${d.kind || 'gain'}`}>{d.text}</span>
                      ))}
                    </div>
                  </div>
                )}

                <button
                  className="btn"
                  type="button"
                  disabled={busyKey === reqKey}
                  onClick={() =>
                    onAction(
                      reqKey,
                      `/api/actions/world-encounter/${r.id}/ack`,
                      {},
                      'Đã lưu phiếu kết quả sóng ngắn vào sổ.'
                    )
                  }
                >
                  Đã xem · Lưu sổ
                </button>
              </article>
            );
          })}
        </section>
      )}

      {worldNewsSignals.length > 0 && (
        <section className="priority-group">
          <div className="group-title">Tín hiệu Đài 09 · Kỳ ngộ ({worldNewsSignals.length})</div>
          {worldNewsSignals.map((sig: any) => {
            const isInProgress = sig.execution_status === 'IN_PROGRESS' || sig.resolves_at_utc_ms != null;
            if (isInProgress) {
              const started = Number(sig.started_at_utc_ms || simNowMs);
              const resolves = Number(sig.resolves_at_utc_ms || simNowMs);
              const totalMs = Math.max(1000, Number(sig.duration_sim_ms || resolves - started));
              const spentList: any[] = Array.isArray(sig.pending_spent) ? sig.pending_spent : [];
              return (
                <article className="desk-slip news-signal-card news-executing-card" key={sig.id}>
                  <div className="card-head">
                    <h3>{sig.encounter_title || sig.radio_headline}</h3>
                    <span className="status-tag is-warn">{sig.executing_label || 'Đang dò tọa độ / thu hồi'}</span>
                  </div>
                  <p className="meta-line">
                    Phương án đang triển khai:{' '}
                    <strong>{sig.active_choice_label || localizeSignalChoice(sig.active_choice_id, null, sig.choices)}</strong>
                  </p>
                  <div className="news-timer-box">
                    <div className="news-timer-row">
                      <span>Hoàn tất sau</span>
                      <strong className="news-timer-clock">
                        <LiveCountdown targetMs={resolves} simNowMs={simNowMs} timeScale={timeScale} syncedAtMs={syncedAtMs} realMode="small-parens" />
                      </strong>
                    </div>
                    <LiveProgress startedMs={started} targetMs={resolves} totalMs={totalMs} simNowMs={simNowMs} timeScale={timeScale} syncedAtMs={syncedAtMs} />
                  </div>
                  {spentList.length > 0 && (
                    <div className="news-delta-group">
                      <span className="news-delta-label">Đã trừ chi phí đầu vào</span>
                      <div className="news-delta-chips">
                        {spentList.map((d, idx) => (
                          <span key={idx} className="news-delta-chip is-cost">{formatSupplyDelta(d)}</span>
                        ))}
                      </div>
                    </div>
                  )}
                  <p className="meta-line muted">Vật tư sẽ tự động cộng vào kho &amp; lập phiếu kết quả khi đồng hồ về 00:00.</p>
                </article>
              );
            }

            const sigBlob = `${sig.encounter_title || ''} ${sig.radio_headline || ''} ${sig.encounter_body || ''}`.toLowerCase();
            const sigArt: { category: 'zones' | 'buildings'; id: string; label: string } =
              sigBlob.includes('bệnh viện') || sigBlob.includes('y tế') || sigBlob.includes('thuốc')
                ? { category: 'zones', id: 'field_hospital', label: 'Tín hiệu · Khu y tế' }
                : sigBlob.includes('biến áp') || sigBlob.includes('lưới điện') || sigBlob.includes('trạm điện')
                  ? { category: 'zones', id: 'power_substation', label: 'Tín hiệu · Trạm điện' }
                  : sigBlob.includes('cảng') || sigBlob.includes('container') || sigBlob.includes('bờ kênh') || sigBlob.includes('tàu')
                    ? { category: 'zones', id: 'container_port', label: 'Tín hiệu · Khu cảng & kênh' }
                    : sigBlob.includes('metro') || sigBlob.includes('đường hầm')
                      ? { category: 'zones', id: 'flooded_metro', label: 'Tín hiệu · Hầm ngầm' }
                      : sigBlob.includes('thí nghiệm') || sigBlob.includes('nghiên cứu') || sigBlob.includes('máy chủ')
                        ? { category: 'zones', id: 'research_lab', label: 'Tín hiệu · Khu nghiên cứu' }
                        : sigBlob.includes('tháp') || sigBlob.includes('ăng-ten') || sigBlob.includes('tần số')
                          ? { category: 'zones', id: 'broadcast_tower', label: 'Tín hiệu · Tháp phát sóng' }
                          : sigBlob.includes('chợ') || sigBlob.includes('ngân hàng') || sigBlob.includes('tài chính') || sigBlob.includes('kho')
                            ? { category: 'zones', id: 'abandoned_market', label: 'Tín hiệu · Khu thương mại cũ' }
                            : sigBlob.includes('tập thể') || sigBlob.includes('khu dân cư')
                              ? { category: 'zones', id: 'old_tenement', label: 'Tín hiệu · Khu dân cư cũ' }
                              : { category: 'buildings', id: 'radio_station', label: 'Tín hiệu · Đài Radio 09' };

            return (
              <article className="desk-slip news-signal-card" key={sig.id}>
                <div className="foreshadow-media-layout">
                  <SketchFrame
                    category={sigArt.category}
                    id={sigArt.id}
                    fallbackId="radio_station"
                    title={sig.encounter_title || sig.radio_headline}
                    subtitle={sigArt.label}
                    compact
                  />
                  <div className="foreshadow-media-body">
                    <span className="foreshadow-kicker">Tín hiệu Radio ngoài vùng · Kỳ ngộ tùy chọn</span>
                    <div className="card-head">
                      <h3>{sig.encounter_title || sig.radio_headline}</h3>
                      <span className="meta-note">{NEWS_SOURCE_LABELS[sig.source] || 'Sóng Đài 09'}</span>
                    </div>
                    <p className="desk-pitch">{sig.encounter_body}</p>
                    <p className="foreshadow-role-note">
                      Đài 09 bắt được tọa độ sự kiện ngoài vùng — chọn phương án bên dưới để xử lý (có thể tốn Điện &amp; thời gian, đổi lấy vật tư/manh mối) hoặc bỏ qua.
                    </p>
                  </div>
                </div>
                <div className="dossier-choice-stack">
                  {(sig.choices ?? []).map((c: any) => {
                    const reqKey = `news-${sig.id}-${c.id}`;
                    const mins = Number(c.duration_minutes ?? 0);
                    const durationTag = mins > 0 ? `${mins} phút` : 'Tức thì';
                    const choiceTitle = localizeSignalChoice(c.id, c.label, sig.choices, c.archetype);
                    const descText = [c.flavor, c.effect_note].filter(Boolean).join(' · ');
                    return (
                      <button
                        key={c.id}
                        type="button"
                        className={`dossier-choice-btn ${c.id === 'ignore' || c.id === 'log_signal' ? '' : 'is-primary'}`.trim()}
                        disabled={busyKey === reqKey}
                        onClick={() =>
                          onAction(
                            reqKey,
                            `/api/actions/world-encounter/${sig.id}/resolve`,
                            { choiceId: c.id },
                            `Đã chọn phương án: ${choiceTitle}.`
                          )
                        }
                      >
                        <span className="dossier-choice-top">
                          <span className="dossier-choice-title">{busyKey === reqKey ? 'Đang gửi lệnh...' : choiceTitle}</span>
                          <span className="dossier-choice-meta">{durationTag}</span>
                        </span>
                        {descText && <span className="dossier-choice-desc">{descText}</span>}
                      </button>
                    );
                  })}
                </div>
              </article>
            );
          })}
        </section>
      )}

      {/* 2. Khủng hoảng */}
      {wandererArrivals.length > 0 && (
        <section className="priority-group wanderer-arrivals">
          <div className="group-title">Người xin trú ngoài cửa hầm ({wandererArrivals.length})</div>
          {wandererArrivals.map((w: any) => {
            const cap = data.community ?? {};
            const full = Number(cap.living_count ?? 0) >= Number(cap.capacity ?? 4);
            const roleName = cap.roles_catalog?.[w.suggested_role]?.name || w.suggested_role;
            const remaining = <LiveCountdown targetMs={Number(w.expires_at_utc_ms)} simNowMs={simNowMs} timeScale={timeScale} syncedAtMs={syncedAtMs} prefix="Còn " realMode="priority" />;
            const giftText = Object.entries(w.gift_items ?? {})
              .map(([id, qty]) => `${itemLabel(id)} ×${qty}`)
              .join(', ');
            const acceptCostText = Object.entries(w.accept_cost ?? {})
              .map(([k, qty]) => `${itemLabel(k)} ×${qty}`)
              .join(' · ');
            const aidCostText = Object.entries(w.aid_cost ?? {})
              .map(([k, qty]) => `${itemLabel(k)} ×${qty}`)
              .join(' · ');
            const giftEntries = Object.entries(w.gift_items ?? {}) as [string, number][];
            return (
              <article className="desk-slip wanderer-card" key={w.id}>
                <div className="incident-scene-strip">
                  <SketchFrame
                    category="events"
                    id="wanderer_gate"
                    title="Người xin trú ngoài cửa hầm"
                    subtitle="Cửa thép Trạm 09 · Ngoài vành đai sương mù"
                  />
                </div>
                <div className="wanderer-card-top">
                  <SketchFrame
                    category="scavengers"
                    id={w.portrait_key || 'diverse_01'}
                    fallbackId="courier"
                    title={w.name}
                    subtitle={roleName}
                    compact
                  />
                  <div className="wanderer-card-info">
                    <div className="card-head">
                      <h3>{w.name} ({w.gender === 'female' ? 'Nữ' : 'Nam'} · {w.age} tuổi)</h3>
                      <span className="status-tag is-warn">Xin trú</span>
                    </div>
                    <p className="meta-line">
                      Sở trường: <strong>{roleName}</strong> · Hạn chờ: <strong>{remaining}</strong>
                    </p>
                    <p className="desk-pitch">“{w.story_pitch}”</p>
                    <dl className="desk-facts">
                      <div className="desk-fact-row">
                        <dt>Xuất thân</dt>
                        <dd>{w.origin}</dd>
                      </div>
                      {giftEntries.length > 0 && (
                        <div className="desk-fact-row">
                          <dt>Mang theo</dt>
                          <dd className="candidate-cost-pills">
                            {giftEntries.map(([id, qty]) => (
                              <span key={id} className="cost-pill has-icon is-gain">
                                <CraftOutputIcon itemId={id} label={itemLabel(id)} size="xs" />
                                <span>{itemLabel(id)} ×{qty}</span>
                              </span>
                            ))}
                          </dd>
                        </div>
                      )}
                    </dl>
                  </div>
                </div>
                <div className="dossier-choice-stack">
                  <button
                    type="button"
                    className="dossier-choice-btn is-primary"
                    disabled={full || busyKey === `wan-acc-${w.id}`}
                    onClick={() =>
                      onAction(
                        `wan-acc-${w.id}`,
                        `/api/actions/wanderers/${w.id}/resolve`,
                        { decision: 'ACCEPT' },
                        `Đã tiếp nhận ${w.name} vào cộng đồng Trạm 09.`,
                      )
                    }
                  >
                    <span className="dossier-choice-top">
                      <span className="dossier-choice-title">Tiếp nhận vào Trạm</span>
                      <span className="dossier-choice-meta">{full ? 'Đầy chỗ' : `${cap.living_count}/${cap.capacity}`}</span>
                    </span>
                    <span className="dossier-choice-desc">
                      {full ? `Đã đầy chỗ (${cap.living_count}/${cap.capacity})` : acceptCostText ? `Chi phí: ${acceptCostText}` : 'Không tốn vật tư kho'}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="dossier-choice-btn"
                    disabled={busyKey === `wan-aid-${w.id}`}
                    onClick={() =>
                      onAction(
                        `wan-aid-${w.id}`,
                        `/api/actions/wanderers/${w.id}/resolve`,
                        { decision: 'AID_AND_DECLINE' },
                        `Đã tiếp tế lương khô cho ${w.name} rồi tiễn rời đi.`,
                      )
                    }
                  >
                    <span className="dossier-choice-top">
                      <span className="dossier-choice-title">Tiếp tế lương khô rồi từ chối</span>
                      <span className="dossier-choice-meta">Nhân đạo</span>
                    </span>
                    <span className="dossier-choice-desc">{aidCostText ? `Chi phí: ${aidCostText}` : 'Không tốn vật tư kho'}</span>
                  </button>
                  <button
                    type="button"
                    className="dossier-choice-btn is-danger"
                    disabled={busyKey === `wan-rej-${w.id}`}
                    onClick={() =>
                      onAction(
                        `wan-rej-${w.id}`,
                        `/api/actions/wanderers/${w.id}/resolve`,
                        { decision: 'REJECT' },
                        `Đã từ chối tiếp nhận ${w.name}.`,
                      )
                    }
                  >
                    <span className="dossier-choice-top">
                      <span className="dossier-choice-title">Từ chối thẳng</span>
                      <span className="dossier-choice-meta">Không tốn phí</span>
                    </span>
                    <span className="dossier-choice-desc">Đóng cửa hầm, không tiêu hao vật tư kho.</span>
                  </button>
                </div>
              </article>
            );
          })}
        </section>
      )}

      {internalConflicts.length > 0 && (
        <section className="priority-group internal-conflicts">
          <div className="group-title">Xung đột nội bộ Trạm 09 ({internalConflicts.length})</div>
          {internalConflicts.map((cf: any) => {
            const resObjMap = new Map<string, any>(
              (data.community?.residents ?? []).map((r: any) => [r.id, r]),
            );
            const involvedResidents = (cf.involved_resident_ids ?? []).map((id: string) => {
              const r = resObjMap.get(id);
              return { id, name: r?.name || id, portrait: r?.portrait_key || null };
            });
            const extType = String(cf.external_link_type || '');
            const textBlob = `${cf.title || ''} ${cf.description || ''} ${cf.cause_summary || ''}`.toLowerCase();
            const mentionsRedCrow = textBlob.includes('quạ đỏ');
            const extIsNpc = Boolean(extType && npcs[extType]);
            const conflictArtCategory = extIsNpc || mentionsRedCrow ? 'npcs' : 'events';
            const conflictArtId = extIsNpc
              ? extType
              : mentionsRedCrow
                ? 'red_crow'
                : 'internal_conflict';
            const conflictArtTitle = extIsNpc
              ? (npcs[extType]?.name || cf.title)
              : mentionsRedCrow
                ? 'Quạ Đỏ · Tranh luận nội bộ'
                : (cf.category_label || 'Xung đột nội bộ Trạm 09');
            return (
              <article className="desk-slip conflict-card" key={cf.id}>
                <div className="conflict-media-layout">
                  <SketchFrame
                    category={conflictArtCategory}
                    id={conflictArtId}
                    fallbackId="living_quarters"
                    title={conflictArtTitle}
                    subtitle={cf.category_label || 'Xung đột nội bộ'}
                    compact
                  />
                  <div className="conflict-media-body">
                    <div className="card-head">
                      <h3>{cf.title}</h3>
                      <span className="stamp stamp-danger">{cf.category_label || cf.category}</span>
                    </div>
                    <p className="desk-pitch">{cf.description}</p>
                    <dl className="desk-facts">
                      <div className="desk-fact-row">
                        <dt>Nguyên nhân</dt>
                        <dd>{cf.cause_summary}</dd>
                      </div>
                      {involvedResidents.length > 0 && (
                        <div className="desk-fact-row">
                          <dt>Liên quan</dt>
                          <dd className="conflict-involved-list">
                            {involvedResidents.map((person: any) => (
                              <span key={person.id} className="conflict-person-chip">
                                {person.portrait && (
                                  <img
                                    className="conflict-person-avatar"
                                    src={resolvePortraitUrl(person.portrait)}
                                    alt=""
                                    loading="lazy"
                                  />
                                )}
                                <span>{person.name}</span>
                              </span>
                            ))}
                          </dd>
                        </div>
                      )}
                      {extType && (
                        <div className="desk-fact-row">
                          <dt>Liên kết ngoài</dt>
                          <dd><strong>{threats[extType]?.name || npcs[extType]?.name || extType}</strong></dd>
                        </div>
                      )}
                    </dl>
                  </div>
                </div>
                <div className="dossier-choice-stack">
                  {onOpenDialogue && (
                    <button
                      type="button"
                      className="dossier-choice-btn is-dialogue"
                      onClick={() =>
                        onOpenDialogue({
                          sessionType: 'CONFLICT_NEGOTIATION',
                          targetId: cf.id,
                          contextRefId: cf.id,
                          subtitle: `Hòa giải trực tiếp · ${cf.title}`,
                        })
                      }
                    >
                      <span className="dossier-choice-top">
                        <span className="dossier-choice-title">Đối thoại trực tiếp với hai phía</span>
                        <span className="dossier-choice-meta">Hòa giải</span>
                      </span>
                      <span className="dossier-choice-desc">
                        Lắng nghe trực tiếp nguyên nhân mâu thuẫn trước khi ra phán quyết.
                      </span>
                    </button>
                  )}
                  {(cf.options ?? []).map((opt: any) => {
                    const busyId = `conf-${cf.id}-${opt.id}`;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        className="dossier-choice-btn"
                        disabled={busyKey === busyId}
                        onClick={() =>
                          onAction(
                            busyId,
                            `/api/actions/conflicts/${cf.id}/resolve`,
                            { optionId: opt.id },
                            `Đã giải quyết xung đột "${cf.title}".`,
                          )
                        }
                      >
                        <span className="dossier-choice-top">
                          <span className="dossier-choice-title">{opt.label}</span>
                        </span>
                        <span className="dossier-choice-desc">{opt.summary}</span>
                      </button>
                    );
                  })}
                </div>
              </article>
            );
          })}
        </section>
      )}

      {socialEvents.length > 0 && (
        <section className="priority-group social-director-group" aria-label="Sự kiện Đời sống Boong-ke">
          <div className="group-title">Đời sống Boong-ke · Đạo diễn Xã hội ({socialEvents.length})</div>
          {socialEvents.map((ev: any) => {
            const tierLabels: Record<string, string> = { SMALL: 'GÓI NHỎ', MEDIUM: 'GÓI VỪA', LARGE: 'GÓI LỚN' };
            return (
              <article className="desk-slip social-event-card" key={ev.id}>
                <div className="conflict-media-layout">
                  <SketchFrame
                    category="events"
                    id="social_gathering"
                    fallbackId="internal_conflict"
                    title={ev.title}
                    subtitle="Đời sống Boong-ke Trạm 09"
                    compact
                  />
                  <div className="conflict-media-body">
                    <div className="card-head">
                      <h3>{ev.title}</h3>
                      <span className="status-tag is-steel">{ev.source === 'LLM' ? 'AI ĐỘC BẢN' : 'ĐỜI SỐNG'}</span>
                    </div>
                    <p className="desk-pitch">{ev.description}</p>
                    {(ev.featured_names ?? []).length > 0 && (
                      <p className="meta-line">Nhân vật liên quan: <strong>{ev.featured_names.join(', ')}</strong></p>
                    )}
                  </div>
                </div>
                <div className="dossier-choice-stack">
                  {(ev.options ?? []).map((opt: any) => {
                    const bKey = `sdir-${ev.id}-${opt.id}`;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        className="dossier-choice-btn"
                        disabled={busyKey === bKey}
                        onClick={() =>
                          void onAction(
                            bKey,
                            `/api/actions/social-events/${ev.id}/resolve`,
                            { optionId: opt.id },
                            `Đã phản hồi sự kiện "${ev.title}": ${opt.label}.`,
                          )
                        }
                      >
                        <span className="dossier-choice-top">
                          <span className="dossier-choice-title">{opt.label}</span>
                          <span className="dossier-choice-meta">{tierLabels[opt.budget_tier] || opt.budget_tier}</span>
                        </span>
                        <span className="dossier-choice-desc">{opt.summary}</span>
                      </button>
                    );
                  })}
                </div>
              </article>
            );
          })}
        </section>
      )}

      {foreshadowingAlerts.length > 0 && (
        <section className="priority-group foreshadowing-alerts">
          <div className="group-title">Cảnh báo sớm · Phòng ngừa trước ({foreshadowingAlerts.length})</div>
          {foreshadowingAlerts.map((t: any) => {
            const latestClue = t.clues?.[0];
            const costItems = Object.entries(t.mitigate_cost?.items ?? {}) as [string, number][];
            const costPower = Number(t.mitigate_cost?.power ?? 0);
            const pressurePct = Math.min(100, Math.round((Number(t.pressure || 0) / Math.max(1, Number(t.max_pressure || 150))) * 100));
            const isCritical = pressurePct >= 85;
            const busyId = `mitigate-${t.threat_system}`;
            return (
              <article className="desk-slip foreshadow-card" key={t.threat_system}>
                <div className="foreshadow-media-layout">
                  <SketchFrame
                    category="threats"
                    id={t.threat_system}
                    title={t.name}
                    subtitle="Mối đe dọa đang áp sát"
                    compact
                  />
                  <div className="foreshadow-media-body">
                    <span className="foreshadow-kicker">Cảnh báo tấn công · {t.name}</span>
                    <div className="card-head">
                      <h3>{latestClue?.title || `Dấu hiệu ${t.name}`}</h3>
                      <span className={`status-tag ${isCritical ? 'is-danger' : 'is-warn'}`}>
                        Áp lực {t.pressure}/{t.max_pressure}
                      </span>
                    </div>
                    <p className="desk-pitch">
                      {latestClue?.detail || `Áp lực từ ${t.name} đang tăng dần quanh Trạm 09.`}
                    </p>
                    <div className="foreshadow-pressure-wrap">
                      <div className="foreshadow-pressure-bar" aria-hidden="true">
                        <span
                          className={`foreshadow-pressure-fill ${isCritical ? 'is-critical' : ''}`}
                          style={{ width: `${pressurePct}%` }}
                        />
                      </div>
                      <p className="foreshadow-role-note">
                        Nếu áp lực chạm <strong>{t.max_pressure}</strong>, <strong>{t.name}</strong> sẽ mở đợt tấn công vào Trạm 09.
                      </p>
                    </div>
                  </div>
                </div>
                <div className="foreshadow-effect-box">
                  <strong>Tác dụng phòng ngừa sớm:</strong> Đẩy lùi <strong>-{t.mitigate_pressure_reduction} áp lực</strong> để trì hoãn tấn công và cộng thêm <strong>+{t.mitigate_pct_gain}%</strong> giảm thiệt hại vòng ngoài nếu giao tranh xảy ra <em>(đã chuẩn bị: {t.prepared_mitigation_pct}%)</em>.
                </div>
                <div className="foreshadow-action-row">
                  <div className="candidate-cost-pills">
                    {costItems.map(([itemId, qty]) => (
                      <span key={itemId} className="cost-pill has-icon">
                        <CraftOutputIcon itemId={itemId} label={itemLabel(itemId)} size="xs" />
                        <span>{itemLabel(itemId)} ×{qty}</span>
                      </span>
                    ))}
                    {costPower > 0 && (
                      <span className="cost-pill has-icon">
                        <CraftOutputIcon itemId="battery_cell" label="Điện" size="xs" />
                        <span>Điện ×{costPower}</span>
                      </span>
                    )}
                    {costItems.length === 0 && costPower === 0 && <span className="meta-note">Miễn phí</span>}
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busyKey === busyId}
                    onClick={() =>
                      onAction(
                        busyId,
                        `/api/actions/threat/${t.threat_system}/mitigate`,
                        {},
                        `Đã triển khai phòng ngừa sớm trước ${t.name}.`,
                      )
                    }
                  >
                    {busyKey === busyId ? 'Đang triển khai...' : 'Triển khai phòng ngừa sớm'}
                  </button>
                </div>
              </article>
            );
          })}
        </section>
      )}

      {crises.length > 0 && (
        <section className="priority-group">
          <div className="group-title">2. Khủng hoảng ({crises.length})</div>
          {crises.map(c => {
            const def = threats[c.threat_system];
            const threatName = def?.name || 'Mối đe dọa chưa rõ';
            const stage1Opts: any[] = c.stage_options?.[1]?.options ?? [];
            const isEscalated = Number(c.stage) === 2;
            const remaining = <LiveCountdown targetMs={Number(c.soft_deadline_utc_ms)} simNowMs={simNowMs} timeScale={timeScale} syncedAtMs={syncedAtMs} prefix="Còn " realMode="priority" />;

            return (
              <article className={`layered-folio crisis-card ${isEscalated ? 'is-stage-2' : 'is-stage-1'}`} key={c.id}>
                <div className="card-head">
                  <h3>{def?.crisis_title || threatName}</h3>
                  <span className={`stamp ${isEscalated ? 'stamp-danger' : 'stamp-warn'}`}>
                    {isEscalated ? 'GIAI ĐOẠN 2' : 'GIAI ĐOẠN 1'}
                  </span>
                </div>
                <SketchFrame
                  category="threats"
                  id={c.threat_system}
                  title={threatName}
                  subtitle={def?.crisis_description}
                  compact
                />
                <p className="card-desc">{def?.crisis_description || threatName}</p>
                <p className="meta-line">
                  Hạn xử lý: <strong>{remaining}</strong>
                </p>
                {data.station?.defense_preview && (
                  <div className="defense-layers-box">
                    <span>
                      <strong>Lớp 1 (Vòng ngoài):</strong> Phòng thủ {data.station.defense_preview.baseDefense}/{data.station.defense_preview.defenseMax}
                      {(() => {
                        const th = (data.threats ?? []).find((x: any) => x.threat_system === c.threat_system);
                        return th?.prepared_mitigation_pct ? ` · Giảm chấn ${th.prepared_mitigation_pct}%` : '';
                      })()}
                    </span>
                    <span>
                      <strong>Lớp 2 (Nội tuyến):</strong> {data.station.defense_preview.eligibleScavengerCount} Scavenger ở Trạm + {data.station.defense_preview.assignedGuardCount} Bảo vệ dân cư (Lực {data.station.defense_preview.activeForceBase} · Sàn an toàn ≥15 HP)
                    </span>
                  </div>
                )}

                {isEscalated && stage1Opts.length > 0 && (
                  <div className="expired-box">
                    <span className="stamp stamp-danger">HẾT HẠN (GIAI ĐOẠN 1)</span>
                    <div className="expired-list">
                      {stage1Opts.map(o => (
                        <s key={o.id}>{TACTIC_LABELS[o.id] || o.id}</s>
                      ))}
                    </div>
                  </div>
                )}

                <div className="dossier-choice-stack">
                  {(c.options ?? []).map((o: any) => {
                    const actionKey = o.action || o.id;
                    const label = TACTIC_LABELS[actionKey] || actionKey;
                    const costText = Object.entries(o.cost ?? {})
                      .filter(([, v]) => Number(v) > 0)
                      .map(([k, v]) => `${itemLabel(k)}: ${v}`)
                      .join(', ');
                    const reqKey = `crisis-${c.id}-${o.id}`;
                    return (
                      <button
                        key={o.id}
                        type="button"
                        className={`dossier-choice-btn ${actionKey === 'FIGHT' ? 'is-danger' : ''}`.trim()}
                        disabled={Boolean(o.locked) || busyKey === reqKey}
                        onClick={() =>
                          onAction(
                            reqKey,
                            `/api/actions/crisis/${c.id}/resolve`,
                            { optionId: o.id },
                            `Đã xử lý khủng hoảng "${def?.crisis_title || threatName}" bằng phương án ${label}.`
                          )
                        }
                      >
                        <span className="dossier-choice-top">
                          <span className="dossier-choice-title">{busyKey === reqKey ? 'Đang gửi lệnh...' : label}</span>
                          {o.locked && <span className="dossier-choice-meta">Đã khóa</span>}
                        </span>
                        <span className="dossier-choice-desc">{costText || 'Không tiêu hao vật tư trực tiếp'}</span>
                      </button>
                    );
                  })}
                </div>
              </article>
            );
          })}
        </section>
      )}

      {/* 3. Lệnh hiện trường chờ chỉ thị */}
      {waitingOrders.length > 0 && (
        <section className="priority-group">
          <div className="group-title">3. Chờ chỉ thị hiện trường ({waitingOrders.length})</div>
          {waitingOrders.map(e => {
            const scav = scavMap.get(String(e.scavenger_id ?? ''))
              ?? data.roster.scavengers.find((s: any) => s.name === e.scavenger_name)
              ?? null;
            const zone = zoneMap.get(e.zone_id);
            const trait = scav?.traits?.[0];
            const remaining = <LiveCountdown targetMs={Number(e.waiting_deadline_utc_ms)} simNowMs={simNowMs} timeScale={timeScale} syncedAtMs={syncedAtMs} prefix="Tự quyết sau: " realMode="priority" />;
            const waitingLabel = WAITING_TYPE_LABELS[e.waiting_type] || 'Chờ chỉ thị';
            const pendingEvent = e.pending_event ?? {};
            const enc = e.encounter_preview ?? null;
            const exposure = pendingEvent.threatExposure ?? {};
            const threatId = enc?.threatId || pendingEvent.threatId || Object.keys(exposure).sort((a,b) => Number(exposure[b]) - Number(exposure[a]))[0];
            const threatName = enc?.threatName || (threatId ? threats[threatId]?.name : null);
            const speciesName = enc?.speciesName || pendingEvent.speciesName || null;
            const legLabel = enc?.legLabel || (pendingEvent.leg === 'OUTBOUND' ? 'Trên đường đi' : pendingEvent.leg === 'RETURN' ? 'Trên đường về' : 'Tại điểm thám hiểm');
            const encounterTitle = pendingEvent.kind === 'ENCOUNTER'
              ? `Đụng độ ${speciesName || threatName || 'mối đe dọa chưa rõ'}`
              : pendingEvent.kind === 'BLIND_VAULT' ? 'Phát hiện Kho Bí Mật' : 'Sự cố hiện trường';
            const vaultEntry = e.vault_entry ?? null;
            const scavRarity = String(scav?.rarity || 'R');
            const stagedLoot: Array<{ item_id: string; qty: number }> = Array.isArray(e.field_loot_bag)
              ? e.field_loot_bag
              : Array.isArray(e.staged_loot)
                ? e.staged_loot
                : [];
            const stagedGear: Array<{ name?: string }> = Array.isArray(e.staged_gear) ? e.staged_gear : [];
            const totalBackpackQty = stagedLoot.reduce((sum, it) => sum + Number(it.qty || 0), 0) + stagedGear.length;
            const itemCatalog = data.catalogs?.items ?? {};

            if (pendingEvent.kind === 'BLIND_VAULT' && vaultEntry?.payload) {
              const vaultKindLabel =
                vaultEntry.kind === 'vault_lore_fragment'
                  ? 'Hộp đen nhật ký'
                  : vaultEntry.kind === 'vault_radio_signal'
                    ? 'Tín hiệu cứu hộ'
                    : 'Kho niêm phong';
              return (
                <article className="desk-slip order-card vault-order-card" key={e.id}>
                  <div className="card-head">
                    <h3>{zone?.name || 'Khu vực thực địa'} · {vaultKindLabel}</h3>
                    <span className="status-tag is-steel">Kho bí mật</span>
                  </div>
                  <SketchFrame
                    category="events"
                    id="sealed_vault"
                    fallbackId={zone?.id}
                    title={`${zone?.name || 'Khu vực thực địa'} · ${vaultKindLabel}`}
                    subtitle="Kỳ ngộ hiện trường"
                    className="vault-order-sketch"
                    compact
                  />
                  <p className="meta-line">
                    Nhân sự: <span className={`rarity-badge rarity-${scavRarity.toLowerCase()}`}>{scavRarity}</span>{' '}
                    <strong>{scav?.name || 'Chưa rõ'}</strong> · Máu <strong>{scav?.hp ?? '—'}/{scav?.max_hp ?? 100}</strong> · Xạ <strong>{scav?.radiation ?? 0}</strong> · {waitingLabel}
                  </p>
                  <p className="meta-line">
                    Thời gian chờ còn lại: <strong>{remaining}</strong>
                  </p>
                  <div className="encounter-backpack-box">
                    <div className="backpack-head">
                      <strong>Balo hiện đang mang</strong>
                      <span className="backpack-count">{totalBackpackQty > 0 ? `${totalBackpackQty} món dọc đường` : 'Chưa có hàng dọc đường'}</span>
                    </div>
                    {totalBackpackQty > 0 ? (
                      <div className="backpack-loot-chips">
                        {stagedLoot.map((it, idx) => (
                          <span key={`${it.item_id}-${idx}`} className="backpack-chip">
                            {itemLabel(it.item_id)} ×{it.qty}
                          </span>
                        ))}
                        {stagedGear.map((g, idx) => (
                          <span key={`gear-${idx}`} className="backpack-chip is-gear">
                            Trang bị: {g.name || 'Trang bị thực địa'}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="backpack-empty">Chưa thu gom thêm vật phẩm dọc đường · Chiến lợi phẩm chính của khu vực sẽ chốt khi về trạm.</p>
                    )}
                  </div>
                  <div className="vault-pages">
                    {(vaultEntry.payload.pages ?? []).map((p: string, idx: number) => (
                      <p key={idx}>{p}</p>
                    ))}
                  </div>
                  <p className="order-action-label">Chọn cách xử lý Kho Bí Mật:</p>
                  <div className="dossier-choice-stack">
                    {(vaultEntry.payload.choices ?? []).map((c: any) => {
                      const reqKey = `vault-order-${vaultEntry.id}-${c.id}`;
                      const hint = formatVaultChoiceHint(c.outcome);
                      const fatalRisk = Number(scav?.hp ?? 100) + Number(c.outcome?.hp_delta ?? 0) <= 0;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          className={`dossier-choice-btn ${fatalRisk ? 'is-danger' : 'is-primary'}`}
                          disabled={busyKey === reqKey}
                          onClick={() =>
                            onAction(
                              reqKey,
                              '/api/actions/vault/decode',
                              { entryId: vaultEntry.id, choiceId: c.id },
                              `Đã xử lý Kho Bí Mật: ${c.label}. ${scav?.name || 'Nhân sự'} đang quay về Trạm 09.`
                            )
                          }
                        >
                          <span className="dossier-choice-top">
                            <span className="dossier-choice-title">{busyKey === reqKey ? 'Đang mở niêm phong...' : c.label}</span>
                            <span className="dossier-choice-meta">{fatalRisk ? '⚠ Nguy cơ tử vong!' : 'Kho bí mật'}</span>
                          </span>
                          {hint && <span className="dossier-choice-desc">{hint}</span>}
                        </button>
                      );
                    })}
                  </div>
                </article>
              );
            }

            const scavPower = enc?.scavengerPower ?? scav?.effective_stats?.combat_power ?? scav?.base_combat_power ?? 20;
            const bagOpen = Boolean(openBags[e.id]);
            const canUseBaloCountermeasure = totalBackpackQty >= 1;
            return (
              <article className="desk-slip order-card order-card-compact" key={e.id}>
                <div className="card-head">
                  <div>
                    <h3>{zone?.name || 'Khu vực thực địa'}</h3>
                    <div className="order-timer-line">{remaining}</div>
                  </div>
                  <div className="card-head-badges">
                    <span className="leg-badge">{legLabel}</span>
                    <span className="stamp stamp-warn">CHỜ CHỈ THỊ</span>
                  </div>
                </div>
                <div className="vs-clash-wrap" aria-label={`Đối đầu ${scav?.name || 'Nhân sự'} với ${speciesName || threatName || 'Sinh vật thực địa'}`}>
                  <div className="vs-clash-banner">
                    <div className="vs-side-left">
                      <div className="vs-side-media">
                        <SketchFrame
                          category="scavengers"
                          id={scavengerPortraitKey(scav ?? { id: e.scavenger_id })}
                          fallbackId={scav?.background_id}
                          title={scav?.name || 'Nhân sự'}
                          subtitle={`Hạng ${scavRarity}`}
                          className="vs-clash-art"
                          compact
                        />
                      </div>
                    </div>
                    <div className="vs-side-right">
                      <div className="vs-side-media">
                        <SketchFrame
                          category="bestiary"
                          id={enc?.speciesId || threatId || 'mutant_beast'}
                          fallbackId={threatId || 'mutant_beast'}
                          title={speciesName || threatName || 'Sinh vật thực địa'}
                          subtitle={enc?.enemyRankLabel}
                          className="vs-clash-art"
                          compact
                        />
                      </div>
                    </div>
                    <svg className="vs-clash-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                      <defs>
                        <linearGradient id={`vs-grad-${e.id}`} x1="53%" y1="0%" x2="47%" y2="100%">
                          <stop offset="0%" stopColor="#ffe49e" />
                          <stop offset="45%" stopColor="#f3882c" />
                          <stop offset="75%" stopColor="#d63526" />
                          <stop offset="100%" stopColor="#ffe49e" />
                        </linearGradient>
                      </defs>
                      <line x1="53" y1="0" x2="47" y2="100" stroke="rgba(243,136,44,0.55)" strokeWidth="7" vectorEffect="non-scaling-stroke" />
                      <line x1="53" y1="0" x2="47" y2="100" stroke={`url(#vs-grad-${e.id})`} strokeWidth="2.6" vectorEffect="non-scaling-stroke" />
                    </svg>
                    <span className="vs-clash-badge" aria-hidden="true">VS</span>
                  </div>
                  <div className="vs-clash-strip">
                    <div className="vs-strip-side is-left">
                      <span className="vs-fighter-name-row">
                        <span className={`rarity-badge rarity-${scavRarity.toLowerCase()}`}>{scavRarity}</span>
                        <strong className="vs-fighter-name">{scav?.name || 'Chưa rõ'}</strong>
                      </span>
                      <span className="vs-fighter-sub">
                        Máu {scav?.hp ?? '—'}/{scav?.max_hp ?? 100} · Lực {scavPower}
                      </span>
                    </div>
                    <div className="vs-strip-center">
                      {enc && (
                        <span className={`matchup-pill ${enc.powerRatioLabel === 'Áp đảo' ? 'is-ok' : enc.powerRatioLabel === 'Bất lợi' ? 'is-danger' : 'is-warn'}`}>
                          {scavPower} vs {enc.threatRating} · {enc.powerRatioLabel}
                        </span>
                      )}
                      <span className="vs-fighter-sub">
                        Rủi ro {e.risk?.threatEstimate ?? '—'}/100 · {TRAIT_LABELS[trait] || 'Thực dụng'}
                      </span>
                    </div>
                    <div className="vs-strip-side is-right">
                      <span className="vs-fighter-name-row">
                        <strong className="vs-fighter-name">{speciesName || threatName || 'Sinh vật thực địa'}</strong>
                        {enc?.newlyDiscovered && <span className="status-tag is-ok">Mới</span>}
                      </span>
                      <span className="vs-fighter-sub">
                        {enc?.enemyRankLabel || threatName || 'Địch'} · Lực {enc?.threatRating ?? '—'}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="order-compact-intel">
                  {enc?.speciesWeakness && (
                    <p className="order-intel-line is-weakness">
                      <strong>Điểm yếu:</strong> {enc.speciesWeakness}
                      {enc.weaknessCounterActive && (
                        <span className="weakness-active-pill"> · ✓ Đã khắc chế: {enc.weaknessCounterLabel || 'Trang bị/Nghề phù hợp'}</span>
                      )}
                    </p>
                  )}
                  <div className="order-backpack-bar">
                    <button
                      type="button"
                      className="balo-toggle-btn"
                      aria-expanded={bagOpen}
                      onClick={() => toggleBag(e.id)}
                    >
                      <span>Balo đã loot: <strong>{totalBackpackQty} món</strong></span>
                      <span className="balo-caret" aria-hidden="true">{bagOpen ? '▴' : '▾'}</span>
                    </button>
                  </div>
                  {bagOpen && (
                    <div className="balo-dropdown-list">
                      {totalBackpackQty > 0 ? (
                        <div className="backpack-loot-chips">
                          {stagedLoot.map((it, idx) => (
                            <span key={`${it.item_id}-${idx}`} className="backpack-chip">
                              {itemLabel(it.item_id)} ×{it.qty}
                            </span>
                          ))}
                          {stagedGear.map((g, idx) => (
                            <span key={`gear-${idx}`} className="backpack-chip is-gear">
                              Trang bị: {g.name || 'Trang bị thực địa'}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="backpack-empty">Balo hiện chưa có vật tư.</p>
                      )}
                    </div>
                  )}
                </div>
                <div className="dossier-choice-stack">
                  {(threatId === 'roaming_raiders'
                    ? (['FIGHT', 'COUNTERMEASURE', 'RETREAT', 'NEGOTIATE'] as const)
                    : (['FIGHT', 'COUNTERMEASURE', 'RETREAT'] as const)
                  ).map(act => {
                    const reqKey = `order-${e.id}-${act}`;
                    const actPreview = enc?.actions?.[act] ?? null;
                    const disabled = busyKey === reqKey || (actPreview ? !actPreview.available : false);
                    const threatStateRow = (data.threats ?? []).find((t: any) => t.threat_system === threatId);
                    const curPressure = threatStateRow ? Number(threatStateRow.pressure ?? 0) : null;
                    const maxPressure = threatStateRow ? Number(threatStateRow.max_pressure ?? 150) : 150;
                    const pressureDropHint =
                      curPressure !== null
                        ? `-10 Áp lực ${threatName || 'đe dọa'} (${curPressure} → ${Math.max(0, curPressure - 10)}/${maxPressure})`
                        : `-10 Áp lực ${threatName || 'đe dọa'} lên Trạm`;
                    const summaryLine =
                      act === 'FIGHT'
                        ? actPreview?.rewardSummary || 'Giữ 100% balo + Thưởng độc quyền · Rủi ro HP & hao trang bị cao.'
                        : act === 'COUNTERMEASURE'
                          ? canUseBaloCountermeasure
                            ? actPreview?.rewardSummary || `Bỏ lại ~35% balo làm mồi nhử · Qua an toàn, ${pressureDropHint}.`
                            : 'Balo đang trống, cần ít nhất 1 món trong balo làm mồi nhử.'
                          : act === 'RETREAT'
                            ? actPreview?.rewardSummary || 'Bỏ lại toàn bộ 100% balo để rút thẳng về Trạm (-10 Thể lực).'
                            : actPreview?.disabledReason || actPreview?.rewardSummary || 'Nộp từ balo đổi đường đi an toàn, giữ phần còn lại.';
                    const toneCls =
                      act === 'FIGHT'
                        ? 'is-danger'
                        : act === 'NEGOTIATE'
                          ? 'is-dialogue'
                          : act === 'COUNTERMEASURE'
                            ? 'is-primary'
                            : '';
                    const metaTag =
                      act === 'FIGHT'
                        ? enc?.fightDefeatRisk ? '⚠ Bất lợi nặng' : 'Trực diện'
                        : act === 'COUNTERMEASURE'
                          ? enc?.counterDropPreview ? 'Cắt đuôi / Mồi nhử' : 'Đối sách'
                          : act === 'RETREAT'
                            ? Number(actPreview?.retreatLootKeepPct ?? 0) > 0
                              ? `Giữ ${actPreview.retreatLootKeepPct}% · Rút về`
                              : 'Rút về Trạm'
                            : actPreview?.freePass
                              ? 'Miễn phí (Quạ Đỏ)'
                              : 'Nộp từ balo';
                    return (
                      <button
                        key={act}
                        type="button"
                        className={`dossier-choice-btn ${toneCls} ${busyKey === reqKey ? 'is-pending' : ''}`.trim()}
                        disabled={disabled}
                        aria-busy={busyKey === reqKey}
                        onClick={() =>
                          onAction(
                            reqKey,
                            '/api/actions/order',
                            { expeditionId: e.id, action: act },
                            `Đã ban lệnh "${TACTIC_LABELS[act]}" cho ${scav?.name || 'tổ thám hiểm'}.`
                          )
                        }
                      >
                        <span className="dossier-choice-top">
                          <span className="dossier-choice-title">{busyKey === reqKey ? 'Đang gửi lệnh...' : TACTIC_LABELS[act]}</span>
                          <span className="dossier-choice-meta">{metaTag}</span>
                        </span>
                        <span className="dossier-choice-desc">{summaryLine}</span>
                      </button>
                    );
                  })}
                </div>
              </article>
            );
          })}
        </section>
      )}

      {/* 4. Báo cáo năm phần chờ phê duyệt */}
      {pendingDebriefs.length > 0 && (
        <section className="priority-group">
          <div className="group-title">4. Báo cáo năm phần chờ duyệt ({pendingDebriefs.length})</div>
          {pendingDebriefs.map(d => (
            <article className="layered-folio debrief-card" key={d.id}>
              <div className="card-head">
                <h3>Phiếu Tường Trình Tự Quyết</h3>
                <span className="stamp stamp-steel">CHỜ ĐÓNG DẤU</span>
              </div>
              <dl className="report-list">
                {Object.entries(d.report ?? {}).map(([k, v]) => (
                  <div key={k} className="report-row">
                    <dt>{REPORT_FIELD_LABELS[k] || k}</dt>
                    <dd>
                      {k === 'action_taken'
                        ? TACTIC_LABELS[String(v)] || String(v)
                        : k === 'initial_problem'
                          ? PROBLEM_LABELS[String(v)] || String(v)
                          : k === 'waited_hours'
                            ? `${Math.round(Number(v) * 10) / 10} giờ`
                            : k === 'outcome_and_consequences'
                              ? formatDebriefOutcome(v, data.catalogs?.items ?? {})
                              : typeof v === 'object'
                                ? formatDebriefOutcome(v, data.catalogs?.items ?? {})
                                : String(v)}
                    </dd>
                  </div>
                ))}
              </dl>
              <div className="stamp-actions">
                {(['APPROVE', 'REPRIMAND', 'DISMISS'] as const).map(decision => {
                  const info = FEEDBACK_LABELS[decision];
                  const reqKey = `debrief-${d.id}-${decision}`;
                  return (
                    <button
                      key={decision}
                      type="button"
                      className={`btn btn-stamp stamp-btn-${decision.toLowerCase()}`}
                      disabled={busyKey === reqKey}
                      onClick={() =>
                        onAction(
                          reqKey,
                          `/api/actions/debrief/${d.id}/feedback`,
                          { decision },
                          `Đã đóng dấu "${info.label}" lên báo cáo.`
                        )
                      }
                    >
                      <span>{info.label}</span>
                      <small>{info.effect}</small>
                    </button>
                  );
                })}
              </div>
            </article>
          ))}
        </section>
      )}

      {/* 5. Đề nghị từ NPC bên ngoài */}
      {npcOffers.length > 0 && (() => {
        const invMap = new Map<string, number>((data.inventory ?? []).map((i: any) => [i.item_id, Number(i.quantity)]));
        const renderOfferCard = (o: any) => {
          const npcDef = npcs[o.npc_id];
          const offerDef = npcDef?.offers?.find((x: any) => x.id === o.offer_id);
          const remaining = <LiveCountdown targetMs={Number(o.expires_at_utc_ms)} simNowMs={simNowMs} timeScale={timeScale} syncedAtMs={syncedAtMs} prefix="Còn " realMode="priority" />;
          const reqKey = `offer-${o.id}`;
          const giveEntries = Object.entries(o.effective_give ?? offerDef?.give ?? {}) as [string, number][];
          const receiveEntries = Object.entries(o.effective_receive ?? offerDef?.receive ?? {}) as [string, number][];
          const canAfford = giveEntries.every(([id, q]) => (invMap.get(id) ?? 0) >= Number(q));
          return (
            <article className="note-slip offer-card" key={o.id}>
              <div className="offer-card-layout">
                <SketchFrame
                  category="npcs"
                  id={o.npc_id}
                  title={npcDef?.name || 'Khách ngoài trạm'}
                  subtitle={npcDef?.role}
                  compact
                />
                <div className="offer-card-body">
                  <div className="card-head">
                    <h3>{npcDef?.name || 'Khách ngoài trạm'}</h3>
                    <span className={`status-tag ${o.negotiated ? 'is-ok' : 'is-steel'}`}>
                      {o.negotiated ? 'Đã thương lượng' : 'Giao dịch'}
                    </span>
                  </div>
                  {o.negotiation_note && <p className="meta-line offer-nego-note">{o.negotiation_note}</p>}
                  {giveEntries.length > 0 && receiveEntries.length > 0 ? (
                    <div className="offer-trade-visual" aria-label={offerDef?.label || 'Trao đổi vật tư'}>
                      <div className="offer-trade-side">
                        {giveEntries.map(([id, qty]) => {
                          const have = invMap.get(id) ?? 0;
                          const short = have < Number(qty);
                          return (
                            <span key={`g-${id}`} className={`cost-pill has-icon ${short ? 'is-short' : ''}`} title={`Giao ${itemLabel(id)} (có ${have})`}>
                              <CraftOutputIcon itemId={id} label={itemLabel(id)} size="xs" />
                              <span>{itemLabel(id)} ×{qty}{short ? ` (${have})` : ''}</span>
                            </span>
                          );
                        })}
                      </div>
                      <span className="offer-trade-arrow" aria-hidden="true">→</span>
                      <div className="offer-trade-side">
                        {receiveEntries.map(([id, qty]) => (
                          <span key={`r-${id}`} className="cost-pill has-icon is-gain" title={`Nhận ${itemLabel(id)}`}>
                            <CraftOutputIcon itemId={id} label={itemLabel(id)} size="xs" />
                            <span>{itemLabel(id)} ×{qty}</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <p className="card-desc">{offerDef?.label || 'Đề nghị trao đổi vật tư'}</p>
                  )}
                  <p className="meta-line">Hạn: <strong>{remaining}</strong></p>
                  <div className="dossier-choice-stack">
                    {onOpenDialogue && (
                      <button
                        type="button"
                        className="dossier-choice-btn is-dialogue"
                        onClick={() =>
                          onOpenDialogue({
                            sessionType: 'NPC_NEGOTIATION',
                            targetId: o.npc_id,
                            contextRefId: o.id,
                            portraitKey: o.npc_id,
                            subtitle: `Thương lượng sóng ngắn · ${npcDef?.name || o.npc_id}`,
                          })
                        }
                      >
                        <span className="dossier-choice-top">
                          <span className="dossier-choice-title">Thương lượng giá / đổi vật liệu</span>
                          <span className="dossier-choice-meta">{o.negotiated ? 'Đã có giá mới' : 'Sóng ngắn'}</span>
                        </span>
                        <span className="dossier-choice-desc">
                          {o.negotiated
                            ? 'Tiếp tục trao đổi hoặc chốt kèo mới ngay trong phòng đối thoại.'
                            : 'Mặc cả giảm nhẹ 1 món hoặc đề xuất đổi bằng vật tư tương đương có trong kho.'}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      className={`dossier-choice-btn ${canAfford ? 'is-primary' : ''}`.trim()}
                      disabled={busyKey === reqKey}
                      onClick={() =>
                        onAction(
                          reqKey,
                          `/api/actions/npc/${o.npc_id}/offer`,
                          { offerId: o.offer_id },
                          `Đã chấp nhận đề nghị từ ${npcDef?.name || 'NPC bên ngoài'}.`
                        )
                      }
                    >
                      <span className="dossier-choice-top">
                        <span className="dossier-choice-title">
                          {busyKey === reqKey ? 'Đang đổi...' : o.negotiated ? 'Chốt kèo sau thương lượng' : 'Chấp nhận trao đổi'}
                        </span>
                        <span className="dossier-choice-meta">{canAfford ? 'Đủ vật tư' : 'Thiếu hàng'}</span>
                      </span>
                      <span className="dossier-choice-desc">
                        {giveEntries.map(([id, q]) => `${itemLabel(id)} ×${q}`).join(', ')} → {receiveEntries.map(([id, q]) => `${itemLabel(id)} ×${q}`).join(', ')}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </article>
          );
        };
        const visibleOfferCount = hasCriticalUrgent ? 1 : 2;
        return (
          <section className="priority-group">
            <div className="group-title">5. Đề nghị từ NPC bên ngoài ({npcOffers.length})</div>
            {npcOffers.slice(0, visibleOfferCount).map(renderOfferCard)}
            {npcOffers.length > visibleOfferCount && (
              <details className="offer-fold">
                <summary>Xem thêm {npcOffers.length - visibleOfferCount} đề nghị khác</summary>
                {npcOffers.slice(visibleOfferCount).map(renderOfferCard)}
              </details>
            )}
          </section>
        );
      })()}
    </aside>
  );
});
