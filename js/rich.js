// Rich text: what the teacher model writes (Markdown subset + LaTeX + SVG figures + 【标签】 sections) -> DOM.
//
// Pure part (node-testable)
//   normalizeMath(text) -> text            \( \) and \[ \] become $ $ and $$ $$
//   parseBlocks(text, { streaming }) -> [block]
//       heading { level, text } | para { text } | list { ordered, items: [{ text, indent, marker }] } | table { head, rows, align }
//       | quote { text } | math { tex } | svg { code, done } | code { lang, code, done } | hr
//       streaming: an unclosed ```svg fence or $$ block is still being written: svg gets done:false (drawn as “正在画图…”)
//   parseInline(text) -> [{ t: 'text' | 'bold' | 'code' | 'math' | 'br', v }]   bold.v is a token list again
//   splitSections(text, tags) -> [{ tag, head, body }]   tag '' = what came before the first 【标签】
//   plainText(text, max) -> string         for titles and list previews: no markup, no figures
//   cleanSvgText(code) -> string | ''      string-level check used before DOM parsing and by the print/export path
//
// DOM part (browser)
//   createRich(el) -> { set(text, { streaming }) }     re-renders only the blocks that changed (streaming appends)
//   renderRich(text) -> DocumentFragment
//   mathNode(tex, display) -> HTMLElement               KaTeX if loaded (globalThis.katex), else the source in <code>
//   figureNode(code) -> HTMLElement | null              sanitized SVG inside a shadow root (styles cannot leak out)
//   sanitizeSvg(code) -> SVGElement | null
//
// Safety: all text goes in as textContent; KaTeX output is KaTeX's own markup; SVG is parsed and reduced to a
// whitelist of drawing elements with no scripts, events, external links or images.

// ---------------------------------------------------------------- pure

export function normalizeMath(text) {
  return String(text ?? '')
    .replace(/\\\[([\s\S]*?)\\\]/g, (m, x) => `\n$$${x.trim()}$$\n`)
    .replace(/\\\(([\s\S]*?)\\\)/g, (m, x) => `$${x.trim()}$`);
}

const FENCE = /^\s*(```|~~~)\s*([A-Za-z0-9_-]*)\s*$/;
const HEADING = /^\s{0,3}(#{1,4})\s+(.+?)\s*#*\s*$/;
const LIST = /^(\s*)([-*•·]|\d{1,2}[.、)）])\s+(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

// "| a | $|x|$ | b |" -> ['a', '$|x|$', 'b']: a | inside $...$ is not a column border
function splitRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = [];
  let cur = '', inMath = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && i + 1 < s.length) { cur += ch + s[++i]; continue; }
    if (ch === '$') inMath = !inMath;
    if (ch === '|' && !inMath) { cells.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells.map(c => c.replace(/\\\|/g, '|'));
}

export function parseBlocks(text, { streaming = false } = {}) {
  const lines = normalizeMath(text).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  const para = [];
  const flushPara = () => { if (para.length) { out.push({ type: 'para', text: para.join('\n') }); para.length = 0; } };
  while (i < lines.length) {
    const line = lines[i];
    const t = line.trim();
    // fenced block: ```svg ... ``` (figure) or any other language (shown as code)
    const f = FENCE.exec(line);
    if (f) {
      flushPara();
      const lang = f[2].toLowerCase();
      const body = [];
      let closed = false;
      i++;
      while (i < lines.length) {
        if (FENCE.test(lines[i]) && FENCE.exec(lines[i])[2] === '') { closed = true; i++; break; }
        body.push(lines[i++]);
      }
      const code = body.join('\n');
      const isSvg = lang === 'svg' || lang === 'xml' || lang === 'html' ? /<svg[\s>]/i.test(code) || lang === 'svg' : /^\s*<svg[\s>]/i.test(code);
      if (isSvg) out.push({ type: 'svg', code: code.trim(), done: closed || /<\/svg>\s*$/i.test(code) });
      else out.push({ type: 'code', lang, code, done: closed });
      continue;
    }
    // a bare <svg> the model forgot to fence
    if (/^\s*<svg[\s>]/i.test(line)) {
      flushPara();
      const body = [];
      let closed = false;
      while (i < lines.length) {
        body.push(lines[i]);
        if (/<\/svg>/i.test(lines[i++])) { closed = true; break; }
      }
      out.push({ type: 'svg', code: body.join('\n').trim(), done: closed });
      continue;
    }
    // display math: $$ ... $$ on one line, or opened and closed on separate lines
    if (t.startsWith('$$')) {
      flushPara();
      if (t.length > 4 && t.endsWith('$$')) { out.push({ type: 'math', tex: t.slice(2, -2).trim() }); i++; continue; }
      const body = [t.slice(2)];
      let closed = false;
      i++;
      while (i < lines.length) {
        const s = lines[i++];
        if (s.trim().endsWith('$$')) { body.push(s.trim().slice(0, -2)); closed = true; break; }
        body.push(s);
      }
      const tex = body.join('\n').trim();
      if (closed || !streaming) out.push({ type: 'math', tex });
      else out.push({ type: 'para', text: '…' });
      continue;
    }
    if (!t) { flushPara(); i++; continue; }
    const h = HEADING.exec(line);
    if (h) { flushPara(); out.push({ type: 'heading', level: h[1].length, text: h[2] }); i++; continue; }
    if (/^\s*([-*_])\s*(\1\s*){2,}$/.test(line)) { flushPara(); out.push({ type: 'hr' }); i++; continue; }
    // table: a row of cells followed by |---|---|
    if (t.includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      flushPara();
      const head = splitRow(line);
      const align = splitRow(lines[i + 1]).map(c => (/^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : ''));
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) rows.push(splitRow(lines[i++]));
      out.push({ type: 'table', head, rows, align });
      continue;
    }
    if (/^\s*>/.test(line)) {
      flushPara();
      const body = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''));
      out.push({ type: 'quote', text: body.join('\n') });
      continue;
    }
    const li = LIST.exec(line);
    if (li) {
      flushPara();
      const ordered = /\d/.test(li[2]);
      const items = [];
      while (i < lines.length) {
        const m = LIST.exec(lines[i]);
        if (m) { items.push({ text: m[3], indent: m[1].length >= 2 ? 1 : 0, marker: /\d/.test(m[2]) ? m[2].replace(/\D/g, '') : '' }); i++; continue; }
        // a continuation line of the last item: indented, not blank, not the start of another block
        if (items.length && /^\s{2,}\S/.test(lines[i]) && !FENCE.test(lines[i]) && !lines[i].trim().startsWith('$$')) { items[items.length - 1].text += '\n' + lines[i].trim(); i++; continue; }
        break;
      }
      out.push({ type: 'list', ordered, items });
      continue;
    }
    para.push(line.trimEnd());
    i++;
  }
  flushPara();
  return out;
}

export function parseInline(src) {
  const s = String(src ?? '');
  const out = [];
  let buf = '';
  const flush = () => { if (buf) { out.push({ t: 'text', v: buf }); buf = ''; } };
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === '\\' && i + 1 < s.length && '$*`\\_#|'.includes(s[i + 1])) { buf += s[i + 1]; i += 2; continue; }
    if (ch === '\n') { flush(); out.push({ t: 'br' }); i++; continue; }
    if (ch === '<' && /^<br\s*\/?>/i.test(s.slice(i, i + 6))) { flush(); out.push({ t: 'br' }); i += s.slice(i).match(/^<br\s*\/?>/i)[0].length; continue; }
    if (ch === '$') {
      const j = s.indexOf('$', i + 1);
      const inner = j > i ? s.slice(i + 1, j) : '';
      if (j > i + 1 && inner.trim() && !inner.includes('\n') && inner.length <= 600) { flush(); out.push({ t: 'math', v: inner.trim() }); i = j + 1; continue; }
    }
    if (ch === '*' && s[i + 1] === '*') {
      const j = s.indexOf('**', i + 2);
      if (j > i + 2 && !s.slice(i + 2, j).includes('\n\n')) { flush(); out.push({ t: 'bold', v: parseInline(s.slice(i + 2, j)) }); i = j + 2; continue; }
    }
    if (ch === '`') {
      const j = s.indexOf('`', i + 1);
      if (j > i + 1) { flush(); out.push({ t: 'code', v: s.slice(i + 1, j) }); i = j + 1; continue; }
    }
    buf += ch;
    i++;
  }
  flush();
  return out;
}

// 【题目】…【讲解】… -> sections. Only the tags the caller knows start a section, so a 【 】 inside the text stays text.
export function splitSections(text, tags) {
  const known = new Set(tags);
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [{ tag: '', head: '', lines: [] }];
  for (const line of lines) {
    const m = /^\s*(?:[#>*\s]{0,6})【([^】\n]{1,14})】(?:\*{1,2})?[:：]?\s*(.*)$/.exec(line);
    if (m && known.has(m[1].trim())) out.push({ tag: m[1].trim(), head: m[2].replace(/\*{2}$/, '').trim(), lines: [] });
    else out[out.length - 1].lines.push(line);
  }
  return out.map(s => ({ tag: s.tag, head: s.head, body: s.lines.join('\n').trim() })).filter(s => s.tag || s.body);
}

export function plainText(text, max = 80) {
  const s = normalizeMath(text)
    .replace(/```[\s\S]*?(```|$)/g, ' ').replace(/<svg[\s\S]*?(<\/svg>|$)/gi, ' ')
    .replace(/\$\$?([^$]*)\$\$?/g, (m, x) => x.replace(/\\(?:d?frac)\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '$1/$2').replace(/\\(times|cdot)/g, '×').replace(/\\div/g, '÷')
      .replace(/\\(?:left|right|,|;|!|quad|qquad|text|mathrm)/g, '').replace(/\\([A-Za-z]+)/g, '$1').replace(/[{}]/g, ''))
    .replace(/^\s*#{1,4}\s*/gm, '').replace(/\*\*/g, '').replace(/[`>|]/g, ' ').replace(/【[^】]{1,14}】/g, ' ').replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

// A first, string-level look at a figure: it must be one <svg> element, and none of the things that could run or load.
// The DOM sanitizer below does the real work; this also serves the print/export path, which has no DOM step.
const SVG_FORBIDDEN = /<\s*(script|foreignObject|iframe|object|embed|image|img|a|audio|video|link|meta|animate|set|animateTransform|animateMotion)\b|\son[a-z]+\s*=|javascript:|data:text\/html|@import|expression\(/i;
// url(#id) (a marker, a gradient) is fine; url(anything else) would load something
const hasBadUrl = s => { const re = /url\(\s*['"]?\s*([^)'"]*)/gi; let m; while ((m = re.exec(String(s)))) if (!m[1].trim().startsWith('#')) return true; return false; };
export function cleanSvgText(code) {
  let s = String(code ?? '').trim();
  const a = s.search(/<svg[\s>]/i);
  const b = s.toLowerCase().lastIndexOf('</svg>');
  if (a < 0 || b < a) return '';
  s = s.slice(a, b + 6).replace(/<!--[\s\S]*?-->/g, '').replace(/<\?[\s\S]*?\?>/g, '').replace(/<!DOCTYPE[^>]*>/gi, '');
  if (SVG_FORBIDDEN.test(s) || hasBadUrl(s)) return '';
  if (!/\sxmlns\s*=/.test(s.slice(0, s.indexOf('>')))) s = s.replace(/<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  return s;
}

// ---------------------------------------------------------------- DOM

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

export function mathNode(tex, display = false, output = 'html') {
  const k = globalThis.katex;
  const n = el(display ? 'div' : 'span', display ? 'math-block' : 'math-inline');
  if (k && typeof k.renderToString === 'function') {
    try {
      n.innerHTML = k.renderToString(String(tex), { displayMode: !!display, throwOnError: false, strict: 'ignore', output: output === 'mathml' ? 'mathml' : 'html', trust: false });
      return n;
    } catch (e) { /* fall through to the source */ }
  }
  n.append(el('code', 'math-src', String(tex)));
  return n;
}

// A formula is an inline box, so the browser would happily break the line between it and the comma after it (a line
// starting with “，”) or the bracket before it. Glue those to the formula.
const CLOSERS = /^[，。；：、！？）》」』”’,.;:!?)\]%]+/;
const OPENERS = /[（《「『“‘(\[]+$/;
function inlineInto(parent, tokens, o = {}) {
  let cut = 0;   // characters of the next text token already glued to a formula
  for (let i = 0; i < tokens.length; i++) {
    const tk = tokens[i];
    if (tk.t === 'text') {
      let v = tk.v.slice(cut);
      cut = 0;
      const next = tokens[i + 1];
      const om = next && next.t === 'math' ? OPENERS.exec(v) : null;
      if (om) v = v.slice(0, om.index);
      if (v) parent.append(v);
      if (om) tk.glue = om[0];
    } else if (tk.t === 'br') parent.append(document.createElement('br'));
    else if (tk.t === 'math') {
      const m = mathNode(tk.v, false, o.math);
      const prev = tokens[i - 1], next = tokens[i + 1];
      const before = prev && prev.t === 'text' && prev.glue ? prev.glue : '';
      const cm = next && next.t === 'text' ? CLOSERS.exec(next.v) : null;
      if (before || cm) {
        const w = el('span', 'nb');
        if (before) w.append(before);
        w.append(m);
        if (cm) { w.append(cm[0]); cut = cm[0].length; }
        parent.append(w);
      } else parent.append(m);
    } else if (tk.t === 'code') parent.append(el('code', '', tk.v));
    else if (tk.t === 'bold') { const b = el('strong'); inlineInto(b, tk.v, o); parent.append(b); }
  }
  return parent;
}
export const inlineNode = (tag, text, cls, o) => inlineInto(el(tag, cls), parseInline(text), o);

const SVG_NS = 'http://www.w3.org/2000/svg';
const SVG_TAGS = new Set(['svg', 'g', 'path', 'line', 'polyline', 'polygon', 'circle', 'ellipse', 'rect', 'text', 'tspan', 'textpath',
  'defs', 'marker', 'lineargradient', 'radialgradient', 'stop', 'clippath', 'mask', 'pattern', 'symbol', 'use', 'title', 'desc', 'style']);
const bad = v => /javascript:|data:text\/html|@import|expression\(/i.test(v) || hasBadUrl(v);

export function sanitizeSvg(code) {
  const src = cleanSvgText(code);
  if (!src) return null;
  let root = null;
  try {
    const doc = new DOMParser().parseFromString(src, 'image/svg+xml');
    if (!doc.querySelector('parsererror') && doc.documentElement && doc.documentElement.localName === 'svg') root = doc.documentElement;
  } catch (e) { root = null; }
  if (!root) {
    // a model's SVG is sometimes not well-formed XML (a bare & or <): the HTML parser is forgiving
    try {
      const doc = new DOMParser().parseFromString(`<!doctype html><body>${src}</body>`, 'text/html');
      root = doc.body.querySelector('svg');
    } catch (e) { root = null; }
  }
  if (!root) return null;
  const walk = node => {
    for (const child of [...node.children]) {
      if (!SVG_TAGS.has(child.localName.toLowerCase())) { child.remove(); continue; }
      for (const a of [...child.attributes]) {
        const name = a.name.toLowerCase();
        if (name.startsWith('on') || bad(a.value) || ((name === 'href' || name === 'xlink:href') && !a.value.trim().startsWith('#'))) child.removeAttribute(a.name);
      }
      if (child.localName.toLowerCase() === 'style' && bad(child.textContent || '')) { child.remove(); continue; }
      walk(child);
    }
  };
  for (const a of [...root.attributes]) if (a.name.toLowerCase().startsWith('on') || bad(a.value)) root.removeAttribute(a.name);
  walk(root);
  const out = document.importNode(root, true);
  const w = parseFloat(out.getAttribute('width')), h = parseFloat(out.getAttribute('height'));
  if (!out.getAttribute('viewBox') && w > 0 && h > 0) out.setAttribute('viewBox', `0 0 ${w} ${h}`);
  out.removeAttribute('width');
  out.removeAttribute('height');
  if (!out.getAttribute('xmlns')) out.setAttribute('xmlns', SVG_NS);
  out.setAttribute('role', 'img');
  return out;
}

const FIG_CSS = 'svg{display:block;width:100%;height:auto;max-height:70vh;font-family:-apple-system,"PingFang SC","Helvetica Neue",Arial,sans-serif;-webkit-user-select:none;user-select:none}';

export function figureNode(code, { shadow = true } = {}) {
  const svg = sanitizeSvg(code);
  if (!svg) return null;
  const host = el('figure', 'fig');
  host.dataset.svg = '1';
  host._svg = svg;
  if (!shadow) { host.append(svg); return host; }   // a file to print or send: plain markup, no shadow root
  try {
    const root = host.attachShadow({ mode: 'open' });
    const st = document.createElement('style');
    st.textContent = FIG_CSS;
    root.append(st, svg);
  } catch (e) { host.append(svg); }
  return host;
}

function blockNode(b, o = {}) {
  switch (b.type) {
    case 'heading': return inlineNode('h' + Math.min(4, b.level + 1), b.text, 'rich-h', o);
    case 'para': return inlineNode('p', b.text, '', o);
    case 'quote': { const q = el('blockquote'); q.append(renderRich(b.text, o)); return q; }
    case 'hr': return el('hr');
    case 'math': return mathNode(b.tex, true, o.math);
    case 'list': {
      const list = el(b.ordered ? 'ol' : 'ul');
      if (b.ordered && b.items[0] && Number(b.items[0].marker) > 1) list.start = Number(b.items[0].marker);
      for (const it of b.items) {
        const li = inlineNode('li', it.text, '', o);
        if (it.indent) li.className = 'sub';
        list.append(li);
      }
      return list;
    }
    case 'table': {
      const wrap = el('div', 'table-wrap');
      const t = el('table');
      const thead = el('thead'), tr = el('tr');
      b.head.forEach((c, i) => { const th = inlineNode('th', c, '', o); if (b.align[i]) th.style.textAlign = b.align[i]; tr.append(th); });
      thead.append(tr);
      const tbody = el('tbody');
      for (const row of b.rows) {
        const r = el('tr');
        b.head.forEach((_, i) => { const td = inlineNode('td', row[i] ?? '', '', o); if (b.align[i]) td.style.textAlign = b.align[i]; r.append(td); });
        tbody.append(r);
      }
      t.append(thead, tbody);
      wrap.append(t);
      return wrap;
    }
    case 'svg': {
      if (!b.done) return el('div', 'fig fig-wait', '正在画图…');
      return figureNode(b.code, { shadow: o.shadow !== false }) || el('div', 'fig fig-fail', '这张图没画出来');
    }
    case 'code': { const pre = el('pre'); pre.append(el('code', '', b.code)); return pre; }
    default: return el('p', '', '');
  }
}

// opts: { streaming, math: 'html' | 'mathml', shadow: false }   mathml + no shadow root = markup that survives outerHTML
export function renderRich(text, opts = {}) {
  const frag = document.createDocumentFragment();
  for (const b of parseBlocks(text, opts)) frag.append(blockNode(b, opts));
  return frag;
}

// Streaming: text only grows at the end, so blocks before the first changed one keep their nodes (figures are not
// re-parsed, the page does not flicker).
export function createRich(host) {
  let prev = [];
  return {
    set(text, opts = {}) {
      const blocks = parseBlocks(text, opts);
      const next = [];
      let same = true;
      for (let i = 0; i < blocks.length; i++) {
        const key = JSON.stringify(blocks[i]);
        if (same && prev[i] && prev[i].key === key) { next.push(prev[i]); continue; }
        same = false;
        next.push({ key, node: blockNode(blocks[i]) });
      }
      const keep = next.findIndex((x, i) => !prev[i] || prev[i] !== x);
      const from = keep < 0 ? next.length : keep;
      for (let i = prev.length - 1; i >= from; i--) if (prev[i] && prev[i].node.parentNode === host) prev[i].node.remove();
      for (let i = from; i < next.length; i++) host.append(next[i].node);
      prev = next;
    },
    clear() { host.replaceChildren(); prev = []; },
  };
}
