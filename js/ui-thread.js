// 一道题的讲解（两层：家长速览 + 给孩子看的分步讲解），或一次问答。讲完可以接着问。
// The stream is drawn section by section: each 【标签】 has its own renderer, so finished parts (and their figures)
// are not re-rendered while the rest is still coming in.
import { h, icon, toast, pickImages, confirmBox } from './dom.js';
import { topbar, section, notice, viewPhoto, menu, autoGrow, errText } from './ui-common.js';
import { createRich, plainText, inlineNode } from './rich.js';
import { parseTeach } from './solve.js';
import { startTeach, startAsk, sendAsk, prepareShots } from './flows.js';
import { createMic } from './ui-voice.js';

const QUICK = ['换一种讲法', '再出一道同类题', '出三道由易到难的同类题', '把用到的知识点再讲一遍'];

const VERIFY_TEXT = {
  same: '已核对：另一位老师独立做了一遍，答案一致。',
  kept: '已复核：两位老师的答案不一样，请第三位重做后，确认这份讲解是对的。',
  fixed: '第一次讲的答案有误，下面已经换成复核后的正确讲法。',
  disputed: '复核认为下面这份讲解的答案有误，重讲没有成功。先看复核的结论，再点右上角的“重新讲一遍”。',
  unverified: '这道题没能核对答案，讲解请对照课本或老师的答案再看一眼。',
};
const PHASE_TEXT = {
  checking: '另一位老师正在独立做这道题，核对答案',
  arbitrating: '两位老师的答案不一样，正在请第三位复核',
  reteaching: '复核发现第一次的答案有误，正在按正确解法重讲',
};

export function createThread(ctx) {
  const el = h('div', { className: 'screen thread' });
  let thread = null;
  let unwatch = null;
  let ui = null;       // nodes of the current thread
  let shots = [];      // photos attached to the next follow-up
  let token = 0;       // guards async work after the screen moved on
  let mic = null;      // 语音输入 for the follow-up box

  const child = () => ctx.settings().child || '孩子';
  const isProblem = () => thread && thread.kind === 'problem';
  const teachMsg = () => (isProblem() ? thread.messages.find(m => m.role === 'assistant' && m.kind === 'teach') : null);
  const job = () => (thread ? ctx.jobs.get(thread.id) : null);

  function hide() {
    if (unwatch) unwatch();
    unwatch = null;
    token++;
    if (mic) { mic.dispose(); mic = null; }
  }

  async function show({ id }) {
    hide();
    const my = token;
    shots = [];
    el.classList.remove('kid-mode');
    thread = await ctx.store.get('threads', id).catch(() => null);
    if (my !== token) return;
    if (!thread) {
      el.replaceChildren(topbar({ title: '讲解', onBack: () => ctx.back() }), h('div', { className: 'empty', text: '这条记录不见了。' }));
      return;
    }
    build();
    paint();
    watch();
  }

  function watch() {
    if (unwatch) unwatch();
    unwatch = null;
    const j = job();
    if (!j) return;
    const my = token;
    unwatch = ctx.jobs.watch(thread.id, async jb => {
      if (my !== token) return;
      if (jb.running) { live(jb); return; }
      const fresh = await ctx.store.get('threads', thread.id).catch(() => null);
      if (my !== token) return;
      if (fresh) thread = fresh;
      paint();
    });
    live(j);
  }

  // ------------------------------------------------------------ skeleton
  function build() {
    const kidBtn = h('button', { type: 'button', className: 'topbar-pill', on: { click: () => {
      const on = el.classList.toggle('kid-mode');
      kidBtn.classList.toggle('on', on);
      kidBtn.replaceChildren(icon('eye', 17), on ? '家长看' : `给${child()}看`);
      window.scrollTo({ top: 0 });
    } } }, icon('eye', 17), `给${child()}看`);
    const bar = topbar({ title: isProblem() ? '讲题' : '问一问', onBack: () => ctx.back(),
      right: [isProblem() ? kidBtn : null, h('button', { type: 'button', className: 'topbar-btn', attrs: { 'aria-label': '更多' }, on: { click: more } }, icon('more', 22))] });

    ui = { bar, top: h('div'), teach: null, msgs: h('div', { className: 'msgs' }), liveRich: null, liveId: '' };

    if (isProblem()) {
      const first = thread.messages[0] || {};
      const strip = h('div', { className: 'photo-strip' });
      for (const id of first.images || []) {
        const img = h('img', { alt: '题目照片' });
        const b = h('button', { type: 'button', on: { click: async () => viewPhoto(await ctx.images.get(id)) } }, img);
        ctx.images.thumb(id).then(url => { if (url) img.src = url; });
        strip.append(b);
      }
      ui.top.append(strip);
      if (first.text) ui.top.append(h('div', { className: 'parent-note only-parent', text: '补充：' + first.text }));
      ui.teach = buildTeach();
      ui.top.append(ui.teach.el);
    }

    // composer
    const ta = h('textarea', { rows: 1, placeholder: isProblem() ? '哪一步没懂？接着问' : '接着问', attrs: { enterkeyhint: 'send', 'aria-label': '接着问' } });
    const fit = autoGrow(ta, 120);
    const thumbs = h('div', { className: 'thumbs', hidden: true });
    const sendBtn = h('button', { type: 'button', className: 'round-btn go', attrs: { 'aria-label': '发送' } }, icon('send', 20));
    const quick = h('div', { className: 'quick' }, ...QUICK.map(t => h('button', { type: 'button', text: t, on: { click: () => send(t) } })));
    const refresh = () => {
      const running = !!job();
      sendBtn.className = 'round-btn ' + (running ? 'stop' : 'go');
      sendBtn.replaceChildren(running ? icon('stop', 20) : icon('send', 20));
      sendBtn.setAttribute('aria-label', running ? '停止' : '发送');
      sendBtn.disabled = !running && !ta.value.trim() && !shots.length;
      quick.hidden = running || !isProblem() || !(teachMsg() && teachMsg().text);
      thumbs.hidden = !shots.length;
      thumbs.replaceChildren(...shots.map((s, i) => h('div', { className: 'thumb' }, h('img', { src: s.thumb || s.dataURL, alt: '' }),
        h('button', { type: 'button', className: 'thumb-x', attrs: { 'aria-label': '去掉' }, on: { click: () => { shots.splice(i, 1); refresh(); } } }, icon('close', 13)))));
    };
    ta.addEventListener('input', refresh);
    if (mic) mic.dispose();
    mic = createMic(ctx, { target: ta, above: '.composer' });
    const myMic = mic;
    // still dictating: finish, wait for the last words, then send
    sendBtn.addEventListener('click', () => { if (job()) ctx.jobs.stop(thread.id); else myMic.settle().then(() => send(ta.value)); });
    const attach = async () => {
      const files = await pickImages({ multiple: true });
      if (!files.length) return;
      try { shots.push(...(await prepareShots(files.slice(0, Math.max(0, 3 - shots.length))))); } catch (e) { toast(errText(e)); }
      refresh();
    };
    ui.composer = { ta, fit, refresh };
    const composer = h('div', { className: 'composer' }, h('div', { className: 'composer-in' }, quick, thumbs,
      h('div', { className: 'compose-row' },
        h('button', { type: 'button', className: 'round-btn', attrs: { 'aria-label': '加照片' }, on: { click: attach } }, icon('image', 20)),
        h('div', { className: 'compose-box' }, ta), mic.el, sendBtn)));

    el.replaceChildren(bar, ui.top, ui.msgs, composer);
  }

  function buildTeach() {
    const status = h('div', { className: 'status-line', hidden: true });
    const alert = h('div', { hidden: true, style: { marginTop: '12px' } });
    const q = section({ cls: 'q', label: '题目' });
    const meta = h('div', { className: 'meta-row', hidden: true });
    const verify = h('div', { className: 'verify only-parent', hidden: true });
    const parent = section({ cls: 'parent only-parent', label: '家长速览', iconName: 'eye' });
    const kidHead = h('div', { className: 'kid-head', hidden: true }, h('span', { text: `分步讲解 · 可以直接给${child()}看` }));
    const kid = section({ cls: 'kid' });
    const answer = section({ cls: 'answer', label: '答案', iconName: 'check' });
    const method = section({ cls: 'method', label: '一句话方法', iconName: 'spark' });
    const warn = section({ cls: 'warn', label: '易错提醒', iconName: 'alert' });
    const practice = section({ cls: 'practice', label: '练一练', iconName: 'pencil' });
    const ansBody = h('div', { className: 'rich' });
    const ansRich = createRich(ansBody);
    const ansWrap = h('div', { className: 'practice-ans', hidden: true }, ansBody);
    const ansBtn = h('button', { type: 'button', className: 'btn soft small', text: '看答案', hidden: true, style: { marginTop: '10px' },
      on: { click: () => { ansWrap.hidden = !ansWrap.hidden; ansBtn.textContent = ansWrap.hidden ? '看答案' : '收起答案'; } } });
    practice.el.append(ansBtn, ansWrap);
    const el2 = h('div', { className: 'teach' }, status, q.el, meta, verify, parent.el, kidHead, kid.el, answer.el, method.el, warn.el, practice.el, alert);
    const map = { '题目': q, '家长速览': parent, '讲解': kid, '答案': answer, '一句话方法': method, '易错提醒': warn, '练一练': practice };

    function paintText(text, running) {
      const t = parseTeach(text);
      const tagged = t.sections.filter(s => s.tag);
      const lastTag = tagged.length ? tagged[tagged.length - 1].tag : '';
      for (const [tag, sec] of Object.entries(map)) {
        let body = t.get(tag);
        sec.el.hidden = !body;
        // "7. 如图…" would turn into a numbered list that restarts at 1: keep the question number as plain bold text
        if (tag === '题目') body = body.replace(/^(\s*)(\d{1,3})\s*[.．、]\s*/, '$1**$2.** ');
        if (body) sec.rich.set(body, { streaming: running && tag === lastTag });
      }
      if (!tagged.length && text.trim()) {   // the model ignored the format: still show what it wrote
        kid.el.hidden = false;
        kid.rich.set(text, { streaming: running });
      }
      kidHead.hidden = kid.el.hidden;
      const pa = t.get('练一练答案');
      ansRich.set(pa, { streaming: running && lastTag === '练一练答案' });
      ansBtn.hidden = !pa || (running && lastTag === '练一练答案');
      if (!pa) ansWrap.hidden = true;
      const chips = [];
      if (t.subject && t.has('知识点')) chips.push(h('span', { className: 'chip accent', text: t.subject }));
      if (t.points && (t.has('家长速览') || !running)) chips.push(h('span', { className: 'chip wrap', text: plainText(t.points, 80) }));
      meta.hidden = !chips.length;
      meta.replaceChildren(...chips);
      return t;
    }

    function paintVerify(v, phase, running) {
      const st = v && v.status;
      if (running && PHASE_TEXT[phase]) {
        verify.hidden = false;
        verify.className = 'verify only-parent';
        verify.replaceChildren(h('span', { className: 'spin' }), h('span', { className: 'dots', text: PHASE_TEXT[phase] }));
        return;
      }
      if (!st || st === 'none' || st === 'pending') { verify.hidden = true; return; }
      verify.hidden = false;
      verify.className = 'verify only-parent ' + st;
      const note = st === 'same' ? '' : String(v.note || '').trim();
      // the third teacher's reason is written for the parent and may hold formulas; a technical error message is not shown
      verify.replaceChildren(icon(st === 'unverified' || st === 'disputed' ? 'alert' : st === 'fixed' ? 'redo' : 'check', 17),
        h('span', {}, VERIFY_TEXT[st] || '', note && st !== 'unverified' ? inlineNode('div', note, 'verify-note') : null));
    }

    return { el: el2, status, alert, paintText, paintVerify };
  }

  // ------------------------------------------------------------ paint from the stored thread
  function paint() {
    if (!ui) return;
    const j = job();
    const running = !!j;
    if (isProblem()) {
      const tm = teachMsg();
      const teachRunning = running && j.state.kind === 'teach';
      const text = teachRunning ? j.state.text || '' : (tm && tm.text) || '';
      ui.teach.paintText(text, teachRunning);
      ui.teach.paintVerify(teachRunning ? j.state.verify : tm && tm.verify, teachRunning ? j.state.phase : '', teachRunning);
      paintTeachStatus(teachRunning, text, tm);
    }
    paintMsgs();
    ui.composer.refresh();
  }

  function paintTeachStatus(running, text, tm) {
    const { status, alert } = ui.teach;
    status.hidden = !(running && !text);
    if (!status.hidden) status.replaceChildren(h('span', { className: 'spin' }), h('span', { className: 'dots', text: '正在看题、解题，先做对再讲，要等十几秒' }));
    alert.hidden = true;
    alert.replaceChildren();
    if (running) return;
    const retry = h('button', { type: 'button', className: 'btn small', text: text ? '重新讲一遍' : '重试', on: { click: reteach } });
    if (tm && tm.error && tm.error.code !== 'abort') {
      alert.hidden = false;
      alert.append(notice('err', (text ? '讲到一半断了：' : '这次没讲成：') + tm.error.message, retry));
    } else if (tm && tm.error && tm.error.code === 'abort') {
      alert.hidden = false;
      alert.append(notice('info', '已停止。', retry));
    } else if (thread.status === 'working') {
      alert.hidden = false;
      alert.append(notice('warn', text ? '上次没讲完（可能是中途切到了别的 App）。' : '上次还没开始讲就断了。', retry));
    } else if (tm && tm.partial) {
      alert.hidden = false;
      alert.append(notice('warn', '这次的讲解可能没写完整。', retry));
    }
  }

  function paintMsgs() {
    const j = job();
    const askRunning = !!j && j.state.kind === 'ask';
    const tm = teachMsg();
    const list = thread.messages.filter((m, i) => m !== tm && !(isProblem() && i === 0));
    ui.liveRich = null;
    ui.liveId = '';
    const nodes = [];
    list.forEach((m, i) => {
      if (m.role === 'user') {
        const thumbs = h('div', { className: 'thumbs' });
        for (const id of m.images || []) {
          const img = h('img', { alt: '照片' });
          ctx.images.thumb(id).then(url => { if (url) img.src = url; });
          thumbs.append(h('button', { type: 'button', className: 'thumb', on: { click: async () => viewPhoto(await ctx.images.get(id)) } }, img));
        }
        nodes.push(h('div', { className: 'msg user', dataset: { id: m.id } }, (m.images || []).length ? thumbs : null, m.text ? h('div', { className: 'bubble', text: m.text }) : null));
        return;
      }
      const isLast = i === list.length - 1;
      const body = h('div', { className: 'rich' });
      const rich = createRich(body);
      const liveNow = askRunning && isLast;
      const text = liveNow ? j.state.text || '' : m.text || '';
      rich.set(text, { streaming: liveNow });
      const card = h('div', { className: 'card' }, body);
      const node = h('div', { className: 'msg bot', dataset: { id: m.id } }, card);
      if (liveNow) {
        ui.liveRich = rich;
        ui.liveId = m.id;
        if (!text) card.prepend(h('div', { className: 'status-line', style: { margin: '0' } }, h('span', { className: 'spin' }), h('span', { className: 'dots', text: '正在想' })));
      } else if (isLast) {
        const retry = h('button', { type: 'button', className: 'btn small', text: '重新回答', on: { click: reask } });
        if (m.error && m.error.code === 'abort') node.append(h('div', { className: 'msg-foot' }, h('span', { text: '已停止' }), h('button', { type: 'button', className: 'link', text: '重新回答', on: { click: reask } })));
        else if (m.error) node.append(h('div', { style: { marginTop: '8px' } }, notice('err', (text ? '回答到一半断了：' : '这次没答成：') + m.error.message, retry)));
        else if (thread.status === 'working') node.append(h('div', { style: { marginTop: '8px' } }, notice('warn', '上次没答完（可能是中途切到了别的 App）。', retry)));
        if (!text) card.hidden = true;
      }
      nodes.push(node);
    });
    // a user turn with no answer after it (the app was closed right after sending)
    const last = list[list.length - 1];
    if (last && last.role === 'user' && !askRunning) {
      nodes.push(h('div', { className: 'msg bot' }, notice('warn', '这一条还没有回答。', h('button', { type: 'button', className: 'btn small', text: '回答', on: { click: reask } }))));
    }
    ui.msgs.replaceChildren(...nodes);
  }

  // ------------------------------------------------------------ live updates from a running job
  function live(j) {
    if (!ui) return;
    if (j.state.kind === 'teach' && ui.teach) {
      const text = j.state.text || '';
      ui.teach.paintText(text, true);
      ui.teach.paintVerify(j.state.verify, j.state.phase, true);
      ui.teach.status.hidden = !!text;
      if (!text && !ui.teach.status.firstChild) paintTeachStatus(true, text, null);
      ui.teach.alert.hidden = true;
    } else if (j.state.kind === 'ask') {
      if (!ui.liveRich || ui.liveId !== j.state.msgId) { if (j.state.msgId) refreshFromStore(); return; }
      const text = j.state.text || '';
      if (text) {
        const wait = ui.liveRich && ui.msgs.querySelector(`.msg.bot[data-id="${ui.liveId}"] .status-line`);
        if (wait) wait.remove();
      }
      ui.liveRich.set(text, { streaming: true });
    }
    ui.composer.refresh();
  }

  let refreshing = false;
  async function refreshFromStore() {
    if (refreshing) return;
    refreshing = true;
    const my = token;
    try {
      const fresh = await ctx.store.get('threads', thread.id).catch(() => null);
      if (my !== token || !fresh) return;
      thread = fresh;
      paintMsgs();
      ui.composer.refresh();
    } finally { refreshing = false; }
  }

  // ------------------------------------------------------------ actions
  async function send(text) {
    const body = String(text || '').trim();
    if ((!body && !shots.length) || job()) return;
    if (!ctx.configured()) { toast('先到设置里连上 AI'); ctx.go('/settings'); return; }
    const mine = shots;
    shots = [];
    ui.composer.ta.value = '';
    ui.composer.fit();
    try {
      thread = await sendAsk(ctx, { thread, text: body, shots: mine });
    } catch (e) { toast(errText(e)); shots = mine; ui.composer.refresh(); return; }
    paintMsgs();
    ui.composer.refresh();
    watch();
    const users = ui.msgs.querySelectorAll('.msg.user');
    const lastUser = users[users.length - 1];
    if (lastUser) lastUser.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  async function reask() {
    if (job()) return;
    // drop a failed, empty answer so the retry writes into a fresh one
    const last = thread.messages[thread.messages.length - 1];
    if (last && last.role === 'assistant' && last !== teachMsg()) {
      thread.messages.pop();
      await ctx.store.put('threads', thread);
    }
    startAsk(ctx, thread.id);
    await refreshFromStore();
    paint();
    watch();
  }

  function reteach() {
    if (job()) return;
    startTeach(ctx, thread.id);
    window.scrollTo({ top: 0 });
    paint();
    watch();
  }

  function more() {
    menu([
      isProblem() && !job() ? { icon: 'redo', text: '重新讲一遍', run: async () => { if (await confirmBox('重新讲会换掉现在的讲解，后面的追问会保留。', '重新讲')) reteach(); } } : null,
      { icon: 'trash', text: '删除这条记录', danger: true, run: async () => {
        if (!(await confirmBox('删除后找不回来。', '删除'))) return;
        ctx.jobs.stop(thread.id);
        for (const m of thread.messages) for (const id of m.images || []) await ctx.images.del(id);
        await ctx.store.del('threads', thread.id);
        ctx.back();
      } },
    ]);
  }

  return { el, show, hide };
}
