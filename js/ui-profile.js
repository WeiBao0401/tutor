// 薄弱点档案：每次试卷分析和练习卷批改都会记到这里。可以勾选几个，直接出一套练习卷。
import { h, put, icon, toast, confirmBox, dateText } from './dom.js';
import { topbar, richBox, levelChip, menu, errText } from './ui-common.js';
import { loadProfile, saveProfile, activeWeak, masteredWeak, removeWeak } from './profile.js';
import { newQuiz } from './flows.js';
import { sectionById } from './catalog.js';

const COUNTS = [6, 8, 10, 12];
const sectionName = id => { const s = sectionById(id); return s ? `${s.id} ${s.title}` : id ? String(id) : ''; };
const SOURCE = { paper: '试卷', quiz: '练习卷' };

export function createProfile(ctx) {
  const el = h('div', { className: 'screen profile' });
  let picked = new Set();
  let count = 8;
  let showMastered = false;

  async function show() {
    const profile = await loadProfile(ctx);
    const active = activeWeak(profile);
    const mastered = masteredWeak(profile);
    picked = new Set([...picked].filter(id => active.some(w => w.id === id)));
    if (!picked.size) active.slice(0, 3).forEach(w => picked.add(w.id));

    const inline = text => { const b = richBox(text); b.style.fontSize = 'inherit'; b.style.lineHeight = 'inherit'; return b; };
    const go = h('button', { type: 'button', className: 'btn block', disabled: !picked.size });
    const label = () => { put(go, icon('pencil', 20), picked.size ? `针对选中的 ${picked.size} 个出一套练习卷` : '先勾选要练的薄弱点'); go.disabled = !picked.size; };
    go.addEventListener('click', async () => {
      if (!ctx.configured()) { toast('先到设置里连上 AI'); ctx.go('/settings'); return; }
      const weak = active.filter(w => picked.has(w.id)).map(w => {
        const last = (w.history || [])[w.history.length - 1] || {};
        return { title: w.title, section: w.section, level: w.level, kind: w.kind, evidence: last.evidence || [], why: w.why, advice: w.advice, practice: w.practice };
      });
      go.disabled = true;
      try {
        const quiz = await newQuiz(ctx, { weak, count, minutes: count * 4 });
        ctx.go('/quiz/' + quiz.id);
      } catch (e) { toast(errText(e)); go.disabled = false; }
    });

    const card = (w, selectable) => {
      const hist = w.history || [];
      const last = hist[hist.length - 1] || {};
      const box = h('span', { className: 'pick-box' }, icon('check', 15));
      const pickBtn = selectable ? h('button', { type: 'button', className: 'pick' + (picked.has(w.id) ? ' on' : ''), style: { width: 'auto', padding: '0', border: '0' }, attrs: { 'aria-label': '选中' },
        on: { click: () => { if (picked.has(w.id)) picked.delete(w.id); else picked.add(w.id); pickBtn.classList.toggle('on', picked.has(w.id)); label(); } } }, box) : null;
      const detail = h('div', { className: 'hist', hidden: true });
      let built = false;
      const toggle = h('button', { type: 'button', className: 'link small', text: '看记录和建议', style: { marginTop: '8px' }, on: { click: () => {
        if (!built) {
          built = true;
          put(detail,
            w.why ? h('div', {}, h('div', { className: 'kv-k', text: '为什么会这样' }), inline(w.why)) : null,
            w.advice ? h('div', { style: { marginTop: '6px' } }, h('div', { className: 'kv-k', text: '怎么练' }), inline(w.advice)) : null,
            ...hist.slice().reverse().map(x => h('div', { className: 'hist-item' },
              h('div', { className: 'hist-date', text: `${dateText(x.at)} · ${x.level} · ${SOURCE[x.source] || ''}${x.refTitle ? '《' + x.refTitle + '》' : ''}` }),
              (x.evidence || []).length ? richBox(x.evidence.map(e => '- ' + e).join('\n')) : null)),
            h('button', { type: 'button', className: 'link small', style: { marginTop: '10px', color: 'var(--red)' }, text: '这一条记错了，删掉', on: { click: async () => {
              if (!(await confirmBox(`删掉“${w.title}”这条薄弱点记录？`, '删掉'))) return;
              await saveProfile(ctx, removeWeak(await loadProfile(ctx), w.id));
              show();
            } } }));
          for (const r of detail.querySelectorAll('.rich')) { r.style.fontSize = '14.5px'; r.style.lineHeight = '1.65'; }
        }
        detail.hidden = !detail.hidden;
        toggle.textContent = detail.hidden ? '看记录和建议' : '收起';
      } } });
      const trend = hist.length > 1 ? h('div', { className: 'trend' }, ...hist.slice(-4).flatMap((x, i) => [i ? h('span', { text: '→' }) : null, h('span', { className: 'chip ' + ({ '严重': 'red', '中等': 'amber', '已掌握': 'green' }[x.level] || ''), text: `${dateText(x.at).slice(5)} ${x.level}` })])) : null;
      return h('div', { className: 'card weak' },
        h('div', { className: 'weak-head' }, pickBtn, h('div', { className: 'weak-title' }, inline(w.title))),
        h('div', { className: 'weak-meta' }, levelChip(w.level), w.kind ? h('span', { className: 'chip', text: w.kind }) : null, w.section ? h('span', { className: 'chip blue', text: sectionName(w.section) }) : null,
          h('span', { className: 'chip', text: `最近 ${dateText(w.last).slice(5)}` })),
        trend,
        (last.evidence || []).length ? h('div', { className: 'weak-body' }, richBox(last.evidence.slice(0, 2).map(e => '- ' + e).join('\n'))) : null,
        toggle, detail);
    };

    const seg = h('div', { className: 'seg' }, ...COUNTS.map(n => h('button', { type: 'button', className: n === count ? 'on' : '', text: `${n} 题`, on: { click: e => {
      count = n;
      for (const b of seg.children) b.classList.toggle('on', b === e.currentTarget);
    } } })));

    put(el,
      topbar({ title: '薄弱点档案', onBack: () => ctx.back() }),
      !active.length && !mastered.length ? h('div', { className: 'card', style: { marginTop: '8px' } },
        h('div', { className: 'empty' }, '还没有记录。', h('br'), '拍一份数学试卷或作业，分析出的薄弱点会记到这里；', h('br'), '之后每做一套练习卷，这里会更新哪些过关了。'),
        h('button', { type: 'button', className: 'btn block', on: { click: () => ctx.go('/paper/new') } }, icon('paper', 20), '拍一份试卷')) : null,
      active.length ? h('div', { className: 'sec-head', style: { marginTop: '8px' } }, h('h2', { className: 'sec-title', text: `待加强（${active.length}）` }), h('span', { className: 'muted small', text: '勾选后可以出练习卷' })) : null,
      active.map(w => card(w, true)),
      active.length ? h('div', { className: 'card', style: { marginTop: '14px' } }, h('div', { className: 'field-label', text: '题量' }), seg, h('div', { style: { marginTop: '12px' } }, go)) : null,
      mastered.length ? h('div', { className: 'sec-head' }, h('h2', { className: 'sec-title', text: `已掌握（${mastered.length}）` }),
        h('button', { type: 'button', className: 'link small', text: showMastered ? '收起' : '展开', on: { click: () => { showMastered = !showMastered; show(); } } })) : null,
      showMastered ? mastered.map(w => card(w, false)) : null);
    label();
  }

  return { el, show };
}
