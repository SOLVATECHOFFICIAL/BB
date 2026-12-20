// PHANTOM Service Worker — PWA installability & native Web Push (FCM) handling.
// Never intercepts API or WebSocket traffic.

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  try {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws/')) return;
  } catch {
    return;
  }
  // Pass through directly to network so live updates are never stale.
  return;
});

self.addEventListener('push', (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch {
      payload = { notification: { title: 'PHANTOM', body: event.data.text() } };
    }
  }

  const notif = (payload && typeof payload === 'object' && payload.notification) || {};
  const data = (payload && typeof payload === 'object' && payload.data) || {};

  const title = String(notif.title || data.title || 'PHANTOM').slice(0, 120);
  const body = String(notif.body || data.body || data.message || '').slice(0, 500);
  const targetUrl = String(
    data.url ||
      (payload && payload.fcmOptions && payload.fcmOptions.link) ||
      '/'
  );
  const tag = String(data.type || 'phantom-push');
  const requireInteraction = data.severity === 'important';

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/icons/phantom-192.png',
      badge: '/icons/phantom-192.png',
      tag,
      renotify: true,
      requireInteraction,
      data: { url: targetUrl, type: tag },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl = (event.notification.data && event.notification.data.url) || '/';
  let targetUrl = '/';
  try {
    const parsed = new URL(rawUrl, self.location.origin);
    targetUrl =
      parsed.origin === self.location.origin
        ? `${parsed.pathname}${parsed.search}${parsed.hash}`
        : parsed.href;
  } catch {
    targetUrl = '/';
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          if ('navigate' in client && typeof client.navigate === 'function') {
            return client
              .navigate(targetUrl)
              .then(() => client.focus())
              .catch(() => client.focus());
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
