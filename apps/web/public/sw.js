// Shows notifications while the site is closed. It keeps no pages, so nobody ever sees an old version.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let m = {};
  try {
    m = e.data.json();
  } catch {
    // Something has to be shown for every message, even an unreadable one.
  }
  e.waitUntil(
    self.registration.showNotification(m.title || 'Social Command Center', {
      body: m.body || '',
      tag: m.tag,
      icon: '/icon-192.png',
      badge: '/badge.png',
      data: { url: m.url || '/' },
    }),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '/', self.location.origin);
  // Only ever a page of this site.
  const target = url.origin === self.location.origin ? url.pathname + url.search : '/';
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (pages) => {
      const page = pages[0];
      if (!page) return self.clients.openWindow(target);
      page.postMessage({ open: target });
      return page.focus();
    }),
  );
});
