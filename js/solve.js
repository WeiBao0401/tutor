// 拍一道题：讲 + 核对。No DOM here; ui-thread.js draws what onUpdate reports, tools/real-teach.mjs runs it in node.
//
//   parseTeach(text) -> { sections: [{ tag, head, body }], get(tag) -> string, question, subject, points, answer, title }
//   solveProblem({ ai, settings, images, note, onUpdate, signal }) -> Promise<Result>
//       onUpdate({ text, phase, verify })   phase: teaching | checking | arbitrating | reteaching | done
//       Result = { text, verify: { status, note, checkAnswer }, usd, models }
//       verify.status: same（另一家模型独立做出同样的答案）| kept（两家不一样，第三家裁定老师对）| fixed（裁定老师错，已按正确解法重讲）
//                      | none（这不是一道有答案的题）| unverified（核对没跑成，讲解照常给）
//   followUp({ ai, settings, thread, onDelta, signal }) -> Promise<{ text, usd }>   讲完接着问、问一问都走这里
//   threadMessages(thread, images) -> messages for the API
//
// 顺序：老师（最强的模型）看照片直接开讲，流式出字；【题目】一写完，另一家模型拿着同一张照片独立解题。
// 讲完以后对答案：一样就标“已核对”；不一样请第三家认真重做裁定，老师错了就按对的重讲。
// 核对出任何问题都不拦讲解（Wei：永远给帮助，准确靠事后纠正）。
import { splitSections, plainText } from './rich.js';
import { TEACH_TAGS, teachPrompt, askSystem, checkPrompt, judgePrompt, arbiterPrompt } from './prompts.js';

export function parseTeach(text) {
  const sections = splitSections(text, TEACH_TAGS);
  const get = tag => { const s = sections.find(x => x.tag === tag); return s ? [s.head, s.body].filter(Boolean).join('\n').trim() : ''; };
  const has = tag => sections.some(x => x.tag === tag);
  const question = get('题目');
  const subject = (get('学科').split(/[\s，,。；;、]/).filter(Boolean)[0] || '').slice(0, 6);
  return { sections, get, has, question, subject, points: get('知识点'), answer: get('答案'), title: plainText(question, 40) };
}

const imageParts = images => (images || []).filter(Boolean).map(url => ({ type: 'image_url', image_url: { url } }));

export async function solveProblem({ ai, settings, images = [], note = '', onUpdate, signal } = {}) {
  const state = { text: '', phase: 'teaching', verify: { status: 'pending', note: '', checkAnswer: '' } };
  const acc = { usd: 0, models: {} };
  const emit = () => { if (onUpdate) { try { onUpdate({ text: state.text, phase: state.phase, verify: { ...state.verify } }); } catch (e) { console.warn('onUpdate', e); } } };
  const spent = r => { if (r) { acc.usd += Number(r.usd) || 0; if (r.model) acc.models[r.model] = true; } return r; };

  // the independent check starts as soon as the teacher has finished copying the question
  let checkP = null;
  const startCheck = question => {
    if (checkP) return;
    const p = checkPrompt(settings, { question, note });
    checkP = ai.ask('check', { system: p.system, text: p.text, images, signal }).then(spent, e => ({ error: e }));
  };

  const teachOnce = async known => {
    const p = teachPrompt(settings, { note, known });
    const r = spent(await ai.chat({
      task: 'teach', system: p.system, signal,
      messages: [{ role: 'user', content: [{ type: 'text', text: p.text }, ...imageParts(images)] }],
      onDelta: full => {
        state.text = full;
        if (!checkP && !known) { const t = parseTeach(full); if (t.question && t.has('学科')) startCheck(t.question); }
        emit();
      },
    }));
    state.text = r.text;
    return r;
  };

  const first = await teachOnce('');
  let teach = parseTeach(state.text);
  const finish = () => { state.phase = 'done'; emit(); return { text: state.text, verify: { ...state.verify }, usd: acc.usd, models: Object.keys(acc.models), partial: !!first.partial }; };

  if (!teach.answer) {   // a textbook page, notes, an open talk: nothing to compare
    state.verify = { status: 'none', note: '', checkAnswer: '' };
    return finish();
  }
  if (!checkP) startCheck(teach.question);
  state.phase = 'checking';
  emit();
  try {
    const check = await checkP;
    const cj = check && check.json;
    if (!cj || !String(cj.answer || '').trim()) {
      state.verify = { status: 'unverified', note: check && check.error ? String(check.error.message || check.error) : '核对的模型没有给出答案', checkAnswer: '' };
      return finish();
    }
    state.verify.checkAnswer = String(cj.answer);
    const jp = judgePrompt({ question: teach.question, a: teach.answer, b: cj.answer });
    const judge = spent(await ai.ask('judge', { system: jp.system, text: jp.text, signal }));
    if (judge.json && judge.json.same === true) {
      state.verify = { status: 'same', note: '', checkAnswer: String(cj.answer) };
      return finish();
    }
    // two different answers: a third model redoes the problem from the photo and decides
    state.phase = 'arbitrating';
    emit();
    const ap = arbiterPrompt(settings, {
      question: teach.question, note,
      a: `答案：${teach.answer}\n过程：\n${teach.get('讲解').replace(/```svg[\s\S]*?```/g, '').slice(0, 4000)}`,
      b: `答案：${cj.answer}\n过程：\n${cj.steps || ''}${cj.question_diff ? `\n（这位解题人认为题目转写有出入：${cj.question_diff}）` : ''}`,
    });
    const arb = spent(await ai.ask('arbiter', { system: ap.system, text: ap.text, images, signal }));
    const aj = arb.json || {};
    if (String(aj.correct || '').toUpperCase() === 'A') {
      state.verify = { status: 'kept', note: String(aj.reason || ''), checkAnswer: String(cj.answer) };
      return finish();
    }
    // the teacher was wrong (or both were): teach again from the arbiter's solution
    state.phase = 'reteaching';
    emit();
    const known = `答案：${aj.answer || cj.answer}\n解法：\n${aj.solution || cj.steps || ''}${aj.ambiguous ? `\n题目的歧义：${aj.ambiguous}` : ''}`;
    const before = state.text;
    try {
      await teachOnce(known);
      teach = parseTeach(state.text);
      state.verify = { status: 'fixed', note: String(aj.reason || '第一次讲解的答案有误，已按复核后的正确解法重讲。'), checkAnswer: String(aj.answer || cj.answer) };
    } catch (e) {
      if (e && e.code === 'abort') throw e;
      state.text = before;
      // the first explanation stays on the page, so the parent must be told plainly that it is not to be trusted
      state.verify = { status: 'disputed', note: `复核后的答案：${aj.answer || cj.answer}。${aj.reason || ''}`, checkAnswer: String(aj.answer || cj.answer) };
    }
    return finish();
  } catch (e) {
    if (e && e.code === 'abort') throw e;
    state.verify = { status: 'unverified', note: String((e && e.message) || e), checkAnswer: state.verify.checkAnswer };
    return finish();
  }
}

// A thread as API messages. The first user turn carries the photos; a 讲题 thread's first assistant turn is the
// whole explanation, so a follow-up question has the full context.
export function threadMessages(thread, imageOf = () => '') {
  const out = [];
  for (const m of thread.messages || []) {
    if (m.role === 'user') {
      const imgs = (m.images || []).map(imageOf).filter(Boolean);
      const text = String(m.text || '').trim() || (imgs.length ? '请看这张照片。' : '');
      out.push({ role: 'user', content: imgs.length ? [{ type: 'text', text }, ...imageParts(imgs)] : text });
    } else if (m.role === 'assistant' && String(m.text || '').trim()) {
      out.push({ role: 'assistant', content: String(m.text) });
    }
  }
  return out;
}

export async function followUp({ ai, settings, thread, imageOf, onDelta, signal } = {}) {
  const r = await ai.chat({ task: 'ask', system: askSystem(settings), messages: threadMessages(thread, imageOf), onDelta, signal });
  return { text: r.text, usd: r.usd, model: r.model, partial: !!r.partial };
}
