// 拍试卷（数学）：逐页读卷 → 错题逐题找错因 → 薄弱点报告。No DOM; ui-paper.js draws it, tools/real-paper.mjs runs it.
//   analyzePaper({ ai, settings, pages, state, known, crop, onProgress, onSave, signal }) -> Promise<state>
//     pages: [dataURL]            每页一张照片
//     state: { reads, questions, report }   可续跑：已经读过的页、分析过的题不会重做（手机切到后台断了，回来接着做）
//     known: [{ title, section, level, last }]   档案里已有的薄弱点（让报告沿用同一个名字）
//     crop(dataURL, rect) -> Promise<dataURL>    把一道题从整页里裁出来；不传就用整页
//     onProgress({ step: 'read' | 'diagnose' | 'report', done, total })
//     onSave(state)               每做完一小步调一次，调用方存盘
//   question = { id, page, no, type, points, text, figure, student_answer, mark, got, teacher_note, section, rect,
//                result: right | wrong | partial | blank | unmarked, diag: {…} | null, diagError }
//   tally(questions) -> { total, right, wrong, partial, blank, unmarked }
//   pool(items, limit, fn)        并发跑，最多 limit 个同时
import { readPrompt, diagnosePrompt, reportPrompt } from './prompts.js';

export async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}

const MARKS = ['right', 'wrong', 'partial', 'unmarked'];
const RESULTS = ['right', 'wrong', 'partial', 'blank'];
const str = v => (v === null || v === undefined ? '' : String(v).trim());
const num = v => { const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/[^\d.-]/g, '')); return Number.isFinite(n) ? n : null; };
const list = v => (Array.isArray(v) ? v : v ? [v] : []).map(str).filter(Boolean);

// [ymin, xmin, ymax, xmax] in 0..1000 -> { x, y, w, h } in 0..1 with a little margin; null when it is not a usable box
export function boxRect(box, pad = 0.025) {
  if (!Array.isArray(box) || box.length !== 4) return null;
  const v = box.map(Number);
  if (v.some(n => !Number.isFinite(n))) return null;
  const scale = v.some(n => n > 1.5) ? 1000 : 1;
  let [y0, x0, y1, x1] = v.map(n => n / scale);
  if (y1 < y0) [y0, y1] = [y1, y0];
  if (x1 < x0) [x0, x1] = [x1, x0];
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(1, x1 + pad); y1 = Math.min(1, y1 + pad);
  if (x1 - x0 < 0.05 || y1 - y0 < 0.02) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function normalizeRead(json, page) {
  const qs = Array.isArray(json && json.questions) ? json.questions : [];
  return {
    title: str(json && json.title), total: num(json && json.total), full: num(json && json.full), graded: !!(json && json.graded),
    questions: qs.filter(q => q && (str(q.text) || str(q.student_answer))).map((q, i) => ({
      id: `p${page}q${i}`, page, no: str(q.no) || String(i + 1), type: str(q.type) || '其他', points: num(q.points),
      text: str(q.text), figure: str(q.figure), student_answer: str(q.student_answer),
      mark: MARKS.includes(q.mark) ? q.mark : 'unmarked', got: num(q.got), teacher_note: str(q.teacher_note),
      section: str(q.section), rect: boxRect(q.box),
    })),
  };
}

// A question that runs over to the next page comes back as “17（续）”: join it to the first half.
export function mergeQuestions(reads) {
  const out = [];
  for (const r of reads) {
    for (const q of (r && r.questions) || []) {
      const cont = /[（(]\s*续\s*[)）]/.test(q.no);
      const base = q.no.replace(/[（(]\s*续\s*[)）]/, '').trim();
      const prev = cont ? [...out].reverse().find(p => p.no === base) : null;
      if (prev) {
        prev.text = [prev.text, q.text].filter(Boolean).join('\n');
        prev.student_answer = [prev.student_answer, q.student_answer].filter(Boolean).join('\n');
        prev.teacher_note = [prev.teacher_note, q.teacher_note].filter(Boolean).join('；');
        if (q.mark !== 'unmarked' && (prev.mark === 'unmarked' || q.mark === 'wrong')) prev.mark = q.mark;
        if (q.got !== null) prev.got = (prev.got || 0) + q.got;
        prev.more = [...(prev.more || []), { page: q.page, rect: q.rect }];
      } else out.push({ ...q, no: base || q.no });
    }
  }
  return out;
}

export function normalizeDiag(j) {
  if (!j || typeof j !== 'object') return null;
  return {
    correct_answer: str(j.correct_answer), solution: str(j.solution), result: RESULTS.includes(j.result) ? j.result : '',
    section: str(j.section), point: str(j.point), error_type: str(j.error_type), what: str(j.what), why: str(j.why), fix: str(j.fix), difficulty: str(j.difficulty),
  };
}

export function normalizeReport(j) {
  const r = j && typeof j === 'object' ? j : {};
  return {
    overview: str(r.overview), strengths: list(r.strengths), plan: list(r.plan), talk: str(r.talk),
    weak_points: (Array.isArray(r.weak_points) ? r.weak_points : []).filter(w => w && str(w.title)).slice(0, 8).map(w => ({
      title: str(w.title), section: str(w.section), kind: str(w.kind), level: ['严重', '中等', '轻微', '已掌握'].includes(w.level) ? w.level : '中等',
      evidence: list(w.evidence), why: str(w.why), advice: str(w.advice), practice: str(w.practice),
    })),
  };
}

export const resultOf = q => (q.mark === 'right' || q.mark === 'wrong' || q.mark === 'partial' ? (q.mark !== 'right' && q.diag && q.diag.result === 'blank' ? 'blank' : q.mark) : (q.diag && q.diag.result) || 'unmarked');

export function tally(questions) {
  const t = { total: 0, right: 0, wrong: 0, partial: 0, blank: 0, unmarked: 0 };
  for (const q of questions || []) { t.total++; t[q.result || resultOf(q)] = (t[q.result || resultOf(q)] || 0) + 1; }
  return t;
}

export async function analyzePaper({ ai, settings, pages = [], state = {}, known = [], crop, onProgress, onSave, signal } = {}) {
  const st = state;
  const progress = p => { if (onProgress) { try { onProgress(p); } catch (e) { console.warn('onProgress', e); } } };
  const save = async () => { if (onSave) { try { await onSave(st); } catch (e) { console.warn('onSave', e); } } };

  // 1. read every page
  if (!Array.isArray(st.reads) || st.reads.length !== pages.length) st.reads = pages.map((_, i) => (st.reads && st.reads[i]) || null);
  let done = st.reads.filter(Boolean).length;
  progress({ step: 'read', done, total: pages.length });
  await pool(pages, 3, async (page, i) => {
    if (st.reads[i]) return;
    const p = readPrompt(settings, { page: i + 1, pages: pages.length });
    const r = await ai.ask('read', { system: p.system, text: p.text, images: [page], signal });
    st.reads[i] = normalizeRead(r.json, i);
    done++;
    progress({ step: 'read', done, total: pages.length });
    await save();
  });
  if (!st.questions) {
    st.questions = mergeQuestions(st.reads);
    st.title = st.reads.map(r => r.title).find(Boolean) || '';
    st.total = st.reads.map(r => r.total).find(v => v !== null) ?? null;
    st.full = st.reads.map(r => r.full).find(v => v !== null) ?? null;
    st.graded = st.reads.some(r => r.graded);
    await save();
  }
  if (!st.questions.length) { const e = new Error('这几张照片里没有读到题目。换一张清楚些的、把整页拍全的照片再试。'); e.code = 'empty'; throw e; }

  // 2. every question the teacher did not mark right: what went wrong, and why
  const todo = st.questions.filter(q => q.mark !== 'right' && !q.diag);
  const need = st.questions.filter(q => q.mark !== 'right').length;
  let diagnosed = need - todo.length;
  progress({ step: 'diagnose', done: diagnosed, total: need });
  await pool(todo, 4, async q => {
    try {
      let image = pages[q.page];
      if (crop && q.rect) { try { image = (await crop(pages[q.page], q.rect)) || image; } catch (e) { /* the whole page is fine too */ } }
      const p = diagnosePrompt(settings, { q });
      const r = await ai.ask('diagnose', { system: p.system, text: p.text, images: [image], signal });
      q.diag = normalizeDiag(r.json);
      q.diagError = '';
    } catch (e) {
      if (e && e.code === 'abort') throw e;
      q.diag = null;
      q.diagError = String((e && e.message) || e);
    }
    diagnosed++;
    progress({ step: 'diagnose', done: diagnosed, total: need });
    await save();
  });
  for (const q of st.questions) q.result = resultOf(q);

  // 3. the report
  if (!st.report) {
    progress({ step: 'report', done: 0, total: 1 });
    const p = reportPrompt(settings, { paper: { title: st.title, total: st.total, full: st.full, questions: st.questions }, known });
    const r = await ai.ask('report', { system: p.system, text: p.text, signal });
    st.report = normalizeReport(r.json);
    await save();
  }
  progress({ step: 'report', done: 1, total: 1 });
  return st;
}
