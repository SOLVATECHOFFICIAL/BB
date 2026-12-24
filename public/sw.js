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

function resolvePushSoundEvent(rawType, rawSeverity) {
  const t = String(rawType || '').trim().toLowerCase();
  if (!t) return rawSeverity === 'important' ? 'license_expired' : 'notification';
  if (t.includes('disconnected') || t.includes('logged_out') || t.includes('revoked') || t.includes('paused')) return 'disconnected';
  if (t.includes('connected') || t.includes('paired') || t.includes('reconnected')) return 'connected';
  if (t.includes('expired') || t.includes('expiring') || t.includes('suspend') || t.includes('no_license')) return 'license_expired';
  if (t.includes('payment_submitted') || t.includes('payment_order_new') || t.includes('new_payment') || t.includes('admin_payment')) return 'admin_payment';
  if (t.includes('payment_rejected') || t.includes('rejected') || t.includes('failed') || t.includes('error')) return 'error';
  if (t.includes('approved') || t.includes('extended') || t.includes('redeem') || t.includes('granted') || t.includes('reinstated') || t.includes('verified') || t.includes('success') || t.includes('free_access_on')) return 'success';
  if (t.includes('connecting') || t.includes('pairing')) return 'connecting';
  return 'notification';
}

function getPushVibrationPattern(soundId, rawSeverity) {
  switch (soundId) {
    case 'license_expired':
      return [220, 90, 220, 90, 280];
    case 'disconnected':
      return [260, 100, 260];
    case 'error':
      return [180, 70, 180];
    case 'admin_payment':
      return [120, 60, 120, 60, 180];
    case 'connected':
    case 'success':
      return [90, 60, 140];
    default:
      return rawSeverity === 'important' ? [160, 80, 160] : [100];
  }
}

function appendSoundParamToUrl(rawUrl, soundId) {
  const clean = String(rawUrl || '/').trim() || '/';
  try {
    const isRelative = !/^https?:\/\//i.test(clean);
    const parsed = new URL(clean, isRelative ? self.location.origin : undefined);
    if (!parsed.searchParams.has('phantom_sound')) {
      parsed.searchParams.set('phantom_sound', soundId);
    }
    return isRelative ? `${parsed.pathname}${parsed.search}${parsed.hash}` : parsed.toString();
  } catch {
    const sep = clean.includes('?') ? '&' : '?';
    return clean.includes('phantom_sound=')
      ? clean
      : `${clean}${sep}phantom_sound=${encodeURIComponent(soundId)}`;
  }
}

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
  const rawUrl = String(
    data.url ||
      (payload && payload.fcmOptions && payload.fcmOptions.link) ||
      '/'
  );
  const tag = String(data.type || 'phantom-push');
  const severity = String(data.severity || 'info');
  const requireInteraction = severity === 'important';
  const soundId = resolvePushSoundEvent(tag, severity);
  const targetUrl = appendSoundParamToUrl(rawUrl, soundId);
  const vibrate = getPushVibrationPattern(soundId, severity);

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, {
        body,
        icon: '/icons/phantom-192.png',
        badge: '/icons/phantom-192.png',
        tag,
        renotify: true,
        requireInteraction,
        vibrate,
        data: { url: targetUrl, type: tag, soundId },
      }),
      // If any PHANTOM tab is open (even backgrounded), play the exact custom sound immediately
      self.clients
        .matchAll({ type: 'window', includeUncontrolled: true })
        .then((clients) => {
          for (const client of clients) {
            try {
              client.postMessage({
                type: 'PHANTOM_PUSH_SOUND',
                eventId: soundId,
                notifType: tag,
              });
            } catch {
              // Ignore non-messageable clients
            }
          }
        })
        .catch(() => undefined),
    ])
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const notifData = event.notification.data || {};
  const rawUrl = notifData.url || '/';
  const soundId = notifData.soundId || resolvePushSoundEvent(notifData.type, 'info');
  const urlWithSound = appendSoundParamToUrl(rawUrl, soundId);
  let targetUrl = '/';
  try {
    const parsed = new URL(urlWithSound, self.location.origin);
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
          const sendSound = () => {
            try {
              client.postMessage({
                type: 'PHANTOM_PUSH_SOUND',
                eventId: soundId,
                notifType: notifData.type || 'phantom-push',
              });
            } catch {
              // Non-fatal
            }
          };
          if ('navigate' in client && typeof client.navigate === 'function') {
            return client
              .navigate(targetUrl)
              .then(() => {
                sendSound();
                return client.focus();
              })
              .catch(() => {
                sendSound();
                return client.focus();
              });
          }
          sendSound();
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
