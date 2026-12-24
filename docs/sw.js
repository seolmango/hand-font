// 한 번 연 뒤에는 인터넷 없이도 열리게 한다. 연결되어 있으면 늘 새 파일을 먼저 쓴다.
const NAME = 'hand-font', FILES = ['./', 'app.js', 'store.js', 'worker.js', 'hangul.js', 'split.js', 'kit.js', 'math.js', 'symbols.js', 'guide.woff', 'ttf.js', 'icon.svg', 'manifest.webmanifest'];
addEventListener('install', e => e.waitUntil(caches.open(NAME).then(c => c.addAll(FILES)).then(() => skipWaiting())));
addEventListener('activate', e => e.waitUntil(clients.claim()));
addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(NAME).then(async c => {
    try {
      const r = await fetch(e.request, { cache: 'no-cache' });
      if (r.ok) c.put(e.request, r.clone());
      return r;
    } catch (err) {
      const r = await c.match(e.request, { ignoreSearch: true });
      if (r) return r;
      throw err;
    }
  }));
});
