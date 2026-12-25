// 离线外壳：先读缓存，按版本整套换。作用范围 /tutor/（GitHub Pages 仓库 "tutor"）。
// VERSION 和 js/config.js 的 VERSION 必须一样（tests/shell.test.mjs 检查），每次发版两处一起改，不然手机一直用旧文件。
// 同一个源下还有别的 App，Cache Storage 是共用的：这里的缓存一律叫 "tutor-…"，也只删 "tutor-" 开头的旧缓存。
// Poe、中转站的请求是别的源，直接走网络，这里不碰。照片和记录在 IndexedDB 里，也不经过这里。
const VERSION = '0.3.0';
const CACHE = 'tutor-' + VERSION;
// 要离线能用的全部文件。web/js、web/css、web/vendor 下新加文件要加进来（测试检查两个方向：列了的都存在，存在的都列了）。
const SHELL = [
  './', 'index.html', 'print.html', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png',
  'css/app.css', 'css/print.css',
  'js/ai.js', 'js/app.js', 'js/audio-session.js', 'js/backup.js', 'js/catalog-data.js', 'js/catalog.js', 'js/config.js',
  'js/dom.js', 'js/flows.js', 'js/image.js', 'js/jobs.js', 'js/mock-data.js', 'js/mock.js',
  'js/paper-pdf.js', 'js/paper.js', 'js/pcm-tap-worklet.js', 'js/pdf.js', 'js/print-page.js', 'js/profile.js', 'js/prompts.js', 'js/quiz.js', 'js/rich.js',
  'js/sheet.js', 'js/solve.js', 'js/spend.js', 'js/store.js', 'js/ui-common.js', 'js/ui-home.js',
  'js/ui-paper.js', 'js/ui-profile.js', 'js/ui-quiz.js', 'js/ui-settings.js', 'js/ui-snap.js', 'js/ui-thread.js', 'js/ui-voice.js',
  'js/voice-stream.js', 'js/voice.js',
  'vendor/katex/katex.min.css', 'vendor/katex/katex.min.js',
  'vendor/katex/fonts/KaTeX_AMS-Regular.woff2', 'vendor/katex/fonts/KaTeX_Caligraphic-Bold.woff2', 'vendor/katex/fonts/KaTeX_Caligraphic-Regular.woff2',
  'vendor/katex/fonts/KaTeX_Fraktur-Bold.woff2', 'vendor/katex/fonts/KaTeX_Fraktur-Regular.woff2', 'vendor/katex/fonts/KaTeX_Main-Bold.woff2',
  'vendor/katex/fonts/KaTeX_Main-BoldItalic.woff2', 'vendor/katex/fonts/KaTeX_Main-Italic.woff2', 'vendor/katex/fonts/KaTeX_Main-Regular.woff2',
  'vendor/katex/fonts/KaTeX_Math-BoldItalic.woff2', 'vendor/katex/fonts/KaTeX_Math-Italic.woff2', 'vendor/katex/fonts/KaTeX_SansSerif-Bold.woff2',
  'vendor/katex/fonts/KaTeX_SansSerif-Italic.woff2', 'vendor/katex/fonts/KaTeX_SansSerif-Regular.woff2', 'vendor/katex/fonts/KaTeX_Script-Regular.woff2',
  'vendor/katex/fonts/KaTeX_Size1-Regular.woff2', 'vendor/katex/fonts/KaTeX_Size2-Regular.woff2', 'vendor/katex/fonts/KaTeX_Size3-Regular.woff2',
  'vendor/katex/fonts/KaTeX_Size4-Regular.woff2', 'vendor/katex/fonts/KaTeX_Typewriter-Regular.woff2',
];
const BASE = new URL('./', self.location).href;   // …/tutor/
const OURS = k => k.startsWith('tutor-');

// 装的时候绕过 HTTP 缓存，拿到的一定是这一版的文件
const fresh = u => new Request(new URL(u, BASE), { cache: 'reload' });

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(fresh))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => OURS(k) && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // 只管同源、/tutor/ 下面的文件。别的 App、Poe、中转站都不管。
  if (url.origin !== self.location.origin || !url.href.startsWith(BASE)) return;

  if (req.mode === 'navigate') {
    const root = new URL(BASE).pathname;
    // 练习卷的打印页：照常给缓存里的那一份（卷子内容在 # 后面，不经过这里）
    if (url.pathname === root + 'print.html') {
      e.respondWith(caches.match(new URL('print.html', BASE).href, { cacheName: CACHE }).then(hit => hit || fetch(req)));
      return;
    }
    // 外壳按相对路径加载 js/，只能在 App 根目录打开。打错的地址回到根目录，带着 ?mock=1 这类参数。
    if (url.pathname !== root && url.pathname !== root + 'index.html') {
      e.respondWith(Response.redirect(BASE + url.search, 302));
      return;
    }
    e.respondWith(caches.match(BASE, { cacheName: CACHE })
      .then(hit => hit || caches.match(new URL('index.html', BASE).href, { cacheName: CACHE }))
      .then(hit => hit || fetch(req))
      .catch(() => caches.match(BASE)));
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true, cacheName: CACHE })
    .then(hit => hit || fetch(req).then(res => {
      if (res.ok && res.type === 'basic') {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(req, copy));
      }
      return res;
    })));
});
