// 拍试卷（数学）：#/paper/new 拍照；#/paper/<id> 分析进度，然后是薄弱点报告、逐题情况、出练习卷、导出 PDF。
import { h, put, icon, toast, confirmBox, dayLabel } from './dom.js';
import { topbar, photoTray, stepsView, notice, richBox, menu, levelChip, markDot, viewPhoto, errText, MARK_TEXT } from './ui-common.js';
import { newPaper, startPaper, newQuiz, newProblemThread, cropDataURL, dataURLToBlob } from './flows.js';
import { tally } from './paper.js';
import { sectionById } from './catalog.js';
import { thumb } from './image.js';
import { exportPaperPdf, missedOf } from './paper-pdf.js';
import { shareFile } from './backup.js';

const sectionName = id => { const s = sectionById(id); return s ? `${s.id} ${s.title}` : id ? String(id) : ''; };
const COUNTS = [6, 8, 10, 12];

export function createPaper(ctx) {
  const el = h('div', { className: 'screen paper' });
  let paper = null;
  let unwatch = null;
  let token = 0;
  let pdf = null;          // { key, made, urls }: the PDF of this report, kept while this screen is open
  let closeExport = null;  // closes the export sheet if it is open

  function dropPdf() {
    if (pdf) for (const u of pdf.urls) URL.revokeObjectURL(u);
    pdf = null;
  }

  function hide() {
    if (unwatch) unwatch();
    unwatch = null;
    token++;
    if (closeExport) closeExport();
    dropPdf();
  }

  async function show({ id }) {
    hide();
    const my = token;
    if (id === 'new') { showNew(); return; }
    paper = await ctx.store.get('papers', id).catch(() => null);
    if (my !== token) return;
    if (!paper) { put(el, topbar({ title: '试卷分析', onBack: () => ctx.back() }), h('div', { className: 'empty', text: '这份试卷的记录不见了。' })); return; }
    draw();
  }

  // ------------------------------------------------------------ 拍照
  function showNew() {
    let starting = false;
    const startBtn = h('button', { type: 'button', className: 'btn block', text: '开始分析', disabled: true });
    const tray = photoTray({ max: 8, grid: true, onChange: shots => { startBtn.disabled = !shots.length || starting; } });
    const note = h('input', { className: 'input', placeholder: '比如：第五章单元测；期中考试', attrs: { 'aria-label': '这是什么卷子' } });
    startBtn.addEventListener('click', async () => {
      const shots = tray.shots();
      if (!shots.length || starting || tray.busy()) return;
      if (!ctx.configured()) { toast('先到设置里连上 AI'); ctx.go('/settings'); return; }
      starting = true;
      startBtn.disabled = true;
      startBtn.textContent = '正在准备…';
      try {
        const p = await newPaper(ctx, { shots, note: note.value });
        ctx.go('/paper/' + p.id, { replace: true });
      } catch (e) {
        starting = false;
        startBtn.disabled = false;
        startBtn.textContent = '开始分析';
        toast(errText(e));
      }
    });
    put(el,
      topbar({ title: '拍试卷（数学）', onBack: () => ctx.back() }),
      h('p', { className: 'muted', style: { margin: '4px 2px 12px', fontSize: '14.5px', lineHeight: '1.65' },
        text: '把卷子一页一页拍下来，拍全、拍正，最多 8 页。批改过的、没批改的都可以；平时的作业也行。' }),
      tray.el,
      h('div', { className: 'field' }, h('label', { className: 'field-label', text: '这是什么卷子（可不填）' }), note),
      h('div', { className: 'sticky-foot' }, startBtn));
    if (ctx.draft && ctx.draft.files) { const files = ctx.draft.files; ctx.draft = null; tray.add(files); }
  }

  // ------------------------------------------------------------ 进度 / 报告
  function draw() {
    if (unwatch) unwatch();
    unwatch = null;
    const job = ctx.jobs.get(paper.id);
    if (job || paper.status !== 'done') drawProgress(job); else drawReport();
  }

  function drawProgress(job) {
    const steps = stepsView([{ key: 'read', title: '读卷子' }, { key: 'diagnose', title: '逐题找错因' }, { key: 'report', title: '写薄弱点报告' }]);
    const foot = h('div', { style: { marginTop: '14px' } });
    const paintSteps = (cur, ss, running) => {
      const order = ['read', 'diagnose', 'report'];
      const idx = order.indexOf(cur);
      order.forEach((k, i) => {
        const s = ss[k] || { done: 0, total: 0 };
        const state = !running && i >= idx ? (i === idx ? 'fail' : 'wait') : i < idx ? 'done' : i === idx ? 'run' : 'wait';
        const sub = k === 'read' ? (s.total ? `${s.done} / ${s.total} 页` : '') : k === 'diagnose' ? (s.total ? `${s.done} / ${s.total} 题` : i < idx ? '没有需要分析的错题' : '') : '';
        steps.set(k, state, state === 'wait' ? '' : sub, k !== 'report' && s.total ? s.done / s.total : null);
      });
    };
    const fromState = () => {   // what the stored record says is finished
      const st = paper.state || {};
      const reads = (st.reads || []).filter(Boolean).length;
      const need = (st.questions || []).filter(q => q.mark !== 'right');
      return {
        cur: !st.questions ? 'read' : need.some(q => !q.diag) ? 'diagnose' : 'report',
        ss: { read: { done: reads, total: paper.pages.length }, diagnose: { done: need.filter(q => q.diag).length, total: need.length }, report: { done: 0, total: 1 } },
      };
    };
    put(el,
      topbar({ title: '试卷分析', onBack: () => ctx.back(), right: [h('button', { type: 'button', className: 'topbar-btn', attrs: { 'aria-label': '更多' }, on: { click: more } }, icon('more', 22))] }),
      pagesStrip(),
      steps.el, foot);
    if (job) {
      paintSteps(job.state.step, job.state.steps, true);
      put(foot, h('p', { className: 'muted small', text: '一般要一两分钟。可以回首页看别的，但请留在这个 App 里、别锁屏，不然会中断（中断了可以接着做）。' }),
        h('div', { style: { marginTop: '12px' } }, h('button', { type: 'button', className: 'btn quiet small', text: '停止', on: { click: () => ctx.jobs.stop(paper.id) } })));
      const my = token;
      unwatch = ctx.jobs.watch(paper.id, async jb => {
        if (my !== token) return;
        if (jb.running) { paintSteps(jb.state.step, jb.state.steps, true); return; }
        const fresh = await ctx.store.get('papers', paper.id).catch(() => null);
        if (my !== token) return;
        if (fresh) paper = fresh;
        draw();
      });
    } else {
      const { cur, ss } = fromState();
      paintSteps(cur, ss, false);
      const resume = h('button', { type: 'button', className: 'btn small', text: '接着分析', on: { click: () => { startPaper(ctx, paper.id); draw(); } } });
      const msg = paper.status === 'error' && paper.error ? '分析中断了：' + paper.error.message : paper.status === 'stopped' ? '已停止。' : '上次没分析完（可能是中途切到了别的 App）。';
      put(foot, notice(paper.status === 'error' ? 'err' : 'warn', msg + ' 已经做完的部分不会重做。', resume));
    }
  }

  function pagesStrip() {
    const strip = h('div', { className: 'photo-strip' });
    paper.pages.forEach(id => {
      const img = h('img', { alt: '卷子照片' });
      ctx.images.thumb(id).then(url => { if (url) img.src = url; });
      strip.append(h('button', { type: 'button', on: { click: async () => viewPhoto(await ctx.images.get(id)) } }, img));
    });
    return strip;
  }

  async function drawReport() {
    const st = paper.state || {};
    const rep = st.report || { overview: '', strengths: [], weak_points: [], plan: [], talk: '' };
    const t = tally(st.questions);
    const child = ctx.settings().child || '她';
    const quizzes = (await ctx.store.all('quizzes').catch(() => [])).filter(q => q.paperId === paper.id).sort((a, b) => b.createdAt - a.createdAt);

    const score = h('div', { className: 'card score-card' },
      st.total !== null && st.total !== undefined ? h('div', { className: 'score-num' }, String(st.total), st.full ? h('small', { text: ' / ' + st.full }) : null) : null,
      h('div', { className: 'score-side' },
        h('div', { style: { fontWeight: 650, fontSize: '17px', lineHeight: '1.4' }, text: paper.title || st.title || '数学卷' }),
        h('div', { className: 'muted small', text: `${dayLabel(paper.createdAt)} · 共 ${t.total} 题` }),
        h('div', { className: 'tally' },
          t.right ? h('span', { className: 'chip green', text: `对 ${t.right}` }) : null,
          t.wrong ? h('span', { className: 'chip red', text: `错 ${t.wrong}` }) : null,
          t.partial ? h('span', { className: 'chip amber', text: `半对 ${t.partial}` }) : null,
          t.blank ? h('span', { className: 'chip', text: `没做 ${t.blank}` }) : null,
          t.unmarked ? h('span', { className: 'chip', text: `没判 ${t.unmarked}` }) : null)));

    const weakCards = rep.weak_points.map((w, i) => h('div', { className: 'card weak' },
      h('div', { className: 'weak-head' }, h('span', { className: 'weak-no', text: String(i + 1) }), h('div', { className: 'weak-title' }, richInline(w.title))),
      h('div', { className: 'weak-meta' }, levelChip(w.level), w.kind ? h('span', { className: 'chip', text: w.kind }) : null, w.section ? h('span', { className: 'chip blue', text: sectionName(w.section) }) : null),
      h('div', { className: 'weak-body' },
        w.evidence.length ? kv('表现', richBox(w.evidence.map(e => '- ' + e).join('\n'))) : null,
        w.why ? kv('为什么会这样', richBox(w.why)) : null,
        w.advice ? kv('怎么练', richBox(w.advice)) : null)));

    const quizBtn = h('button', { type: 'button', className: 'btn block', on: { click: () => quizSheet(rep.weak_points) } }, icon('pencil', 20), '针对薄弱点出一套练习卷');

    put(el,
      topbar({ title: '试卷分析', onBack: () => ctx.back(), right: [
        h('button', { type: 'button', className: 'topbar-btn', attrs: { 'aria-label': '导出 PDF' }, on: { click: exportSheet } }, icon('share', 22)),
        h('button', { type: 'button', className: 'topbar-btn', attrs: { 'aria-label': '更多' }, on: { click: more } }, icon('more', 22))] }),
      pagesStrip(),
      score,
      rep.overview ? h('div', { className: 'card' }, h('div', { className: 'label', text: '总评' }), richBox(rep.overview)) : null,
      rep.strengths.length ? h('div', { className: 'card' }, h('div', { className: 'label', style: { color: 'var(--green)' } }, icon('check', 16), '做得好的地方'), richBox(rep.strengths.map(s => '- ' + s).join('\n'))) : null,
      h('div', { className: 'sec-head' }, h('h2', { className: 'sec-title', text: rep.weak_points.length ? `薄弱点（${rep.weak_points.length} 个，按重要程度排）` : '薄弱点' })),
      rep.weak_points.length ? weakCards : h('div', { className: 'card' }, h('div', { className: 'muted', text: '这份卷子没有发现明显的薄弱点。' })),
      rep.weak_points.length ? h('div', { style: { marginTop: '14px' } }, quizBtn) : null,
      quizzes.length ? h('div', { className: 'list', style: { marginTop: '12px' } }, ...quizzes.map(q => h('button', { type: 'button', className: 'row', on: { click: () => ctx.go('/quiz/' + q.id) } },
        h('span', { className: 'row-icon quiz' }, icon('pencil', 20)),
        h('span', { className: 'row-main' }, h('div', { className: 'row-title', text: q.title || '练习卷' }),
          h('div', { className: 'row-sub', text: (q.grade ? `已批改，对 ${q.grade.right} / ${(q.questions || []).length}` : q.status === 'ready' ? `${(q.questions || []).length} 题，待做` : '没出完') + ' · ' + dayLabel(q.createdAt) })),
        h('span', { className: 'row-chev' }, icon('chev', 18))))) : null,
      rep.plan.length ? h('div', { className: 'sec-head' }, h('h2', { className: 'sec-title', text: '接下来一周' })) : null,
      rep.plan.length ? h('div', { className: 'card' }, richBox(rep.plan.map((p, i) => `${i + 1}. ${p.replace(/^第\s*\d+\s*天[:：]\s*/, m => m)}`).join('\n'))) : null,
      rep.talk ? h('div', { className: 'card', style: { background: '#FFFBF5', borderColor: '#F6DFC4' } }, h('div', { className: 'label', style: { color: 'var(--accent-ink)' } }, icon('chat', 16), `可以这样跟${child}说`), richBox(rep.talk.replace(/^可以这样跟她说[:：]\s*/, ''))) : null,
      h('div', { className: 'sec-head' }, h('h2', { className: 'sec-title', text: '逐题情况' }), h('span', { className: 'muted small', text: '点开看错在哪' })),
      h('div', { className: 'list' }, ...(st.questions || []).map(q => questionRow(q))));
  }

  const kv = (k, v) => h('div', { className: 'kv' }, h('div', { className: 'kv-k', text: k }), h('div', { className: 'kv-v' }, v));
  const richInline = text => { const b = richBox(text); b.style.fontSize = 'inherit'; b.style.lineHeight = 'inherit'; return b; };

  function questionRow(q) {
    const d = q.diag;
    const res = q.result || 'unmarked';
    const body = h('div', { className: 'qrow-body', hidden: true });
    const row = h('div', { className: 'qrow' });
    let built = false;
    const build = () => {
      built = true;
      const img = h('img', { className: 'qcrop', alt: `第 ${q.no} 题`, hidden: true });
      (async () => {
        try {
          const page = await ctx.images.get(paper.pages[q.page]);
          if (!page) return;
          const url = q.rect ? await cropDataURL(page, q.rect) : page;
          img.src = url;
          img.hidden = false;
          img.addEventListener('click', () => viewPhoto(page));
        } catch (e) { /* 裁不出来就不显示 */ }
      })();
      const teachBtn = h('button', { type: 'button', className: 'btn soft small', style: { marginTop: '12px' }, on: { click: () => teach(q, teachBtn) } }, icon('spark', 17), '把这道题从头讲一遍');
      put(body, img,
        kv('题目', richBox(q.text + (q.figure ? `\n\n（图：${q.figure}）` : ''))),
        kv(`${ctx.settings().child || '她'}的作答`, q.student_answer ? richBox(q.student_answer) : h('div', { className: 'muted', text: '没有作答' })),
        q.teacher_note ? kv('老师的批注', h('div', { text: q.teacher_note })) : null,
        d && d.correct_answer ? kv('正确答案', richBox(d.correct_answer)) : null,
        d && d.what && res !== 'right' ? kv('错在哪', richBox(d.what)) : null,
        d && d.why && res !== 'right' ? kv('她多半是怎么想的', richBox(d.why)) : null,
        d && d.fix && res !== 'right' ? kv('下次怎么做', richBox(d.fix)) : null,
        d && d.what && res === 'right' ? kv('点评', richBox(d.what)) : null,
        d && d.solution && res !== 'right' ? kv('正确做法', richBox(d.solution.split('\n').join('\n\n'))) : null,
        q.diagError ? notice('warn', '这道题的分析没成功：' + q.diagError) : null,
        teachBtn);
    };
    const sub = [q.type, q.points !== null && q.points !== undefined ? `${q.points} 分` : '', res !== 'right' && d && d.error_type ? d.error_type : '', (d && d.point) || sectionName(q.section)].filter(Boolean).join(' · ');
    const head = h('button', { type: 'button', className: 'qrow-head', on: { click: () => {
      if (!built) build();
      body.hidden = !body.hidden;
      row.classList.toggle('open', !body.hidden);
    } } },
      markDot(res),
      h('span', { className: 'qrow-main' }, h('div', { className: 'qrow-title', text: `第 ${q.no} 题　${MARK_TEXT[res] || ''}` }), h('div', { className: 'qrow-sub', text: sub })),
      h('span', { className: 'row-chev' }, icon('chev', 18)));
    row.append(head, body);
    return row;
  }

  async function teach(q, btn) {
    if (!ctx.configured()) { toast('先到设置里连上 AI'); ctx.go('/settings'); return; }
    btn.disabled = true;
    try {
      const page = await ctx.images.get(paper.pages[q.page]);
      const url = q.rect ? await cropDataURL(page, q.rect) : page;
      let small = url;
      try { small = await thumb(dataURLToBlob(url), 360); } catch (e) { /* 用原图 */ }
      const t = await newProblemThread(ctx, { shots: [{ dataURL: url, thumb: small }], note: `这是卷子上的第 ${q.no} 题${q.rect ? '' : '，只讲这一题'}。` });
      ctx.go('/t/' + t.id);
    } catch (e) { toast(errText(e)); btn.disabled = false; }
  }

  // 出卷选项：针对哪些薄弱点、多少题
  function quizSheet(weak) {
    const picked = new Set(weak.map((_, i) => i));
    let count = weak.length <= 2 ? 8 : 10;
    const close = () => { back.remove(); sheet.remove(); };
    const back = h('div', { className: 'overlay modal', on: { click: close } });
    const list = h('div', {}, ...weak.map((w, i) => {
      const row = h('button', { type: 'button', className: 'pick on', on: { click: () => { if (picked.has(i)) picked.delete(i); else picked.add(i); row.classList.toggle('on', picked.has(i)); go.disabled = !picked.size; } } },
        h('span', { className: 'pick-box' }, icon('check', 15)), h('span', { className: 'pick-main' }, richInline(w.title)), levelChip(w.level));
      return row;
    }));
    const seg = h('div', { className: 'seg' }, ...COUNTS.map(n => h('button', { type: 'button', className: n === count ? 'on' : '', text: `${n} 题`, on: { click: e => {
      count = n;
      for (const b of seg.children) b.classList.toggle('on', b === e.currentTarget);
    } } })));
    const go = h('button', { type: 'button', className: 'btn block', text: '开始出题', on: { click: async () => {
      go.disabled = true;
      try {
        const chosen = weak.filter((_, i) => picked.has(i));
        const quiz = await newQuiz(ctx, { paperId: paper.id, weak: chosen, count, minutes: count * 4 });
        close();
        ctx.go('/quiz/' + quiz.id);
      } catch (e) { toast(errText(e)); go.disabled = false; }
    } } });
    const sheet = h('div', { className: 'sheet-menu', style: { padding: '18px 16px calc(16px + var(--safe-b))', maxHeight: '84vh', overflowY: 'auto' } },
      h('div', { style: { fontSize: '17px', fontWeight: 650, marginBottom: '4px' }, text: '出一套练习卷' }),
      h('div', { className: 'muted small', style: { marginBottom: '8px' }, text: '每道题都会换一位老师独立做一遍来核对答案，出好要两三分钟。' }),
      h('div', { className: 'field-label', style: { marginTop: '10px' }, text: '针对哪些薄弱点' }), list,
      h('div', { className: 'field-label', style: { marginTop: '14px' }, text: '题量' }), seg,
      h('div', { style: { marginTop: '16px' } }, go));
    document.body.append(back, sheet);
  }

  // 导出 PDF：先在手机上把报告排成 A4 页面、做成文件（几秒到十几秒），做好以后再点一下才打开系统的分享面板。
  // iPhone 只在点按的那一下里允许打开分享面板，所以不能做完自动弹出来。
  // 导出 PDF：先选版式和要不要错题详解，再生成；生成好了再点一次才分享（iPhone 的分享面板只能在点按的那一下里打开）
  function exportSheet() {
    if (closeExport) return;
    let runCtrl = null;
    const opts = { format: 'phone', details: true };
    const missed = missedOf(paper).length;
    const keyOf = () => [paper.id, paper.updatedAt || 0, opts.format, opts.details && missed ? 1 : 0].join(':');
    const optBox = h('div', {});
    const body = h('div', { style: { marginTop: '14px' } });
    const back = h('div', { className: 'overlay modal' });
    const sheet = h('div', { className: 'sheet-menu export-sheet' }, h('div', { className: 'export-title', text: '导出 PDF' }), optBox, body);
    const close = () => { if (runCtrl) runCtrl.abort(); back.remove(); sheet.remove(); closeExport = null; };
    back.addEventListener('click', close);
    closeExport = close;
    document.body.append(back, sheet);

    const viewPage = url => {
      const v = h('div', { className: 'overlay page-view', attrs: { role: 'dialog' } }, h('img', { src: url, alt: 'PDF 页面' }));
      v.addEventListener('click', () => v.remove());
      document.body.append(v);
    };
    const sizeText = n => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

    const change = patch => {
      Object.assign(opts, patch);
      ctx.store.kv.set('pdfOpts', { ...opts }).catch(() => {});
      if (runCtrl) runCtrl.abort();
      drawOpts();
      show();
    };
    const drawOpts = () => {
      const seg = (v, text) => h('button', { type: 'button', className: opts.format === v ? 'on' : '', text, attrs: { 'aria-pressed': String(opts.format === v) }, on: { click: () => { if (opts.format !== v) change({ format: v }); } } });
      const sw = h('button', { type: 'button', className: 'switch' + (opts.details ? ' on' : ''), attrs: { role: 'switch', 'aria-checked': String(opts.details), 'aria-label': '包含错题详解' }, on: { click: () => change({ details: !opts.details }) } });
      put(optBox,
        h('div', { className: 'seg', attrs: { 'aria-label': '版式' } }, seg('phone', '手机上看'), seg('a4', 'A4 打印')),
        h('div', { className: 'muted small', style: { margin: '6px 2px 0' }, text: opts.format === 'phone' ? '页面和手机屏幕一样宽，发到微信里直接看，字不用放大。' : 'A4 纸的版面，适合打印出来。' }),
        missed ? h('div', { className: 'switch-row', style: { marginTop: '14px' } },
          h('div', { className: 'switch-main' }, h('div', { text: '包含错题详解' }), h('div', { className: 'muted small', text: `${missed} 道没做对的题：卷面照片、错在哪、正确做法。关掉就只有总评、薄弱点和建议。` })), sw) : null);
    };

    const showDone = () => {
      const made = pdf.made;
      const shareBtn = h('button', { type: 'button', className: 'btn block', on: { click: async () => {
        shareBtn.disabled = true;
        try {
          const how = await shareFile(made.blob, made.name, 'application/pdf');   // the file is ready: the share sheet opens straight from this tap
          if (how === 'downloaded') toast('PDF 已下载');
          else if (how === 'blocked') toast('没发出去，再点一次');
        } catch (e) { toast(errText(e)); }
        shareBtn.disabled = false;
      } } }, icon('share', 20), '分享或保存 PDF');
      put(body,
        h('div', { className: 'muted small', text: `已生成：${made.pages.length} 页 · ${sizeText(made.bytes)} · 点小图可以放大看` }),
        h('div', { className: 'pdf-pages' }, ...pdf.urls.map((u, i) => h('button', { type: 'button', attrs: { 'aria-label': `第 ${i + 1} 页` }, on: { click: () => viewPage(u) } }, h('img', { src: u, alt: '' })))),
        h('div', { style: { marginTop: '14px' } }, shareBtn),
        h('div', { className: 'muted small center', style: { marginTop: '8px' }, text: '可以发到微信，也可以存到“文件”或打印。' }));
    };

    const run = async () => {
      const mine = runCtrl = new AbortController();
      const key = keyOf();
      const line = h('span', { text: '正在排版…' });
      const fill = h('i', { style: { width: '4%' } });
      put(body, h('div', { className: 'status-line' }, h('span', { className: 'spin' }), line), h('div', { className: 'bar' }, fill),
        h('div', { className: 'muted small', style: { marginTop: '10px' }, text: '在手机上生成，不上传。请先别离开这一页。' }));
      try {
        const made = await exportPaperPdf(ctx, paper, { format: opts.format, details: opts.details, signal: mine.signal, onProgress: p => {
          if (p.step !== 'pages') return;
          line.textContent = `正在生成第 ${p.page} / ${p.pages} 页…`;
          fill.style.width = Math.round(4 + 96 * (p.page - 1) / p.pages) + '%';
        } });
        if (mine.signal.aborted) return;
        dropPdf();
        pdf = { key, made, urls: made.pages.map(pg => URL.createObjectURL(pg.blob)) };
        showDone();
      } catch (e) {
        if (mine.signal.aborted || (e && e.code === 'abort')) return;
        console.warn('export pdf', e);
        put(body, notice('err', 'PDF 没生成出来：' + errText(e), h('button', { type: 'button', className: 'btn small', text: '再试一次', on: { click: run } })));
      }
    };
    const show = () => {
      if (pdf && pdf.key === keyOf()) { showDone(); return; }
      put(body, h('button', { type: 'button', className: 'btn block', on: { click: run } }, icon('paper', 20), '生成 PDF'));
    };

    drawOpts();
    show();
    // the choices made last time
    ctx.store.kv.get('pdfOpts').then(o => {
      if (!o || runCtrl || !closeExport) return;
      opts.format = o.format === 'a4' ? 'a4' : 'phone';
      opts.details = o.details !== false;
      drawOpts();
      show();
    }).catch(() => {});
  }

  function more() {
    const running = !!ctx.jobs.get(paper.id);
    const done = !running && paper.status === 'done';
    menu([
      done ? { icon: 'share', text: '导出 PDF', run: exportSheet } : null,
      !running ? { icon: 'redo', text: '重新分析这份卷子', run: async () => {
        if (!(await confirmBox('重新分析会换掉现在的报告。', '重新分析'))) return;
        paper.state = {};
        paper.status = 'working';
        await ctx.store.put('papers', paper);
        startPaper(ctx, paper.id);
        draw();
      } } : null,
      { icon: 'trash', text: '删除这份试卷', danger: true, run: async () => {
        if (!(await confirmBox('删除后找不回来。薄弱点档案里已经记下的内容会保留。', '删除'))) return;
        ctx.jobs.stop(paper.id);
        for (const id of paper.pages || []) await ctx.images.del(id);
        await ctx.store.del('papers', paper.id);
        ctx.back();
      } },
    ]);
  }

  return { el, show, hide };
}
