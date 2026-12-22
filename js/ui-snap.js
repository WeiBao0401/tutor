// 拍一道题，第二步：看一眼照片清不清楚，想补充就写一句，然后开始讲。
import { h, toast } from './dom.js';
import { topbar, photoTray, errText } from './ui-common.js';
import { newProblemThread } from './flows.js';
import { createMic } from './ui-voice.js';

export function createSnap(ctx) {
  const el = h('div', { className: 'screen snap' });
  let tray = null;
  let starting = false;
  let mic = null;   // 语音输入 for the note

  function hide() {
    if (mic) { mic.dispose(); mic = null; }
  }

  function show() {
    hide();
    starting = false;
    const startBtn = h('button', { type: 'button', className: 'btn block', text: '开始讲解', disabled: true });
    tray = photoTray({ max: 3, addLabel: '再拍一张', onChange: shots => { startBtn.disabled = !shots.length || starting; } });
    const note = h('textarea', { className: 'textarea', rows: 2, placeholder: '比如：只讲第 2 问；她卡在第二步；这是地理题', attrs: { 'aria-label': '补充说明' } });
    mic = createMic(ctx, { target: note });
    const myMic = mic;
    startBtn.addEventListener('click', async () => {
      const shots = tray.shots();
      if (!shots.length || starting) return;
      if (!ctx.configured()) { toast('先到设置里连上 AI'); ctx.go('/settings'); return; }
      starting = true;
      startBtn.disabled = true;
      startBtn.textContent = '正在准备…';
      try {
        await myMic.settle();   // a note still being dictated: wait for its last words
        const t = await newProblemThread(ctx, { shots, note: note.value });
        ctx.go('/t/' + t.id, { replace: true });
      } catch (e) {
        starting = false;
        startBtn.disabled = false;
        startBtn.textContent = '开始讲解';
        toast(errText(e));
      }
    });
    el.replaceChildren(
      topbar({ title: '拍一道题', onBack: () => ctx.back() }),
      tray.el,
      h('div', { className: 'field' },
        h('label', { className: 'field-label', text: '想补充的话（可不填，可以用说的）' }), h('div', { className: 'voice-field' }, note, mic.el),
        h('div', { className: 'field-hint', text: '照片里有她的作答或老师的批改也没关系，会一起看，指出错在哪。' })),
      h('div', { className: 'sticky-foot' }, startBtn));
    if (ctx.draft && ctx.draft.files) {
      const files = ctx.draft.files;
      ctx.draft = null;
      tray.add(files);
    }
  }

  return { el, show, hide };
}
