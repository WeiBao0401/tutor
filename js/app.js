// Boot and routing. One screen at a time inside <main>; routes live in the hash so the system back gesture works.
//   #/                首页
//   #/snap            拍一道题：看一眼照片、补一句话、开始讲
//   #/t/<id>          一道题的讲解，或一次问答（ui-thread.js）
//   #/paper/new       拍试卷            #/paper/<id>   试卷分析
//   #/quiz/<id>       练习卷（预览、打印、批改）
//   #/profile         薄弱点档案
//   #/settings        设置
// ctx is what every screen gets: store, settings, ai, spend, jobs, images, go/back/toast.
import { VERSION, DEFAULT_SETTINGS } from './config.js';
import { openStore, newId } from './store.js';
import { createAI } from './ai.js';
import { createSpend } from './spend.js';
import { createJobs } from './jobs.js';
import { h, toast } from './dom.js';
import { viewFigure } from './ui-common.js';
import { createHome } from './ui-home.js';
import { createSnap } from './ui-snap.js';
import { createThread } from './ui-thread.js';
import { createPaper } from './ui-paper.js';
import { createQuiz } from './ui-quiz.js';
import { createProfile } from './ui-profile.js';
import { createSettings } from './ui-settings.js';

const main = document.getElementById('main');

async function boot() {
  const store = await openStore();
  let settings = { ...DEFAULT_SETTINGS, ...((await store.kv.get('settings').catch(() => null)) || {}) };
  const params = new URLSearchParams(location.search);
  if (params.get('mock') === '1') settings.mock = true;
  if (params.get('mock') === '0') settings.mock = false;

  const spend = createSpend({ kv: store.kv });
  await spend.load();
  const ai = createAI({ getSettings: () => settings, budget: spend });
  const imageCache = new Map();
  const thumbCache = new Map();

  const ctx = {
    version: VERSION,
    store,
    ai,
    spend,
    jobs: createJobs(),
    toast,
    draft: null,     // photos picked on the home screen, on their way to #/snap or #/paper/new
    settings: () => settings,
    async saveSettings(patch) {
      settings = { ...settings, ...patch };
      await store.kv.set('settings', settings);
      return settings;
    },
    configured: () => !!(settings.mock || (String(settings.poeUrl || '').trim() && String(settings.poeKey || '').trim())),
    images: {
      async add(dataURL, meta = {}) {
        const id = newId('i');
        await store.put('images', { id, dataURL, at: Date.now(), ...meta });
        imageCache.set(id, dataURL);
        if (meta.thumb) thumbCache.set(id, meta.thumb);
        return id;
      },
      async get(id) {
        if (!id) return '';
        if (imageCache.has(id)) return imageCache.get(id);
        const row = await store.get('images', id).catch(() => null);
        const url = row ? row.dataURL : '';
        if (url) imageCache.set(id, url);
        return url;
      },
      async thumb(id) {
        if (!id) return '';
        if (thumbCache.has(id)) return thumbCache.get(id);
        const row = await store.get('images', id).catch(() => null);
        const url = row ? row.thumb || row.dataURL : '';
        if (url) thumbCache.set(id, url);
        return url;
      },
      async del(id) { imageCache.delete(id); thumbCache.delete(id); await store.del('images', id).catch(() => {}); },
    },
    go(path, { replace = false } = {}) {
      const hash = '#' + path;
      if (replace) history.replaceState(null, '', hash); else history.pushState(null, '', hash);
      route();
    },
    back() { if (history.length > 1) history.back(); else ctx.go('/', { replace: true }); },
  };

  const screens = {
    home: createHome(ctx), snap: createSnap(ctx), thread: createThread(ctx), paper: createPaper(ctx),
    quiz: createQuiz(ctx), profile: createProfile(ctx), settings: createSettings(ctx),
  };
  let current = null;
  const scrolls = new Map();

  function parse() {
    const parts = (location.hash || '#/').replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean);
    const [a, b, c] = parts;
    if (!a) return { name: 'home', params: {} };
    if (a === 'snap') return { name: 'snap', params: {} };
    if (a === 't' && b) return { name: 'thread', params: { id: b } };
    if (a === 'paper') return { name: 'paper', params: { id: b || 'new' } };
    if (a === 'quiz' && b) return { name: 'quiz', params: { id: b, mode: c || '' } };
    if (a === 'profile') return { name: 'profile', params: {} };
    if (a === 'settings') return { name: 'settings', params: {} };
    return { name: 'home', params: {} };
  }

  function route() {
    const r = parse();
    const key = location.hash || '#/';
    if (current) {
      scrolls.set(current.key, window.scrollY);
      try { current.screen.hide && current.screen.hide(); } catch (e) { console.warn(e); }
    }
    const screen = screens[r.name];
    main.replaceChildren(screen.el);
    current = { key, screen };
    document.body.dataset.screen = r.name;
    Promise.resolve(screen.show(r.params)).catch(e => { console.error(e); toast('这一页没打开：' + (e.message || e)); })
      .then(() => requestAnimationFrame(() => window.scrollTo(0, scrolls.get(key) || 0)));
  }
  window.addEventListener('popstate', route);
  window.addEventListener('hashchange', route);
  route();

  // tap any figure to see it large
  document.addEventListener('click', e => {
    const fig = e.target && e.target.closest ? e.target.closest('.fig') : null;
    if (fig && fig._svg && !e.target.closest('.overlay')) viewFigure(fig._svg);
  });

  // iPhone: the keyboard covers the bottom of the page without resizing it, so the fixed input bar is lifted
  // to the bottom of what is actually visible. (0 whenever the browser has already moved things itself.)
  const vv = window.visualViewport;
  if (vv) {
    const lift = () => {
      const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      const open = kb > 80;
      document.documentElement.style.setProperty('--kb', open ? `${kb}px` : '0px');
      document.documentElement.classList.toggle('kb-open', open);
    };
    vv.addEventListener('resize', lift);
    vv.addEventListener('scroll', lift);
  }

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(e => console.warn('sw:', e));
  }
  // dev hook for walkthroughs in the browser console
  globalThis.__tutor = { ctx, version: VERSION };
}

boot().catch(e => {
  console.error(e);
  main.replaceChildren(h('p', { className: 'boot-msg', text: '没打开：' + (e && e.message ? e.message : e) }));
});
