// 把一段排好版的内容做成 PDF 文件（A4，或者手机屏幕那么宽的页面）。全部在这台手机上完成，不经过任何服务器，也不用别的库。
//   buildPdf(pages, { title, producer, at }) -> Uint8Array     pages: [{ jpeg: Uint8Array, width, height, w, h }]，每页一张整页的图；w、h 是页面大小（pt），不给就是 A4
//   planBreaks(tree, pageH) -> [y]                              每一页从哪里开始：不把一行字、一个公式、一张图切成两半
//   renderPdf(node, { css, title, footer, page, onProgress }) -> Promise<{ blob, pages: [{ blob, width, height }], bytes, paints }>   page: PAGE（A4）或 PHONE
//
// How a page is drawn. The content is laid out once, off screen, inside a shadow root (so the app's own styles cannot
// reach it) at the width of an A4 page. The same markup and the same style sheet are then handed to the browser as an
// SVG image (foreignObject), one image per page, and painted onto a canvas at twice the size: the browser's own text
// and formula rendering does the work, so the PDF looks like the screen. Photos are painted onto the canvas directly
// (images inside such an SVG are unreliable on the iPhone); the footer is canvas text. Each canvas becomes a JPEG and
// the JPEGs go into the PDF as they are.
// The iPhone sometimes paints such an image before its fonts are ready, so every page is painted until two paintings
// in a row come out the same.

// ---------------------------------------------------------------- pure: the PDF file

const A4 = { w: 595.28, h: 841.89 };   // points

function hexText(s) {   // a PDF text string in UTF-16BE, so Chinese titles survive
  let out = 'FEFF';
  for (const ch of String(s || '')) for (let i = 0; i < ch.length; i++) out += ch.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  return `<${out}>`;
}

function pdfDate(ts) {
  const d = new Date(ts);
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `D:${p(d.getUTCFullYear(), 4)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
}

export function buildPdf(pages, { title = '', producer = '', at = Date.now() } = {}) {
  if (!Array.isArray(pages) || !pages.length) throw new Error('没有可以放进 PDF 的页面');
  const enc = new TextEncoder();
  const parts = [];
  const offsets = [];
  let size = 0;
  const push = chunk => { const b = typeof chunk === 'string' ? enc.encode(chunk) : chunk; parts.push(b); size += b.length; };
  const obj = (n, ...body) => { offsets[n] = size; push(`${n} 0 obj\n`); for (const c of body) push(c); push('\nendobj\n'); };

  push('%PDF-1.4\n');
  push(new Uint8Array([0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A]));   // tells readers the file is binary
  // 1 catalog, 2 page tree, 3 info; then for page i: 4+3i the page, 5+3i its picture, 6+3i the drawing commands
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + 3 * i} 0 R`).join(' ')}] >>`);
  obj(3, `<< /Title ${hexText(title)} /Producer ${hexText(producer)} /CreationDate (${pdfDate(at)}) >>`);
  pages.forEach((p, i) => {
    const a = 4 + 3 * i;
    const w = p.w > 0 ? +p.w.toFixed(2) : A4.w, hh = p.h > 0 ? +p.h.toFixed(2) : A4.h;
    const draw = `q ${w} 0 0 ${hh} 0 0 cm /Im0 Do Q`;
    obj(a, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${hh}] /Resources << /XObject << /Im0 ${a + 1} 0 R >> >> /Contents ${a + 2} 0 R >>`);
    obj(a + 1, `<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`, p.jpeg, '\nendstream');
    obj(a + 2, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
  });
  const count = 4 + 3 * pages.length;
  const xref = size;
  push(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let n = 1; n < count; n++) push(String(offsets[n]).padStart(10, '0') + ' 00000 n \n');
  push(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(size);
  let at2 = 0;
  for (const b of parts) { out.set(b, at2); at2 += b.length; }
  return out;
}

// ---------------------------------------------------------------- pure: where the pages break
// tree = { top, bottom, atom, keep, page, soft, kids: [tree] }   positions in px from the top of the content
//   atom: must not be cut (a line of text, a formula, a figure, a photo, a table row)
//   keep: stays on the same page as what follows it (a heading)
//   page: starts a new page (the answers of a practice paper)
//   soft: this much at the end of an atom is blank room to write in and may fall off the end of the page
// A page holds pageH px. Only atoms are kept whole: the padding and frame at the end of a box may hang over the end of
// the page (the painter lets them run a little into the bottom margin).
export function planBreaks(tree, pageH) {
  const starts = [0];
  let start = 0;
  const fits = y => y <= start + pageH + 0.5;
  const end = n => n.bottom - (n.soft || 0);
  const cut = y => { if (y > start + 1) { start = y; starts.push(y); return true; } return false; };
  // the first thing after a heading that is not a heading itself (a heading may be followed by another one)
  const firstBody = n => {
    if (n.atom || !n.kids || !n.kids.length) return n;
    let last = n;
    for (const k of n.kids) { last = firstBody(k); if (!last.keep) return last; }
    return last;
  };

  // does something inside it ask for a new page? (then it is walked even if all of it would fit on this page)
  const forced = n => !n.atom && (n.kids || []).some(k => k.page || forced(k));

  // lead: where to cut if a new page has to start before n (the top of the box n opens, so its frame goes along)
  const place = (n, lead) => {
    if (n.page) cut(lead);
    if (fits(n.atom ? end(n) : n.bottom) && !forced(n)) return;
    if (n.atom || !n.kids || !n.kids.length) {
      if (end(n) - lead <= pageH && cut(lead)) return;
      if (n.top - start > pageH / 2) cut(lead);            // too tall for any page: start it on a fresh one, then slice
      while (!fits(end(n))) { start += pageH; starts.push(start); }
      return;
    }
    n.kids.forEach((k, i) => {
      const l = i === 0 ? lead : k.top;
      const next = n.kids[i + 1];
      if (k.keep && next && fits(k.bottom)) {
        const f = firstBody(next);
        if (!fits(end(f)) && end(f) - l <= pageH) cut(l);
      }
      place(k, l);
    });
  };
  place(tree, tree.top);
  return starts;
}

// ---------------------------------------------------------------- browser: layout, painting

export const PAGE = { w: 794, h: 1123, top: 52, bottom: 66, side: 50, slack: 20, scale: 2, quality: 0.9, foot: 28 };   // A4, px at 96 dpi
// A page as wide as a phone screen: opened on a phone, the text is the size the app itself shows it at.
export const PHONE = { w: 414, h: 896, top: 26, bottom: 44, side: 20, slack: 10, scale: 3, quality: 0.8, foot: 17 };

const ATOM_TAGS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TR', 'IMG', 'HR', 'PRE', 'FIGURE', 'svg', 'SVG', 'CANVAS', 'DT', 'DD']);
const ATOM_CLASS = ['pd-atom', 'math-block', 'katex-display', 'katex', 'fig'];

function measure(el, origin) {
  const r = el.getBoundingClientRect();
  const node = { top: r.top - origin, bottom: r.bottom - origin, atom: false, keep: el.classList.contains('pd-keep'), page: el.classList.contains('pd-newpage'), kids: [] };
  const whole = () => {   // room to write at the very end of it (.pd-soft): half of that may be given up at the end of a page
    node.atom = true;
    const sp = [...el.querySelectorAll('.pd-soft')].pop();
    if (sp) { const s = sp.getBoundingClientRect(); if (s.height > 0 && r.bottom - s.bottom < 6) node.soft = s.height * 0.5; }
    return node;
  };
  if (ATOM_TAGS.has(el.tagName) || ATOM_CLASS.some(c => el.classList.contains(c))) return whole();
  const display = getComputedStyle(el).display;
  if (/flex|grid/.test(display) && !el.classList.contains('pd-flow')) return whole();
  for (const c of el.childNodes) if (c.nodeType === 3 && c.nodeValue.trim()) { node.atom = true; return node; }   // text of its own: a paragraph
  for (const c of el.children) {
    const d = getComputedStyle(c).display;
    if (d === 'none' || d.startsWith('inline') || d === 'contents') { if (d.startsWith('inline')) { node.atom = true; node.kids = []; return node; } continue; }
    const k = measure(c, origin);
    if (k.bottom - k.top > 0.5) node.kids.push(k);
  }
  if (!node.kids.length) node.atom = true;
  return node;
}

// A formula or a table wider than the page is made smaller until it fits (on a phone-wide page that happens).
function shrinkWide(node) {
  for (let pass = 0; pass < 2; pass++) {
    for (const el of node.querySelectorAll('.math-block, table')) {
      const table = el.tagName === 'TABLE';
      const have = table ? (el.parentElement ? el.parentElement.clientWidth : 0) : el.clientWidth;
      const need = table ? el.offsetWidth : el.scrollWidth;
      if (have > 0 && need > have + 1) el.style.fontSize = Math.max(7, parseFloat(getComputedStyle(el).fontSize) * have / need * 0.98).toFixed(2) + 'px';
    }
  }
}

const xmlText = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// characters XML does not allow would make the whole picture fail to load
const xmlClean = s => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
const sleep = ms => new Promise(r => setTimeout(r, ms));

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('这一页没画出来'));
    img.src = src;
  });
}

const toBlob = (canvas, type, quality) => new Promise((resolve, reject) => {
  try { canvas.toBlob(b => (b ? resolve(b) : reject(new Error('这一页没存下来'))), type, quality); } catch (e) { reject(e); }
});

// A small fingerprint of what is on the canvas: two paintings of the same page are compared with it.
function fingerprint(canvas, probe) {
  const c = probe.getContext('2d', { willReadFrequently: true });
  c.drawImage(canvas, 0, 0, probe.width, probe.height);
  const d = new Uint32Array(c.getImageData(0, 0, probe.width, probe.height).data.buffer);
  let a = 2166136261, b = 0;
  for (let i = 0; i < d.length; i++) { a = Math.imul(a ^ d[i], 16777619); b = (b + (d[i] & 0xFFFF) * ((i & 1023) + 1)) | 0; }
  return a + ':' + b;
}

// node: the content, built with renderRich(text, { shadow: false }) for rich text; css: its whole style sheet (formula
// styles with their fonts inlined included). footer: text for the bottom left of every page.
export async function renderPdf(node, { css = '', title = '', footer = '', producer = '', page = PAGE, onProgress, signal } = {}) {
  const P = { ...PAGE, ...page };
  const contentH = P.h - P.top - P.bottom;
  const stop = () => { if (signal && signal.aborted) { const e = new Error('已取消'); e.code = 'abort'; throw e; } };

  // 1. lay it out off screen, at the width of the page
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${P.w}px;visibility:hidden;pointer-events:none;contain:layout style`;
  host.setAttribute('aria-hidden', 'true');
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = css;
  const pad = document.createElement('div');
  pad.style.cssText = `padding:0 ${P.side}px`;
  pad.append(node);
  root.append(style, pad);
  document.body.append(host);

  try {
    const imgs = [...node.querySelectorAll('img')];
    await Promise.all(imgs.map(i => (i.decode ? i.decode().catch(() => {}) : null)));
    node.getBoundingClientRect();                       // first layout: asks for the formula fonts it needs
    if (document.fonts && document.fonts.ready) await Promise.race([document.fonts.ready, sleep(4000)]);
    stop();
    shrinkWide(node);

    const box = node.getBoundingClientRect();
    const tree = measure(node, box.top);
    const starts = planBreaks(tree, contentH);
    const total = Math.ceil(box.height);
    const hostLeft = host.getBoundingClientRect().left;
    const photos = imgs.filter(i => i.naturalWidth > 0).map(i => {
      const r = i.getBoundingClientRect();
      return { img: i, x: r.left - hostLeft, y: r.top - box.top, w: r.width, h: r.height };
    });

    // 2. the same markup as text, photos replaced by empty boxes of the same size
    const clone = node.cloneNode(true);
    const cloneImgs = [...clone.querySelectorAll('img')];
    imgs.forEach((i, k) => {
      const r = i.getBoundingClientRect();
      const ph = document.createElement('div');
      ph.className = i.className;
      ph.style.cssText = `${i.getAttribute('style') || ''};width:${r.width}px;height:${r.height}px;display:block`;
      cloneImgs[k].replaceWith(ph);
    });
    const body = xmlClean(new XMLSerializer().serializeToString(clone));
    const cssXml = xmlClean(xmlText(css));

    const s = P.scale;
    const canvas = document.createElement('canvas');
    canvas.width = P.w * s;
    canvas.height = P.h * s;
    const ctx = canvas.getContext('2d');
    const probe = document.createElement('canvas');
    probe.width = Math.round(P.w / 2);
    probe.height = Math.round(P.h / 2);

    const pages = [];
    const paints = [];   // how many paintings each page took (2 = the first one was already right)
    for (let i = 0; i < starts.length; i++) {
      stop();
      if (onProgress) onProgress({ page: i + 1, pages: starts.length });
      const start = starts[i];
      const end = i + 1 < starts.length ? starts[i + 1] : total;
      const sliceH = Math.max(1, Math.min(end - start, contentH + P.slack));
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${P.w * s}" height="${Math.ceil(sliceH * s)}">`
        + '<foreignObject x="0" y="0" width="100%" height="100%">'
        + `<div xmlns="http://www.w3.org/1999/xhtml" style="width:${P.w * s}px;height:${Math.ceil(sliceH * s)}px;overflow:hidden;background:#fff">`
        + `<style>${cssXml}</style>`
        + `<div style="width:${P.w}px;transform-origin:0 0;transform:scale(${s}) translateY(${-start}px)"><div style="padding:0 ${P.side}px">${body}</div></div>`
        + '</div></foreignObject></svg>';
      const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);

      const paint = async () => {
        const pic = await loadImage(url);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(pic, 0, P.top * s);
      };
      let last = '';
      let tries = 0;
      for (; tries < 5; tries++) {        // until two paintings in a row are the same (fonts inside the picture are ready)
        await paint();
        const now = fingerprint(canvas, probe);
        if (now === last) break;
        last = now;
        await sleep(tries ? 120 : 30);
        stop();
      }
      paints.push(tries + 1);

      for (const ph of photos) {
        if (ph.y + ph.h <= start || ph.y >= start + sliceH) continue;
        const x = ph.x * s, y = (P.top + ph.y - start) * s, w = ph.w * s, hh = ph.h * s;
        ctx.drawImage(ph.img, x, y, w, hh);
        ctx.strokeStyle = '#D9D4CA';
        ctx.lineWidth = s;
        ctx.strokeRect(x + s / 2, y + s / 2, w - s, hh - s);
      }

      ctx.fillStyle = '#8A8378';
      ctx.font = `${10.5 * s}px system-ui, -apple-system, "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif`;
      ctx.textBaseline = 'alphabetic';
      const fy = (P.h - P.foot) * s;
      const no = `${i + 1} / ${starts.length}`;
      ctx.textAlign = 'right';
      ctx.fillText(no, (P.w - P.side) * s, fy);
      if (footer) {   // cut to the room left of the page number
        const room = (P.w - 2 * P.side) * s - ctx.measureText(no).width - 14 * s;
        let text = footer;
        while (text.length > 1 && ctx.measureText(text).width > room) text = text.slice(0, -2) + '…';
        ctx.textAlign = 'left';
        ctx.fillText(text, P.side * s, fy);
      }

      const blob = await toBlob(canvas, 'image/jpeg', P.quality);
      pages.push({ blob, width: canvas.width, height: canvas.height, w: P.w * 0.75, h: P.h * 0.75 });
    }

    stop();
    const jpegs = await Promise.all(pages.map(async p => ({ jpeg: new Uint8Array(await p.blob.arrayBuffer()), width: p.width, height: p.height, w: p.w, h: p.h })));
    const bytes = buildPdf(jpegs, { title, producer });
    return { blob: new Blob([bytes], { type: 'application/pdf' }), pages, bytes: bytes.length, paints };
  } finally {
    host.remove();
  }
}
