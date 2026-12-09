// Service worker tối giản: chỉ để hiện thông báo "Tới lượt bạn" khi đang ở app khác.
// Không có sự kiện 'fetch' → không cache gì, không ảnh hưởng việc tải bản mới.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
      const c = cs.find((x) => x.url.startsWith(self.registration.scope)) || cs[0];
      return c ? c.focus() : self.clients.openWindow(self.registration.scope);
    }),
  );
});
