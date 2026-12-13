import React, { useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

declare global {
  interface Window {
    __t09DeferredInstallPrompt?: BeforeInstallPromptEvent | null;
  }
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function isStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)')?.matches === true ||
    Boolean((window.navigator as any)?.standalone)
  );
}

export function PwaPushPanel() {
  const [standalone, setStandalone] = useState(() => isStandaloneMode());
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(
    () => (typeof window !== 'undefined' ? window.__t09DeferredInstallPrompt ?? null : null)
  );
  const [pushSupported] = useState(
    () =>
      typeof window !== 'undefined' &&
      'serviceWorker' in navigator &&
      'PushManager' in window &&
      'Notification' in window
  );
  const [permission, setPermission] = useState<NotificationPermission>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'default'
  );
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState<'install' | 'toggle' | 'test' | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    const onBeforeInstall = (ev: Event) => {
      ev.preventDefault();
      const promptEvent = ev as BeforeInstallPromptEvent;
      window.__t09DeferredInstallPrompt = promptEvent;
      setInstallPrompt(promptEvent);
    };
    const onInstalled = () => {
      window.__t09DeferredInstallPrompt = null;
      setInstallPrompt(null);
      setStandalone(true);
      setNotice({ type: 'ok', text: 'Đã cài đặt ứng dụng Trạm 09 lên thiết bị.' });
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  useEffect(() => {
    if (!pushSupported) return;
    let alive = true;
    navigator.serviceWorker
      .getRegistration('/')
      .then(reg => reg ?? navigator.serviceWorker.register('/sw.js', { scope: '/' }))
      .then(reg => reg.pushManager.getSubscription())
      .then(sub => {
        if (!alive) return;
        setPermission(Notification.permission);
        setSubscribed(Boolean(sub) && Notification.permission === 'granted');
      })
      .catch(() => {
        if (alive) setSubscribed(false);
      });
    return () => {
      alive = false;
    };
  }, [pushSupported]);

  const handleInstall = async () => {
    if (!installPrompt) return;
    setBusy('install');
    setNotice(null);
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        window.__t09DeferredInstallPrompt = null;
        setInstallPrompt(null);
        setNotice({ type: 'ok', text: 'Đang hoàn tất cài đặt Trạm 09 lên màn hình chính.' });
      }
    } catch (err: any) {
      setNotice({ type: 'err', text: err?.message || 'Không mở được hộp thoại cài đặt.' });
    } finally {
      setBusy(null);
    }
  };

  const handleTogglePush = async () => {
    if (!pushSupported) return;
    setBusy('toggle');
    setNotice(null);
    try {
      const reg =
        (await navigator.serviceWorker.getRegistration('/')) ??
        (await navigator.serviceWorker.register('/sw.js', { scope: '/' }));
      await navigator.serviceWorker.ready;

      if (subscribed) {
        const current = await reg.pushManager.getSubscription();
        if (current) {
          try {
            await apiRequest('/api/push/unsubscribe', {
              method: 'POST',
              body: { endpoint: current.endpoint },
            });
          } catch {
            /* proceed to unsubscribe locally */
          }
          await current.unsubscribe();
        }
        setSubscribed(false);
        setNotice({ type: 'ok', text: 'Đã tắt thông báo đẩy trên thiết bị này.' });
        return;
      }

      const nextPerm = await Notification.requestPermission();
      setPermission(nextPerm);
      if (nextPerm !== 'granted') {
        setSubscribed(false);
        setNotice({
          type: 'err',
          text:
            nextPerm === 'denied'
              ? 'Trình duyệt đang chặn quyền thông báo. Hãy bật lại trong cài đặt trang web.'
              : 'Bạn chưa cấp quyền hiển thị thông báo.',
        });
        return;
      }

      const keyResp = await apiRequest<{ publicKey: string }>('/api/push/vapid-public-key');
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(keyResp.publicKey),
        });
      }
      const json = sub.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
        throw new Error('Thiết bị không cung cấp đủ khóa đăng ký Web Push.');
      }

      await apiRequest('/api/push/subscribe', {
        method: 'POST',
        body: {
          endpoint: json.endpoint,
          keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
        },
      });
      setSubscribed(true);
      setNotice({ type: 'ok', text: 'Đã bật thông báo đẩy trên thiết bị này.' });
    } catch (err: any) {
      setSubscribed(false);
      setNotice({ type: 'err', text: err?.message || 'Không thể đăng ký thông báo đẩy.' });
    } finally {
      setBusy(null);
    }
  };

  const handleTestPush = async () => {
    setBusy('test');
    setNotice(null);
    try {
      const res = await apiRequest<{ total: number; sent: number; failed: number; removed: number }>(
        '/api/push/test',
        { method: 'POST', body: {} }
      );
      if (res.total === 0) {
        setNotice({ type: 'err', text: 'Chưa có thiết bị nào đăng ký nhận thông báo đẩy.' });
      } else if (res.sent > 0) {
        setNotice({
          type: 'ok',
          text: `Đã gửi tín hiệu thử nghiệm thành công (${res.sent}/${res.total} thiết bị).`,
        });
      } else {
        setNotice({
          type: 'err',
          text: `Gửi thử thất bại (${res.failed}/${res.total} thiết bị; đã gỡ ${res.removed} đăng ký hết hạn).`,
        });
      }
    } catch (err: any) {
      setNotice({ type: 'err', text: err?.message || 'Không thể gửi thông báo thử.' });
    } finally {
      setBusy(null);
    }
  };

  const statusText = !pushSupported
    ? 'Trình duyệt không hỗ trợ Web Push'
    : permission === 'denied'
      ? 'Trình duyệt đang chặn quyền thông báo'
      : subscribed
        ? 'Đã bật trên thiết bị này'
        : 'Chưa bật';

  const statusTone = !pushSupported
    ? 'is-warn'
    : permission === 'denied'
      ? 'is-danger'
      : subscribed
        ? 'is-ok'
        : 'is-warn';

  return (
    <section className="pwa-push-panel" aria-label="Thiết bị chỉ huy & Thông báo đẩy">
      <div className="pwa-push-head">
        <div>
          <span className="sub-label">Thiết bị Chỉ huy · Ứng dụng &amp; Tín hiệu đẩy</span>
          <div className="pwa-push-status-row">
            <span className={`push-status-badge ${statusTone}`}>{statusText}</span>
            {standalone && <span className="status-tag is-ok">Đang chạy dạng App</span>}
          </div>
        </div>
        <div className="pwa-push-actions">
          {!standalone && installPrompt && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy !== null}
              onClick={() => void handleInstall()}
            >
              {busy === 'install' ? 'Đang mở...' : 'Cài App lên máy'}
            </button>
          )}
          <button
            type="button"
            className={`btn btn-sm ${subscribed ? 'is-push-active' : ''}`}
            disabled={!pushSupported || busy !== null}
            aria-pressed={subscribed}
            onClick={() => void handleTogglePush()}
          >
            {busy === 'toggle'
              ? 'Đang xử lý...'
              : subscribed
                ? 'Thông báo đẩy: Đang bật'
                : 'Bật Thông báo đẩy'}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={!pushSupported || !subscribed || busy !== null}
            onClick={() => void handleTestPush()}
          >
            {busy === 'test' ? 'Đang gửi...' : 'Gửi thử'}
          </button>
        </div>
      </div>

      {!standalone && !installPrompt && (
        <p className="pwa-install-hint">
          Cài App lên điện thoại: trên Chrome Android mở menu <strong>⋮ → Cài đặt ứng dụng</strong>; trên iOS Safari mở <strong>Chia sẻ → Thêm vào Màn hình chính</strong>.
        </p>
      )}

      {notice && (
        <p className={`pwa-push-notice ${notice.type === 'err' ? 'is-err' : 'is-ok'}`} role="status">
          {notice.text}
        </p>
      )}
    </section>
  );
}
