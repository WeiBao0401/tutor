// The long-running flows of 讲题 and 问答, as jobs (jobs.js): they keep going when the screen changes and write
// their results into the thread in the store.
//   thread = { id, kind: 'problem' | 'ask', createdAt, updatedAt, title, subject, points, status: 'working' | 'done' | 'error',
//              messages: [{ id, role: 'user', text, images: [imageId], at }
//                         | { id, role: 'assistant', kind: 'teach' | 'ask', text, at, verify, partial, error: { code, message } }] }
//   prepareShots(files, opts) -> Promise<[{ dataURL, thumb, width, height }]>     照片摆正、缩小
//   newProblemThread(ctx, { shots, note }) -> Promise<thread>                     建线程并开始讲
//   startTeach(ctx, threadId) -> job          （重新）讲这道题
//   sendAsk(ctx, { thread, text, shots }) -> Promise<thread>    追问 / 问一问：加一条用户消息并开始回答
//   startAsk(ctx, threadId) -> job
//   paper = { id, createdAt, updatedAt, title, note, pages: [imageId], status: working | done | error | stopped, error, state }   (state: paper.js)
//   newPaper(ctx, { shots, note }) -> Promise<paper>；startPaper(ctx, paperId) -> job（可续跑）
//   quiz = { id, createdAt, updatedAt, paperId, title, weak: [...], count, minutes, status: working | ready | error | stopped, error,
//            state（quiz.js makeQuiz）, questions（= state.questions，出好以后）, gradePages: [imageId], gradeState, grade, gradeStatus }
//   newQuiz(ctx, { paperId, weak, count, minutes, title }) -> Promise<quiz>；startQuiz(ctx, quizId) -> job
//   submitGrade(ctx, quizId, shots) -> Promise<quiz>；startGrade(ctx, quizId) -> job
//   cropDataURL(dataURL, rect) -> Promise<dataURL>   把一道题从整页照片里裁出来
import { newId } from './store.js';
import { prepare, thumb, crop } from './image.js';
import { solveProblem, parseTeach, followUp } from './solve.js';
import { plainText } from './rich.js';
import { analyzePaper } from './paper.js';
import { makeQuiz, gradeQuiz } from './quiz.js';
import { loadProfile, saveProfile, mergeWeak, knownList } from './profile.js';

export async function prepareShots(files, { maxSide = 1800, quality = 0.82 } = {}) {
  const out = [];
  for (const f of files) {
    const shot = await prepare(f, { maxSide, quality });
    let small = '';
    try { small = await thumb(shot.blob, 360); } catch (e) { small = shot.dataURL; }
    out.push({ blob: shot.blob, dataURL: shot.dataURL, thumb: small, width: shot.width, height: shot.height });
  }
  return out;
}

export async function saveShots(ctx, shots) {
  const ids = [];
  for (const s of shots) ids.push(await ctx.images.add(s.dataURL, { thumb: s.thumb || '', width: s.width, height: s.height }));
  return ids;
}

const errInfo = e => ({ code: (e && e.code) || 'error', message: String((e && e.message) || e) });

export async function newProblemThread(ctx, { shots = [], note = '' } = {}) {
  const now = Date.now();
  const images = await saveShots(ctx, shots);
  const thread = {
    id: newId('t'), kind: 'problem', createdAt: now, updatedAt: now, title: '正在看题…', subject: '', points: '', status: 'working',
    messages: [{ id: newId('m'), role: 'user', text: String(note || '').trim(), images, at: now }],
  };
  await ctx.store.put('threads', thread);
  startTeach(ctx, thread.id);
  return thread;
}

export function startTeach(ctx, threadId) {
  return ctx.jobs.start(threadId, async ({ signal, update }) => {
    const thread = await ctx.store.get('threads', threadId);
    if (!thread) throw new Error('这道题的记录不见了');
    const user = thread.messages[0];
    const images = (await Promise.all((user.images || []).map(id => ctx.images.get(id)))).filter(Boolean);
    let msg = thread.messages.find(m => m.role === 'assistant' && m.kind === 'teach');
    if (!msg) { msg = { id: newId('m'), role: 'assistant', kind: 'teach', text: '', at: Date.now() }; thread.messages.splice(1, 0, msg); }
    Object.assign(msg, { text: '', verify: { status: 'pending', note: '' }, error: null, partial: false });
    thread.status = 'working';
    await ctx.store.put('threads', thread);
    update({ phase: 'teaching', text: '', verify: msg.verify });
    const label = () => {
      const t = parseTeach(msg.text);
      if (t.title) thread.title = t.title;
      if (t.subject) thread.subject = t.subject;
      if (t.points) thread.points = plainText(t.points, 60);
    };
    let lastPhase = 'teaching', lastSave = Date.now();
    try {
      const r = await solveProblem({
        ai: ctx.ai, settings: ctx.settings(), images, note: user.text, signal,
        onUpdate: u => {
          msg.text = u.text;
          msg.verify = u.verify;
          update({ phase: u.phase, text: u.text, verify: u.verify });
          // keep what has been written so far: iOS can suspend the app in the middle of a stream
          const now = Date.now();
          if (u.phase !== lastPhase || now - lastSave > 4000) {
            lastPhase = u.phase;
            lastSave = now;
            label();
            ctx.store.put('threads', { ...thread, updatedAt: now }).catch(() => {});
          }
        },
      });
      msg.text = r.text;
      msg.verify = r.verify;
      msg.partial = !!r.partial;
      msg.usd = r.usd;
      thread.status = 'done';
    } catch (e) {
      msg.error = errInfo(e);
      thread.status = msg.text ? 'done' : 'error';
      if (msg.verify && msg.verify.status === 'pending') msg.verify = { status: 'unverified', note: msg.error.message };
    }
    label();
    if (!thread.title || thread.title === '正在看题…') thread.title = user.text ? plainText(user.text, 40) : '一道题';
    thread.updatedAt = Date.now();
    await ctx.store.put('threads', thread);
    return thread;
  }, { kind: 'teach', phase: 'teaching', text: '', verify: { status: 'pending', note: '' } });
}

export async function sendAsk(ctx, { thread, text = '', shots = [] } = {}) {
  const now = Date.now();
  const images = await saveShots(ctx, shots);
  const t = thread || { id: newId('t'), kind: 'ask', createdAt: now, title: '', subject: '', points: '', messages: [] };
  t.messages.push({ id: newId('m'), role: 'user', text: String(text || '').trim(), images, at: now });
  if (!t.title) t.title = plainText(text, 40) || '一张照片';
  t.status = 'working';
  t.updatedAt = now;
  await ctx.store.put('threads', t);
  startAsk(ctx, t.id);
  return t;
}

export function startAsk(ctx, threadId) {
  return ctx.jobs.start(threadId, async ({ signal, update }) => {
    const thread = await ctx.store.get('threads', threadId);
    if (!thread) throw new Error('这次问答的记录不见了');
    // answer the last user turn; a failed or empty answer after it is replaced
    let msg = thread.messages[thread.messages.length - 1];
    if (!msg || msg.role !== 'assistant') { msg = { id: newId('m'), role: 'assistant', kind: 'ask', text: '', at: Date.now() }; thread.messages.push(msg); }
    Object.assign(msg, { text: '', error: null, partial: false });
    thread.status = 'working';
    await ctx.store.put('threads', thread);
    update({ phase: 'answering', text: '', msgId: msg.id });
    const cache = new Map();
    for (const m of thread.messages) for (const id of m.images || []) cache.set(id, await ctx.images.get(id));
    const history = { ...thread, messages: thread.messages.filter(m => m !== msg) };
    try {
      const r = await followUp({ ai: ctx.ai, settings: ctx.settings(), thread: history, imageOf: id => cache.get(id) || '', signal,
        onDelta: full => { msg.text = full; update({ phase: 'answering', text: full, msgId: msg.id }); } });
      msg.text = r.text;
      msg.partial = !!r.partial;
      msg.usd = r.usd;
      thread.status = 'done';
    } catch (e) {
      msg.error = errInfo(e);
      if (e && e.text) msg.text = e.text;
      thread.status = msg.text ? 'done' : 'error';
    }
    thread.updatedAt = Date.now();
    await ctx.store.put('threads', thread);
    return thread;
  }, { kind: 'ask', phase: 'answering', text: '', msgId: '' });
}

// ---------------------------------------------------------------- 试卷

export function dataURLToBlob(url) {
  const i = String(url).indexOf(',');
  const mime = (/^data:([^;,]+)/.exec(url) || [])[1] || 'image/jpeg';
  const bin = atob(String(url).slice(i + 1));
  const arr = new Uint8Array(bin.length);
  for (let k = 0; k < bin.length; k++) arr[k] = bin.charCodeAt(k);
  return new Blob([arr], { type: mime });
}

export async function cropDataURL(dataURL, rect) {
  const shot = await crop(dataURLToBlob(dataURL), rect, { maxSide: 1400, quality: 0.85 });
  return shot.dataURL;
}

const stepState = () => ({ read: { done: 0, total: 0 }, diagnose: { done: 0, total: 0 }, report: { done: 0, total: 0 }, write: { count: 0 }, verify: { done: 0, total: 0 }, grade: { done: 0, total: 0 } });

export async function newPaper(ctx, { shots = [], note = '' } = {}) {
  const now = Date.now();
  const pages = await saveShots(ctx, shots);
  const paper = { id: newId('p'), createdAt: now, updatedAt: now, title: String(note || '').trim(), note: String(note || '').trim(), pages, status: 'working', error: null, state: {} };
  await ctx.store.put('papers', paper);
  startPaper(ctx, paper.id);
  return paper;
}

export function startPaper(ctx, paperId) {
  return ctx.jobs.start(paperId, async ({ signal, update }) => {
    const paper = await ctx.store.get('papers', paperId);
    if (!paper) throw new Error('这份试卷的记录不见了');
    const pages = await Promise.all(paper.pages.map(id => ctx.images.get(id)));
    paper.status = 'working';
    paper.error = null;
    paper.state = paper.state || {};
    await ctx.store.put('papers', paper);
    const steps = stepState();
    try {
      const profile = await loadProfile(ctx);
      await analyzePaper({
        ai: ctx.ai, settings: ctx.settings(), pages, state: paper.state, known: knownList(profile), crop: cropDataURL, signal,
        onProgress: p => { steps[p.step] = { done: p.done, total: p.total }; update({ step: p.step, steps: { ...steps } }); },
        onSave: async () => { paper.updatedAt = Date.now(); await ctx.store.put('papers', paper); },
      });
      paper.status = 'done';
      paper.title = paper.note || paper.state.title || '数学卷';
      const fresh = await loadProfile(ctx);
      await saveProfile(ctx, mergeWeak(fresh, { at: paper.createdAt, source: 'paper', refId: paper.id, refTitle: paper.title, weak_points: paper.state.report.weak_points }));
    } catch (e) {
      paper.status = e && e.code === 'abort' ? 'stopped' : 'error';
      paper.error = errInfo(e);
    }
    paper.updatedAt = Date.now();
    await ctx.store.put('papers', paper);
    return paper;
  }, { kind: 'paper', step: 'read', steps: stepState() });
}

// ---------------------------------------------------------------- 练习卷

export async function newQuiz(ctx, { paperId = '', weak = [], count = 10, minutes = 40, title = '', scope = '' } = {}) {
  const now = Date.now();
  const quiz = { id: newId('q'), createdAt: now, updatedAt: now, paperId, title: title || '针对性练习', weak, count, minutes, scope, status: 'working', error: null, state: {}, questions: [] };
  await ctx.store.put('quizzes', quiz);
  startQuiz(ctx, quiz.id);
  return quiz;
}

export function startQuiz(ctx, quizId) {
  return ctx.jobs.start(quizId, async ({ signal, update }) => {
    const quiz = await ctx.store.get('quizzes', quizId);
    if (!quiz) throw new Error('这份练习卷的记录不见了');
    quiz.status = 'working';
    quiz.error = null;
    quiz.state = quiz.state || {};
    await ctx.store.put('quizzes', quiz);
    const steps = stepState();
    try {
      // questions she already did in earlier papers on the same weak points: do not repeat them
      const others = (await ctx.store.all('quizzes').catch(() => [])).filter(q => q.id !== quiz.id && q.status === 'ready');
      const avoid = others.flatMap(q => (q.questions || []).map(x => plainText(x.text, 70))).slice(-40);
      await makeQuiz({
        ai: ctx.ai, settings: ctx.settings(), weak: quiz.weak, count: quiz.count, minutes: quiz.minutes, scope: quiz.scope, avoid, state: quiz.state, signal,
        onProgress: p => { steps[p.step] = p.step === 'write' ? { count: p.count } : { done: p.done, total: p.total }; update({ step: p.step, steps: { ...steps } }); },
        onSave: async () => { quiz.updatedAt = Date.now(); await ctx.store.put('quizzes', quiz); },
      });
      quiz.status = 'ready';
      quiz.title = quiz.state.title || quiz.title;
      quiz.minutes = quiz.state.minutes || quiz.minutes;
      quiz.questions = quiz.state.questions;
    } catch (e) {
      quiz.status = e && e.code === 'abort' ? 'stopped' : 'error';
      quiz.error = errInfo(e);
    }
    quiz.updatedAt = Date.now();
    await ctx.store.put('quizzes', quiz);
    return quiz;
  }, { kind: 'quiz', step: 'write', steps: stepState() });
}

export async function submitGrade(ctx, quizId, shots) {
  const quiz = await ctx.store.get('quizzes', quizId);
  if (!quiz) throw new Error('这份练习卷的记录不见了');
  for (const id of quiz.gradePages || []) await ctx.images.del(id);
  quiz.gradePages = await saveShots(ctx, shots);
  quiz.gradeState = {};
  quiz.grade = null;
  quiz.gradeStatus = 'working';
  quiz.updatedAt = Date.now();
  await ctx.store.put('quizzes', quiz);
  startGrade(ctx, quizId);
  return quiz;
}

export function startGrade(ctx, quizId) {
  return ctx.jobs.start(quizId, async ({ signal, update }) => {
    const quiz = await ctx.store.get('quizzes', quizId);
    if (!quiz) throw new Error('这份练习卷的记录不见了');
    const pages = await Promise.all((quiz.gradePages || []).map(id => ctx.images.get(id)));
    quiz.gradeStatus = 'working';
    quiz.gradeError = null;
    quiz.gradeState = quiz.gradeState || {};
    await ctx.store.put('quizzes', quiz);
    const steps = stepState();
    try {
      await gradeQuiz({
        ai: ctx.ai, settings: ctx.settings(), quiz, pages, known: quiz.weak || [], state: quiz.gradeState, signal,
        onProgress: p => { steps[p.step] = { done: p.done, total: p.total }; update({ step: p.step, steps: { ...steps } }); },
        onSave: async () => { quiz.updatedAt = Date.now(); await ctx.store.put('quizzes', quiz); },
      });
      quiz.grade = quiz.gradeState.result;
      quiz.gradeStatus = 'done';
      quiz.gradedAt = Date.now();
      const fresh = await loadProfile(ctx);
      await saveProfile(ctx, mergeWeak(fresh, { at: quiz.gradedAt, source: 'quiz', refId: quiz.id, refTitle: quiz.title, weak_points: quiz.grade.weak_points }));
    } catch (e) {
      quiz.gradeStatus = e && e.code === 'abort' ? 'stopped' : 'error';
      quiz.gradeError = errInfo(e);
    }
    quiz.updatedAt = Date.now();
    await ctx.store.put('quizzes', quiz);
    return quiz;
  }, { kind: 'grade', step: 'read', steps: stepState() });
}
