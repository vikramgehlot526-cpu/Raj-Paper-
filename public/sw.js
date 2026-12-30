const CACHE_NAME = 'rajpaper-shell-v4';
const APP_SHELL = ['/', '/manifest.webmanifest', '/brand-logo.png', '/favicon.png', '/ic-badge-rp.png', '/pwa-192x192.png', '/pwa-512x512.png'];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL).catch(() => undefined))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

// Network-first for API requests, navigations, and JS/CSS bundles so app updates appear immediately
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never intercept native Android PdfRenderer bridge routes inside RajPaper.apk
  if (url.pathname.startsWith('/__rp_pdf/')) return;

  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(request).catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        return new Response(JSON.stringify({ error: 'Offline — reconnect to refresh.' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      })
    );
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put('/', clone)).catch(() => undefined);
          return res;
        })
        .catch(() => caches.match('/'))
    );
    return;
  }

  event.respondWith(
    fetch(request)
      .then((res) => {
        if (res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(request, clone)).catch(() => undefined);
        }
        return res;
      })
      .catch(() => caches.match(request))
  );
});

// Real Web Push Notification Handler
self.addEventListener('push', (event) => {
  let payload = {
    title: 'RajPaper',
    body: 'New official RPSC/RSSB paper or answer key uploaded.',
    url: '/',
    tag: 'rajpaper-update',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      payload.body = event.data.text() || payload.body;
    }
  }

  const options = {
    body: payload.body,
    icon: '/pwa-192x192.png',
    badge: '/ic-badge-rp.png',
    tag: payload.tag || 'rajpaper-update',
    renotify: true,
    vibrate: [150, 75, 150],
    data: { url: payload.url || '/', paperUrl: payload.paperUrl || null },
    actions: [
      { action: 'open', title: 'Open App' },
      ...(payload.paperUrl ? [{ action: 'view', title: 'View PDF' }] : []),
    ],
  };

  event.waitUntil(self.registration.showNotification(payload.title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetUrl =
    event.action === 'view' && data.paperUrl
      ? `/?viewPdf=${encodeURIComponent(data.paperUrl)}&openAlerts=1`
      : data.url || '/?openAlerts=1';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.navigate(targetUrl).catch(() => undefined);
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
