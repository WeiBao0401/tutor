// Small DOM helpers shared by every screen.
//   put(el, ...kids)                         replace an element's children, skipping null / false
//   h(tag, props, ...children) -> Element     props: className, text, html (trusted only), on: { click }, dataset, attrs, hidden, plus plain properties
//   icon(name) -> SVGElement                  line icons, currentColor
//   toast(message, ms)
//   dayLabel(ts) -> '今天 14:05' | '昨天' | '12 月 3 日'
//   overlay(node, { onClose }) -> close()     full-screen viewer (photo, figure)
//   pickImages({ multiple, capture }) -> Promise<File[]>   the system picker (拍照 / 相册)
//   confirmBox(message, okText) -> Promise<boolean>

export function h(tag, props = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'className') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k === 'html') n.innerHTML = v;
    else if (k === 'on') for (const [ev, fn] of Object.entries(v)) n.addEventListener(ev, fn);
    else if (k === 'dataset') Object.assign(n.dataset, v);
    else if (k === 'attrs') for (const [a, val] of Object.entries(v)) n.setAttribute(a, val);
    else if (k === 'style' && typeof v === 'object') Object.assign(n.style, v);
    else n[k] = v;
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    n.append(c.nodeType ? c : String(c));
  }
  return n;
}

// replaceChildren that skips null / false (a bare replaceChildren would print the word "null")
export function put(el, ...kids) {
  el.replaceChildren(...kids.flat(Infinity).filter(k => k !== null && k !== undefined && k !== false));
  return el;
}

const ICONS = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  camera: '<path d="M4 8h3l1.5-2.5h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.2" r="3.6"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.8 7L4 20l1.1-4.6A8 8 0 1 1 21 12z"/><path d="M9 11h6M9 14h4"/>',
  paper: '<path d="M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',
  chart: '<path d="M4 20V5M4 20h16"/><path d="M8 16v-4M12 16V8M16 16v-6"/>',
  send: '<path d="M5 12h13M12 5l7 7-7 7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4.5M12 17.4v.1"/>',
  print: '<path d="M7 8V4h10v4M7 17H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-2"/><path d="M7 14h10v6H7z"/>',
  share: '<path d="M12 15V4M8 8l4-4 4 4"/><path d="M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7"/>',
  chev: '<path d="M9 5l7 7-7 7"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  trash: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',
  redo: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 5v6h-6"/>',
  target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1"/>',
  pencil: '<path d="M4 20l1-4L16.5 4.5a2 2 0 0 1 3 3L8 19z"/><path d="M14.5 6.5l3 3"/>',
  image: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M4 17l5-4 4 3 3-2.5 4 3.5"/>',
  more: '<circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
  stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="2.2" fill="currentColor" stroke="none"/>',
  down: '<path d="M12 4v11M7.5 11l4.5 4.5 4.5-4.5"/><path d="M5 20h14"/>',
  up: '<path d="M12 16V5M7.5 9L12 4.5 16.5 9"/><path d="M5 20h14"/>',
  mic: '<rect x="9" y="3" width="6" height="11.5" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M8.5 21h7"/>',
  spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.7 2.3L22 18l-2.3.7L19 21l-.7-2.3L16 18l2.3-.7z"/>',
};

export function icon(name, size = 22) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('icon');
  svg.innerHTML = ICONS[name] || '';
  return svg;
}

let toastTimer = 0;
export function toast(message, ms = 2600) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = String(message || '');
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

const pad = n => String(n).padStart(2, '0');
export function dayLabel(ts, now = Date.now()) {
  const d = new Date(ts), n = new Date(now);
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(n) - day(d)) / 86400000);
  if (diff === 0) return `今天 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (diff === 1) return '昨天';
  if (diff === 2) return '前天';
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}
export const dateText = ts => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

export function overlay(node, { onClose } = {}) {
  const box = h('div', { className: 'overlay', attrs: { role: 'dialog' } },
    h('button', { type: 'button', className: 'overlay-close', attrs: { 'aria-label': '关闭' } }, icon('close')),
    h('div', { className: 'overlay-body' }, node));
  const close = () => { box.remove(); document.body.classList.remove('no-scroll'); if (onClose) onClose(); };
  box.addEventListener('click', e => { if (e.target === box || e.target.closest('.overlay-close') || e.target.classList.contains('overlay-body')) close(); });
  document.body.append(box);
  document.body.classList.add('no-scroll');
  return close;
}

// The system sheet (拍照 / 照片图库 / 选取文件). capture: straight to the camera.
export function pickImages({ multiple = false, capture = false } = {}) {
  return new Promise(resolve => {
    const input = h('input', { type: 'file', accept: 'image/*', multiple, hidden: true });
    if (capture) input.setAttribute('capture', 'environment');
    let done = false;
    const finish = files => { if (done) return; done = true; input.remove(); resolve(files); };
    input.addEventListener('change', () => finish([...(input.files || [])]));
    input.addEventListener('cancel', () => finish([]));
    document.body.append(input);
    input.click();
  });
}

export function confirmBox(message, okText = '确定', cancelText = '取消') {
  // The keyboard goes away first. While it is up the iPhone has the page pushed up inside the window, and a box in
  // the middle of the page would be above the screen: a dimmed page with nothing to press.
  const el = document.activeElement;
  if (el && el !== document.body && typeof el.blur === 'function') el.blur();
  return new Promise(resolve => {
    const done = v => { box.remove(); resolve(v); };
    const box = h('div', { className: 'overlay modal' },
      h('div', { className: 'modal-card' },
        h('p', { className: 'modal-text', text: message }),
        h('div', { className: 'btn-row' },
          h('button', { type: 'button', className: 'btn quiet', text: cancelText, on: { click: () => done(false) } }),
          h('button', { type: 'button', className: 'btn', text: okText, on: { click: () => done(true) } }))));
    document.body.append(box);
  });
}
