// Boot and routing. One screen at a time inside <main>; routes live in the hash so the system back gesture works.
//   #/                首页
//   #/snap            拍一道题：看一眼照片、补一句话、开始讲
//   #/t/<id>          一道题的讲解，或一次问答（ui-thread.js）
//   #/paper/new       拍试卷            #/paper/<id>   试卷分析
//   #/quiz/<id>       练习卷（预览、打印、批改）
//   #/profile         薄弱点档案
//   #/settings        设置
// ctx is what every screen gets: store, settings, ai, voice (语音输入), spend, jobs, images, go/back/toast.
import { VERSION, DEFAULT_SETTINGS } from './config.js';
import { openStore, newId } from './store.js';
import { createAI } from './ai.js';
import { createSpend } from './spend.js';
import { createJobs } from './jobs.js';
import { createVoice } from './voice.js';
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
    focus: null,     // 'voice': the settings screen opens at the 语音输入 card (set by a microphone button that is not set up yet)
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

  ctx.voice = createVoice(ctx);

  const screens = {
    home: createHome(ctx), snap: createSnap(ctx), thread: createThread(ctx), paper: createPaper(ctx),
    quiz: createQuiz(ctx), profile: createProfile(ctx), settings: createSettings(ctx),
  };
  let current = null;
  const scrolls = new Map();
  let applyUpdate = () => {};   // set at the end of boot: loads a waiting new version when nothing would be lost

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
    applyUpdate(true);   // moving to another screen is a safe moment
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

  // New versions (done the same way as the other apps on this origin). The offline worker downloads a new version
  // in the background and takes over at once, but the page that is open keeps running the old files until it is
  // loaded again. An iPhone resumes a Home Screen app from memory instead of loading it, so both halves happen
  // here: look for a new version each time the app comes back to the front, and load the page again once the new
  // version is in place and nothing would be lost by it.
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    const sw = navigator.serviceWorker;
    // On the very first install the worker also "changes controller" once, when it takes this page over: that is
    // not an update. Every change after the page is under a worker's control is.
    let controlled = !!sw.controller;
    let reg = null, updateReady = false, reloaded = false;
    // the camera or the photo picker is open: its photo arrives just after the app is visible again
    let picking = false;
    const isFile = e => !!(e.target && e.target.matches && e.target.matches('input[type="file"]'));
    document.addEventListener('click', e => { if (isFile(e)) picking = true; }, true);
    for (const type of ['change', 'cancel']) document.addEventListener(type, e => { if (isFile(e)) picking = false; }, true);
    // nothing running, nothing being typed, no photos on their way, no dialog open, and a screen that holds no
    // unsaved work (the home screen says so itself: a question half written counts)
    const quiet = () => {
      const a = document.activeElement;
      const typing = !!a && /^(INPUT|TEXTAREA)$/.test(a.tagName);
      const screen = current && current.screen;
      const holding = !!(screen && screen.holding && screen.holding());
      return !ctx.jobs.busy() && !typing && !picking && !ctx.draft && !holding && !document.querySelector('.overlay')
        && ['home', 'profile'].includes(document.body.dataset.screen);
    };
    applyUpdate = moved => {
      if (moved) picking = false;   // she is on another screen now: no picker is open (a cancelled one may not say so)
      if (updateReady && !reloaded && quiet()) { reloaded = true; location.reload(); }
    };
    sw.addEventListener('controllerchange', () => {
      if (!controlled) { controlled = true; return; }
      updateReady = true;
      applyUpdate();
      if (!reloaded) toast('新版本下载好了，回到首页、手上没事时自动换上。', 4000);
    });
    sw.register('sw.js').then(r => { reg = r; }).catch(e => console.warn('sw:', e));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      if (updateReady) applyUpdate(); else if (reg) reg.update().catch(() => {});
    });
  }
  // dev hook for walkthroughs in the browser console
  globalThis.__tutor = { ctx, version: VERSION };
}

boot().catch(e => {
  console.error(e);
  main.replaceChildren(h('p', { className: 'boot-msg', text: '没打开：' + (e && e.message ? e.message : e) }));
});
