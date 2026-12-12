import React, { useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../lib/api';
import {
  ATTITUDE_LABELS,
  BUILDING_STATUS_LABELS,
  CONDITION_LABELS,
  LEADERSHIP_LABELS,
  STATUS_LABELS,
  TIER_LABELS,
  TRAIT_AUTONOMY_HINT,
  TRAIT_LABELS,
} from '../lib/i18n';
import { SketchFrame } from './SketchFrame';

export type DossierTab = 'station' | 'roster' | 'zones' | 'world';

interface ActivityDossierProps {
  data: any;
  activeTab: DossierTab;
  onSelectTab: (tab: DossierTab) => void;
  busyKey: string | null;
  onAction: (key: string, url: string, body: Record<string, any>, successMsg: string) => Promise<void>;
}

const ZONE_MAP_COORDS: Record<string, { x: number; y: number }> = {
  old_tenement: { x: 22, y: 30 },
  abandoned_market: { x: 45, y: 24 },
  field_hospital: { x: 30, y: 55 },
  power_substation: { x: 64, y: 38 },
  flooded_metro: { x: 48, y: 70 },
  container_port: { x: 78, y: 58 },
  research_lab: { x: 18, y: 78 },
  broadcast_tower: { x: 80, y: 22 },
};

export function ActivityDossier({
  data,
  activeTab,
  onSelectTab,
  busyKey,
  onAction,
}: ActivityDossierProps) {
  const res = data.station.resources;
  const scavengers: any[] = data.roster.scavengers ?? [];
  const idleScavengers = scavengers.filter(s => s.status === 'IDLE');
  const zones: any[] = data.zones ?? [];
  const activeExpeditions: any[] = (data.expeditions ?? []).filter(
    (e: any) => !['COMPLETED', 'FAILED_DEAD'].includes(e.phase)
  );
  const beacons: any[] = data.corpse_beacons ?? [];
  const buildingCat = data.catalogs?.buildings ?? {};
  const itemCat = data.catalogs?.items ?? {};
  const bgCat = data.catalogs?.backgrounds ?? {};
  const npcCat = data.catalogs?.npcs ?? {};

  const [selectedScavId, setSelectedScavId] = useState<string>(scavengers[0]?.id ?? '');
  const [selectedZoneId, setSelectedZoneId] = useState<string>(zones[0]?.id ?? '');
  const [dispatchScavId, setDispatchScavId] = useState<string>(idleScavengers[0]?.id ?? '');
  const [zoneView, setZoneView] = useState<'list' | 'map'>('list');
  const [riskPreview, setRiskPreview] = useState<any | null>(null);
  const [riskError, setRiskError] = useState<string>('');

  useEffect(() => {
    if (!scavengers.some(s => s.id === selectedScavId)) {
      setSelectedScavId(scavengers[0]?.id ?? '');
    }
  }, [scavengers, selectedScavId]);

  useEffect(() => {
    if (!idleScavengers.some(s => s.id === dispatchScavId)) {
      setDispatchScavId(idleScavengers[0]?.id ?? '');
    }
  }, [idleScavengers, dispatchScavId]);

  useEffect(() => {
    if (activeTab !== 'zones' || !selectedZoneId || !dispatchScavId) {
      setRiskPreview(null);
      return;
    }
    let alive = true;
    setRiskError('');
    apiRequest(`/api/risk?scavengerId=${encodeURIComponent(dispatchScavId)}&zoneId=${encodeURIComponent(selectedZoneId)}`)
      .then(r => {
        if (alive) setRiskPreview(r);
      })
      .catch(err => {
        if (alive) {
          setRiskPreview(null);
          setRiskError(err.message);
        }
      });
    return () => {
      alive = false;
    };
  }, [activeTab, selectedZoneId, dispatchScavId, res.food_stasis]);

  const selectedScav = scavengers.find(s => s.id === selectedScavId) ?? scavengers[0] ?? null;
  const selectedZone = zones.find(z => z.id === selectedZoneId) ?? zones[0] ?? null;
  const dispatchScav = idleScavengers.find(s => s.id === dispatchScavId) ?? null;
  const zoneById = useMemo(() => new Map(zones.map(z => [z.id, z])), [zones]);
  const scavById = useMemo(() => new Map(scavengers.map(s => [s.id, s])), [scavengers]);

  const renderScavengerDetail = (s: any) => {
    const trait = s.traits?.[0];
    const bgName = bgCat[s.background_id]?.name || 'Nhân sự Trạm 09';
    const gearText =
      (s.gear ?? []).length > 0
        ? s.gear.map((g: any) => `${g.name} (${g.durability}/${g.max_durability})`).join(', ')
        : 'Chưa mang trang bị';

    return (
      <div className="detail-panel">
        <SketchFrame
          category="scavengers"
          id={s.id}
          fallbackId={s.background_id}
          title={s.name}
          subtitle={bgName}
        />
        <div className="detail-meta">
          <div className="card-head">
            <h3>{s.name}</h3>
            <span className={`stamp ${s.status === 'IDLE' ? 'stamp-ok' : 'stamp-warn'}`}>
              {STATUS_LABELS[s.status] || s.status}
            </span>
          </div>
          <p className="detail-sub">{bgName}</p>
          <dl className="stat-grid">
            <div><dt>Máu</dt><dd>{s.hp} / 100</dd></div>
            <div><dt>Thể lực</dt><dd>{s.stamina} / 100</dd></div>
            <div><dt>Tinh thần</dt><dd>{s.morale} / 100</dd></div>
            <div><dt>Nhiễm xạ</dt><dd>{s.radiation}</dd></div>
          </dl>
          <p className="meta-line">
            Tính cách: <strong>{(s.traits ?? []).map((t: string) => TRAIT_LABELS[t] || t).join(', ')}</strong>
          </p>
          <p className="autonomy-note">
            Hết hạn chờ chỉ thị (12 giờ / 24 giờ): {TRAIT_AUTONOMY_HINT[trait] || 'Tự chọn phương án an toàn nhất.'}
          </p>
          <p className="meta-line">Trang bị: {gearText}</p>
        </div>
      </div>
    );
  };

  return (
    <section className="activity-dossier" aria-label="Hồ sơ hoạt động">
      <nav className="folder-tabs" aria-label="Nhóm hồ sơ">
        {(
          [
            ['station', 'Trạm 09'],
            ['roster', 'Đội ngũ'],
            ['zones', 'Khu vực'],
            ['world', 'Thế giới & Sổ cái'],
          ] as [DossierTab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`folder-tab ${activeTab === id ? 'is-active' : ''}`}
            aria-pressed={activeTab === id}
            onClick={() => onSelectTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>

      <div className="dossier-body">
        {activeTab === 'station' && (
          <div className="tab-section">
            <SketchFrame
              category="station"
              id="command_desk"
              title="Bàn chỉ huy Trạm 09"
              subtitle="Không gian hầm sinh tồn trung tâm"
            />
            <div className="section-toolbar">
              <h2>Công trình Trạm 09</h2>
              <div className="inline-actions">
                <button
                  type="button"
                  className="btn"
                  disabled={busyKey === 'fortify'}
                  onClick={() =>
                    onAction('fortify', '/api/actions/station/building', { action: 'fortify' }, 'Đã gia cố phòng thủ Trạm 09.')
                  }
                >
                  Gia cố phòng thủ
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={busyKey === 'heartbeat'}
                  onClick={() =>
                    onAction('heartbeat', '/api/actions/heartbeat', {}, 'Đã cập nhật nhịp sinh tồn của Trạm 09.')
                  }
                >
                  Chạy nhịp sinh tồn
                </button>
              </div>
            </div>

            {res.power_stasis && (
              <div className="lock-banner">
                <span className="stamp stamp-danger">KHÓA DO TÊ LIỆT ĐIỆN</span>
                <span>Cần hồi phục Điện lên từ 20 trở lên để nâng cấp công trình.</span>
              </div>
            )}

            <div className="cards-grid">
              {(data.station.buildings ?? []).map((b: any) => {
                const def = buildingCat[b.building_id];
                const name = def?.name || 'Công trình';
                const upgradeKey = `upgrade-${b.building_id}`;
                const repairKey = `repair-${b.building_id}`;
                const isMax = Number(b.level) >= 4;
                return (
                  <article className="card building-card" key={b.building_id}>
                    <SketchFrame category="buildings" id={b.building_id} title={name} compact />
                    <div className="card-head">
                      <h3>{name}</h3>
                      <span className="stamp stamp-steel">Cấp {b.level}/4</span>
                    </div>
                    <p className="meta-line">
                      Trạng thái: <strong>{BUILDING_STATUS_LABELS[b.status] || b.status}</strong>
                    </p>
                    <p className="meta-line">
                      Tình trạng: <strong>{CONDITION_LABELS[b.condition] || b.condition}</strong>
                    </p>
                    <div className="inline-actions">
                      <button
                        type="button"
                        className="btn"
                        disabled={Boolean(res.power_stasis) || isMax || busyKey === upgradeKey}
                        onClick={() =>
                          onAction(
                            upgradeKey,
                            '/api/actions/station/building',
                            { action: 'upgrade', buildingId: b.building_id },
                            `Đã nâng cấp ${name}.`
                          )
                        }
                      >
                        {isMax ? 'Đã tối đa' : res.power_stasis ? 'Khóa do Tê liệt' : 'Nâng cấp'}
                      </button>
                      {b.condition !== 'INTACT' && (
                        <button
                          type="button"
                          className="btn"
                          disabled={busyKey === repairKey}
                          onClick={() =>
                            onAction(
                              repairKey,
                              '/api/actions/station/building',
                              { action: 'repair', buildingId: b.building_id },
                              `Đã sửa chữa ${name}.`
                            )
                          }
                        >
                          Sửa chữa
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        )}

        {activeTab === 'roster' && (
          <div className="tab-section">
            <h2>Đội ngũ Trạm 09 ({scavengers.length})</h2>
            <div className="roster-layout">
              <div className="roster-list" role="listbox" aria-label="Danh sách nhân sự">
                {scavengers.map(s => {
                  const bgName = bgCat[s.background_id]?.name || 'Nhân sự';
                  const active = selectedScav?.id === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      className={`roster-item ${active ? 'is-selected' : ''}`}
                      onClick={() => setSelectedScavId(s.id)}
                    >
                      <SketchFrame
                        category="scavengers"
                        id={s.id}
                        fallbackId={s.background_id}
                        title={s.name}
                        compact
                        className="roster-thumb"
                      />
                      <span className="roster-item-info">
                        <strong>{s.name}</strong>
                        <small>{bgName}</small>
                        <small className="roster-status">{STATUS_LABELS[s.status] || s.status}</small>
                      </span>
                    </button>
                  );
                })}
              </div>
              {selectedScav && renderScavengerDetail(selectedScav)}
            </div>
          </div>
        )}

        {activeTab === 'zones' && (
          <div className="tab-section">
            <div className="section-toolbar">
              <h2>Khu vực thực địa (8 vùng)</h2>
              <button
                type="button"
                className="btn"
                onClick={() => setZoneView(v => (v === 'list' ? 'map' : 'list'))}
              >
                {zoneView === 'list' ? 'Xem bản đồ địa hình' : 'Xem danh sách'}
              </button>
            </div>

            {activeExpeditions.length > 0 && (
              <div className="card active-exp-box">
                <h3>Chuyến thám hiểm đang diễn ra ({activeExpeditions.length})</h3>
                <ul className="exp-list">
                  {activeExpeditions.map(e => (
                    <li key={e.id}>
                      <strong>{scavById.get(e.scavenger_id)?.name || 'Nhân sự'}</strong> →{' '}
                      <span>{zoneById.get(e.zone_id)?.name || 'Khu vực'}</span> ·{' '}
                      <span className="stamp stamp-warn">{STATUS_LABELS[e.phase] || e.phase}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {zoneView === 'map' && (
              <div className="survey-map" role="region" aria-label="Sơ đồ vị trí 8 khu vực">
                <div className="survey-map-grid">
                  {zones.map(z => {
                    const pos = ZONE_MAP_COORDS[z.id] ?? { x: 50, y: 50 };
                    const hasBeacon = beacons.some(b => b.zone_id === z.id);
                    const locked = Boolean(res.food_stasis) && z.tier >= 3;
                    const active = selectedZone?.id === z.id;
                    return (
                      <button
                        key={z.id}
                        type="button"
                        className={`map-pin ${active ? 'is-selected' : ''} ${locked ? 'is-locked' : ''}`}
                        style={{ left: `${pos.x}%`, top: `${pos.y}%` }}
                        onClick={() => setSelectedZoneId(z.id)}
                      >
                        <span className="pin-dot">{z.tier}</span>
                        <span className="pin-label">
                          {z.name}
                          {hasBeacon ? ' ✕' : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="zones-grid">
              {zones.map(z => {
                const locked = Boolean(res.food_stasis) && z.tier >= 3;
                const beacon = beacons.find(b => b.zone_id === z.id);
                const lootList = (z.loot_table ?? [])
                  .slice(0, 3)
                  .map((l: any) => itemCat[l.item_id]?.name || l.item_id)
                  .join(', ');
                const isSelected = selectedZone?.id === z.id;
                const estThreat = Math.round(
                  Object.values(z.threat_exposure ?? {}).reduce((a: number, v: any) => a + Number(v), 0)
                );

                return (
                  <article
                    key={z.id}
                    className={`card zone-card ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => setSelectedZoneId(z.id)}
                  >
                    <SketchFrame category="zones" id={z.id} title={z.name} compact />
                    <div className="card-head">
                      <h3>{z.name}</h3>
                      {locked && <span className="stamp stamp-danger">KHÓA DO TÊ LIỆT</span>}
                    </div>
                    <p className="zone-tier">{TIER_LABELS[z.tier] || `Cấp ${z.tier}`}</p>
                    <dl className="zone-facts">
                      <div><dt>Ước lượng rủi ro</dt><dd>{estThreat} điểm</dd></div>
                      <div><dt>Thời gian đi</dt><dd>{z.duration_min} phút</dd></div>
                      <div><dt>Chiến lợi phẩm</dt><dd>{lootList || 'Chưa ghi nhận'}</dd></div>
                    </dl>
                    {beacon && (
                      <p className="beacon-alert">✕ Tín hiệu thi thể: {beacon.scavenger_name} (có trang bị rơi)</p>
                    )}
                    <button
                      type="button"
                      className="btn"
                      onClick={ev => {
                        ev.stopPropagation();
                        setSelectedZoneId(z.id);
                      }}
                    >
                      {isSelected ? 'Đang chọn khu vực này' : 'Chọn khu vực'}
                    </button>
                  </article>
                );
              })}
            </div>

            {selectedZone && (
              <div className="card dispatch-panel">
                <h3>Xuất phát tới: {selectedZone.name}</h3>
                <p className="meta-line">{TIER_LABELS[selectedZone.tier] || `Cấp ${selectedZone.tier}`}</p>
                {idleScavengers.length === 0 ? (
                  <p className="muted">Hiện không có nhân sự rảnh tại trạm.</p>
                ) : (
                  <>
                    <label className="field-label" htmlFor="dispatch-scav-select">
                      Chọn nhân sự xuất phát
                    </label>
                    <select
                      id="dispatch-scav-select"
                      className="field-select"
                      value={dispatchScavId}
                      onChange={e => setDispatchScavId(e.target.value)}
                    >
                      {idleScavengers.map(s => (
                        <option key={s.id} value={s.id}>
                          {s.name} — {bgCat[s.background_id]?.name || 'Nhân sự'}
                        </option>
                      ))}
                    </select>

                    {dispatchScav && (
                      <div className="dispatch-summary">
                        <p>
                          <strong>{dispatchScav.name}</strong> — {bgCat[dispatchScav.background_id]?.name || 'Nhân sự'} | Máu:{' '}
                          <strong>{dispatchScav.hp}/100</strong> | Tính cách:{' '}
                          <strong>{(dispatchScav.traits ?? []).map((t: string) => TRAIT_LABELS[t] || t).join(', ')}</strong>
                        </p>
                        <p className="autonomy-note">
                          Hết hạn chờ 12 giờ sẽ ưu tiên:{' '}
                          {TRAIT_AUTONOMY_HINT[dispatchScav.traits?.[0]] || 'Tự quyết theo tình hình thực tế'}
                        </p>
                      </div>
                    )}

                    {riskError && <p className="inline-error">{riskError}</p>}
                    {riskPreview && (
                      <div className="risk-box">
                        <div>
                          Ước lượng rủi ro thực tế (đã tính thời tiết &amp; trang bị):{' '}
                          <strong>{riskPreview.threatEstimate} / 100</strong>
                        </div>
                        <div>
                          Thời gian chuyến đi: <strong>{riskPreview.durationMin} phút</strong> · Trần thể lực:{' '}
                          <strong>{riskPreview.staminaCap}</strong>
                        </div>
                        <div>
                          Đối sách khắc chế:{' '}
                          <strong>{riskPreview.countermeasureAvailable ? 'Có sẵn vật tư' : 'Chưa có sẵn'}</strong>
                        </div>
                      </div>
                    )}

                    {res.food_stasis && selectedZone.tier >= 3 && (
                      <div className="lock-banner">
                        <span className="stamp stamp-danger">KHÓA DO TÊ LIỆT LƯƠNG THỰC</span>
                        <span>Cần hồi phục Lương thực lên từ 20 trở lên để cử đi khu vực cấp 3–4.</span>
                      </div>
                    )}

                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={
                        !dispatchScavId ||
                        Boolean(riskPreview?.blocked) ||
                        (Boolean(res.food_stasis) && selectedZone.tier >= 3) ||
                        busyKey === 'dispatch'
                      }
                      onClick={() =>
                        onAction(
                          'dispatch',
                          '/api/actions/dispatch',
                          { scavengerId: dispatchScavId, zoneId: selectedZone.id },
                          `Đã cử ${dispatchScav?.name || 'nhân sự'} xuất phát tới ${selectedZone.name}.`
                        )
                      }
                    >
                      {busyKey === 'dispatch' ? 'Đang gửi lệnh xuất phát...' : 'Cử đi thám hiểm'}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {activeTab === 'world' && (
          <div className="tab-section">
            <h2>Sáu phong cách lãnh đạo</h2>
            <div className="card">
              {Object.entries(data.leadership_profile ?? {}).map(([k, v]) => (
                <div className="bar-row" key={k}>
                  <span>{LEADERSHIP_LABELS[k] || k}</span>
                  <div className="bar-track">
                    <span className="bar-fill" style={{ width: `${Math.min(100, Number(v) * 12)}%` }} />
                  </div>
                  <strong>{String(v)}</strong>
                </div>
              ))}
            </div>

            <h2>Nhân vật bên ngoài (NPC)</h2>
            <div className="cards-grid">
              {(data.external_npcs ?? []).map((n: any) => {
                const def = npcCat[n.npc_id];
                const zoneName = zoneById.get(n.current_zone_id)?.name || 'Đang di chuyển';
                return (
                  <article className="card npc-card" key={n.npc_id}>
                    <SketchFrame
                      category="npcs"
                      id={n.npc_id}
                      title={def?.name || 'Khách ngoài trạm'}
                      subtitle={def?.role}
                      compact
                    />
                    <h3>{def?.name || 'Khách ngoài trạm'}</h3>
                    <p className="detail-sub">{def?.role || 'Người sống sót độc lập'}</p>
                    <p className="meta-line">
                      Thái độ: <strong>{ATTITUDE_LABELS[n.attitude] || n.attitude}</strong> · Tin cậy:{' '}
                      <strong>{n.trust_score}</strong>
                    </p>
                    <p className="meta-line">Vị trí hiện tại: {zoneName}</p>
                  </article>
                );
              })}
            </div>

            <h2>Kho vật tư</h2>
            <div className="inventory-grid">
              {(data.inventory ?? []).map((i: any) => (
                <div className="inventory-chip" key={i.item_id}>
                  <span>{itemCat[i.item_id]?.name || i.item_id}</span>
                  <strong>{i.quantity}</strong>
                </div>
              ))}
            </div>

            <h2>Kho bí mật &amp; Băng ghi âm</h2>
            <div className="card">
              {(data.blind_vault ?? []).length === 0 && (data.story_tapes ?? []).length === 0 ? (
                <p className="muted">Chưa ghi nhận kho bí mật hoặc băng ghi âm nào được giải mã.</p>
              ) : (
                <>
                  {(data.blind_vault ?? []).map((v: any) => (
                    <p key={v.id}>Kho bí mật ({v.status === 'CLAIMED' ? 'Đã mở' : 'Đã phát hiện'})</p>
                  ))}
                  {(data.story_tapes ?? []).map((t: any) => (
                    <p key={t.tape_id}>Băng ghi âm: {t.lore_text}</p>
                  ))}
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
