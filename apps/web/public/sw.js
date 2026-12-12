// Service worker PWA (M2-T07, ADR-0010). Push niesie tylko referencje; tresc zatwierdzenia jest pobierana po zalogowaniu.
// Celowo bez cache'owania stron: dane inboxu nie sa przechowywane offline.
const SAFE_DEFAULT_URL = '/inbox';

function safeUrl(u) {
  // Tylko sciezka wzgledna tej samej domeny; '//host' i schematy (javascript:, https:) sa odrzucane.
  return typeof u === 'string' && u.startsWith('/') && !u.startsWith('//') && !u.includes('\\') ? u : SAFE_DEFAULT_URL;
}

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('push', (event) => {
  let url = SAFE_DEFAULT_URL;
  try {
    const data = event.data ? event.data.json() : {};
    url = safeUrl(data && data.url);
  } catch {
    url = SAFE_DEFAULT_URL;
  }
  event.waitUntil(
    self.registration.showNotification('AI Company OS', {
      body: 'Masz pozycję do zatwierdzenia.',
      tag: 'acos-approval',
      data: { url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = safeUrl(event.notification.data && event.notification.data.url);
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const open = list.find((c) => c.url && new URL(c.url).pathname === url && 'focus' in c);
      return open ? open.focus() : self.clients.openWindow(url);
    }),
  );
});
