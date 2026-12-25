// 练习卷：#/quiz/<id> 出题进度 → 预览、打印 → 拍照批改 → 批改结果。
import { h, put, icon, toast, confirmBox, dayLabel } from './dom.js';
import { topbar, photoTray, stepsView, notice, richBox, menu, levelChip, errText } from './ui-common.js';
import { startQuiz, newQuiz, submitGrade, startGrade } from './flows.js';
import { buildSheet, preparePrint, clearPrint, sheetPdf, ensureSheetStyle } from './sheet.js';
import { shareFile, canShareFiles } from './backup.js';
import { loadProfile } from './profile.js';

export function createQuiz(ctx) {
  const el = h('div', { className: 'screen quiz' });
  let quiz = null;
  let unwatch = null;
  let token = 0;
  let part = 'questions';
  let grading = false;   // the photo tray for grading is open
  let ready = null;      // { id, pdf: Promise<{ blob, name, pages }>, made }: the A4 PDF, built once per quiz as soon as the page opens

  function hide() {
    if (unwatch) unwatch();
    unwatch = null;
    token++;
    clearPrint();
    ready = null;
  }

  async function show({ id }) {
    hide();
    const my = token;
    ensureSheetStyle();
    part = 'questions';
    grading = false;
    quiz = await ctx.store.get('quizzes', id).catch(() => null);
    if (my !== token) return;
    if (!quiz) { put(el, topbar({ title: '练习卷', onBack: () => ctx.back() }), h('div', { className: 'empty', text: '这份练习卷的记录不见了。' })); return; }
    draw();
  }

  const bar = () => topbar({ title: '练习卷', onBack: () => ctx.back(), right: [h('button', { type: 'button', className: 'topbar-btn', attrs: { 'aria-label': '更多' }, on: { click: more } }, icon('more', 22))] });

  function draw() {
    if (unwatch) unwatch();
    unwatch = null;
    const job = ctx.jobs.get(quiz.id);
    const kind = job ? job.state.kind : '';
    if (kind === 'quiz' || (!job && quiz.status !== 'ready')) drawMaking(job);
    else if (kind === 'grade' || (!job && quiz.gradeStatus && quiz.gradeStatus !== 'done')) drawGrading(job);
    else drawReady();
  }

  function follow() {
    const my = token;
    unwatch = ctx.jobs.watch(quiz.id, async jb => {
      if (my !== token) return;
      if (jb.running) { if (follow.paint) follow.paint(jb); return; }
      const fresh = await ctx.store.get('quizzes', quiz.id).catch(() => null);
      if (my !== token) return;
      if (fresh) quiz = fresh;
      draw();
    });
  }

  // ------------------------------------------------------------ 出题中
  function drawMaking(job) {
    const steps = stepsView([{ key: 'write', title: '按薄弱点出题' }, { key: 'verify', title: '换一位老师逐题做一遍，核对答案' }]);
    const foot = h('div', { style: { marginTop: '14px' } });
    const paintSteps = (cur, ss, running) => {
      const w = ss.write || { count: 0 }, v = ss.verify || { done: 0, total: 0 };
      if (cur === 'write') {
        steps.set('write', running ? 'run' : 'fail', w.count ? `已经写到第 ${w.count} 题` : running ? '先想好再动笔，要等半分钟左右' : '');
        steps.set('verify', 'wait');
      } else {
        steps.set('write', 'done', `${v.total || quiz.count} 题`);
        steps.set('verify', running ? 'run' : 'fail', v.total ? `${v.done} / ${v.total} 题` : '', v.total ? v.done / v.total : null);
      }
    };
    put(el, bar(),
      h('div', { className: 'card' }, h('div', { className: 'label', text: '这套卷子针对' }),
        h('div', { className: 'chips' }, ...(quiz.weak || []).map(w => h('span', { className: 'chip accent wrap', text: plain(w.title) })))),
      steps.el, foot);
    if (job) {
      paintSteps(job.state.step, job.state.steps, true);
      put(foot, h('p', { className: 'muted small', text: '出一套要两三分钟。请留在这个 App 里、别锁屏，不然会中断（中断了可以接着做）。' }),
        h('div', { style: { marginTop: '12px' } }, h('button', { type: 'button', className: 'btn quiet small', text: '停止', on: { click: () => ctx.jobs.stop(quiz.id) } })));
      follow.paint = jb => paintSteps(jb.state.step, jb.state.steps, true);
      follow();
    } else {
      const st = quiz.state || {};
      const qs = st.questions || [];
      paintSteps(qs.length ? 'verify' : 'write', { write: { count: qs.length }, verify: { done: qs.filter(q => q.verify).length, total: qs.length } }, false);
      const msg = quiz.status === 'error' && quiz.error ? '出题中断了：' + quiz.error.message : quiz.status === 'stopped' ? '已停止。' : '上次没出完（可能是中途切到了别的 App）。';
      put(foot, notice(quiz.status === 'error' ? 'err' : 'warn', msg + (qs.length ? ' 已经出好的题不会重出。' : ''),
        h('button', { type: 'button', className: 'btn small', text: '接着出', on: { click: () => { startQuiz(ctx, quiz.id); draw(); } } })));
    }
  }

  // ------------------------------------------------------------ 批改中
  function drawGrading(job) {
    const steps = stepsView([{ key: 'read', title: '读她写的答案' }, { key: 'grade', title: '逐题批改，更新薄弱点' }]);
    const foot = h('div', { style: { marginTop: '14px' } });
    const paintSteps = (cur, ss, running) => {
      const r = ss.read || { done: 0, total: 0 };
      if (cur === 'read') {
        steps.set('read', running ? 'run' : 'fail', r.total ? `${r.done} / ${r.total} 页` : '', r.total ? r.done / r.total : null);
        steps.set('grade', 'wait');
      } else {
        steps.set('read', 'done', r.total ? `${r.total} 页` : '');
        steps.set('grade', running ? 'run' : 'fail');
      }
    };
    put(el, bar(), h('div', { className: 'card' }, h('div', { style: { fontWeight: 650 }, text: quiz.title }), h('div', { className: 'muted small', text: '正在批改' })), steps.el, foot);
    if (job) {
      paintSteps(job.state.step, job.state.steps, true);
      put(foot, h('p', { className: 'muted small', text: '大约一分钟。请留在这个 App 里、别锁屏。' }));
      follow.paint = jb => paintSteps(jb.state.step, jb.state.steps, true);
      follow();
    } else {
      const gs = quiz.gradeState || {};
      const reads = (gs.reads || []).filter(Boolean).length;
      paintSteps(gs.answers ? 'grade' : 'read', { read: { done: reads, total: (quiz.gradePages || []).length } }, false);
      const msg = quiz.gradeStatus === 'error' && quiz.gradeError ? '批改中断了：' + quiz.gradeError.message : quiz.gradeStatus === 'stopped' ? '已停止。' : '上次没批改完。';
      put(foot, notice(quiz.gradeStatus === 'error' ? 'err' : 'warn', msg,
        h('div', { className: 'btn-row' },
          h('button', { type: 'button', className: 'btn small', text: '接着批改', on: { click: () => { startGrade(ctx, quiz.id); draw(); } } }),
          h('button', { type: 'button', className: 'btn quiet small', text: '先不批改', on: { click: async () => { quiz.gradeStatus = ''; await ctx.store.put('quizzes', quiz); draw(); } } }))));
    }
  }

  // ------------------------------------------------------------ 出好了（预览、打印、批改、结果）
  function drawReady() {
    const qs = quiz.questions || [];
    const full = qs.reduce((a, q) => a + (Number(q.points) || 0), 0);
    const g = quiz.grade;
    const fixed = qs.filter(q => q.verify && q.verify.status === 'fixed').length;
    const unverified = qs.filter(q => q.verify && q.verify.status === 'unverified').length;
    const dropped = ((quiz.state && quiz.state.dropped) || []).length;
    const child = ctx.settings().child || '她';

    const checkNote = [
      unverified ? `${unverified} 道题的答案没能核对` : `${qs.length} 道题的答案都由另一位老师独立做过一遍`,
      fixed ? `其中 ${fixed} 道的答案核对后改正了` : '', dropped ? `去掉了 ${dropped} 道有问题的题` : '',
    ].filter(Boolean).join('，') + '。';

    const head = h('div', { className: 'card' },
      h('div', { style: { fontWeight: 650, fontSize: '17px', lineHeight: '1.45' }, text: quiz.title }),
      h('div', { className: 'muted small', style: { marginTop: '2px' }, text: `${qs.length} 题 · 满分 ${full} 分 · 建议 ${quiz.minutes || qs.length * 4} 分钟 · ${dayLabel(quiz.createdAt)}` }),
      h('div', { className: 'verify ' + (unverified ? 'unverified' : 'same'), style: { marginTop: '10px' } }, icon(unverified ? 'alert' : 'check', 17), h('span', { text: checkNote })));

    // The PDF is made ahead of the tap: iOS opens the share sheet (and the print dialog) only straight from a tap, so
    // the handlers below must not wait for anything slow. The buttons wake up when the file is there.
    if (!ready || ready.id !== quiz.id) {
      preparePrint(quiz);   // for a browser without a share sheet: window.print() prints this
      const made = { id: quiz.id, pdf: null, made: null, failed: null };
      made.pdf = sheetPdf(quiz).then(m => { made.made = m; return m; });
      made.pdf.catch(e => { made.failed = e; console.warn('quiz pdf', e); });
      ready = made;
    }
    const mine = ready;
    const share = canShareFiles();
    const send = async (btn, hint) => {
      if (!mine.made) { toast(mine.failed ? 'PDF 没生成出来：' + errText(mine.failed) : 'PDF 还在生成，稍等一下再点'); return; }
      btn.disabled = true;
      try {
        const how = await shareFile(mine.made.blob, mine.made.name, 'application/pdf');   // the file is ready: the sheet opens straight from this tap
        if (how === 'downloaded') toast('PDF 已下载');
        else if (how === 'blocked') toast('没打开分享面板，再点一次');
        else if (how === 'shared' && hint) toast(hint);
      } catch (e) { toast(errText(e)); }
      btn.disabled = false;
    };
    // On the iPhone a home-screen app cannot open the print dialog itself (window.print() does nothing there):
    // printing goes through the share sheet, which has 打印 in it. Elsewhere the browser prints the hidden sheet.
    const printBtn = h('button', { type: 'button', className: 'btn', on: { click: () => {
      if (share) { send(printBtn); return; }
      try { window.print(); } catch (e) { toast('这里调不起打印，用“发送 PDF”把文件传到电脑上打印'); }
    } } }, icon('print', 20), '打印');
    const fileBtn = h('button', { type: 'button', className: 'btn quiet', on: { click: () => send(fileBtn) } }, icon('share', 20), '发送 PDF');
    const state = h('span', { text: 'PDF 正在生成…' });
    const wake = () => {
      const m = mine.made;
      printBtn.disabled = share && !m;
      fileBtn.disabled = !m;
      state.textContent = m ? `PDF 已生成：A4 纸 ${m.pages.length} 页，答案和解析另起一页。` : mine.failed ? 'PDF 没生成出来，退出这一页再进来试一次。' : 'PDF 正在生成…';
    };
    wake();
    mine.pdf.then(wake, wake);
    const actions = h('div', { style: { marginTop: '12px' } },
      h('div', { className: 'btn-row' }, printBtn, fileBtn),
      h('p', { className: 'muted small', style: { margin: '8px 2px 0' } }, state,
        share ? '点“打印”后，在弹出的面板里选“打印”，再选打印机。' : ''));

    // 批改结果
    let result = null;
    if (g) {
      const wrong = g.items.filter(i => i.result !== 'right').length;
      result = h('div', {},
        h('div', { className: 'card score-card', style: { marginTop: '12px' } },
          h('div', { className: 'score-num' }, String(round(g.got)), h('small', { text: ' / ' + g.full })),
          h('div', { className: 'score-side' }, h('div', { style: { fontWeight: 650 }, text: '批改结果' }),
            h('div', { className: 'tally' }, h('span', { className: 'chip green', text: `对 ${g.right}` }), wrong ? h('span', { className: 'chip red', text: `没全对 ${wrong}` }) : null),
            h('div', { className: 'muted small', style: { marginTop: '4px' }, text: quiz.gradedAt ? dayLabel(quiz.gradedAt) + '批改' : '' }))),
        g.overview ? h('div', { className: 'card' }, h('div', { className: 'label', text: '总评' }), richBox(g.overview)) : null,
        g.weak_points.length ? h('div', { className: 'card' }, h('div', { className: 'label', text: '薄弱点的变化' }),
          ...g.weak_points.map(w => {
            const before = (quiz.weak || []).find(k => plain(k.title) === plain(w.title));
            return h('div', { className: 'kv' },
              h('div', { style: { display: 'flex', gap: '8px', alignItems: 'flex-start' } }, h('div', { style: { flex: 1, fontWeight: 600 } }, inline(w.title)),
                before ? h('span', { className: 'muted small', style: { whiteSpace: 'nowrap', marginTop: '3px' }, text: before.level + ' →' }) : null, levelChip(w.level)),
              w.evidence.length ? richBox(w.evidence.map(e => '- ' + e).join('\n')) : null,
              w.advice ? h('div', { className: 'muted', style: { fontSize: '14.5px', marginTop: '2px' } }, inline('接下来：' + w.advice)) : null);
          })) : null,
        g.talk ? h('div', { className: 'card', style: { background: '#FFFBF5', borderColor: '#F6DFC4' } }, h('div', { className: 'label', style: { color: 'var(--accent-ink)' } }, icon('chat', 16), `可以这样跟${child}说`), richBox(g.talk.replace(/^可以这样跟她说[:：]\s*/, ''))) : null,
        h('div', { className: 'btn-row', style: { marginTop: '12px' } },
          h('button', { type: 'button', className: 'btn', on: { click: again } }, icon('pencil', 19), '再出一套'),
          h('button', { type: 'button', className: 'btn quiet', on: { click: () => { grading = true; draw(); } } }, icon('camera', 19), '重新拍照批改')));
    }

    // 预览
    const seg = h('div', { className: 'seg', style: { marginTop: '16px' } },
      ...[['questions', g ? '题目和批改' : '题目'], ['answers', '答案解析']].map(([k, t]) => h('button', { type: 'button', className: part === k ? 'on' : '', text: t, on: { click: () => { part = k; draw(); } } })));
    const sheet = h('div', { className: 'sheet-wrap' }, buildSheet(quiz, { part, results: g && part === 'questions' ? g.items : null, answers: quiz.gradeState && quiz.gradeState.answers }));

    // 拍照批改
    let gradeBox = null;
    let foot = null;
    if (grading) {
      const go = h('button', { type: 'button', className: 'btn block', text: '开始批改', disabled: true });
      const tray = photoTray({ max: 6, grid: true, onChange: shots => { go.disabled = !shots.length; } });
      go.addEventListener('click', async () => {
        if (tray.busy() || !tray.shots().length) return;
        if (!ctx.configured()) { toast('先到设置里连上 AI'); ctx.go('/settings'); return; }
        go.disabled = true;
        try { quiz = await submitGrade(ctx, quiz.id, tray.shots()); grading = false; draw(); window.scrollTo({ top: 0 }); } catch (e) { toast(errText(e)); go.disabled = false; }
      });
      gradeBox = h('div', { className: 'card', style: { marginTop: '12px', borderColor: '#F4A56B' } },
        h('div', { style: { fontWeight: 650, marginBottom: '2px' }, text: `拍${child}做完的卷子` }),
        h('div', { className: 'muted small', style: { marginBottom: '10px' }, text: '每页拍一张，拍全、拍正，字要看得清。' }),
        tray.el, h('div', { style: { marginTop: '12px' } }, go),
        h('div', { className: 'center', style: { marginTop: '8px' } }, h('button', { type: 'button', className: 'link', text: '先不批改', on: { click: () => { grading = false; draw(); } } })));
    } else if (!g) {
      foot = h('div', { className: 'sticky-foot' }, h('button', { type: 'button', className: 'btn block', on: { click: () => { grading = true; draw(); window.scrollTo({ top: 0 }); } } }, icon('camera', 20), `${child}做完了，拍照批改`));
    }

    put(el, bar(), head, gradeBox, result, actions, seg, sheet, foot);
  }

  async function again() {
    const g = quiz.grade;
    const profile = await loadProfile(ctx);
    // what is not mastered yet: this paper's weak points at their new level, with the profile's advice for the next paper
    const left = (g ? g.weak_points : quiz.weak || []).filter(w => w.level !== '已掌握').map(w => {
      const p = (profile.weak || []).find(x => plain(x.title) === plain(w.title)) || {};
      const old = (quiz.weak || []).find(x => plain(x.title) === plain(w.title)) || {};
      return { title: w.title, section: w.section || old.section || p.section || '', level: w.level, kind: old.kind || p.kind || '', evidence: w.evidence || [], practice: w.practice || old.practice || p.practice || '', advice: w.advice || '' };
    });
    if (!left.length) { toast('这套卷子针对的薄弱点都过关了。可以到薄弱点档案里选别的来练。', 4000); return; }
    if (!(await confirmBox(`再出一套 ${quiz.count || 8} 题的卷子，针对还没过关的 ${left.length} 个薄弱点，题目不会和这套重复。`, '出题'))) return;
    try {
      const next = await newQuiz(ctx, { paperId: quiz.paperId, weak: left, count: quiz.count || 8, minutes: (quiz.count || 8) * 4 });
      ctx.go('/quiz/' + next.id);
    } catch (e) { toast(errText(e)); }
  }

  function more() {
    const running = !!ctx.jobs.get(quiz.id);
    menu([
      quiz.paperId ? { icon: 'paper', text: '看这套卷子对应的试卷分析', run: () => ctx.go('/paper/' + quiz.paperId) } : null,
      { icon: 'trash', text: '删除这套练习卷', danger: true, run: async () => {
        if (!(await confirmBox('删除后找不回来。薄弱点档案里已经记下的内容会保留。', '删除'))) return;
        if (running) ctx.jobs.stop(quiz.id);
        for (const id of quiz.gradePages || []) await ctx.images.del(id);
        await ctx.store.del('quizzes', quiz.id);
        ctx.back();
      } },
    ]);
  }

  const plain = s => String(s || '').replace(/[\s$]/g, '');
  const round = n => Math.round(Number(n) * 10) / 10;
  const inline = text => { const b = richBox(text); b.style.fontSize = 'inherit'; b.style.lineHeight = 'inherit'; return b; };

  return { el, show, hide };
}
