// 练习卷的版面：屏幕上预览、打印成 A4、导出成一个单独的 HTML 文件，用的是同一份样式。
//   buildSheet(quiz, { part: 'questions' | 'answers' | 'both', results, answers, math, shadow }) -> div.sheet
//       results: 批改结果（按题号）；有就在每道题下面显示对错和点评（只在屏幕上）
//   preparePrint(quiz) / clearPrint()   把卷子放进 #print-root（屏幕上不显示）；之后点按钮时同步调 window.print()
//   sheetPdf(quiz, { signal }) -> Promise<{ blob, name, pages, bytes }>   A4 的 PDF：发送、打印都用它（手机上从分享面板里打印）
//   sheetHTML(quiz) -> Promise<string>  单独的 HTML 文件：公式的样式和字体都内嵌在文件里，离线也能看、能打印
//   sheetLink(quiz) -> Promise<string>  print.html#<卷子内容>：在 Safari 里打开就是这份卷子（内容在 # 后面，不会发给服务器）
//   packQuiz / unpackQuiz               卷子内容 <-> 网址里的那一串
//   ensureSheetStyle()                  把样式放进页面（只放一次）
//   inlineKatexCSS() -> Promise<string>  公式的样式，字体内嵌在里面（导出 HTML、PDF 都用它）
import { h, dateText } from './dom.js';
import { renderRich, inlineNode, plainText } from './rich.js';
import { renderPdf } from './pdf.js';
import { APP_NAME } from './config.js';

export const SHEET_CSS = `
.sheet { color: #111; font-family: -apple-system, "PingFang SC", "Songti SC", "Noto Sans SC", "Microsoft YaHei", sans-serif; font-size: 15.5px; line-height: 1.7; }
.sheet h1 { margin: 0 0 6px; font-size: 1.3em; font-weight: 700; text-align: center; line-height: 1.4; }
.sheet h2 { margin: 1.1em 0 0.4em; font-size: 1.04em; font-weight: 700; }
.sheet p { margin: 0.35em 0; }
.sheet .nb { white-space: nowrap; }
.sheet-info { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px 18px; margin: 6px 0 2px; font-size: 0.93em; }
.sheet-info span::after { content: ''; display: inline-block; width: 4.6em; border-bottom: 1px solid #333; margin-left: 4px; vertical-align: -2px; }
.sheet-meta { text-align: center; font-size: 0.86em; color: #555; margin-bottom: 8px; }
.sheet-rule { border: 0; border-top: 1.5px solid #222; margin: 8px 0 4px; }
.sheet-q { display: flex; gap: 0.35em; margin: 0.75em 0; break-inside: avoid; page-break-inside: avoid; }
.sheet-q-no { flex: none; min-width: 1.5em; font-weight: 700; }
.sheet-q-body { flex: 1; min-width: 0; }
.sheet-q-body > :first-child { margin-top: 0; }
.sheet .opts { display: grid; gap: 2px 14px; margin: 0.3em 0; }
.sheet .opts.c4 { grid-template-columns: repeat(4, 1fr); }
.sheet .opts.c2 { grid-template-columns: repeat(2, 1fr); }
.sheet .opts.c1 { grid-template-columns: 1fr; }
.sheet .fig { margin: 0.5em 0; padding: 0; border: 0; background: none; max-width: 340px; }
.sheet .fig svg { display: block; width: 100%; height: auto; font-family: inherit; }
.sheet .math-block { margin: 0.4em 0; overflow-x: auto; overflow-y: hidden; text-align: left; padding-left: 1.2em; }
.sheet .katex { font-size: 1.08em; }
.sheet math { font-size: 1.08em; }
.sheet table { border-collapse: collapse; margin: 0.4em 0; }
.sheet th, .sheet td { border: 1px solid #555; padding: 3px 10px; text-align: center; }
.sheet .space { display: none; }
.sheet-answers h1 { margin-top: 0.4em; }
.sheet-a { display: flex; gap: 0.35em; margin: 0.6em 0; break-inside: avoid; page-break-inside: avoid; }
.sheet-a .ans { font-weight: 600; }
.sheet-a .sol { font-size: 0.93em; color: #333; }
.sheet-a .sol p { margin: 0.2em 0; }
.sheet-a .sol .math-block { padding-left: 0; }
.sheet-foot { margin-top: 1.2em; font-size: 0.82em; color: #777; text-align: center; }
@media screen {
  .sheet-answers { margin-top: 22px; padding-top: 14px; border-top: 1px dashed #bbb; }
}
@media screen and (max-width: 600px) {
  .sheet h1 { font-size: 1.16em; }
  .sheet-info { gap: 4px 10px; font-size: 0.86em; }
  .sheet-info span::after { width: 2.4em; }
  .sheet .opts.n2 { grid-template-columns: repeat(2, 1fr); }
  .sheet .opts.n1 { grid-template-columns: 1fr; }
}
@media print {
  @page { size: A4; margin: 15mm 15mm 16mm; }
  .sheet { font-size: 10.5pt; line-height: 1.55; font-family: "Songti SC", "STSong", "SimSun", "Noto Serif CJK SC", -apple-system, "PingFang SC", serif; }
  .sheet p { margin: 0.2em 0; }
  .sheet h2 { margin: 0.8em 0 0.3em; }
  .sheet-q { margin: 0.55em 0; }
  .sheet-a { margin: 0.4em 0; }
  .sheet h1, .sheet h2, .sheet-q-no { font-family: -apple-system, "PingFang SC", "Heiti SC", "Microsoft YaHei", sans-serif; }
  .sheet .space { display: block; }
  .sheet .space.s1 { height: 22mm; }
  .sheet .space.s2 { height: 34mm; }
  .sheet .space.s3 { height: 48mm; }
  .sheet .fig { max-width: 82mm; }
  .sheet-answers { break-before: page; page-break-before: always; }
  .sheet .q-result, .noprint { display: none !important; }
}
`;

let styled = false;
export function ensureSheetStyle() {
  if (styled) return;
  styled = true;
  const st = document.createElement('style');
  st.textContent = SHEET_CSS;
  document.head.append(st);
}

const CN = ['一', '二', '三', '四', '五', '六'];
const TYPE_NAME = { '选择': '选择题', '填空': '填空题', '计算': '计算题', '解答': '解答题' };

// "…（　）\nA. 7\nB. …\nC. …\nD. …\n```svg…" -> { stem, options: [..], tail }
export function splitOptions(text) {
  const lines = String(text || '').split('\n');
  const first = lines.findIndex(l => /^\s*A\s*[.．、]\s*\S/.test(l));
  if (first < 0) return null;
  // options on one line: "A. 1   B. -5   C. …   D. …"
  const oneLine = /^\s*A\s*[.．、].*\sB\s*[.．、].*\sC\s*[.．、]/.test(lines[first]);
  let options = [];
  let end = first;
  if (oneLine) {
    options = lines[first].split(/\s+(?=[B-F]\s*[.．、]\s*\S)/).map(s => s.trim());
    end = first + 1;
  } else {
    while (end < lines.length && /^\s*[A-F]\s*[.．、]\s*\S/.test(lines[end])) { options.push(lines[end].trim()); end++; }
  }
  if (options.length < 2) return null;
  return { stem: lines.slice(0, first).join('\n').trim(), options, tail: lines.slice(end).join('\n').trim() };
}

const keepPoints = t => String(t || '').replace(/（\s*(\d+)\s*分\s*）/g, '（$1\u00A0分）');

function questionBody(q0, o) {
  const q = { ...q0, text: keepPoints(q0.text) };
  const body = h('div', { className: 'sheet-q-body' });
  const pts = Number(q.points) ? `（${q.points}\u00A0分）` : '';
  const parts = q.type === '选择' ? splitOptions(q.text) : null;
  if (parts) {
    body.append(renderRich(pts + parts.stem, o));
    const longest = Math.max(...parts.options.map(x => plainText(x, 200).length));
    const cols = longest <= 9 ? 'c4' : longest <= 20 ? 'c2' : 'c1';     // on paper
    const narrow = longest <= 5 ? '' : longest <= 13 ? ' n2' : ' n1';    // on a phone screen
    body.append(h('div', { className: 'opts ' + cols + narrow }, ...parts.options.map(x => inlineNode('div', x, '', o))));
    if (parts.tail) body.append(renderRich(parts.tail, o));
  } else {
    body.append(renderRich(pts + q.text, o));
  }
  if (q.type === '计算' || q.type === '解答') {
    const subs = (String(q.text).match(/[（(]\s*\d\s*[)）]/g) || []).length;
    body.append(h('div', { className: 'space pd-soft ' + (q.type === '计算' && subs < 2 ? 's1' : subs >= 3 ? 's3' : 's2') }));
  }
  return body;
}

const RESULT_TEXT = { right: '做对了', wrong: '做错了', partial: '对了一部分', blank: '没有作答' };

export function buildSheet(quiz, { part = 'both', results = null, answers = null, math = 'html', shadow = true } = {}) {
  const o = { math, shadow };
  const qs = quiz.questions || [];
  const full = qs.reduce((a, q) => a + (Number(q.points) || 0), 0);
  const sheet = h('div', { className: 'sheet' });
  if (part !== 'answers') {
    sheet.append(
      h('h1', { text: quiz.title || '针对性练习' }),
      h('div', { className: 'sheet-info' }, h('span', { text: '姓名' }), h('span', { text: '日期' }), h('span', { text: '用时' }), h('span', { text: '得分' })),
      h('div', { className: 'sheet-meta', text: `共 ${qs.length} 题${full ? `，满分 ${full} 分` : ''}${quiz.minutes ? `，建议用时 ${quiz.minutes} 分钟` : ''}` }),
      h('hr', { className: 'sheet-rule' }));
    let group = -1;
    let prevType = '';
    for (const q of qs) {
      if (q.type !== prevType) {
        prevType = q.type;
        group++;
        const same = qs.filter(x => x.type === q.type);
        const sum = same.reduce((a, x) => a + (Number(x.points) || 0), 0);
        sheet.append(h('h2', { className: 'pd-keep', text: `${CN[group] || group + 1}、${TYPE_NAME[q.type] || q.type}（共 ${same.length} 题${sum ? `，${sum} 分` : ''}）` }));
      }
      const body = questionBody(q, o);
      const r = results && results.find(x => x.no === q.no);
      if (r) {
        const mine = answers && answers[q.no] ? String(answers[q.no]) : '';
        const box = h('div', { className: 'q-result ' + r.result },
          h('div', { className: 'q-result-head' }, `${RESULT_TEXT[r.result] || ''}${Number(q.points) ? `　${r.got} / ${q.points} 分` : ''}`));
        const row = (k, text) => { if (String(text || '').trim()) box.append(h('div', { className: 'q-result-k', text: k }), renderRichLine(text, o)); };
        if (r.result !== 'right') {
          row('她写的', mine);
          row('点评', r.comment);
          row('正确答案', q.answer);
        } else if (r.comment) row('点评', r.comment);
        body.append(box);
      }
      sheet.append(h('div', { className: 'sheet-q' }, h('div', { className: 'sheet-q-no', text: q.no + '.' }), body));
    }
  }
  if (part !== 'questions') {
    const ans = h('div', { className: 'sheet-answers pd-newpage' }, h('h1', { text: (quiz.title || '针对性练习') + '　答案与解析' }), h('hr', { className: 'sheet-rule' }));
    for (const q of qs) {
      const a = h('div', { className: 'ans' });
      a.append(renderRich(q.answer || '', o));
      const s = h('div', { className: 'sol' });
      s.append(renderRich(q.solution || '', o));
      ans.append(h('div', { className: 'sheet-a' }, h('div', { className: 'sheet-q-no', text: q.no + '.' }), h('div', { className: 'sheet-q-body' }, a, s)));
    }
    sheet.append(ans);
  }
  return sheet;
}

function renderRichLine(text, o) {
  const d = document.createElement('div');
  d.append(renderRich(text, o));
  return d;
}

// The sheet waits in #print-root (not shown on screen), so the button's click handler can call window.print()
// synchronously: iOS only opens the print dialog straight from a tap.
export function preparePrint(quiz) {
  ensureSheetStyle();
  let root = document.getElementById('print-root');
  if (!root) { root = h('div', { id: 'print-root' }); document.body.append(root); }
  root.replaceChildren(buildSheet(quiz, { part: 'both' }));
}
export function clearPrint() {
  const root = document.getElementById('print-root');
  if (root) root.replaceChildren();
}

// ---- the practice paper as an A4 PDF: the layout of a printed test paper, compact, with room to write under the
// questions that need working. Sizes are px at 96 dpi (14px = 10.5pt). Nothing here leans on the app's own styles:
// the same sheet is used inside the picture of every page (pdf.js), where they do not exist.
const SERIF = '"Songti SC", "STSong", "SimSun", "Noto Serif CJK SC", system-ui, -apple-system, "PingFang SC", serif';
const SANS = 'system-ui, -apple-system, "PingFang SC", "Heiti SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';
export const SHEET_PDF_CSS = `
.sheet, .sheet * { box-sizing: border-box; }
.sheet { color: #111; background: #fff; font: 400 14px/1.55 ${SERIF}; letter-spacing: normal; word-spacing: normal; text-align: left; text-indent: 0;
  white-space: normal; overflow-wrap: anywhere; word-break: normal; -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
.sheet h1 { margin: 0 0 4px; font: 700 19px/1.35 ${SANS}; text-align: center; }
.sheet h2 { margin: 12px 0 4px; font: 700 14.5px/1.4 ${SANS}; }
.sheet p { margin: 0.2em 0; }
.sheet strong { font-weight: 700; }
.sheet .nb { white-space: nowrap; }
.sheet ul, .sheet ol { margin: 0.2em 0; padding-left: 1.4em; }
.sheet-info { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px 22px; margin: 6px 0 2px; font-size: 13px; }
.sheet-info span::after { content: ''; display: inline-block; width: 5em; border-bottom: 1px solid #333; margin-left: 4px; vertical-align: -2px; }
.sheet-meta { text-align: center; font-size: 12px; color: #555; margin-bottom: 6px; }
.sheet-rule { border: 0; border-top: 1.5px solid #222; margin: 6px 0 2px; }
.sheet-q { display: flex; gap: 0.3em; margin: 8px 0; }
.sheet-q-no { flex: none; min-width: 1.5em; font-weight: 700; font-family: ${SANS}; }
.sheet-q-body { flex: 1; min-width: 0; }
.sheet-q-body > :first-child { margin-top: 0; }
.sheet .opts { display: grid; gap: 1px 14px; margin: 0.2em 0; }
.sheet .opts.c4 { grid-template-columns: repeat(4, 1fr); }
.sheet .opts.c2 { grid-template-columns: repeat(2, 1fr); }
.sheet .opts.c1 { grid-template-columns: 1fr; }
.sheet .fig { margin: 0.35em 0; padding: 0; border: 0; background: none; max-width: 300px; }
.sheet .fig svg { display: block; width: 100%; height: auto; font-family: ${SANS}; }
.sheet .math-block { margin: 0.3em 0; overflow: hidden; text-align: left; padding-left: 1.2em; }
.sheet .katex { font-size: 1.05em; }
.sheet .katex-display { margin: 0.2em 0; }
.sheet table { border-collapse: collapse; margin: 0.3em 0; }
.sheet th, .sheet td { border: 1px solid #555; padding: 2px 10px; text-align: center; }
.sheet .space { display: block; }
.sheet .space.s1 { height: 84px; }
.sheet .space.s2 { height: 128px; }
.sheet .space.s3 { height: 182px; }
.sheet-answers h1 { margin-top: 0; }
.sheet-a { display: flex; gap: 0.3em; margin: 6px 0; }
.sheet-a .ans { font-weight: 700; }
.sheet-a .sol { font-size: 13px; color: #333; }
.sheet-a .sol p { margin: 0.12em 0; }
.sheet-a .sol .math-block { padding-left: 0; }
.sheet .q-result, .sheet .noprint { display: none; }
`;

// 文件名：标题里括号前面的那一段（后面是“练两件事：……”，太长）
export const sheetFileName = title => String(title || '').split(/[（(]/)[0].replace(/[\\/:*?"<>|\s]+/g, ' ').trim().slice(0, 30) || '练习卷';

export async function sheetPdf(quiz, { signal, onProgress } = {}) {
  const css = (await inlineKatexCSS()) + '\n' + SHEET_PDF_CSS;
  const node = buildSheet(quiz, { part: 'both', shadow: false });
  const title = quiz.title || '针对性练习';
  const made = await renderPdf(node, { css, title, producer: APP_NAME, footer: title.slice(0, 50), signal, onProgress });
  return { ...made, name: `${sheetFileName(title)} ${dateText(quiz.createdAt || Date.now())}.pdf` };
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function b64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

// katex.min.css with its fonts (woff2 only) inlined as data: URLs, so the exported file needs nothing else.
let katexCss = null;
export async function inlineKatexCSS() {
  if (katexCss) return katexCss;
  const base = new URL('../vendor/katex/', import.meta.url);
  const res = await fetch(new URL('katex.min.css', base));
  if (!res.ok) throw new Error('读不到公式的样式文件');
  let css = await res.text();
  const names = [...new Set([...css.matchAll(/url\((fonts\/[^)]+\.woff2)\)/g)].map(m => m[1]))];
  const data = {};
  await Promise.all(names.map(async n => {
    const r = await fetch(new URL(n, base));
    if (!r.ok) throw new Error('读不到公式的字体文件');
    data[n] = 'data:font/woff2;base64,' + b64(new Uint8Array(await r.arrayBuffer()));
  }));
  css = css.replace(/src:url\((fonts\/[^)]+\.woff2)\) format\("woff2"\)(,url\([^)]+\) format\("[a-z0-9]+"\))*/g, (m, n) => `src:url(${data[n]}) format("woff2")`);
  katexCss = css;
  return css;
}

export async function sheetHTML(quiz) {
  const css = await inlineKatexCSS();
  const node = buildSheet(quiz, { part: 'both', shadow: false });
  const title = esc(quiz.title || '针对性练习');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
${css}
body { margin: 0; padding: 18px 16px 40px; background: #fff; }
.wrap { max-width: 780px; margin: 0 auto; }
.bar { display: flex; align-items: center; gap: 12px; padding: 10px 14px; margin-bottom: 18px; border-radius: 12px; background: #FFF4E6; color: #7C2D12; font: 15px/1.5 -apple-system, "PingFang SC", sans-serif; }
.bar button { margin-left: auto; flex: none; border: 0; border-radius: 10px; padding: 9px 18px; background: #E8590C; color: #fff; font: inherit; font-weight: 600; }
@media print { body { padding: 0; } .bar { display: none; } }
${SHEET_CSS}
</style>
</head>
<body>
<div class="wrap">
<div class="bar noprint"><span>题目在前，答案和解析从新的一页开始。</span><button onclick="window.print()">打印</button></div>
${node.outerHTML}
</div>
</body>
</html>`;
}

// ---- the quiz inside a link: print.html#<packed>. Everything after # stays on the device.
const b64url = bytes => b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function unb64url(str) {
  const bin = atob(String(str).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

export async function packQuiz(quiz) {
  const slim = { title: quiz.title || '', minutes: quiz.minutes || 0,
    questions: (quiz.questions || []).map(q => ({ no: q.no, type: q.type, points: q.points, text: q.text, answer: q.answer, solution: q.solution })) };
  const bytes = new TextEncoder().encode(JSON.stringify(slim));
  if (typeof CompressionStream === 'function') {
    try { return 'z' + b64url(await pipe(bytes, new CompressionStream('deflate-raw'))); } catch (e) { /* fall through to plain */ }
  }
  return 'j' + b64url(bytes);
}

export async function unpackQuiz(str) {
  const kind = String(str || '')[0];
  let bytes = unb64url(String(str || '').slice(1));
  if (kind === 'z') bytes = await pipe(bytes, new DecompressionStream('deflate-raw'));
  else if (kind !== 'j') throw new Error('不认识的内容');
  const quiz = JSON.parse(new TextDecoder().decode(bytes));
  if (!quiz || !Array.isArray(quiz.questions) || !quiz.questions.length) throw new Error('没有题目');
  return quiz;
}

export async function sheetLink(quiz) {
  return new URL('../print.html', import.meta.url).href + '#' + await packQuiz(quiz);
}
