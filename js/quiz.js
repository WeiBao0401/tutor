// 练习卷：按薄弱点出题 → 每道题换一家模型独立做一遍核对答案 → 打印 → 拍照批改。No DOM.
//   parseQuiz(text) -> { title, minutes, questions: [{ no, type, points, section, target, text, answer, solution }] }
//   makeQuiz({ ai, settings, weak, count, minutes, title, avoid, scope, state, onProgress, onSave, signal }) -> Promise<state>
//     state: { text, title, minutes, questions, dropped, ready }      可续跑
//     question.verify = { status: same | kept | fixed | unverified, note }
//     onProgress({ step: 'write', count } | { step: 'verify', done, total })
//   gradeQuiz({ ai, settings, quiz, pages, known, state, onProgress, onSave, signal }) -> Promise<state>
//     state: { reads, answers, result: { items, overview, weak_points, talk, right, got, full } }
//     onProgress({ step: 'read' | 'grade', done, total })
import { splitSections } from './rich.js';
import { QUIZ_TAGS, quizPrompt, verifyPrompt, judgePrompt, quizArbiterPrompt, gradeReadPrompt, gradePrompt, ERROR_TYPES } from './prompts.js';
import { pool } from './paper.js';

const str = v => (v === null || v === undefined ? '' : String(v).trim());
const num = v => { const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/[^\d.-]/g, '')); return Number.isFinite(n) ? n : null; };
const TYPES = ['选择', '填空', '计算', '解答'];

export function parseQuiz(text) {
  const secs = splitSections(text, QUIZ_TAGS);
  const quiz = { title: '', minutes: null, questions: [] };
  let cur = null;
  for (const s of secs) {
    const whole = [s.head, s.body].filter(Boolean).join('\n').trim();
    if (s.tag === '卷名') quiz.title = whole.split('\n')[0].trim();
    else if (s.tag === '建议用时') quiz.minutes = num(whole);
    else if (s.tag === '题') {
      let head = s.head, body = s.body;
      if (!head && body) { const i = body.indexOf('\n'); head = i < 0 ? body : body.slice(0, i); body = i < 0 ? '' : body.slice(i + 1); }
      const parts = head.split(/[｜|]/).map(x => x.trim());
      const type = TYPES.find(t => (parts[1] || '').includes(t)) || str(parts[1]) || '解答';
      cur = { no: num(parts[0]) ?? quiz.questions.length + 1, type, points: num(parts[2]) ?? 0, section: str(parts[3]).replace(/^节\s*/, ''),
        target: str(parts.slice(4).join('｜')).replace(/^针对[:：]\s*/, ''), text: body.trim(), answer: '', solution: '' };
      quiz.questions.push(cur);
    } else if (s.tag === '答案' && cur) cur.answer = whole;
    else if (s.tag === '解析' && cur) cur.solution = whole;
  }
  return quiz;
}

const figureless = t => String(t || '').replace(/```svg[\s\S]*?```/g, '（图）');

export async function makeQuiz({ ai, settings, weak = [], count = 10, minutes = 40, title = '', avoid = [], scope = '', state = {}, onProgress, onSave, signal } = {}) {
  const st = state;
  const progress = p => { if (onProgress) { try { onProgress(p); } catch (e) { console.warn('onProgress', e); } } };
  const save = async () => { if (onSave) { try { await onSave(st); } catch (e) { console.warn('onSave', e); } } };

  // 1. write the paper (one stream)
  if (!st.questions) {
    progress({ step: 'write', count: 0 });
    const p = quizPrompt(settings, { weak, count, minutes, title, avoid, scope });
    const r = await ai.chat({ task: 'quiz', system: p.system, signal, messages: [{ role: 'user', content: p.text }],
      onDelta: full => progress({ step: 'write', count: (full.match(/【题】/g) || []).length }) });
    const q = parseQuiz(r.text);
    // a paper cut off in the middle: keep the questions that have their answer
    q.questions = q.questions.filter(x => x.text && x.answer);
    if (!q.questions.length) { const e = new Error('这次没出成题，再试一次。'); e.code = 'empty'; throw e; }
    st.text = r.text;
    st.title = q.title || title || '针对性练习';
    st.minutes = q.minutes || minutes;
    st.questions = q.questions;
    st.dropped = [];
    await save();
  }

  // 2. another vendor solves every question without seeing the key; a third decides when they differ
  const todo = st.questions.filter(q => !q.verify);
  let done = st.questions.length - todo.length;
  progress({ step: 'verify', done, total: st.questions.length });
  await pool(todo, 4, async q => {
    try {
      const vp = verifyPrompt(settings, { q });
      const v = (await ai.ask('verify', { system: vp.system, text: vp.text, signal })).json || {};
      const other = { answer: str(v.answer), steps: str(v.steps), issue: v.problem_ok === false ? str(v.issue) || '题目有问题' : '' };
      let same = false;
      if (other.answer && !other.issue) {
        const jp = judgePrompt({ question: figureless(q.text), a: q.answer, b: other.answer });
        const j = (await ai.ask('judge', { system: jp.system, text: jp.text, signal })).json || {};
        same = j.same === true;
      }
      if (same) q.verify = { status: 'same', note: '' };
      else {
        const ap = quizArbiterPrompt(settings, { q, other });
        const a = (await ai.ask('arbiter', { system: ap.system, text: ap.text, signal })).json || {};
        const verdict = str(a.verdict).toLowerCase();
        if (verdict === 'key') q.verify = { status: 'kept', note: str(a.reason) };
        else if (verdict === 'other' && str(a.answer)) {
          q.verify = { status: 'fixed', note: str(a.reason) };
          q.answer = str(a.answer);
          q.solution = str(a.solution) || other.steps;
        } else q.verify = { status: 'dropped', note: str(a.reason) || other.issue || '题目有问题' };
      }
    } catch (e) {
      if (e && e.code === 'abort') throw e;
      q.verify = { status: 'unverified', note: String((e && e.message) || e) };
    }
    done++;
    progress({ step: 'verify', done, total: st.questions.length });
    await save();
  });

  // 3. drop what did not survive, renumber
  if (!st.ready) {
    st.dropped = [...(st.dropped || []), ...st.questions.filter(q => q.verify && q.verify.status === 'dropped').map(q => ({ text: figureless(q.text).slice(0, 80), note: q.verify.note }))];
    st.questions = st.questions.filter(q => !(q.verify && q.verify.status === 'dropped'));
    st.questions.forEach((q, i) => { q.no = i + 1; });
    st.full = st.questions.reduce((a, q) => a + (Number(q.points) || 0), 0);
    st.ready = true;
    await save();
  }
  return st;
}

export function normalizeGrade(j, quiz) {
  const r = j && typeof j === 'object' ? j : {};
  const byNo = new Map((Array.isArray(r.items) ? r.items : []).map(it => [num(it && it.no), it]));
  const items = (quiz.questions || []).map(q => {
    const it = byNo.get(q.no) || {};
    const result = ['right', 'wrong', 'partial', 'blank'].includes(it.result) ? it.result : 'blank';
    const full = Number(q.points) || 0;
    let got = num(it.got);
    if (got === null) got = result === 'right' ? full : 0;
    got = Math.max(0, Math.min(full, got));
    return { no: q.no, result, got, comment: str(it.comment), error_type: ERROR_TYPES.includes(it.error_type) ? it.error_type : str(it.error_type) };
  });
  return {
    items, overview: str(r.overview), talk: str(r.talk),
    weak_points: (Array.isArray(r.weak_points) ? r.weak_points : []).filter(w => w && str(w.title)).map(w => ({
      title: str(w.title), section: str(w.section), level: ['严重', '中等', '轻微', '已掌握'].includes(w.level) ? w.level : '中等',
      evidence: (Array.isArray(w.evidence) ? w.evidence : w.evidence ? [w.evidence] : []).map(str).filter(Boolean), advice: str(w.advice), practice: str(w.practice),
    })),
    right: items.filter(i => i.result === 'right').length,
    got: items.reduce((a, i) => a + i.got, 0),
    full: (quiz.questions || []).reduce((a, q) => a + (Number(q.points) || 0), 0),
  };
}

export async function gradeQuiz({ ai, settings, quiz, pages = [], known = [], state = {}, onProgress, onSave, signal } = {}) {
  const st = state;
  const progress = p => { if (onProgress) { try { onProgress(p); } catch (e) { console.warn('onProgress', e); } } };
  const save = async () => { if (onSave) { try { await onSave(st); } catch (e) { console.warn('onSave', e); } } };

  if (!Array.isArray(st.reads) || st.reads.length !== pages.length) st.reads = pages.map((_, i) => (st.reads && st.reads[i]) || null);
  let done = st.reads.filter(Boolean).length;
  progress({ step: 'read', done, total: pages.length });
  await pool(pages, 3, async (page, i) => {
    if (st.reads[i]) return;
    const p = gradeReadPrompt(settings, { quiz, page: i + 1, pages: pages.length });
    const r = await ai.ask('gradeRead', { system: p.system, text: p.text, images: [page], signal });
    st.reads[i] = { answers: (Array.isArray(r.json && r.json.answers) ? r.json.answers : []).map(a => ({ no: num(a && a.no), student_answer: str(a && a.student_answer) })).filter(a => a.no !== null) };
    done++;
    progress({ step: 'read', done, total: pages.length });
    await save();
  });
  if (!st.answers) {
    const answers = {};
    for (const r of st.reads) for (const a of r.answers) answers[a.no] = [answers[a.no], a.student_answer].filter(Boolean).join('\n');
    st.answers = answers;
    await save();
  }
  if (!st.result) {
    progress({ step: 'grade', done: 0, total: 1 });
    const p = gradePrompt(settings, { quiz, answers: st.answers, known });
    const r = await ai.ask('grade', { system: p.system, text: p.text, images: pages.slice(0, 6), signal });
    st.result = normalizeGrade(r.json, quiz);
    await save();
  }
  progress({ step: 'grade', done: 1, total: 1 });
  return st;
}
