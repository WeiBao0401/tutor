// 模拟模式（设置里打开，或网址带 ?mock=1）：不发请求，不花积分，用录好的回答走一遍界面。
// 回答存在 mock-data.js（真实接口跑出来的结果，tools/real-*.mjs 录的）。
//   mockAnswer(task, { system, text, images }) -> object     ai.ask 的 JSON 任务
//   mockText(task, …) -> string                              ai.ask raw
//   mockChat({ task, system, messages }) -> string           ai.chat 的流式任务
import { MOCK } from './mock-data.js';

const pick = (v, i = 0) => (Array.isArray(v) ? v[Math.min(i, v.length - 1)] : v);
let quizSeq = 0;

export function mockAnswer(task, { text = '', system = '' } = {}) {
  if (task === 'check') return MOCK.check;
  if (task === 'judge') return { same: true, why: '模拟模式：两个答案一致' };
  if (task === 'arbiter') return MOCK.arbiter || { correct: 'A', answer: '', solution: '', reason: '模拟模式', ambiguous: '' };
  if (task === 'read') return MOCK.read;
  if (task === 'diagnose') {
    const m = /题号：\s*([^\n]+)/.exec(String(text));
    const no = m ? m[1].trim() : '';
    return (MOCK.diagnose && (MOCK.diagnose[no] || Object.values(MOCK.diagnose)[0])) || {};
  }
  if (task === 'report') return MOCK.report;
  if (task === 'verify') {
    const list = MOCK.verify || [];
    return pick(list, quizSeq++ % Math.max(1, list.length)) || { answer: '', steps: '', problem_ok: true, issue: '' };
  }
  if (task === 'gradeRead') {
    // one recorded page per photo; photos beyond what was recorded read as empty pages
    const m = /第\s*(\d+)\s*页/.exec(String(system));
    const list = Array.isArray(MOCK.gradeRead) ? MOCK.gradeRead : [MOCK.gradeRead];
    return list[(m ? Number(m[1]) : 1) - 1] || { answers: [] };
  }
  if (task === 'grade') return MOCK.grade;
  return {};
}

export function mockText(task) { return task === 'quiz' ? MOCK.quiz : ''; }

export function mockChat({ task = 'ask', messages = [] } = {}) {
  if (task === 'teach') return MOCK.teach;
  if (task === 'quiz') return MOCK.quiz;
  const turns = (messages || []).filter(m => m && m.role === 'user').length;
  return turns > 1 && MOCK.followUp ? MOCK.followUp : MOCK.ask;
}
