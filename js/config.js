// Constants every module reads: version, names, which model does which AI task, Poe parameters and prices.
// 只放常量。不放 Key、中转站地址、本机路径、孩子的资料（web/ 是公开仓库）。
// VERSION 和 sw.js 的 VERSION 必须一样（tests 检查），每次发版两处一起改，不然手机一直用旧文件。

export const VERSION = '0.1.1';
export const APP_NAME = '桃桃学习助手';
export const DB_NAME = 'tutor', DB_VERSION = 1;

// Poe's OpenAI-compatible API. In China it needs a VPN, so the app normally talks to the relay
// (https://<domain>/<secret>/v1, pasted in 设置); the direct address works wherever Poe is reachable.
export const POE_DIRECT_URL = 'https://api.poe.com/v1';

// Which model does which task (Poe /v1/models, 2026-12-22: claude-opus-5.6 and gemini-4-hydrogen are the newest of
// their families, gpt-5.4 is the newest GPT the API has). Quality first: the teacher is the strongest model, the
// independent check is another vendor, the arbiter a third.
//   think: how hard the model reasons before it answers (paramsFor maps it to each vendor's parameter)
//   maxTokens: includes hidden reasoning on Claude / Gemini / GPT, so it is generous; a cut-off reply is asked again
//   timeoutMs: for streaming tasks it is "how long without new data", for the others the whole request
export const TASKS = {
  // 讲题：看照片，直接讲（流式，带图）
  teach:    { model: 'claude-opus-5.6',   think: 'high',   maxTokens: 24000, timeoutMs: 120000, fallback: 'gemini-4-hydrogen' },
  // 问一问、讲完以后接着问（流式）
  ask:      { model: 'claude-opus-5.6',   think: 'medium', maxTokens: 20000, timeoutMs: 120000, fallback: 'gemini-4-hydrogen' },
  // 另一家模型独立做一遍，核对老师的答案
  check:    { model: 'gemini-4-hydrogen', think: 'high',   maxTokens: 12000, timeoutMs: 150000, fallback: 'gpt-5.4' },
  // 两个答案是不是一回事（快）
  judge:    { model: 'claude-sonnet-5.6', think: 'low',    maxTokens: 3000,  timeoutMs: 60000,  fallback: 'gemini-4-hydrogen' },
  // 两家答案不一样时，第三家认真重做、裁定
  // (think 'max' was tried on 2026-12-22: right, but 2 to 8 minutes per call; 'high' answers in about half a minute)
  arbiter:  { model: 'gpt-5.4',           think: 'high',   maxTokens: 30000, timeoutMs: 150000, fallback: 'claude-opus-5.6' },
  // 读卷：一页卷子逐题读出来（题目、她的作答、老师的批改、位置框）
  read:     { model: 'gemini-4-hydrogen', think: 'medium', maxTokens: 30000, timeoutMs: 180000, fallback: 'claude-opus-5.6' },
  // 一道错题错在哪、为什么
  diagnose: { model: 'claude-opus-5.6',   think: 'high',   maxTokens: 10000, timeoutMs: 150000, fallback: 'gemini-4-hydrogen' },
  // 整张卷子的薄弱点报告
  report:   { model: 'claude-opus-5.6',   think: 'high',   maxTokens: 16000, timeoutMs: 180000, fallback: 'gemini-4-hydrogen' },
  // 出练习卷（流式，带图）
  quiz:     { model: 'claude-opus-5.6',   think: 'high',   maxTokens: 32000, timeoutMs: 150000, fallback: 'gemini-4-hydrogen' },
  // 练习卷每道题另一家独立做一遍
  verify:   { model: 'gemini-4-hydrogen', think: 'high',   maxTokens: 10000, timeoutMs: 150000, fallback: 'gpt-5.4' },
  // 批改做完的练习卷：先读她写的，再判
  gradeRead: { model: 'gemini-4-hydrogen', think: 'medium', maxTokens: 20000, timeoutMs: 180000, fallback: 'claude-opus-5.6' },
  grade:    { model: 'claude-opus-5.6',   think: 'high',   maxTokens: 16000, timeoutMs: 180000, fallback: 'gemini-4-hydrogen' },
};
export const TASK_LABELS = {
  teach: '讲题', ask: '问一问', check: '独立核对', judge: '对答案', arbiter: '裁定', read: '读卷', diagnose: '诊断错题',
  report: '薄弱点报告', quiz: '出练习卷', verify: '核对练习卷', gradeRead: '读作答', grade: '批改练习卷',
};

// Poe takes each vendor's own parameter names at the top level of the request body. Web search is always off:
// Claude and Gemini have it on by default, it costs points and time, and textbook questions do not need it.
// thinking_display false keeps Claude's thinking text out of the reply.
const LEVELS = ['low', 'medium', 'high', 'max'];
export function paramsFor(model, think = 'medium') {
  const m = String(model || '');
  const t = LEVELS.includes(think) ? think : 'medium';
  if (/^claude-(opus|sonnet)-5/.test(m)) return { web_search: false, thinking_display: false, effort: t };
  if (/^claude-opus-4\.8/.test(m)) return { web_search: false, output_effort: t === 'max' ? 'high' : t };
  if (/^claude-/.test(m)) return { web_search: false };
  if (/^gemini-4/.test(m)) return { web_search: false, thinking_level: t === 'max' ? 'xhigh' : t };
  if (/^gemini-3\.1-pro/.test(m)) return { web_search: false, thinking_level: t === 'low' || t === 'medium' ? 'low' : 'high' };
  if (/^gemini-/.test(m)) return { web_search: false };
  if (/^gpt-5\.4-pro/.test(m)) return { web_search: false, reasoning_effort: t === 'max' ? 'xhigh' : t === 'high' ? 'high' : 'medium' };
  if (/^gpt-5/.test(m)) return { web_search: false, reasoning_effort: t === 'max' ? 'xhigh' : t, verbosity: 'medium' };
  return { web_search: false };
}

// USD per million tokens [input, output], Poe /v1/models prices of 2026-12-22. Only for the estimate in 设置.
export const PRICES_USD = {
  'claude-opus-5.6': [4.04, 20.20], 'claude-sonnet-5.6': [2.02, 10.10], 'claude-sonnet-5.5': [2.02, 10.10],
  'claude-haiku-5.5': [0.10, 0.51], 'gemini-4-hydrogen': [1.52, 7.58], 'gemini-3.1-pro': [2.02, 12.12],
  'gemini-3.8-flash': [0.76, 3.79], 'gpt-5.4': [2.27, 13.64], 'gpt-5.4-pro': [27.27, 163.64],
};
export const FALLBACK_PRICE_USD = [5, 25];

export const RETRY_DELAYS = [1500, 3000];
export const MAX_TOKENS_CAP = 48000;
export const MOCK_DELAY_MS = [300, 700];
export const RECENT_CAP = 80;
export const MOCK_STREAM_MS = 25;

// What 设置 holds. poeUrl / poeKey are pasted on the phone and never leave it except in requests to the relay.
// child / grade / mathProgress / otherBooks go into every prompt so the answers fit her books and level.
export const DEFAULT_SETTINGS = {
  poeUrl: '', poeKey: '', taskModels: {}, mock: false,
  child: '桃桃', grade: '七年级上学期', mathProgress: '七上第六章“几何图形初步”，正在期末复习', otherBooks: '',
};

export const SUBJECTS = ['数学', '语文', '英语', '历史', '地理', '生物', '道德与法治', '物理', '其他'];
