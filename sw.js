// 花紋マップ（Googleマップの確認）アプリ：通知の受け取りと、画面の部品の保存（電波が弱いときのため）
// インサイトのアプリと同じ場所（genseitachibana.github.io）にあるので、保存した部品と画面は、自分の分だけを扱う
const CACHE = 'km-shell-v1'; // 2026-12-06 最初の版（v1.0）
const SHELL = ['./', './index.html', './logic.js', './manifest.webmanifest', './icon-180.png', './icon-192.png', './icon-512.png', './logo-symbol.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('km-shell-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// 画面の部品は「まずネット、だめなら保存分」
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return res; })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('./index.html')))
  );
});
// 通知：文面は送り手（クラウドの send_push.py）が暗号化して同封してくるので、受け取ったらすぐに出す
self.addEventListener('push', (e) => {
  let msg = null;
  try { if (e.data) msg = e.data.json(); } catch (_) {}
  if (!msg) msg = { title: '花紋マップ', body: '確認をお願いします', count: 0 };
  const show = self.registration.showNotification(msg.title || '花紋マップ', {
    body: msg.body || '', icon: 'icon-192.png', tag: msg.tag || 'km-review', data: { url: msg.url || './' } });
  let badge = Promise.resolve();
  try { if (msg.count && self.navigator.setAppBadge) badge = self.navigator.setAppBadge(msg.count).catch(() => {}); } catch (_) {}
  e.waitUntil(Promise.all([show, badge]));
});
// 通知を押したら、このアプリの画面（インサイトの画面ではなく）を、通知の行き先で開く
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all.filter((x) => x.url.startsWith(self.registration.scope))) {
      if ('focus' in c) { if (c.navigate) await c.navigate(url).catch(() => {}); return c.focus(); }
    }
    return self.clients.openWindow(url);
  })());
});
