// 设置：连接 AI（中转站地址 + Poe Key）、语音输入（豆包语音的 APP ID + Access Token）、孩子的情况、本月用量、模拟模式、备份。
import { TASK_LABELS, CHECK } from './config.js';
import { h, icon, toast, confirmBox } from './dom.js';
import { topbar, notice, errText } from './ui-common.js';
import { exportAll, importAll, shareFile } from './backup.js';
import { createMic } from './ui-voice.js';

export function createSettings(ctx) {
  const el = h('div', { className: 'screen settings' });
  let tryMic = null;   // the microphone of “试说一句”

  function hide() {
    if (tryMic) { tryMic.dispose(); tryMic = null; }
  }

  function show() {
    hide();
    const s = ctx.settings();
    const field = (label, input, hint) => h('div', { className: 'field' }, h('label', { className: 'field-label', text: label }), input, hint ? h('div', { className: 'field-hint', text: hint }) : null);

    // ---- 连接
    const url = h('input', { className: 'input', type: 'url', value: s.poeUrl || '', placeholder: 'https://…', attrs: { autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', inputmode: 'url', 'aria-label': '中转站地址' } });
    const key = h('input', { className: 'input', type: 'password', value: s.poeKey || '', placeholder: 'Poe 的 API Key', attrs: { autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Poe Key' } });
    const result = h('div', { style: { marginTop: '12px' }, hidden: true });
    const testBtn = h('button', { type: 'button', className: 'btn block', text: '保存并测试连接' });
    const sec = ms => (ms / 1000).toFixed(1) + ' 秒';
    // One line per step of the test: waiting, running (seconds count up, so a slow network still looks alive),
    // passed or failed, with how long it took.
    const stepRow = name => {
      const mark = h('span', { className: 'step-mark' });
      const label = h('span', { className: 'step-name', text: name });
      const time = h('span', { className: 'step-time' });
      const row = h('div', { className: 'step' }, mark, label, time);
      let timer = null;
      const stop = () => { if (timer) { clearInterval(timer); timer = null; } };
      const set = (state, ms) => {
        stop();
        row.className = 'step ' + state;
        mark.replaceChildren(...(state === 'run' ? [h('span', { className: 'spin' })] : state === 'ok' ? [icon('check', 16)] : state === 'fail' ? [icon('alert', 16)] : []));
        if (state === 'run') {
          const t0 = Date.now();
          time.textContent = '';
          timer = setInterval(() => { time.textContent = Math.round((Date.now() - t0) / 1000) + ' 秒…'; }, 1000);
        } else time.textContent = ms != null ? sec(ms) : '';
      };
      return { row, label, set, stop };
    };
    testBtn.addEventListener('click', async () => {
      await ctx.saveSettings({ poeUrl: url.value.trim(), poeKey: key.value.trim() });
      testBtn.disabled = true;
      testBtn.textContent = '正在测试…';
      const rows = { host: stepRow('连中转站'), reply: stepRow('让 Poe 回一个字（验地址和 Key）') };
      const steps = h('div', { className: 'steps' }, rows.host.row, rows.reply.row);
      result.replaceChildren(steps);
      result.hidden = false;
      let node;
      try {
        const p = await ctx.ai.check({
          onStep({ step, state, ms, host }) {
            const r = rows[step];
            if (!r) return;
            if (step === 'host' && host) r.label.textContent = '连中转站 ' + host;
            r.set(state === 'start' ? 'run' : state, ms);
          },
        });
        if (p.mock) { steps.hidden = true; node = notice('ok', '模拟模式下不联网。关掉模拟模式再测。'); }
        else if (p.ok) node = notice('ok', '连接正常，可以用了。');   // how fast the line is comes right after, from the model list
        else {
          if (!p.host) steps.hidden = true;   // nothing was sent: the address or the key is missing or malformed
          node = notice('err', p.message || p.code || '没连上。');
        }
        // The model list (about 100 KB on the wire) is asked for after the test: it warns when a model has gone
        // from Poe, and how long it takes to arrive is a rough measure of this network's speed to the relay.
        if (p.ok && !p.mock) {
          const speed = h('div', { className: 'field-hint dots', text: '正在测网速' });
          const after = () => (result.contains(speed) ? speed : null);
          ctx.ai.models().then(m => {
            const at = after();
            if (!at) return;   // the screen was redrawn or the test was run again
            const extra = [];
            if (m.ok && m.missing.length) extra.push(notice('warn', `Poe 上找不到这些模型：${m.missing.join('、')}。用到它们的功能会自动换备用模型。`));
            if (m.ok && m.ms > CHECK.speedSlowMs) {
              extra.push(notice('warn', `这个网络到中转站比较慢：下载 100 KB 用了 ${sec(m.ms)}。拍照上传要多等一会儿，换成 Wi-Fi 或信号好的地方会快很多。`));
            } else if (m.ok) {
              extra.push(h('div', { className: 'field-hint', text: `网速参考：下载 100 KB 用了 ${sec(m.ms)}。` }));
            } else if (m.code === 'timeout') {
              extra.push(notice('warn', `这个网络到中转站很慢：100 KB 下载了 ${Math.round(CHECK.modelsMs / 1000)} 秒还没完。问问题能用，拍照上传会很久，建议换个网络。`));
            }
            at.replaceWith(...extra);
          }).catch(() => { const at = after(); if (at) at.remove(); });
          queueMicrotask(() => { if (result.contains(node)) result.append(speed); });
        }
      } catch (e) { node = notice('err', '测试没跑完：' + errText(e)); }
      rows.host.stop(); rows.reply.stop();
      result.append(node);
      testBtn.disabled = false;
      testBtn.textContent = '保存并测试连接';
    });

    // ---- 语音输入：豆包流式语音识别 2.0。凭据改了就存；测试只连一次，不录音；下面可以直接说一句试试
    const plain = { autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', autocomplete: 'off' };
    const squeeze = v => String(v || '').replace(/\s+/g, '');
    const appId = h('input', { className: 'input', value: s.doubaoAppId || '', placeholder: '一串数字', attrs: { ...plain, inputmode: 'numeric', 'aria-label': '豆包 APP ID' } });
    const token = h('input', { className: 'input', type: 'password', value: s.doubaoToken || '', placeholder: 'Access Token', attrs: { ...plain, 'aria-label': '豆包 Access Token' } });
    const saveVoice = () => ctx.saveSettings({ doubaoAppId: squeeze(appId.value), doubaoToken: squeeze(token.value) });
    appId.addEventListener('change', saveVoice);
    token.addEventListener('change', saveVoice);
    const voiceResult = h('div', { style: { marginTop: '12px' }, hidden: true });
    const voiceBtn = h('button', { type: 'button', className: 'btn block', text: '保存并测试语音' });
    voiceBtn.addEventListener('click', async () => {
      await saveVoice();
      voiceBtn.disabled = true;
      voiceBtn.textContent = '正在测试…';
      let r;
      try { r = await ctx.voice.test(); } catch (e) { r = { ok: false, message: '测试没跑完：' + errText(e) }; }
      voiceResult.replaceChildren(r.mock ? notice('ok', '模拟模式下不联网。关掉模拟模式再测。')
        : r.ok ? notice('ok', `豆包语音连上了（${sec(r.ms)}）。在下面按住话筒说一句试试。`) : notice('err', r.message || '没连上。'));
      voiceResult.hidden = false;
      voiceBtn.disabled = false;
      voiceBtn.textContent = '保存并测试语音';
    });
    const tryBox = h('textarea', { className: 'textarea', rows: 2, placeholder: '按住右边的话筒说一句，字会边说边出来', attrs: { 'aria-label': '试说一句' } });
    tryMic = createMic(ctx, { target: tryBox });
    const vi = ctx.voice.info();
    const lastVoice = vi && !vi.mock && vi.openMs != null
      ? `上一次：连上豆包 ${sec(vi.openMs)}` + (vi.firstMs != null ? `，第一个字 ${sec(vi.firstMs)}` : '') + (vi.finalMs != null ? `，说完到定稿 ${sec(vi.finalMs)}` : '') + (vi.backup ? '（走了备用听写）' : '') + '。'
      : '';
    const voiceGroup = h('div', { className: 'set-group' }, h('div', { className: 'set-title', text: '语音输入（豆包语音识别）' }),
      h('div', { className: 'card' },
        field('APP ID', appId, '火山引擎控制台“豆包流式语音识别模型 2.0”的 APP ID 和 Access Token，和另外两个学习 App 里填的是同一套。新版控制台只有 API Key 的，填在 Access Token 里，APP ID 空着。'),
        field('Access Token', token, '只存在这台手机上，不进备份文件。费用在火山引擎那边按说话时长算，1 小时约 1 元。'),
        h('div', { className: 'field' }, voiceBtn), voiceResult,
        field('试说一句', h('div', { className: 'voice-field' }, tryBox, tryMic.el), '按住话筒说，松开结束，往上滑是取消；也可以点一下开始，说完再点一下。话筒在首页的“问一问”、讲解下面的“接着问”和拍题的补充说明里都有。' + (lastVoice ? ' ' + lastVoice : ''))));

    // ---- 孩子的情况（改了就存）
    const bind = (name, node) => { node.addEventListener('change', async () => { await ctx.saveSettings({ [name]: node.value.trim() }); toast('已保存'); }); return node; };
    const child = bind('child', h('input', { className: 'input', value: s.child || '', attrs: { 'aria-label': '称呼' } }));
    const grade = bind('grade', h('input', { className: 'input', value: s.grade || '', placeholder: '七年级上学期', attrs: { 'aria-label': '年级学期' } }));
    const progress = bind('mathProgress', h('textarea', { className: 'textarea', rows: 2, value: s.mathProgress || '', placeholder: '比如：七下第七章“相交线与平行线”刚开始学', attrs: { 'aria-label': '数学进度' } }));
    const books = bind('otherBooks', h('textarea', { className: 'textarea', rows: 2, value: s.otherBooks || '', placeholder: '比如：地理 人教版；生物 北京版', attrs: { 'aria-label': '其他课本' } }));

    // ---- 用量
    const m = ctx.spend.month();
    const rows = Object.entries(m.byTask).sort((a, b) => b[1] - a[1]).slice(0, 6)
      .map(([task, usd]) => h('div', { className: 'usage' }, h('span', { className: 'muted', text: TASK_LABELS[task] || task }), h('span', { text: '$' + usd.toFixed(2) })));

    // ---- 模拟模式
    const sw = h('button', { type: 'button', className: 'switch' + (s.mock ? ' on' : ''), attrs: { role: 'switch', 'aria-checked': String(!!s.mock), 'aria-label': '模拟模式' } });
    sw.addEventListener('click', async () => {
      const on = !ctx.settings().mock;
      await ctx.saveSettings({ mock: on });
      sw.classList.toggle('on', on);
      sw.setAttribute('aria-checked', String(on));
    });

    // ---- 备份
    const fileInput = h('input', { type: 'file', accept: 'application/json,.json', hidden: true });
    fileInput.addEventListener('change', async () => {
      const f = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      if (!f) return;
      if (!(await confirmBox('导入会把备份里的记录合并进来，同一条记录以备份里的为准。', '导入'))) return;
      try {
        const c = await importAll(ctx, f);
        toast(`导入完成：${c.threads || 0} 条讲题和问答，${c.papers || 0} 份试卷，${c.quizzes || 0} 份练习卷`, 4000);
        show();
      } catch (e) { toast(errText(e), 4000); }
    });
    // The first tap packs the file and tries to open the share sheet. If the iPhone refuses because packing took
    // too long, the packed file is kept and the next tap goes straight to the share sheet.
    let packed = null;
    const exportText = h('span', { text: '导出备份' });
    const exportBtn = h('button', { type: 'button', className: 'btn quiet', on: { click: async () => {
      exportBtn.disabled = true;
      try {
        if (!packed) { exportText.textContent = '正在打包…'; packed = await exportAll(ctx); }
        const mb = (packed.blob.size / 1048576).toFixed(1);
        const how = await shareFile(packed.blob, packed.name);
        if (how === 'blocked') { exportText.textContent = '再点一下保存'; toast(`备份打包好了（${mb} MB），再点一下按钮保存`, 3500); }
        else if (how === 'cancelled') exportText.textContent = '保存备份文件';
        else { toast(`备份文件 ${mb} MB` + (how === 'downloaded' ? '，已下载' : '，已交给系统保存'), 3000); packed = null; exportText.textContent = '导出备份'; }
      } catch (e) { toast(errText(e)); exportText.textContent = '导出备份'; packed = null; }
      exportBtn.disabled = false;
    } } }, icon('up', 18), exportText);

    el.replaceChildren(
      topbar({ title: '设置', onBack: () => ctx.back() }),
      h('div', { className: 'set-group' }, h('div', { className: 'set-title', text: '连接 AI' }),
        h('div', { className: 'card' },
          field('中转站地址', url, '和“Wei 的词典”用的是同一个地址。直连填 https://api.poe.com/v1（国内要开 VPN）。'),
          field('Poe Key', key, '只存在这台手机上，不会上传到别处。'),
          h('div', { className: 'field' }, testBtn), result)),
      voiceGroup,
      h('div', { className: 'set-group' }, h('div', { className: 'set-title', text: '孩子的情况（讲解会按这里的进度来）' }),
        h('div', { className: 'card' },
          field('称呼', child), field('年级和学期', grade),
          field('数学学到哪了', progress, '换了章节、开了新学期，来这里改一下。'),
          field('其他科目的课本版本（可不填）', books, '数学按人教版、英语按外研版；地理、生物知道版本后填在这里。'))),
      h('div', { className: 'set-group' }, h('div', { className: 'set-title', text: `本月用量（${m.month}，按 Poe 价格估算）` }),
        h('div', { className: 'card' },
          h('div', { className: 'usage' }, h('b', { text: '合计' }), h('b', { text: '$' + m.usd.toFixed(2) })),
          ...rows, rows.length ? null : h('div', { className: 'muted small', text: '这个月还没有用过。' }))),
      h('div', { className: 'set-group' }, h('div', { className: 'set-title', text: '其他' }),
        h('div', { className: 'card' },
          h('div', { className: 'switch-row' }, h('div', { className: 'switch-main' }, h('div', { text: '模拟模式' }), h('div', { className: 'muted small', text: '不联网、不花钱，用录好的样例看看界面。' })), sw)),
        h('div', { className: 'card' },
          h('div', { text: '备份' }),
          h('div', { className: 'muted small', style: { margin: '2px 0 10px' }, text: '所有记录只存在这台手机上，删掉主屏幕图标就没了。隔一段时间导出一份，存到“文件”里。' }),
          h('div', { className: 'btn-row' }, exportBtn,
            h('button', { type: 'button', className: 'btn quiet', on: { click: () => fileInput.click() } }, icon('down', 18), '从备份导入')),
          fileInput)),
      h('div', { className: 'version', text: `桃桃学习助手 ${ctx.version}` }));
    // sent here by a microphone button that is not set up yet: open at the 语音输入 card
    if (ctx.focus === 'voice') {
      ctx.focus = null;
      setTimeout(() => { try { voiceGroup.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) { /* stays at the top */ } }, 80);
    }
  }

  return { el, show, hide };
}
