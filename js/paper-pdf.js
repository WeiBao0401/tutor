// 试卷分析导出成 PDF：把报告排好版，交给 pdf.js 做成文件。内容和屏幕上的报告一样。
// 两种版式：phone（默认，页面和手机屏幕一样宽，在手机上直接看）、a4（打印用）。错题详解（带卷面照片）可以不要。
//   paperReportNode(paper, { child, crops, details, format }) -> div.pdoc      crops: { [question id]: { url, width, height } } 每道错题从卷面裁下来的照片
//   exportPaperPdf(ctx, paper, { format: 'phone' | 'a4', details: true, onProgress, signal }) -> Promise<{ blob, name, pages: [{ blob, width, height }], bytes }>
//   pdfName(paper) -> '试卷分析 第一章单元测 2026-12-25.pdf'
import { h, dateText } from './dom.js';
import { renderRich, inlineNode } from './rich.js';
import { tally } from './paper.js';
import { sectionById } from './catalog.js';
import { cropDataURL } from './flows.js';
import { inlineKatexCSS } from './sheet.js';
import { renderPdf, PAGE, PHONE } from './pdf.js';
import { APP_NAME } from './config.js';

const RICH = { shadow: false, math: 'html' };
const MARK = { right: '对', wrong: '错', partial: '半对', blank: '没做', unmarked: '未批' };
const LEVEL = { '严重': 'red', '中等': 'amber', '轻微': 'grey', '已掌握': 'green' };
const sectionName = id => { const s = sectionById(id); return s ? `${s.id} ${s.title}` : id ? String(id) : ''; };

// Everything the report needs to look right, with nothing inherited from the app: the same sheet goes into the picture
// of every page, where the app's own styles do not exist.
export const REPORT_CSS = `
.pdoc, .pdoc * { box-sizing: border-box; }
.pdoc { font: 400 14.5px/1.72 system-ui, -apple-system, "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", sans-serif; color: #1F2937;
  letter-spacing: normal; word-spacing: normal; text-align: left; text-indent: 0; white-space: normal; overflow-wrap: anywhere; word-break: normal;
  -webkit-text-size-adjust: 100%; text-size-adjust: 100%; -webkit-font-smoothing: antialiased; background: #fff; }
:where(.pdoc) h1, :where(.pdoc) h2, :where(.pdoc) h3, :where(.pdoc) h4, :where(.pdoc) p { margin: 0; }
.pdoc strong { font-weight: 650; color: #111827; }
.pdoc .nb { white-space: nowrap; }
.pd-head { display: flex; align-items: flex-end; gap: 20px; padding-bottom: 14px; border-bottom: 2px solid #E8590C; }
.pd-head-main { flex: 1; min-width: 0; }
.pd-kicker { font-size: 12px; font-weight: 650; letter-spacing: 0.12em; color: #C2410C; }
.pd-title { margin-top: 2px; font-size: 23px; font-weight: 700; line-height: 1.35; color: #111827; }
.pd-meta { margin-top: 4px; font-size: 13px; color: #6B7280; }
.pd-score { flex: none; text-align: right; line-height: 1.1; color: #C2410C; font-size: 40px; font-weight: 750; letter-spacing: -0.01em; }
.pd-score small { font-size: 16px; font-weight: 600; color: #9A8F82; letter-spacing: 0; }
.pd-score-label { font-size: 12px; font-weight: 600; color: #8A8378; letter-spacing: 0.06em; margin-bottom: 2px; }
.pd-tally { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 14px; }
.pd-chip { display: inline-block; padding: 1px 9px; border-radius: 999px; font-size: 12.5px; font-weight: 600; line-height: 1.7; background: #F3F0EA; color: #4B5563; white-space: nowrap; }
.pd-chip.green { background: #ECFDF3; color: #15803D; }
.pd-chip.red { background: #FEF2F2; color: #B91C1C; }
.pd-chip.amber { background: #FFFBEB; color: #B45309; }
.pd-chip.blue { background: #EFF6FF; color: #1D4ED8; }
.pd-h2 { margin: 26px 0 0; padding-left: 9px; border-left: 4px solid #E8590C; font-size: 16.5px; font-weight: 700; line-height: 1.3; color: #111827; }
.pd-h2 span { margin-left: 8px; font-size: 12.5px; font-weight: 500; color: #8A8378; }
.pd-block { margin-top: 10px; }
.pd-card { margin-top: 12px; padding: 13px 16px 14px; border: 1px solid #E8E3D9; border-radius: 10px; }
.pd-card.warm { background: #FFFBF5; border-color: #F6DFC4; }
.pd-weak-head { display: flex; align-items: flex-start; gap: 9px; }
.pd-no { flex: none; width: 22px; height: 22px; margin-top: 1px; border-radius: 50%; background: #E8590C; color: #fff; font-size: 12.5px; font-weight: 700; line-height: 22px; text-align: center; }
.pd-weak-title { flex: 1; min-width: 0; font-size: 15.5px; font-weight: 700; line-height: 1.5; color: #111827; }
.pd-weak-meta { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0 0 31px; }
.pd-kv { margin-top: 9px; }
.pd-k { font-size: 12px; font-weight: 650; letter-spacing: 0.04em; color: #8A8378; }
.pd-v { margin-top: 1px; }
.pd-grid { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.pd-cell { padding: 2px 10px; border-radius: 8px; font-size: 12.5px; line-height: 1.7; background: #F3F0EA; color: #4B5563; white-space: nowrap; }
.pd-cell b { font-weight: 700; margin-right: 4px; }
.pd-cell.right { background: #ECFDF3; color: #15803D; }
.pd-cell.wrong { background: #FEF2F2; color: #B91C1C; }
.pd-cell.partial { background: #FFFBEB; color: #B45309; }
.pd-q { margin-top: 16px; padding-top: 14px; border-top: 1px solid #E8E3D9; }
.pd-q-head { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 10px; }
.pd-q-no { font-size: 15.5px; font-weight: 700; color: #111827; }
.pd-q-sub { font-size: 12.5px; color: #6B7280; }
.pd-photo { display: block; margin: 9px 0 2px; border-radius: 0; }
.pd-note { margin-top: 18px; font-size: 12px; color: #8A8378; }
/* rich text written by the teacher model */
.pd-rich > :first-child { margin-top: 0; }
.pd-rich > :last-child { margin-bottom: 0; }
.pd-rich p { margin: 0.42em 0; }
.pd-rich ul, .pd-rich ol { margin: 0.35em 0; padding-left: 1.4em; }
.pd-rich li { margin: 0.2em 0; }
.pd-rich li.sub { margin-left: 1.2em; list-style-type: circle; }
.pd-rich .rich-h { margin: 0.9em 0 0.3em; font-size: 15px; font-weight: 700; line-height: 1.45; color: #111827; }
.pd-rich blockquote { margin: 0.5em 0; padding: 1px 12px; border-left: 3px solid #E8E3D9; color: #4B5563; }
.pd-rich hr { border: 0; border-top: 1px solid #E8E3D9; margin: 0.8em 0; }
.pd-rich code { font-family: ui-monospace, "SF Mono", Menlo, monospace; font-size: 0.9em; background: #F3F0EA; padding: 1px 5px; border-radius: 4px; }
.pd-rich pre { margin: 0.5em 0; padding: 8px 10px; background: #F3F0EA; border-radius: 8px; font-size: 13px; line-height: 1.5; white-space: pre-wrap; }
.pd-rich pre code { background: none; padding: 0; }
.pd-rich .math-block { margin: 0.45em 0; padding: 2px 0; text-align: center; overflow: hidden; }
.pd-rich .katex { font-size: 1.08em; }
.pd-rich .katex-display { margin: 0.25em 0; }
.pd-rich .math-src { background: none; color: #4B5563; }
.pd-rich table { border-collapse: collapse; margin: 0.5em 0; font-size: 13.5px; line-height: 1.5; }
.pd-rich th, .pd-rich td { padding: 5px 10px; border: 1px solid #E8E3D9; text-align: left; vertical-align: top; }
.pd-rich th { background: #FAF8F4; font-weight: 600; }
.pd-rich .fig { margin: 0.6em 0; padding: 0; max-width: 330px; }
.pd-rich .fig svg { display: block; width: 100%; height: auto; font-family: system-ui, -apple-system, "PingFang SC", "Helvetica Neue", Arial, sans-serif; }
.pd-rich .fig-wait, .pd-rich .fig-fail { color: #8A8378; font-size: 12.5px; }
/* a page as wide as a phone screen */
.pdoc.phone { font-size: 15.5px; line-height: 1.7; }
.pdoc.phone .pd-head { gap: 12px; padding-bottom: 12px; }
.pdoc.phone .pd-title { font-size: 20px; }
.pdoc.phone .pd-meta { font-size: 12.5px; }
.pdoc.phone .pd-score { font-size: 32px; }
.pdoc.phone .pd-score small { font-size: 14px; }
.pdoc.phone .pd-h2 { margin-top: 24px; font-size: 17px; }
.pdoc.phone .pd-card { padding: 12px 13px 13px; }
.pdoc.phone .pd-weak-title { font-size: 16px; }
.pdoc.phone .pd-weak-meta { margin-left: 0; margin-top: 8px; }
.pdoc.phone .pd-q-no { font-size: 16px; }
.pdoc.phone .pd-rich table { font-size: 13px; }
.pdoc.phone .pd-rich th, .pdoc.phone .pd-rich td { padding: 4px 7px; }
.pdoc.phone .pd-rich .fig { max-width: 300px; }
`;

const rich = text => { const d = h('div', { className: 'pd-rich' }); d.append(renderRich(text || '', RICH)); return d; };
const kv = (k, v) => (v ? h('div', { className: 'pd-kv' }, h('div', { className: 'pd-k pd-keep', text: k }), h('div', { className: 'pd-v' }, typeof v === 'string' ? rich(v) : v)) : null);
const h2 = (text, side) => h('h2', { className: 'pd-h2 pd-keep' }, text, side ? h('span', { text: side }) : null);
const bullets = items => items.map(s => '- ' + s).join('\n');
// 解题过程一行一步：每行单独成段。里面已经分了段，或者有表格、图的，原样用。
const steps = s => (/\n\s*\n|```|^\s*\|/m.test(s) ? s : s.split('\n').join('\n\n'));

const fullDate = ts => { const d = new Date(ts); return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`; };

export function pdfName(paper, now = Date.now()) {
  const title = String((paper && (paper.title || (paper.state && paper.state.title))) || '数学卷').replace(/[\\/:*?"<>|\s]+/g, ' ').trim().slice(0, 24) || '数学卷';
  return `试卷分析 ${title} ${dateText(now)}.pdf`;
}

export const missedOf = paper => ((paper.state && paper.state.questions) || []).filter(q => (q.result || 'unmarked') !== 'right' && (q.diag || q.student_answer || q.text));

export function paperReportNode(paper, { child = '', crops = {}, details = true, format = 'a4' } = {}) {
  const P = format === 'phone' ? PHONE : PAGE;
  const st = paper.state || {};
  const rep = st.report || { overview: '', strengths: [], weak_points: [], plan: [], talk: '' };
  const qs = st.questions || [];
  const t = tally(qs);
  const who = child || '她';
  const title = paper.title || st.title || '数学卷';
  const hasScore = st.total !== null && st.total !== undefined;

  const head = h('div', { className: 'pd-head pd-atom' },
    h('div', { className: 'pd-head-main' },
      h('div', { className: 'pd-kicker', text: '试卷分析报告' }),
      h('h1', { className: 'pd-title', text: title }),
      h('div', { className: 'pd-meta', text: [child, '数学', fullDate(paper.createdAt || Date.now()), `共 ${t.total} 题`].filter(Boolean).join(' · ') })),
    hasScore ? h('div', {}, h('div', { className: 'pd-score-label', text: '得分' }),
      h('div', { className: 'pd-score' }, String(st.total), st.full ? h('small', { text: ' / ' + st.full }) : null)) : null);

  const tallyRow = h('div', { className: 'pd-tally pd-atom' },
    t.right ? h('span', { className: 'pd-chip green', text: `对 ${t.right}` }) : null,
    t.wrong ? h('span', { className: 'pd-chip red', text: `错 ${t.wrong}` }) : null,
    t.partial ? h('span', { className: 'pd-chip amber', text: `半对 ${t.partial}` }) : null,
    t.blank ? h('span', { className: 'pd-chip', text: `没做 ${t.blank}` }) : null,
    t.unmarked ? h('span', { className: 'pd-chip', text: `没判 ${t.unmarked}` }) : null);

  const weak = (rep.weak_points || []).map((w, i) => h('div', { className: 'pd-card' },
    h('div', { className: 'pd-weak-head pd-keep' }, h('span', { className: 'pd-no', text: String(i + 1) }), inlineNode('div', w.title || '', 'pd-weak-title', RICH)),
    h('div', { className: 'pd-weak-meta pd-keep' },
      h('span', { className: 'pd-chip ' + (LEVEL[w.level] ?? 'amber'), text: w.level || '中等' }),
      w.kind ? h('span', { className: 'pd-chip', text: w.kind }) : null,
      w.section ? h('span', { className: 'pd-chip blue', text: sectionName(w.section) }) : null),
    (w.evidence || []).length ? kv('表现', bullets(w.evidence)) : null,
    kv('为什么会这样', w.why),
    kv('怎么练', w.advice)));

  const missed = details ? missedOf(paper) : [];
  const grid = qs.length ? h('div', { className: 'pd-grid pd-atom' }, ...qs.map(q => {
    const r = MARK[q.result] ? q.result : 'unmarked';
    return h('span', { className: 'pd-cell ' + r }, h('b', { text: q.no }), MARK[r]);
  })) : null;

  const detail = missed.map(q => {
    const d = q.diag;
    const r = MARK[q.result] ? q.result : 'unmarked';
    const sub = [q.type, q.points !== null && q.points !== undefined ? `${q.points} 分` : '', d && d.error_type ? d.error_type : '', (d && d.point) || sectionName(q.section)].filter(Boolean).join(' · ');
    const crop = crops[q.id];
    let photo = null;
    if (crop && crop.url && crop.width > 0 && crop.height > 0) {
      const maxW = Math.min(P.w - 2 * P.side, 560), maxH = format === 'phone' ? 230 : 250;
      const k = Math.min(1, maxW / crop.width, maxH / crop.height);
      photo = h('img', { className: 'pd-photo', src: crop.url, alt: '', style: { width: Math.round(crop.width * k) + 'px', height: Math.round(crop.height * k) + 'px' } });
    }
    return h('div', { className: 'pd-q' },
      h('div', { className: 'pd-q-head pd-keep' }, h('span', { className: 'pd-q-no', text: `第 ${q.no} 题` }),
        h('span', { className: 'pd-chip ' + (r === 'wrong' ? 'red' : r === 'partial' ? 'amber' : ''), text: MARK[r] }), h('span', { className: 'pd-q-sub', text: sub })),
      photo,
      kv('题目', q.text + (q.figure ? `\n\n（图：${q.figure}）` : '')),
      kv(`${who}的作答`, q.student_answer || h('div', { text: '没有作答' })),
      q.teacher_note ? kv('老师的批注', h('div', { text: q.teacher_note })) : null,
      d ? kv('正确答案', d.correct_answer) : null,
      d ? kv('错在哪', d.what) : null,
      d ? kv(`${who}多半是怎么想的`, d.why) : null,
      d ? kv('下次怎么做', d.fix) : null,
      d && d.solution ? kv('正确做法', steps(String(d.solution))) : null);
  });

  const talk = rep.talk ? String(rep.talk).replace(/^可以这样跟她说[:：]\s*/, '') : '';
  return h('div', { className: 'pdoc' + (format === 'phone' ? ' phone' : '') },
    head, tallyRow,
    rep.overview ? [h2('总评'), h('div', { className: 'pd-block' }, rich(rep.overview))] : null,
    (rep.strengths || []).length ? [h2('做得好的地方'), h('div', { className: 'pd-block' }, rich(bullets(rep.strengths)))] : null,
    h2('薄弱点', weak.length ? `${weak.length} 个，按重要程度排` : ''),
    weak.length ? weak : h('div', { className: 'pd-block', text: '这份卷子没有发现明显的薄弱点。' }),
    (rep.plan || []).length ? [h2('接下来一周'), h('div', { className: 'pd-block' }, rich(rep.plan.map((p, i) => `${i + 1}. ${p}`).join('\n')))] : null,
    talk ? [h2(`可以这样跟${who}说`), h('div', { className: 'pd-card warm' }, rich(talk))] : null,
    grid ? [h2('逐题情况', `共 ${t.total} 题`), grid] : null,
    detail.length ? [h2('错题详解', `${detail.length} 道`), ...detail] : null,
    h('div', { className: 'pd-note', text: `由${APP_NAME}根据卷面照片分析生成，供参考。` }));
}

function imageSize(url) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => resolve({ width: 0, height: 0 });
    img.src = url;
  });
}

// The photo of each missed question, cut out of its page (the same crop the screen shows).
async function cropsFor(ctx, paper, signal) {
  const out = {};
  const pageCache = new Map();
  for (const q of (paper.state && paper.state.questions) || []) {
    if (signal && signal.aborted) break;
    if ((q.result || 'unmarked') === 'right' || !q.rect) continue;
    try {
      const pid = (paper.pages || [])[q.page];
      if (!pid) continue;
      if (!pageCache.has(pid)) pageCache.set(pid, await ctx.images.get(pid));
      const page = pageCache.get(pid);
      if (!page) continue;
      const url = await cropDataURL(page, q.rect);
      const size = await imageSize(url);
      if (size.width) out[q.id] = { url, ...size };
    } catch (e) { /* 裁不出来就不放照片，报告照样导出 */ }
  }
  return out;
}

export async function exportPaperPdf(ctx, paper, { format = 'phone', details = true, onProgress, signal } = {}) {
  if (onProgress) onProgress({ step: 'layout' });
  const phone = format !== 'a4';
  const [katexCss, crops] = await Promise.all([inlineKatexCSS(), details ? cropsFor(ctx, paper, signal) : {}]);
  const node = paperReportNode(paper, { child: ctx.settings().child || '', crops, details, format: phone ? 'phone' : 'a4' });
  const title = paper.title || (paper.state && paper.state.title) || '数学卷';
  const made = await renderPdf(node, {
    css: katexCss + '\n' + REPORT_CSS, title: `试卷分析 ${title}`, producer: APP_NAME, footer: phone ? `试卷分析 · ${title}` : `${APP_NAME} · 试卷分析 · ${title}`.slice(0, 60), page: phone ? PHONE : PAGE, signal,
    onProgress: p => { if (onProgress) onProgress({ step: 'pages', ...p }); },
  });
  return { ...made, name: pdfName(paper) };
}
