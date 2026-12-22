// 首页：拍一道题（主入口）、问一问、拍试卷、薄弱点档案、最近的记录。
import { APP_NAME } from './config.js';
import { h, put, icon, pickImages, dayLabel, toast } from './dom.js';
import { autoGrow, notice } from './ui-common.js';
import { prepareShots, sendAsk } from './flows.js';
import { loadProfile, activeWeak } from './profile.js';
import { createMic } from './ui-voice.js';

const HINTS = ['期末复习怎么安排', '移项为什么要变号', '一般现在时怎么用', '地球公转和四季', '她总说“粗心”怎么办'];

export function createHome(ctx) {
  const el = h('div', { className: 'screen home' });
  let askShots = [];
  let sending = false;
  let attaching = false;        // photos picked for a question are being read in
  let askText = () => '';       // what is typed in the question box right now
  let box = null;               // the question box on screen
  let keepText = '';            // what it held when she left this screen: still there when she comes back
  let mic = null;               // 语音输入

  function needSetup() {
    if (ctx.configured()) return false;
    toast('先到设置里连上 AI');
    ctx.go('/settings');
    return true;
  }

  async function snap(capture) {
    if (needSetup()) return;
    const files = await pickImages({ capture, multiple: !capture });
    if (!files.length) return;
    ctx.draft = { files: files.slice(0, 3) };
    ctx.go('/snap');
  }

  async function show() {
    const s = ctx.settings();
    const [threads, papers, quizzes, profile] = await Promise.all([
      ctx.store.all('threads').catch(() => []), ctx.store.all('papers').catch(() => []), ctx.store.all('quizzes').catch(() => []), loadProfile(ctx),
    ]);
    const weak = activeWeak(profile);

    // 问一问
    const ta = h('textarea', { rows: 2, placeholder: '问一个学习上的问题，哪一科都可以', attrs: { enterkeyhint: 'send', 'aria-label': '问一问' } });
    ta.value = keepText;
    box = ta;
    askText = () => ta.value;
    if (mic) mic.dispose();
    mic = createMic(ctx, { target: ta, above: '.ask-box', steady: true });
    const myMic = mic;
    const fit = autoGrow(ta, 160, () => myMic.holding());   // while she dictates the box keeps its height: the microphone must not move
    const thumbs = h('div', { className: 'thumbs', hidden: true });
    const sendBtn = h('button', { type: 'button', className: 'round-btn go', disabled: true, attrs: { 'aria-label': '发送' } }, icon('send', 20));
    const refresh = () => {
      sendBtn.disabled = sending || (!ta.value.trim() && !askShots.length);
      thumbs.hidden = !askShots.length;
      thumbs.replaceChildren(...askShots.map((sh, i) => h('div', { className: 'thumb' }, h('img', { src: sh.thumb || sh.dataURL, alt: '' }),
        h('button', { type: 'button', className: 'thumb-x', attrs: { 'aria-label': '去掉' }, on: { click: () => { askShots.splice(i, 1); refresh(); } } }, icon('close', 13)))));
    };
    ta.addEventListener('input', refresh);
    const attach = async () => {
      const files = await pickImages({ multiple: true });
      if (!files.length) return;
      attaching = true;
      try { askShots.push(...(await prepareShots(files.slice(0, 3 - askShots.length)))); } catch (e) { toast((e && e.message) || '照片没读出来'); } finally { attaching = false; }
      refresh();
    };
    const send = async () => {
      await myMic.settle();   // still dictating: finish, and wait for the last words
      if (sending || (!ta.value.trim() && !askShots.length) || needSetup()) return;
      sending = true;
      refresh();
      try {
        const t = await sendAsk(ctx, { text: ta.value, shots: askShots });
        askShots = [];
        ta.value = '';
        ctx.go('/t/' + t.id);
      } catch (e) { toast((e && e.message) || '没发出去'); } finally { sending = false; }
    };
    sendBtn.addEventListener('click', send);
    const askBox = h('div', { className: 'ask-box' }, thumbs, ta,
      h('div', { className: 'ask-row' },
        h('button', { type: 'button', className: 'round-btn', attrs: { 'aria-label': '加照片' }, on: { click: attach } }, icon('image', 20)),
        h('div', { className: 'ask-hints' }, ...HINTS.map(t => h('button', { type: 'button', text: t, on: { click: () => { ta.value = t; fit(); refresh(); ta.focus(); } } }))),
        mic.el, sendBtn));

    // 最近
    const items = [
      ...threads.map(t => ({ at: t.updatedAt || t.createdAt, kind: t.kind === 'problem' ? 'problem' : 'ask', rec: t })),
      ...papers.map(p => ({ at: p.updatedAt || p.createdAt, kind: 'paper', rec: p })),
      ...quizzes.map(q => ({ at: q.updatedAt || q.createdAt, kind: 'quiz', rec: q })),
    ].sort((a, b) => b.at - a.at).slice(0, 40);
    const rows = items.map(it => recentRow(it));

    put(el,
      h('div', { className: 'home-head' },
        h('div', {}, h('h1', { className: 'home-title', text: APP_NAME }),
          h('div', { className: 'home-sub', text: [s.child, s.grade].filter(Boolean).join(' · ') })),
        h('button', { type: 'button', className: 'topbar-btn', attrs: { 'aria-label': '设置' }, on: { click: () => ctx.go('/settings') } }, icon('gear', 24))),
      ctx.configured() ? null : h('div', { style: { marginBottom: '12px' } }, notice('warn', '还没连上 AI。到设置里填好中转站地址和 Poe Key 就能用了。',
        h('button', { type: 'button', className: 'btn small', text: '去设置', on: { click: () => ctx.go('/settings') } }))),
      s.mock ? h('div', { style: { marginBottom: '12px' } }, notice('info', '现在是模拟模式：不联网，回答是录好的样例。到设置里可以关掉。')) : null,
      h('button', { type: 'button', className: 'hero', on: { click: () => snap(true) } },
        h('span', { className: 'hero-icon' }, icon('camera', 30)),
        h('span', { className: 'hero-main' }, h('span', { className: 'hero-title', text: '拍一道题' }), h('div', { className: 'hero-desc', text: '拍下不会的题，分步配图讲明白' })),
        icon('chev', 22)),
      h('div', { className: 'hero-alt' }, h('button', { type: 'button', on: { click: () => snap(false) } }, icon('image', 16), '从相册选一张')),
      askBox,
      h('div', { className: 'tiles' },
        h('button', { type: 'button', className: 'tile', on: { click: () => { if (!needSetup()) ctx.go('/paper/new'); } } },
          h('span', { className: 'tile-icon' }, icon('paper', 22)), h('span', { className: 'tile-title', text: '拍试卷（数学）' }), h('span', { className: 'tile-desc', text: '找薄弱点，出练习卷' })),
        h('button', { type: 'button', className: 'tile b', on: { click: () => ctx.go('/profile') } },
          h('span', { className: 'tile-icon' }, icon('target', 22)), h('span', { className: 'tile-title', text: '薄弱点档案' }),
          h('span', { className: 'tile-desc', text: weak.length ? `${weak.length} 个待加强` : '分析试卷后这里有记录' }))),
      h('div', { className: 'sec-head' }, h('h2', { className: 'sec-title', text: '最近' })),
      rows.length ? h('div', { className: 'list' }, ...rows) : h('div', { className: 'list' }, h('div', { className: 'empty', text: '还没有记录。拍一道题试试。' })));
    fit();
    refresh();
  }

  function recentRow({ kind, rec, at }) {
    const running = !!ctx.jobs.get(rec.id);
    const iconBox = h('span', { className: 'row-icon ' + kind }, icon(kind === 'problem' ? 'camera' : kind === 'ask' ? 'chat' : kind === 'paper' ? 'paper' : 'pencil', 20));
    let title = rec.title || '';
    const sub = [];
    let path = '/';
    if (kind === 'problem' || kind === 'ask') {
      path = '/t/' + rec.id;
      title = title || (kind === 'problem' ? '一道题' : '问答');
      sub.push(kind === 'problem' ? (rec.subject ? rec.subject + ' · 讲题' : '讲题') : '问一问');
      if (running) sub.push(kind === 'problem' ? '正在讲…' : '正在回答…');
      else if (rec.status === 'working') sub.push('没讲完');
      else if (rec.status === 'error') sub.push('没成功');
      const first = (rec.messages || []).find(m => m.role === 'user' && (m.images || []).length);
      if (first) ctx.images.thumb(first.images[0]).then(url => { if (url) iconBox.replaceChildren(h('img', { src: url, alt: '' })); });
    } else if (kind === 'paper') {
      path = '/paper/' + rec.id;
      title = title || '数学卷';
      sub.push('试卷分析');
      if (running) sub.push('正在分析…');
      else if (rec.status === 'done') sub.push(`${((rec.state && rec.state.report && rec.state.report.weak_points) || []).length} 个薄弱点`);
      else sub.push('没分析完');
    } else {
      path = '/quiz/' + rec.id;
      title = title || '练习卷';
      sub.push('练习卷');
      if (running) sub.push(rec.status === 'ready' ? '正在批改…' : '正在出题…');
      else if (rec.grade) sub.push(`已批改 ${Math.round(Number(rec.grade.got) * 10) / 10}/${rec.grade.full} 分`);
      else if (rec.status === 'ready') sub.push(`${(rec.questions || []).length} 题，待做`);
      else sub.push('没出完');
    }
    sub.push(dayLabel(at));
    const subEl = h('div', { className: 'row-sub' });
    sub.forEach((t, i) => { if (i) subEl.append(h('span', { className: 'dot' })); subEl.append(h('span', { text: t })); });
    return h('button', { type: 'button', className: 'row', on: { click: () => ctx.go(path) } },
      iconBox, h('span', { className: 'row-main' }, h('div', { className: 'row-title', text: title }), subEl), h('span', { className: 'row-chev' }, icon('chev', 18)));
  }

  // a question being written: typed words, photos attached or being read in, or on its way out.
  // or being dictated. app.js asks before it loads a new version, so that none of it is lost.
  const holding = () => sending || attaching || askShots.length > 0 || !!askText().trim() || !!(mic && mic.active());
  function hide() {
    if (box) keepText = box.value;
    box = null;
    if (mic) { mic.dispose(); mic = null; }
  }
  return { el, show, hide, holding };
}
