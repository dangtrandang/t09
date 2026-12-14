import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { apiRequest } from '../lib/api';
import { resolvePortraitUrl } from '../assets/resolver';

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

export function DialogueModal({ request, onClose, onRefresh, onFeedback }: DialogueModalProps) {
  const [session, setSession] = useState<any | null>(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [closing, setClosing] = useState(false);
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [lastEffectNote, setLastEffectNote] = useState('');
  const [showMemories, setShowMemories] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!request) {
      setSession(null);
      setInput('');
      setError('');
      setLastEffectNote('');
      setShowMemories(false);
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
  }, [session?.messages?.length]);

  if (!request) return null;

  const isClosed = session?.status === 'CLOSED';
  const turnsUsed = Number(session?.turn_count ?? 0);
  const maxTurns = Number(session?.max_turns ?? 8);
  const memories: any[] = session?.memories ?? [];

  const handleSend = async (rawText?: string) => {
    const text = (rawText ?? input).trim();
    if (!text || !session || isClosed || sending) return;
    setSending(true);
    setError('');
    try {
      const res: any = await apiRequest(`/api/actions/dialogue/${session.id}/message`, {
        method: 'POST',
        body: { message: text },
      });
      setSession(res.session);
      setInput('');
      if (res.stat_effect_applied && res.stat_delta) {
        setLastEffectNote(
          res.session.session_type === 'ULTIMATUM_NEGOTIATION'
            ? `Thương lượng thành công: Bất mãn ${res.stat_delta}%`
            : `Tình cảm thay đổi ${res.stat_delta > 0 ? `+${res.stat_delta}` : res.stat_delta} (giới hạn 1 lần/ngày)`,
        );
      } else if (res.auto_closed) {
        setLastEffectNote('Cuộc trò chuyện đã kết thúc và được tóm tắt vào trí nhớ của nhân vật.');
      }
      if (res.stat_effect_applied || res.auto_closed) {
        void onRefresh(true);
      }
    } catch (err: any) {
      setError(err.message || 'Gửi tin nhắn thất bại.');
    } finally {
      setSending(false);
    }
  };

  const handleCloseAndSummarize = async () => {
    if (!session || isClosed || closing) {
      onClose();
      return;
    }
    setClosing(true);
    setError('');
    try {
      const res: any = await apiRequest(`/api/actions/dialogue/${session.id}/close`, {
        method: 'POST',
        body: {},
      });
      setSession(res.session);
      onFeedback('ok', `Đã lưu tóm tắt trò chuyện: ${res.summary_memory}`);
      await onRefresh(true);
    } catch (err: any) {
      setError(err.message || 'Không thể nén phiên đối thoại.');
    } finally {
      setClosing(false);
    }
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
      onClick={onClose}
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
            <button type="button" className="btn btn-sm" onClick={onClose} aria-label="Đóng phòng đối thoại">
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
                <p>{m.content}</p>
              </div>
            ))
          )}
        </div>

        {lastEffectNote && <p className="meta-line dialogue-effect-note">{lastEffectNote}</p>}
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
              <div className="dialogue-quick-pills" aria-label="Gợi ý câu hỏi nhanh">
                {session.suggested_prompts.map((prompt: string, i: number) => (
                  <button
                    key={i}
                    type="button"
                    className="btn btn-sm dialogue-quick-btn"
                    disabled={sending}
                    onClick={() => void handleSend(prompt)}
                  >
                    {prompt}
                  </button>
                ))}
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
            <div className="dialogue-footer-row">
              <small className="meta-line">
                Khi kết thúc, cuộc trò chuyện sẽ được tóm tắt ngắn để nhân vật ghi nhớ về sau.
              </small>
              <button
                type="button"
                className="btn btn-sm"
                disabled={closing || sending || loading}
                onClick={() => void handleCloseAndSummarize()}
              >
                {closing ? 'Đang lưu...' : 'Kết thúc trò chuyện'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
