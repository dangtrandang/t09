const SHELL_CACHE = 't09-shell-v3';
const SKETCH_CACHE = 't09-sketches-v2';
const ASSET_CACHE = 't09-assets-v1';

self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches
      .keys()
      .then(keys =>
        Promise.all(
          keys.filter(k => k !== SHELL_CACHE && k !== SKETCH_CACHE && k !== ASSET_CACHE).map(k => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Strictly Network-only for API, audio streams, health checks, and the service worker itself
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/assets/audio/') ||
    url.pathname === '/health' ||
    url.pathname === '/sw.js'
  ) {
    return;
  }

  // Cache-first for static WebP sketch assets
  if (url.pathname.startsWith('/assets/sketches/')) {
    event.respondWith(
      caches.open(SKETCH_CACHE).then(cache =>
        cache.match(req).then(
          cached =>
            cached ||
            fetch(req).then(res => {
              if (res && res.ok && res.type === 'basic') {
                cache.put(req, res.clone()).catch(() => {});
              }
              return res;
            })
        )
      )
    );
    return;
  }

  // Cache-first for Vite content-hashed JS/CSS/font bundles
  if (url.pathname.startsWith('/assets/') && /\.(js|css|woff2?|svg)$/i.test(url.pathname)) {
    event.respondWith(
      caches.open(ASSET_CACHE).then(cache =>
        cache.match(req).then(
          cached =>
            cached ||
            fetch(req).then(res => {
              if (res && res.ok && res.type === 'basic') {
                cache.put(req, res.clone()).catch(() => {});
              }
              return res;
            })
        )
      )
    );
    return;
  }

  // Lightweight Network-first for app shell navigations and manifest/icons
  if (
    req.mode === 'navigate' ||
    url.pathname === '/manifest.webmanifest' ||
    url.pathname.startsWith('/icons/')
  ) {
    event.respondWith(
      fetch(req)
        .then(res => {
          if (res && res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(SHELL_CACHE).then(cache => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req).then(cached => cached || (req.mode === 'navigate' ? caches.match('/') : Response.error())))
    );
  }
});

self.addEventListener('push', event => {
  let payload = {
    title: 'Trạm 09 — Thông báo mới',
    body: 'Có diễn biến mới tại Bàn Chỉ Huy Trạm 09.',
    tag: 't09-general',
    url: '/',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = {
        title: parsed.title || payload.title,
        body: parsed.body || payload.body,
        tag: parsed.tag || payload.tag,
        url: parsed.url || '/',
      };
    } catch {
      const text = event.data.text();
      if (text) payload.body = text;
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: payload.tag,
      renotify: true,
      vibrate: [150, 80, 150],
      data: { url: payload.url || '/' },
    })
  );
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const targetUrl = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clientList => {
      for (const client of clientList) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          if (client.url !== targetUrl && 'navigate' in client) {
            return client.navigate(targetUrl).then(() => client.focus());
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
