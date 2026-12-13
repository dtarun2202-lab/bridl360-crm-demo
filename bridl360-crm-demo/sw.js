/* Service worker: only shows and handles system notifications (Android needs one for that).
   It caches nothing, so the CRM always loads fresh from the server. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const d = e.notification.data || {};
  e.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const tab = tabs.find((c) => new URL(c.url).origin === self.location.origin);
    if (tab) {
      await tab.focus();
      tab.postMessage({ t: 'open', id: d.id, leadId: d.leadId, appointmentId: d.appointmentId });
    } else if (d.leadId) {
      await self.clients.openWindow(`./#lead-${d.leadId}`);
    }
  })());
});
