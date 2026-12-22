// 设置：连接 AI（中转站地址 + Poe Key）、孩子的情况、本月用量、模拟模式、备份。
import { TASK_LABELS } from './config.js';
import { h, icon, toast, confirmBox } from './dom.js';
import { topbar, notice, errText } from './ui-common.js';
import { exportAll, importAll, shareFile } from './backup.js';

export function createSettings(ctx) {
  const el = h('div', { className: 'screen settings' });

  function show() {
    const s = ctx.settings();
    const field = (label, input, hint) => h('div', { className: 'field' }, h('label', { className: 'field-label', text: label }), input, hint ? h('div', { className: 'field-hint', text: hint }) : null);

    // ---- 连接
    const url = h('input', { className: 'input', type: 'url', value: s.poeUrl || '', placeholder: 'https://…', attrs: { autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', inputmode: 'url', 'aria-label': '中转站地址' } });
    const key = h('input', { className: 'input', type: 'password', value: s.poeKey || '', placeholder: 'Poe 的 API Key', attrs: { autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Poe Key' } });
    const result = h('div', { style: { marginTop: '12px' }, hidden: true });
    const testBtn = h('button', { type: 'button', className: 'btn block', text: '保存并测试连接' });
    testBtn.addEventListener('click', async () => {
      await ctx.saveSettings({ poeUrl: url.value.trim(), poeKey: key.value.trim() });
      testBtn.disabled = true;
      testBtn.textContent = '正在测试…';
      result.hidden = true;
      let node;
      try {
        const p = await ctx.ai.ping();
        if (!p.ok) node = notice('err', '没连上：' + (p.message || p.code));
        else if (p.mock) node = notice('ok', '模拟模式下不联网。关掉模拟模式再测。');
        else {
          // the address answers; one tiny real question shows whether the key works too
          const r = await ctx.ai.chat({ task: 'judge', model: 'claude-haiku-5.5', fallback: '', think: 'low', messages: [{ role: 'user', content: '只回复一个字：好' }] });
          node = notice('ok', `连接正常，可以用了（${((p.ms + r.ms) / 1000).toFixed(1)} 秒）。` + (p.missing && p.missing.length ? ` 注意：Poe 上找不到这些模型：${p.missing.join('、')}。` : ''));
        }
      } catch (e) { node = notice('err', '地址通了，但请求没成功：' + errText(e)); }
      result.replaceChildren(node);
      result.hidden = false;
      testBtn.disabled = false;
      testBtn.textContent = '保存并测试连接';
    });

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
  }

  return { el, show };
}
