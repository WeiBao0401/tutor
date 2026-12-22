// 语音输入：说话变成输入框里的字，边说边出。用豆包流式语音识别 2.0（voice-stream.js，和家里另外两个学习 App 同一套接法）：
// 手机直接连 wss://openspeech.bytedance.com，凭据是设置里填的 doubaoAppId（APP ID）+ doubaoToken（Access Token）；
// 新版控制台只有 API Key 时放进 doubaoToken、APP ID 空着。凭据只存在这台手机上，不进备份文件。
// 豆包中途断了（鉴权、欠费、网络、超时）：已经录到的整段 16 kHz 录音交给 Poe 的 listen 任务听写，不用再说一遍。
// 模拟模式不录音、不联网：假装边说边出字。
//
// 导出
//   createVoice(ctx, deps?) -> {
//     ready()                 填了豆包凭据（或在模拟模式）
//     start({ onPartial, onLevel, onError, onFinal }) -> Promise   麦克风开始送声音时完成
//         要在点按（pointerdown / click）里直接调，前面不能有 await：AudioContext 要在点按里建。
//         onPartial(整句) 边说边给；onLevel(0～1) 音量；onError(话) 豆包中途断了（录音照常，结束时走备用听写）；
//         onFinal(整句) 识别自己结束了（说满 VOICE.maxMs），界面该收尾了
//     stop({ onBackup }) -> Promise<string>   最终整句，没听到是 ''。走备用听写前调 onBackup(原因)
//     cancel()
//     canBackup()             豆包断了以后有没有备用听写可用（连上了 Poe）
//     test() -> Promise<{ ok, code, message, ms, mock }>   “设置”里的“保存并测试语音”：用现在的凭据连一次，不录音
//     info()                  最近一次：{ openMs, firstMs, finalMs, backup, reason, mock }（不含凭据）
//   }
//   出错时 err.code 是英文键，err.message 是给家长看的一句（VOICE_COPY）；麦克风被拒是 code 'mic'
//   voiceRoute(settings)、hotwords(settings)、joinText(原有文字, 说的话)、cleanTranscript(text)、explain(err)
//   VOICE_COPY、TERMS、MOCK_LINES、LISTEN_SYSTEM、listenText(settings)
import { createDoubaoStream, pcmSource, STREAM_URL, STREAM_RESOURCE, RATE } from './voice-stream.js';
import { forIdle, micKept } from './audio-session.js';
import { VOICE } from './config.js';

const WORKLET_URL = (() => { try { return new URL('./pcm-tap-worklet.js', import.meta.url).href; } catch (e) { return ''; } })();

export const VOICE_COPY = {
  notready: '还没填豆包语音的 APP ID 和 Access Token。',
  nodevice: '这台手机现在录不了音，先打字吧。',
  mic: '要先允许用麦克风，再点一次话筒。',
  badkey: '豆包语音的 APP ID 或 Access Token 不对，到设置里核对一下。',
  forbidden: '豆包语音没开通“流式语音识别模型 2.0”，或者余额用完了，到火山引擎控制台看一下。',
  network: '语音这会儿连不上，再说一次，或者先打字。',
  offline: '现在没连网。',
  timeout: '网有点慢，没听完，再说一次。',
  ratelimit: '豆包语音说请求太多，过几秒再说。',
  server: '豆包语音那边暂时有问题，过一会儿再试。',
  format: '这段录音豆包没认出来，再说一次。',
  http: '没听清，再说一次。',
};

// 给豆包的热词：称呼最要紧（不给的话常写成同音的别的字），再加几个初一数学里容易听岔的说法。总量要小（约 100 tokens）
export const TERMS = ['移项', '去括号', '合并同类项', '有理数', '相反数', '绝对值', '数轴', '乘方', '科学记数法', '一元一次方程',
  '同类项', '单项式', '多项式', '线段', '射线', '余角', '补角', '对顶角', '同位角', '内错角', '同旁内角', '辅助线'];
export function hotwords(s = {}) {
  const out = [];
  const child = String((s && s.child) || '').trim();
  if (child) out.push(child);
  for (const w of TERMS) if (!out.includes(w)) out.push(w);
  return out;
}

export const MOCK_LINES = ['移项为什么要变号？用她能听懂的话讲一讲。', '这道题只讲第二问，她卡在辅助线怎么画。', '期末复习数学，每天该怎么安排？'];
export const LISTEN_SYSTEM = '把这段录音逐字转写成文字。说话的是一位家长，在问孩子（初中）学习上的问题，中文为主，可能夹英文单词。'
  + '只输出他说的原话，加上标点；不回答问题，不解释，不加引号。';

// What goes with the recording: the child's name, so that it is written the way the family writes it (the models
// write 陶陶 for 桃桃 on their own; with this line they got it right, 12-22).
export function listenText(s = {}) {
  const child = String((s && s.child) || '').trim();
  return '请转写。' + (child ? `孩子叫“${child}”，听到这个称呼就按这个写法写。` : '');
}

const clean = v => String(v == null ? '' : v).replace(/[\s\u200b-\u200d\u2060\ufeff]/g, '');
const isFileResource = r => /(^|\.)auc(\.|_|$)/i.test(r || '');
const call = (fn, ...a) => { try { if (typeof fn === 'function') fn(...a); } catch (e) { /* the page's callback never stops recognition */ } };

export function voiceRoute(s = {}) {
  s = s || {};
  const token = clean(s.doubaoToken);
  const appId = clean(s.doubaoAppId);
  const cluster = clean(s.doubaoCluster);
  return { ready: !!token, url: STREAM_URL, appId, token, mode: appId ? 'app' : 'apikey',
    resource: cluster && !isFileResource(cluster) ? cluster : STREAM_RESOURCE };
}

// 说的话接在输入框原有文字后面：中文之间不加空格，英文、数字和英文、数字之间加一个
export function joinText(base, add) {
  const a = String(base || ''), b = String(add || '');
  if (!a.trim()) return b;
  if (!b) return a;
  const left = a.replace(/[ \t\u00a0\u3000]+$/, '');
  return left + (/[A-Za-z0-9]$/.test(left) && /^[A-Za-z0-9]/.test(b) ? ' ' : '') + b;
}

// 备用听写的模型偶尔加“转写：”、引号、围栏
export function cleanTranscript(text) {
  let t = String(text ?? '').trim();
  t = t.replace(/^```\w*\s*|\s*```$/g, '').trim();
  t = t.replace(/^(?:转写|转录|文字|识别结果|录音内容)\s*[:：]\s*/, '');
  if (/^[“"].*[”"]$/s.test(t)) t = t.slice(1, -1).trim();
  return t.replace(/\s*\n\s*/g, ' ').trim();
}

const codeOf = e => (e && e.name === 'NotAllowedError' ? 'mic' : e && VOICE_COPY[e.code] ? e.code : 'http');
function voiceErr(code, cause = null) {
  const e = new Error(VOICE_COPY[code] || VOICE_COPY.http);
  e.code = VOICE_COPY[code] ? code : 'http';
  if (cause && cause.reason) e.reason = cause.reason;
  if (cause && cause.detail) e.detail = cause.detail;
  if (cause) e.cause = cause;
  return e;
}
// 一句给家长看的话；豆包的原话（“握手被拒 401 …”）跟在后面，方便对着控制台查
export function explain(e) {
  const code = codeOf(e);
  const detail = String((e && e.detail) || '').trim();
  return (VOICE_COPY[code] || VOICE_COPY.http) + (detail && ['badkey', 'forbidden', 'http', 'server', 'format'].includes(code) ? `（豆包回的是：${detail.slice(0, 120)}）` : '');
}

function toBase64(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}

export function createVoice(ctx = {}, deps = {}) {
  const nav = globalThis.navigator || {};
  const hasMic = () => !!(deps.streamMedia || (nav.mediaDevices && nav.mediaDevices.getUserMedia));
  const makeStream = deps.createStream || createDoubaoStream;
  const now = deps.now || (() => Date.now());
  const sleep = deps.sleep || (ms => new Promise(r => setTimeout(r, ms)));
  const every = deps.every || ((fn, ms) => { const id = setInterval(fn, ms); return () => clearInterval(id); });
  const settings = () => { try { return (ctx.settings && ctx.settings()) || {}; } catch (e) { return {}; } };
  const mock = () => !!settings().mock;
  let rec = null;
  let last = null;
  let mockN = 0;

  const ready = () => mock() || voiceRoute(settings()).ready;

  function streamOptions(route) {
    const o = { url: route.url, resourceId: route.resource, hotwords: hotwords(settings()), maxMs: VOICE.maxMs, tailMs: VOICE.tailMs,
      uid: 'tutor', workletUrl: WORKLET_URL };
    if (route.mode === 'app') { o.appId = route.appId; o.accessToken = route.token; } else o.apiKey = route.token;
    if (deps.streamMedia) o.getMedia = deps.streamMedia;
    if (deps.WebSocketImpl) o.WebSocketImpl = deps.WebSocketImpl;
    if (deps.AudioContextImpl) o.AudioContextImpl = deps.AudioContextImpl;
    if (deps.fetchImpl) o.fetchImpl = deps.fetchImpl;
    if (deps.streamOptions) Object.assign(o, deps.streamOptions);
    return o;
  }

  // Everything up to st.start() runs in the same task as the tap that called start().
  function start(opts = {}) {
    if (rec) cancel();
    const o = opts || {};
    if (mock()) return startMock(o);
    const route = voiceRoute(settings());
    if (!route.ready) return Promise.reject(voiceErr('notready'));
    if (!hasMic()) return Promise.reject(voiceErr('nodevice'));
    if (!deps.createStream && typeof (deps.WebSocketImpl || globalThis.WebSocket) !== 'function') return Promise.reject(voiceErr('nodevice'));
    const st = makeStream(streamOptions(route));
    const r = { kind: 'stream', t0: now(), st, closing: false };
    rec = r;
    // words and level keep coming while it is being finished (the last syllables, the words still on their way)
    const live = () => rec === r || r.closing;
    return Promise.resolve(st.start({
      onPartial: t => { if (live()) call(o.onPartial, String(t || '')); },
      onLevel: v => { if (live()) call(o.onLevel, v); },
      onError: e => { if (rec === r) call(o.onError, explain(e)); },
      onFinal: t => { if (rec === r) call(o.onFinal, String(t || '')); },
    })).catch(e => {
      if (rec === r) rec = null;
      throw voiceErr(codeOf(e), e);
    });
  }

  const canBackup = () => { try { return !mock() && !!(ctx.ai && ctx.ai.ask) && (!ctx.configured || ctx.configured()); } catch (e) { return false; } };
  async function backup(buf) {
    const r = await ctx.ai.ask('listen', { system: LISTEN_SYSTEM, text: listenText(settings()), raw: true,
      files: [{ dataURL: 'data:audio/wav;base64,' + toBase64(buf), filename: 'voice.wav' }] });
    return cleanTranscript(r && r.text);
  }

  async function stopStream(r, { onBackup } = {}) {
    const ms = now() - r.t0;
    try {
      const text = String((await r.st.stop()) || '').trim();
      remember(r, { ms });
      return text;
    } catch (e) {
      const code = codeOf(e);
      remember(r, { ms, reason: (e && e.reason) || code });
      if (code === 'mic') throw voiceErr('mic', e);
      // the stream failed: the same recording goes to Poe, so nothing has to be said twice
      let buf = null;
      try { buf = r.st.wav(); } catch (x) { buf = null; }
      const bytes = buf ? Math.max(0, buf.byteLength - 44) : 0;
      if (bytes / 32 < VOICE.minMs || !canBackup()) throw voiceErr(code, e);
      console.warn('voice: 豆包没成，改用备用听写', (e && (e.reason || e.message)) || e);
      call(onBackup, explain(e));
      let text = '';
      try { text = await backup(buf); } catch (x) { throw voiceErr(code, e); }
      if (last) last.backup = true;
      return text;
    }
  }
  function remember(r, extra) {
    let i = null;
    try { i = r.st.info(); } catch (e) { i = null; }
    last = { openMs: i ? i.openMs : null, firstMs: i ? i.firstPartialMs : null,
      finalMs: i && i.finalMs != null && i.stopMs != null ? Math.max(0, i.finalMs - i.stopMs) : null,
      backup: false, reason: '', mock: false, ...extra };
  }

  // ------------------------------------------------ 模拟：一个词一个词地出，音量跟着跳
  const mockPieces = line => String(line || '').match(/\s*[A-Za-z0-9']+|\s*[^\sA-Za-z0-9']/g) || [];
  function startMock(o) {
    const r = { kind: 'mock', t0: now(), line: MOCK_LINES[mockN % MOCK_LINES.length], ticks: [] };
    rec = r;
    const pieces = mockPieces(r.line);
    let n = 0, k = 0;
    r.ticks.push(every(() => {
      if (rec !== r || n >= pieces.length) return;
      n++;
      call(o.onPartial, pieces.slice(0, n).join(''));
    }, VOICE.mockStepMs));
    r.ticks.push(every(() => { if (rec === r) call(o.onLevel, 0.03 + 0.09 * Math.abs(Math.sin(++k * 0.9)) * (n < pieces.length ? 1 : 0.15)); }, 50));
    return sleep(60);
  }
  async function stopMock(r) {
    for (const t of r.ticks) t();
    await sleep(150);
    const ms = now() - r.t0;
    if (ms < VOICE.minMs) return '';
    mockN++;
    last = { openMs: 0, firstMs: VOICE.mockStepMs, finalMs: 150, backup: false, reason: '', mock: true, ms };
    return r.line;
  }

  async function stop(opts = {}) {
    const r = rec;
    rec = null;
    if (!r) return '';
    if (r.kind === 'mock') return stopMock(r);
    r.closing = true;
    try { return await stopStream(r, opts || {}); } finally { r.closing = false; }
  }
  function cancel() {
    const r = rec;
    rec = null;
    if (!r) return;
    if (r.kind === 'mock') { for (const t of r.ticks) t(); return; }
    try { r.st.cancel(); } catch (e) { /* gone */ }
  }

  // 用现在的凭据连一次，送半秒没有声音的音频：握手过了、豆包没报错就算通（不开麦克风）
  async function test() {
    if (mock()) return { ok: true, code: '', message: '', ms: 0, mock: true };
    const route = voiceRoute(settings());
    if (!route.ready) return { ok: false, code: 'notready', message: VOICE_COPY.notready, ms: 0 };
    const t0 = now();
    const quiet = new Float32Array(Math.round(RATE * 0.5));
    const st = makeStream({ ...streamOptions(route), hotwords: [], maxMs: 0, tailMs: 0, finalTimeoutMs: 4000,
      getMedia: async () => pcmSource(quiet, { sampleRate: RATE }) });
    const done = (ok, e) => {
      if (!micKept()) forIdle();
      const code = ok ? '' : codeOf(e);
      return { ok, code, message: ok ? '' : explain(e), ms: now() - t0 };
    };
    try {
      await st.start();
      await st.stop();
      return done(true);
    } catch (e) {
      // 只有静音时豆包可能不回最终结果：连上了、它没报错，就是通的
      let i = null;
      try { i = st.info(); } catch (x) { i = null; }
      if (e && e.code === 'timeout' && !e.serverCode && i && i.openMs != null) return done(true);
      return done(false, e);
    }
  }

  return { ready, start, stop, cancel, test, canBackup, info: () => (last ? { ...last } : null), busy: () => !!rec };
}
