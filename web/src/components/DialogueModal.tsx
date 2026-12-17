import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { apiRequest } from '../lib/api';
import { resolvePortraitUrl } from '../assets/resolver';
import { CraftOutputIcon } from './CraftOutputIcon';
import { localizeItemOrResource } from '../lib/i18n';

export type DialogueSessionType =
  | 'CASE_INTERROGATION'
  | 'ULTIMATUM_NEGOTIATION'
  | 'CONFLICT_NEGOTIATION'
  | 'NPC_NEGOTIATION'
  | 'RESIDENT_CHAT'
  | 'SCAVENGER_CHAT';

export interface DialogueOpenRequest {
  sessionType: DialogueSessionType;
  targetId: string;
  contextRefId?: string | null;
  portraitKey?: string;
  subtitle?: string;
}

interface DialogueModalProps {
  request: DialogueOpenRequest | null;
  onClose: () => void;
  onRefresh: (force?: boolean) => Promise<void>;
  onFeedback: (type: 'ok' | 'err', msg: string) => void;
}

const SESSION_TITLE: Record<DialogueSessionType, string> = {
  CASE_INTERROGATION: 'THẨM VẤN ĐỐI CHẤT',
  ULTIMATUM_NEGOTIATION: 'THƯƠNG LƯỢNG TỐI HẬU THƯ',
  CONFLICT_NEGOTIATION: 'HÒA GIẢI XUNG ĐỘT',
  NPC_NEGOTIATION: 'THƯƠNG LƯỢNG SÓNG NGẮN',
  RESIDENT_CHAT: 'TRÒ CHUYỆN CƯ DÂN',
  SCAVENGER_CHAT: 'TRÒ CHUYỆN SCAVENGER',
};

// Defensive sanitization also hides markers persisted by older turns.
function displayDialogueText(raw: unknown): string {
  return String(raw ?? '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/\[DELTA:\s*(?:s\s*[:=]\s*)?-?\d+\s*,\s*(?:p\s*[:=]\s*)?-?\d+\s*\]/gi, '')
    .replace(/\[SUGGEST:\s*[^\]]*\]/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function DialogueModal({ request, onClose, onRefresh, onFeedback }: DialogueModalProps) {
  const [session, setSession] = useState<any | null>(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closingDeal, setClosingDeal] = useState(false);
  const [streamingUserMsg, setStreamingUserMsg] = useState<string | null>(null);
  const [streamingReply, setStreamingReply] = useState('');
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [lastEffectNote, setLastEffectNote] = useState('');
  const [showMemories, setShowMemories] = useState(false);
  const [showStockDrawer, setShowStockDrawer] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!request) {
      setSession(null);
      setInput('');
      setError('');
      setLastEffectNote('');
      setShowMemories(false);
      setShowStockDrawer(false);
      return;
    }
    let alive = true;
    setLoading(true);
    setError('');
    setLastEffectNote('');
    apiRequest('/api/actions/dialogue/open', {
      method: 'POST',
      body: {
        sessionType: request.sessionType,
        targetId: request.targetId,
        contextRefId: request.contextRefId ?? null,
      },
    })
      .then((res: any) => {
        if (!alive) return;
        setSession(res);
      })
      .catch((err: any) => {
        if (!alive) return;
        setError(err.message || 'Không thể mở phiên đối thoại.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [request?.sessionType, request?.targetId, request?.contextRefId]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [session?.messages?.length, streamingReply]);

  if (!request) return null;

  const isClosed = session?.status === 'CLOSED';
  const turnsUsed = Number(session?.turn_count ?? 0);
  const maxTurns = Number(session?.max_turns ?? 8);
  const memories: any[] = session?.memories ?? [];
  const activeOffer = session?.active_offer ?? null;

  const applyTurnResult = (res: any) => {
    setSession(res.session);
    setInput('');
    if (res.effect_summary) {
      setLastEffectNote(`Kết quả: ${res.effect_summary}`);
    } else if (res.stat_effect_applied && res.stat_delta) {
      setLastEffectNote(
        res.session.session_type === 'ULTIMATUM_NEGOTIATION'
          ? `Thương lượng thành công: Bất mãn ${res.stat_delta}%`
          : `Kết quả sau cuộc gặp: ${res.stat_delta > 0 ? `+${res.stat_delta}` : res.stat_delta} (giới hạn 1 lần/ngày)`,
      );
    } else if (res.bargain_applied && res.bargain_note) {
      setLastEffectNote(`Đã chốt điều kiện mới: ${res.bargain_note}`);
    } else if (res.auto_closed) {
      setLastEffectNote('Cuộc trò chuyện đã kết thúc và được tóm tắt vào trí nhớ của nhân vật.');
    }
    if (res.stat_effect_applied || res.bargain_applied || res.auto_closed) {
      void onRefresh(true);
    }
  };

  const handleSend = async (rawText?: string) => {
    const text = (rawText ?? input).trim();
    if (!text || !session || isClosed || sending) return;
    setSending(true);
    setError('');
    setStreamingUserMsg(text);
    setStreamingReply('');
    setInput('');
    try {
      const resp = await fetch(`/api/actions/dialogue/${session.id}/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ message: text }),
      });

      if (!resp.ok || !resp.body) {
        // Fallback to classic JSON endpoint
        const res: any = await apiRequest(`/api/actions/dialogue/${session.id}/message`, {
          method: 'POST',
          body: { message: text },
        });
        applyTurnResult(res);
        return;
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buf = '';
      let doneResult: any = null;
      let streamErr: string | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          try {
            const evt = JSON.parse(trimmed.slice(5).trim());
            if (evt.type === 'delta' && evt.text) {
              setStreamingReply((prev) => prev + String(evt.text));
            } else if (evt.type === 'done' && evt.result) {
              doneResult = evt.result;
            } else if (evt.type === 'error') {
              streamErr = evt.message || 'Lỗi kết nối đối thoại.';
            }
          } catch {
            // ignore partial JSON line
          }
        }
      }

      if (streamErr) {
        setError(streamErr);
      } else if (doneResult) {
        applyTurnResult(doneResult);
      }
    } catch (err: any) {
      setError(err.message || 'Gửi tin nhắn thất bại.');
    } finally {
      setStreamingUserMsg(null);
      setStreamingReply('');
      setSending(false);
    }
  };

  const handleCloseNpcDeal = async () => {
    if (!activeOffer || closingDeal) return;
    setClosingDeal(true);
    setError('');
    try {
      await apiRequest(`/api/actions/npc/${activeOffer.npc_id}/offer`, {
        method: 'POST',
        body: { offerId: activeOffer.offer_id },
      });
      onFeedback('ok', `Đã chốt kèo mới với ${session?.target_name}: Giao ${activeOffer.give_text} → Nhận ${activeOffer.receive_text}.`);
      await onRefresh(true);
      onClose();
    } catch (err: any) {
      setError(err.message || 'Chốt kèo thất bại — kiểm tra lại vật tư trong kho.');
    } finally {
      setClosingDeal(false);
    }
  };

  const handleDismiss = () => {
    const keepOpenOnDismiss =
      session?.session_type === 'NPC_NEGOTIATION' ||
      session?.session_type === 'ULTIMATUM_NEGOTIATION' ||
      session?.session_type === 'CONFLICT_NEGOTIATION' ||
      session?.session_type === 'CASE_INTERROGATION';

    if (session && !isClosed && turnsUsed > 0 && !closing && !keepOpenOnDismiss) {
      // Auto-summarize casual resident/scavenger chat into memory when closing
      void apiRequest(`/api/actions/dialogue/${session.id}/close`, {
        method: 'POST',
        body: {},
      })
        .then(() => onRefresh(true))
        .catch(() => {
          /* ignore background close failure */
        });
    } else if (session && (turnsUsed > 0 || session?.active_offer?.negotiated)) {
      // Keep active negotiation/interrogation session OPEN so reopening resumes it, and sync outer PriorityDesk state
      void onRefresh(true);
    }
    onClose();
  };

  const portraitSrc = request.portraitKey
    ? resolvePortraitUrl(request.portraitKey)
    : null;

  const modalContent = (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Phòng đối thoại ${session?.target_name || ''}`}
      onClick={handleDismiss}
    >
      <div className="modal-card dialogue-modal" onClick={(e) => e.stopPropagation()}>
        <div className="dialogue-modal-head">
          <div className="dialogue-head-id">
            {portraitSrc && (
              <img
                className="dialogue-avatar"
                src={portraitSrc}
                alt={session?.target_name || ''}
                loading="lazy"
              />
            )}
            <div>
              <span className="stamp">{SESSION_TITLE[request.sessionType]}</span>
              <h3>{session?.target_name || 'Đang nối sóng...'}</h3>
              {request.subtitle && <p className="meta-line">{request.subtitle}</p>}
            </div>
          </div>
          <div className="dialogue-head-actions">
            {session && (
              <span className={`status-tag ${isClosed ? '' : turnsUsed >= maxTurns - 2 ? 'is-warn' : 'is-ok'}`}>
                {isClosed ? 'Đã khép' : `Lượt ${turnsUsed}/${maxTurns}`}
              </span>
            )}
            <button type="button" className="btn btn-sm" onClick={handleDismiss} aria-label="Đóng phòng đối thoại">
              Đóng ×
            </button>
          </div>
        </div>

        {memories.length > 0 && (
          <div className="dialogue-memories-bar">
            <button
              type="button"
              className="btn-link"
              onClick={() => setShowMemories((v) => !v)}
            >
              {showMemories ? 'Ẩn Ký ức nhân vật ▴' : `Xem Ký ức nhân vật (${memories.length}/10) ▾`}
            </button>
            {showMemories && (
              <ul className="dialogue-memory-list">
                {memories.map((m: any) => (
                  <li key={m.id} className={m.core ? 'is-core' : ''}>
                    <span className={`status-tag ${m.core ? 'is-warn' : ''}`}>
                      {m.core ? 'Khắc cốt' : 'Gần đây'}
                    </span>{' '}
                    <span>{m.text}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="dialogue-messages" ref={listRef}>
          {loading ? (
            <p className="meta-line">Đang mở kênh đối thoại...</p>
          ) : (
            (session?.messages ?? []).map((m: any) => (
              <div
                key={m.id}
                className={`dialogue-bubble ${
                  m.sender === 'COMMANDER'
                    ? 'is-commander'
                    : m.sender === 'CHARACTER'
                      ? 'is-character'
                      : 'is-system'
                }`}
              >
                {m.sender !== 'SYSTEM' && (
                  <span className="dialogue-sender">
                    {m.sender === 'COMMANDER' ? 'Trạm trưởng' : session?.target_name}
                  </span>
                )}
                <p>{displayDialogueText(m.content)}</p>
              </div>
            ))
          )}
          {streamingUserMsg && (
            <div className="dialogue-bubble is-commander">
              <span className="dialogue-sender">Trạm trưởng</span>
              <p>{streamingUserMsg}</p>
            </div>
          )}
          {sending && (
            <div className="dialogue-bubble is-character is-streaming">
              <span className="dialogue-sender">{session?.target_name || 'Đang hồi âm'}</span>
              <p>
                {displayDialogueText(streamingReply) || 'Đang truyền sóng...'}
              </p>
            </div>
          )}
        </div>

        {activeOffer && activeOffer.status === 'ACTIVE' && (() => {
          const stockList: Array<{ item_id: string; name: string; quantity: number }> = activeOffer.inventory_stock ?? [];
          const stockMap = new Map(stockList.map((s) => [s.item_id, Number(s.quantity)]));
          const giveEntries = Object.entries(activeOffer.effective_give ?? {}) as [string, number][];
          const recvEntries = Object.entries(activeOffer.effective_receive ?? {}) as [string, number][];
          const npcAvatarSrc = resolvePortraitUrl(activeOffer.npc_id);
          const stationThumbSrc = '/assets/sketches/station/command_desk.webp?v=2';
          return (
            <div className={`dialogue-offer-bar ${activeOffer.negotiated ? 'is-negotiated' : ''}`}>
              <div className="dialogue-offer-top-row">
                <span className={`status-tag ${activeOffer.negotiated ? 'is-ok' : 'is-steel'}`}>
                  {activeOffer.negotiated ? 'KÈO MỚI SAU THƯƠNG LƯỢNG' : 'KÈO HIỆN TẠI'}
                </span>
                <button
                  type="button"
                  className="btn-link dialogue-stock-toggle"
                  onClick={() => setShowStockDrawer((v) => !v)}
                >
                  {showStockDrawer ? 'Ẩn Kho vật tư Trạm ▴' : `Xem Kho vật tư Trạm (${stockList.length} loại) ▾`}
                </button>
              </div>

              <div className="dialogue-trade-sides">
                <div className="dialogue-trade-party is-station">
                  <img className="dialogue-party-thumb" src={stationThumbSrc} alt="Trạm 09" />
                  <div className="dialogue-party-body">
                    <span className="dialogue-party-label">Trạm 09 đưa ra</span>
                    <div className="dialogue-party-items">
                      {giveEntries.map(([id, qty]) => {
                        const have = stockMap.get(id) ?? 0;
                        const short = have < Number(qty);
                        return (
                          <span key={`dg-${id}`} className={`cost-pill has-icon ${short ? 'is-short' : 'is-ok'}`}>
                            <CraftOutputIcon itemId={id} label={localizeItemOrResource(id)} size="xs" />
                            <span>{localizeItemOrResource(id)} ×{qty} ({have})</span>
                          </span>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <span className="dialogue-trade-swap-icon" aria-hidden="true">⇄</span>

                <div className="dialogue-trade-party is-npc">
                  <img className="dialogue-party-thumb" src={npcAvatarSrc} alt={session?.target_name || 'NPC'} />
                  <div className="dialogue-party-body">
                    <span className="dialogue-party-label">{session?.target_name || 'NPC'} đưa lại</span>
                    <div className="dialogue-party-items">
                      {recvEntries.map(([id, qty]) => (
                        <span key={`dr-${id}`} className="cost-pill has-icon is-gain">
                          <CraftOutputIcon itemId={id} label={localizeItemOrResource(id)} size="xs" />
                          <span>{localizeItemOrResource(id)} ×{qty}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {showStockDrawer && (
                <div className="dialogue-stock-drawer">
                  <p className="meta-note">Bấm vào 1 món trong kho Trạm để điền nhanh đề xuất đổi món đó:</p>
                  {stockList.length === 0 ? (
                    <p className="meta-line">Kho vật tư Trạm 09 hiện đang trống.</p>
                  ) : (
                    <div className="dialogue-stock-chips">
                      {stockList.map((it) => (
                        <button
                          key={it.item_id}
                          type="button"
                          className="dialogue-stock-chip"
                          disabled={sending}
                          onClick={() => {
                            setInput(`Kho Trạm không đủ món kia, tôi đổi bằng ${it.name} (đang có ${it.quantity}) thay thế được không?`);
                            setShowStockDrawer(false);
                          }}
                        >
                          <CraftOutputIcon itemId={it.item_id} label={it.name} size="xs" />
                          <span>{it.name} ×{it.quantity}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="dialogue-offer-foot">
                <small className="meta-note">
                  {activeOffer.negotiation_note
                    ? activeOffer.negotiation_note
                    : activeOffer.can_afford
                      ? 'Kho Trạm đã đủ vật tư để chốt kèo này.'
                      : 'Kho Trạm chưa đủ món yêu cầu — mở Kho vật tư bên trên để đề xuất đổi món khác.'}
                </small>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={closingDeal || !activeOffer.can_afford}
                  onClick={() => void handleCloseNpcDeal()}
                >
                  {closingDeal
                    ? 'Đang chốt...'
                    : activeOffer.negotiated
                      ? `Chốt kèo mới: Trạm giao ${activeOffer.give_text}`
                      : `Chốt kèo: Trạm giao ${activeOffer.give_text}`}
                </button>
              </div>
            </div>
          );
        })()}

        {lastEffectNote && <div className="dialogue-effect-card">{lastEffectNote}</div>}
        {error && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}

        {isClosed ? (
          <div className="dialogue-closed-summary">
            <span className="status-tag is-ok">Tóm tắt cuộc trò chuyện (đã lưu trí nhớ)</span>
            <p>{session?.summary_memory || 'Cuộc trò chuyện đã kết thúc.'}</p>
            <div className="inline-actions">
              <button type="button" className="btn btn-primary btn-sm" onClick={onClose}>
                Đóng
              </button>
            </div>
          </div>
        ) : (
          <div className="dialogue-composer">
            {(session?.suggested_prompts ?? []).length > 0 && (
              <div className={`dialogue-quick-wrap ${sending ? 'is-loading' : ''}`}>
                <span className="dialogue-quick-label">
                  {turnsUsed > 0 ? 'Gợi ý hỏi tiếp theo ngữ cảnh:' : 'Gợi ý mở lời:'}
                </span>
                <div className="dialogue-quick-pills" aria-label="Gợi ý câu hỏi nhanh">
                  {session.suggested_prompts.slice(0, 3).map((prompt: string, i: number) => (
                    <button
                      key={`${turnsUsed}-${i}-${prompt.slice(0, 16)}`}
                      type="button"
                      className="btn btn-sm dialogue-quick-btn"
                      disabled={sending}
                      onClick={() => void handleSend(prompt)}
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <form
              className="dialogue-input-row"
              onSubmit={(e) => {
                e.preventDefault();
                void handleSend();
              }}
            >
              <input
                type="text"
                className="field-input"
                maxLength={400}
                placeholder="Nhập lời đối chất / thương lượng / trò chuyện..."
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={sending || loading}
              />
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={sending || loading || !input.trim()}
              >
                {sending ? 'Đang đáp...' : 'Gửi'}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
