// Pieces more than one screen uses.
//   topbar({ title, onBack, right: [node] }) -> header (header.setTitle(text))
//   richBox(text, cls) -> div.rich              一段排好版的图文（公式、图、表）
//   section({ cls, label, icon, side }) -> { el, rich, body, setLabel }   带小标题的卡片，rich 是流式渲染器
//   photoTray({ max, grid, onChange }) -> { el, add(files), shots(), busy(), clear() }   照片托盘：加、删、转
//   stepsView(defs) -> { el, set(key, state, sub, ratio) }                   进度清单
//   notice(kind, text, action) -> div
//   viewPhoto(dataURL), viewFigure(svg)
//   menu(items) -> 底部弹出的菜单
//   autoGrow(textarea, max, held)
import { h, icon, overlay, pickImages, toast } from './dom.js';
import { createRich, renderRich } from './rich.js';
import { prepareShots } from './flows.js';
import { rotate, thumb } from './image.js';

export function topbar({ title = '', onBack, right = [] } = {}) {
  const t = h('div', { className: 'topbar-title', text: title });
  const bar = h('header', { className: 'topbar' },
    onBack ? h('button', { type: 'button', className: 'topbar-btn', attrs: { 'aria-label': '返回' }, on: { click: onBack } }, icon('back', 24)) : h('span', { style: { width: '10px' } }),
    t, ...right);
  bar.setTitle = text => { t.textContent = text || ''; };
  return bar;
}

export function richBox(text, cls = '') {
  const box = h('div', { className: 'rich' + (cls ? ' ' + cls : '') });
  box.append(renderRich(text || ''));
  return box;
}

export function section({ cls = '', label = '', iconName = '', side = '' } = {}) {
  const sideEl = h('span', { className: 'label-side', text: side });
  const labelEl = h('div', { className: 'label' }, iconName ? icon(iconName, 16) : null, h('span', { text: label }), sideEl);
  const body = h('div', { className: 'rich' });
  const el = h('section', { className: 'card sect ' + cls }, label ? labelEl : null, body);
  return { el, body, rich: createRich(body), setSide: text => { sideEl.textContent = text || ''; } };
}

export function notice(kind, text, action) {
  return h('div', { className: 'notice ' + kind },
    icon(kind === 'ok' ? 'check' : 'alert', 18),
    h('div', { className: 'notice-body' }, h('div', { text }), action || null));
}

export function viewPhoto(dataURL) {
  if (!dataURL) return;
  overlay(h('img', { src: dataURL, alt: '照片' }));
}

export function viewFigure(svg) {
  if (!svg) return;
  const copy = svg.cloneNode(true);
  overlay(h('div', { className: 'overlay-fig' }, copy));
}

export function menu(items) {
  const close = () => { back.remove(); sheet.remove(); };
  const back = h('div', { className: 'overlay modal', on: { click: close } });
  const sheet = h('div', { className: 'sheet-menu' },
    ...items.filter(Boolean).map(it => h('button', { type: 'button', className: it.danger ? 'danger' : '', on: { click: () => { close(); it.run(); } } },
      it.icon ? icon(it.icon, 20) : null, h('span', { text: it.text }))),
    h('button', { type: 'button', on: { click: close } }, h('span', { className: 'muted', text: '取消' })));
  document.body.append(back, sheet);
  return close;
}

export function autoGrow(ta, max = 120, held = null) {
  // How tall the box wants to be is measured on a hidden twin, never on the box itself, and the box is only touched
  // when its height really changes. The usual way (set the box to `height: auto`, read, set it back) resizes the box
  // and moves what is under it for a moment, on every keystroke and every dictated word.
  //   held()  true while something wants the box left exactly as it is (dictation on the home screen: ui-voice.js)
  let twin = null;
  let again = false;
  const fit = () => {
    if (held && held()) return;
    const w = ta.isConnected ? ta.getBoundingClientRect().width : 0;
    if (!w) {   // not on screen yet: once more when it is
      if (!again) { again = true; requestAnimationFrame(() => { again = false; if (ta.isConnected && ta.getBoundingClientRect().width) fit(); }); }
      return;
    }
    if (!twin) {
      twin = ta.cloneNode(false);
      for (const name of ['id', 'name', 'placeholder', 'aria-label', 'enterkeyhint']) twin.removeAttribute(name);
      twin.setAttribute('aria-hidden', 'true');
      twin.tabIndex = -1;
      twin.readOnly = true;
      twin.style.cssText = 'position:absolute;left:0;top:0;visibility:hidden;pointer-events:none;height:auto';
    }
    if (twin.parentElement !== ta.parentElement) ta.parentElement.append(twin);
    twin.style.width = w + 'px';
    twin.value = ta.value;
    const want = Math.min(max, twin.scrollHeight) + 'px';
    if (ta.style.height !== want) ta.style.height = want;
  };
  ta.addEventListener('input', fit);
  return fit;
}

// 照片托盘。grid: 多页（试卷）用小图网格；否则一张一张大图（一道题）。
export function photoTray({ max = 3, grid = false, onChange, addLabel = '再加一张' } = {}) {
  let shots = [];
  let working = 0;
  const el = h('div', { className: grid ? 'shot-grid' : 'shots' });
  const changed = () => { draw(); if (onChange) onChange(shots); };

  async function add(files) {
    const list = [...(files || [])].slice(0, Math.max(0, max - shots.length));
    if (!list.length) return;
    working++;
    draw();
    try {
      for (const f of list) {
        try { shots.push(...(await prepareShots([f]))); } catch (e) { toast((e && e.message) || '这张照片没读出来'); }
        draw();
      }
    } finally { working--; changed(); }
  }

  async function turn(i) {
    const s = shots[i];
    if (!s || !s.blob) return;
    try {
      const r = await rotate(s.blob, 1, { maxSide: 1800, quality: 0.82 });
      let small = r.dataURL;
      try { small = await thumb(r.blob, 360); } catch (e) { /* 用大图当缩略图 */ }
      shots[i] = { blob: r.blob, dataURL: r.dataURL, thumb: small, width: r.width, height: r.height };
      changed();
    } catch (e) { toast('没转过来：' + ((e && e.message) || e)); }
  }

  async function pick(capture) {
    const files = await pickImages({ multiple: !capture && max - shots.length > 1, capture });
    await add(files);
  }

  function draw() {
    const nodes = shots.map((s, i) => h('div', { className: 'shot' },
      h('img', { src: grid ? s.thumb || s.dataURL : s.dataURL, alt: `第 ${i + 1} 张`, on: { click: () => viewPhoto(s.dataURL) } }),
      shots.length > 1 || grid ? h('span', { className: 'shot-no', text: String(i + 1) }) : null,
      h('div', { className: 'shot-tools' },
        h('button', { type: 'button', attrs: { 'aria-label': '转 90 度' }, on: { click: () => turn(i) } }, icon('redo', 16), h('span', { text: '转一下' })),
        h('button', { type: 'button', attrs: { 'aria-label': '删掉这张' }, on: { click: () => { shots.splice(i, 1); changed(); } } }, icon('trash', 16), h('span', { text: '删掉' })))));
    if (working) nodes.push(h('div', { className: grid ? 'add-shot' : 'status-line' }, h('span', { className: 'spin' }), h('span', { text: '正在处理照片…' })));
    if (shots.length < max && !working) {
      if (grid) {
        nodes.push(h('button', { type: 'button', className: 'add-shot', on: { click: () => pick(true) } }, icon('camera', 26), h('span', { text: shots.length ? '再拍一页' : '拍第一页' })));
        nodes.push(h('button', { type: 'button', className: 'add-shot', on: { click: () => pick(false) } }, icon('image', 26), h('span', { text: '从相册选' })));
      } else {
        nodes.push(h('div', { className: 'btn-row' },
          h('button', { type: 'button', className: 'btn quiet small', on: { click: () => pick(true) } }, icon('camera', 18), shots.length ? addLabel : '拍照'),
          h('button', { type: 'button', className: 'btn quiet small', on: { click: () => pick(false) } }, icon('image', 18), '从相册选')));
      }
    }
    el.replaceChildren(...nodes);
  }
  draw();
  return { el, add, shots: () => shots.slice(), busy: () => working > 0, clear: () => { shots = []; changed(); } };
}

// 进度清单：defs = [{ key, title }]；set(key, 'wait' | 'run' | 'done' | 'fail', 小字, 0..1)
export function stepsView(defs) {
  const rows = new Map();
  const el = h('div', { className: 'steps' });
  for (const d of defs) {
    const dot = h('div', { className: 'step-dot' });
    const sub = h('div', { className: 'step-sub' });
    const fill = h('i', { style: { width: '0%' } });
    const bar = h('div', { className: 'bar', hidden: true }, fill);
    const row = h('div', { className: 'step wait' }, dot, h('div', { className: 'step-main' }, h('div', { className: 'step-title', text: d.title }), sub, bar));
    rows.set(d.key, { row, dot, sub, bar, fill, n: rows.size + 1 });
    el.append(row);
  }
  const set = (key, state = 'wait', text = '', ratio = null) => {
    const r = rows.get(key);
    if (!r) return;
    r.row.className = 'step ' + state;
    r.dot.replaceChildren(state === 'run' ? h('span', { className: 'spin' }) : state === 'done' ? icon('check', 15) : state === 'fail' ? icon('close', 15) : String(r.n));
    r.sub.textContent = text || '';
    r.bar.hidden = !(state === 'run' && ratio !== null);
    if (ratio !== null) r.fill.style.width = Math.round(Math.max(0, Math.min(1, ratio)) * 100) + '%';
  };
  for (const k of rows.keys()) set(k, 'wait');
  return { el, set };
}

export const LEVEL_CHIP = { '严重': 'red', '中等': 'amber', '轻微': '', '已掌握': 'green' };
export const levelChip = level => h('span', { className: 'chip ' + (LEVEL_CHIP[level] ?? ''), text: level || '中等' });

export const MARK_TEXT = { right: '对', wrong: '错', partial: '半对', blank: '没做', unmarked: '未批' };
export function markDot(result) {
  const r = MARK_TEXT[result] ? result : 'unmarked';
  return h('span', { className: 'mark ' + r, attrs: { 'aria-label': MARK_TEXT[r] } },
    r === 'right' ? icon('check', 15) : r === 'wrong' ? icon('close', 15) : r === 'partial' ? '半' : r === 'blank' ? '空' : '?');
}

export const errText = e => (e && e.message ? e.message : String(e || '出了点问题'));
