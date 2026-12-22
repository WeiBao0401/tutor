// 话筒按钮：说的话变成输入框里的字，边说边出，说完自己看一眼再发（不会自动发出去）。
//   按住说，松开结束；按住时往上滑再松开是取消。
//   轻点一下开始，说完再点一下结束（长一点的话不用一直按着）；这时小条上有“取消”。
//   第一次用，手机会问“允许使用麦克风”：点了允许就直接开始听，不用再按一次。
// 话筒上方的小条说现在在干什么，音量条跟着声音跳，看得出它在听。
//   createMic(ctx, { target, above, steady }) -> { el, active(), holding(), settle(), finish(), dispose() }
//     target   要填字的 textarea / input；每次填字都发一个 input 事件，页面原有的监听（自动长高、发送按钮）照常工作
//     above    小条浮在哪个框的上边（CSS 选择器，从 target 往外找；不给就是 target 自己）：不能挡住正在出字的地方
//     steady   输入框会随着字变高、把话筒往下挤的页面（首页）传 true：说话期间 holding() 是 true，页面这时不要改框的高度
//              （autoGrow 的第三个参数），框里只显示最新的几行，说完再展开。不然话筒会从手指底下跑开。
//     settle() 发送之前调：还在听就结束，等最终的字填进去
//     dispose() 离开这一页时调：不再听，已经出来的字留着
import { h, icon, toast, confirmBox } from './dom.js';
import { VOICE } from './config.js';
import { joinText } from './voice.js';

let active = null;   // the microphone that is listening right now: one at a time in the whole app

if (typeof document !== 'undefined') {
  // the app goes to the background: stop listening, keep what was said
  document.addEventListener('visibilitychange', () => { if (document.hidden && active) active.finish(); });
}

export function createMic(ctx, { target, above = '', steady = false, cls = '' } = {}) {
  const voice = ctx.voice;
  // Both icons are always in the button and CSS shows one of them. Nothing inside the button is ever replaced, and
  // the icons take no touches themselves: on the iPhone, removing the element a finger is on loses the end of that
  // touch and the whole next tap (seen in Safari: the second tap of “点一下开始，再点一下结束” never arrived).
  const btn = h('button', { type: 'button', className: 'round-btn mic' + (cls ? ' ' + cls : ''), attrs: { 'aria-label': '语音输入', 'aria-pressed': 'false' } },
    h('span', { className: 'mic-i' }, icon('mic', 20)), h('span', { className: 'stop-i' }, icon('stop', 20)));
  const bars = [0, 1, 2, 3, 4].map(() => h('i'));
  const label = h('span', { className: 'voice-label' });
  const cancelBtn = h('button', { type: 'button', className: 'voice-cancel', text: '取消', hidden: true });
  const pill = h('div', { className: 'voice-pill', attrs: { role: 'status' } }, h('span', { className: 'voice-meter' }, ...bars), label, cancelBtn);
  // Sits at `position: fixed; top: 0; left: 0` while the bar is up, to tell where that really is. On the iPhone, with
  // the keyboard open, the page is pushed up inside the window: rectangles are measured from what is visible, fixed
  // positions from the pushed-up page. Seen in Safari: the two were 330 px apart and the bar sat above the screen.
  // Its height is the status bar's (the notch / Dynamic Island), which the bar must stay out of.
  const origin = h('i', { className: 'voice-origin', attrs: { 'aria-hidden': 'true' } });
  let ses = null;        // the dictation in progress
  let raf = 0;
  let lastPointer = -1e9;
  let wantSetup = false;   // pressed while 语音输入 is not set up: explained once the finger is up
  let disposed = false;
  const nowMs = () => performance.now();

  // the newest words stay in view
  const tail = () => { try { target.scrollTop = target.scrollHeight; } catch (e) { /* an input has no scroll */ } };
  // Tells the page its box changed (it refits the box and the send button).
  // iPhone, keyboard up: every time a box is told this way Safari moves the whole page 1 px (measured in the simulator:
  // 161, 160, 159 … one step per piece of text, so the box slid out from under the finger while she talked).
  // New words are no reason for the page to move, so it is put back at once.
  const fire = () => {
    const y = window.scrollY;
    target.dispatchEvent(new Event('input', { bubbles: true }));
    tail();
    const moved = window.scrollY - y;
    if (moved && Math.abs(moved) <= 2) {
      try { window.scrollTo({ left: window.scrollX, top: y, behavior: 'instant' }); } catch (e) { window.scrollTo(window.scrollX, y); }
    }
  };
  const held = () => steady && !!ses && ses.phase !== 'finishing';
  // what was said so far goes after what the box already held; a box she has typed into meanwhile is left alone
  function write(s, text) {
    s.text = text;
    if (target.value !== s.shown) return;
    const v = joinText(s.base, text);
    if (v === s.shown) return;
    const was = target.value;
    target.value = v;
    s.shown = v;
    // a box that is held still (home) has one thing to learn while she talks: that it is no longer empty (the send button)
    if (held() && !was.trim() === !v.trim()) tail(); else fire();
  }

  // ---------------------------------------------------------------- what the button and the small bar show
  // above the box the words are going into (never on top of them), its right edge on the microphone's
  function place() {
    const r = btn.getBoundingClientRect();
    const box = ((above && target.closest(above)) || target).getBoundingClientRect();
    const o = origin.getBoundingClientRect();
    let top = Math.min(box.top, r.top) - pill.offsetHeight - 10;
    // the box sits right under the status bar: no room above it, so the bar goes below (still not on the words)
    if (top < o.height + 6) top = Math.max(box.bottom, r.bottom) + 10;
    pill.style.top = Math.round(top - o.top) + 'px';
    pill.style.right = Math.max(8, Math.round(o.left + document.documentElement.clientWidth - r.right)) + 'px';
  }
  function frame() {
    raf = 0;
    const s = ses;
    if (!s || s.phase === 'finishing') return;
    s.lv += (s.level - s.lv) * 0.4;
    s.level *= 0.86;   // falls back between two blocks of sound
    const t = nowMs() / 1000;
    const lv = Math.min(1, s.lv);
    bars.forEach((b, i) => { b.style.transform = `scaleY(${(0.16 + lv * (0.42 + 0.42 * Math.abs(Math.sin(t * (5 + i * 1.7) + i * 1.3)))).toFixed(3)})`; });
    btn.style.setProperty('--lv', lv.toFixed(3));
    place();
    raf = requestAnimationFrame(frame);
  }
  function paint() {
    const s = ses;
    const on = !!s && s.phase !== 'finishing';
    const latched = on && s.mode === 'latched';
    btn.classList.toggle('on', on);
    btn.classList.toggle('cancel', on && s.armed);
    btn.classList.toggle('busy', !!s && s.phase === 'finishing');
    btn.classList.toggle('latched', latched);
    btn.setAttribute('aria-label', latched ? '结束语音输入' : '语音输入');
    btn.setAttribute('aria-pressed', String(on));
    if (!on) {
      pill.remove();
      origin.remove();
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      btn.style.removeProperty('--lv');
      return;
    }
    label.textContent = s.armed ? '松开取消' : s.phase === 'starting' ? '正在打开麦克风…' : s.note || (latched ? '说完点一下话筒' : '松开结束 · 上滑取消');
    cancelBtn.hidden = !latched;
    pill.classList.toggle('cancel', s.armed);
    pill.classList.toggle('wait', s.phase === 'starting');
    if (!pill.isConnected) document.body.append(origin, pill);
    place();
    if (!raf) raf = requestAnimationFrame(frame);
  }

  // ---------------------------------------------------------------- one dictation
  function drop(s) {
    clearTimeout(s.idle);
    if (ses === s) ses = null;
    if (active === api && !ses) active = null;
    paint();
    if (steady && !ses) fire();   // the box may now take the height its words need
  }
  // tap-to-talk only: nothing new for a while, so it stops by itself and the microphone is not left open
  function armIdle(s) {
    clearTimeout(s.idle);
    if (ses !== s || s.mode !== 'latched' || s.phase !== 'listening') return;
    s.idle = setTimeout(() => { if (ses === s && s.mode === 'latched' && s.phase === 'listening') finish(s); }, VOICE.idleEndMs);
  }
  function listening(s) {
    if (ses !== s || s.phase !== 'starting') return;
    s.phase = 'listening';
    armIdle(s);
    paint();
  }

  async function setup() {
    if (await confirmBox('语音输入用豆包语音识别，边说边出字。先到设置里填一次 APP ID 和 Access Token。', '去设置')) {
      ctx.focus = 'voice';
      ctx.go('/settings');
    }
  }

  // Called straight from the tap (no await before voice.start: the audio has to be set up inside the tap).
  function begin(pointer) {
    if (disposed || !voice) return;
    if (!voice.ready()) { setup(); return; }
    if (active && active !== api) active.finish();
    const s = { base: target.value, shown: target.value, text: '', t0: nowMs(), mode: pointer ? 'hold' : 'latched', phase: 'starting',
      down: !!pointer, y0: pointer ? pointer.clientY : 0, armed: false, level: 0, lv: 0, note: '', idle: 0, done: null, failed: false, started: null };
    ses = s;
    active = api;
    paint();
    s.started = voice.start({
      onPartial: t => { if (ses === s) { write(s, t); armIdle(s); } },
      onLevel: v => { if (ses === s) { s.level = Math.max(s.level, Math.min(1, Math.sqrt(Math.max(0, v)) * 2.4)); listening(s); } },
      // 豆包 dropped out while she is talking: the recording goes on and is written down another way at the end
      onError: msg => {
        if (ses !== s || s.phase === 'finishing') return;
        if (voice.canBackup && !voice.canBackup()) { finish(s); return; }
        s.note = '豆包没连上，说完后换个方式听写';
        paint();
      },
      // the recognition ended by itself: the longest one dictation can be
      onFinal: () => { if (ses === s && s.phase !== 'finishing') { toast(`说满 ${Math.round(VOICE.maxMs / 1000)} 秒了，先停在这儿。要接着说，再点一下话筒。`, 3500); finish(s); } },
    });
    s.started.then(() => listening(s), err => {
      s.failed = true;
      if (ses !== s) return;
      drop(s);
      if (err && err.code === 'notready') setup();
      else toast((err && err.message) || '语音没开起来，再试一次。', 3000);
    });
  }

  function commit(s, text) {
    const final = String(text || '').trim() || s.text;
    if (!final) { if (ses === s && target.value === s.base) toast('没听到声音，再说一次。', 2200); return; }
    const cur = ses;
    if (cur && cur !== s && cur.base === s.shown) {
      // the next dictation began on top of this one's unfinished words: put the final words underneath it
      const under = joinText(s.base, final);
      if (target.value === cur.shown && under !== cur.base) {
        cur.base = under;
        cur.shown = joinText(under, cur.text);
        target.value = cur.shown;
        fire();
      }
      return;
    }
    write(s, final);
  }

  function finish(s = ses) {
    if (!s) return Promise.resolve();
    if (s.done) return s.done;
    s.phase = 'finishing';
    s.down = false;
    clearTimeout(s.idle);
    paint();
    if (steady) fire();   // she is done talking: the box may grow to show all of it
    s.done = (async () => {
      try {
        await s.started;
        const text = await voice.stop({ onBackup: () => toast('豆包语音没连上，正在换个方式听写，要等几秒。', 6000) });
        commit(s, text);
      } catch (err) {
        if (!s.failed) toast((err && err.message) || '没听清，再说一次。', 3500);
      } finally {
        drop(s);
      }
    })();
    return s.done;
  }

  // slide up and let go, or 取消 on the small bar: what this dictation put into the box is taken out again
  function cancel(s = ses) {
    if (!s || s.phase === 'finishing') return;
    voice.cancel();
    if (target.value === s.shown && s.shown !== s.base) { target.value = s.base; fire(); }
    drop(s);
  }

  // ---------------------------------------------------------------- touches
  btn.addEventListener('contextmenu', e => e.preventDefault());
  btn.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    e.preventDefault();
    lastPointer = nowMs();
    const s = ses;
    if (s && s.phase !== 'finishing') {
      if (s.mode === 'latched' && !s.down) finish(s);
      return;
    }
    // Not set up yet: say so when the finger is up. A dialog that appears under a finger that is still down gets
    // the rest of that tap, and its 去设置 button would be pressed without having been read.
    if (!voice.ready()) { wantSetup = true; return; }
    // the last dictation is still getting its final words: it carries on by itself, this one starts right away
    if (s) { ses = null; }
    try { btn.setPointerCapture(e.pointerId); } catch (err) { /* fine */ }
    begin(e);
  });
  btn.addEventListener('pointermove', e => {
    const s = ses;
    if (!s || !s.down || s.phase === 'finishing') return;
    const armed = s.y0 - e.clientY > VOICE.cancelPx;
    if (armed !== s.armed) { s.armed = armed; paint(); }
  });
  const release = cancelled => {
    lastPointer = nowMs();
    if (wantSetup) { wantSetup = false; if (!cancelled) setTimeout(setup, 80); return; }
    const s = ses;
    if (!s || !s.down) return;
    s.down = false;
    if (s.armed && !cancelled) { cancel(s); return; }
    s.armed = false;
    // A short tap keeps listening until the next tap. So does a touch that ended before the microphone was open:
    // the “允许使用麦克风” sheet takes the touch away, and nothing has been heard yet anyway.
    if (s.phase === 'starting' || (!cancelled && nowMs() - s.t0 < VOICE.tapMs)) {
      s.mode = 'latched';
      paint();
      armIdle(s);
      return;
    }
    finish(s);
  };
  btn.addEventListener('pointerup', () => release(false));
  btn.addEventListener('pointercancel', () => release(true));
  // The touch that ends here must not also become a click on whatever is under the finger by then: the box grows
  // while she talks and the button moves away, so that click could land on the text box and pop the keyboard up.
  btn.addEventListener('touchend', e => { if (e.cancelable) e.preventDefault(); });
  // a click with no touch behind it (VoiceOver, a keyboard): one click starts, the next one ends
  btn.addEventListener('click', () => {
    if (nowMs() - lastPointer < 800) return;
    const s = ses;
    if (s) { if (s.phase !== 'finishing') finish(s); return; }
    begin(null);
  });
  // on click, not on touch down: the bar goes away at once, and the rest of the tap would land on what is behind it
  cancelBtn.addEventListener('click', () => cancel());

  const api = {
    el: btn,
    active: () => !!ses,
    holding: held,
    settle: () => (ses ? finish(ses) : Promise.resolve()),
    finish: () => (ses ? finish(ses) : Promise.resolve()),
    dispose() {
      disposed = true;
      const s = ses;
      if (s) {
        if (s.phase !== 'finishing') voice.cancel();
        drop(s);
      }
      pill.remove();
      origin.remove();
    },
  };
  return api;
}
