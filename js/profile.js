// 薄弱点档案：每次试卷分析、每次练习卷批改，都把薄弱点记到这里，同一个薄弱点按名字合并，留下前后变化。
//   profile = { weak: [{ id, title, section, kind, level, why, advice, practice, first, last,
//                        history: [{ at, source: 'paper' | 'quiz', refId, refTitle, level, evidence: [string] }] }] }
//   level: 严重 | 中等 | 轻微 | 已掌握
//   mergeWeak(profile, { at, source, refId, refTitle, weak_points }) -> profile（新对象）
//   activeWeak(profile) -> 还没掌握的，按严重程度、最近时间排序
//   knownList(profile) -> 给提示词用的简表（让模型沿用原来的名字）
//   loadProfile(ctx) / saveProfile(ctx, profile)
import { newId } from './store.js';

export const LEVELS = ['严重', '中等', '轻微', '已掌握'];
const rank = level => { const i = LEVELS.indexOf(level); return i < 0 ? 1 : i; };
const norm = s => String(s || '').replace(/[\s，,。.、；;：:“”"'‘’（）()]/g, '').toLowerCase();
const dateOf = at => { const d = new Date(at); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

export function emptyProfile() { return { weak: [] }; }

export function mergeWeak(profile, { at = Date.now(), source = 'paper', refId = '', refTitle = '', weak_points = [] } = {}) {
  const out = { weak: (profile && profile.weak ? profile.weak : []).map(w => ({ ...w, history: [...(w.history || [])] })) };
  for (const wp of weak_points || []) {
    const title = String(wp && wp.title || '').trim();
    if (!title) continue;
    const level = LEVELS.includes(wp.level) ? wp.level : '中等';
    const evidence = (Array.isArray(wp.evidence) ? wp.evidence : wp.evidence ? [wp.evidence] : []).map(String).filter(Boolean).slice(0, 6);
    let w = out.weak.find(x => norm(x.title) === norm(title));
    if (!w) {
      if (level === '已掌握') continue;   // nothing to record for something that was never weak
      w = { id: newId('w'), title, section: String(wp.section || ''), kind: String(wp.kind || ''), level, why: '', advice: '', practice: '', first: at, last: at, history: [] };
      out.weak.push(w);
    }
    w.level = level;
    w.last = at;
    if (wp.section) w.section = String(wp.section);
    if (wp.kind) w.kind = String(wp.kind);
    if (wp.why) w.why = String(wp.why);
    if (wp.advice) w.advice = String(wp.advice);
    if (wp.practice) w.practice = String(wp.practice);
    // one history line per source: analysing the same paper again replaces its line
    w.history = w.history.filter(x => !(x.refId === refId && x.source === source));
    w.history.push({ at, source, refId, refTitle, level, evidence });
    w.history.sort((a, b) => a.at - b.at);
  }
  return out;
}

export function removeWeak(profile, id) { return { weak: (profile.weak || []).filter(w => w.id !== id) }; }

export function sortWeak(list) {
  return [...list].sort((a, b) => rank(a.level) - rank(b.level) || (b.last || 0) - (a.last || 0));
}
export const activeWeak = profile => sortWeak((profile && profile.weak || []).filter(w => w.level !== '已掌握'));
export const masteredWeak = profile => sortWeak((profile && profile.weak || []).filter(w => w.level === '已掌握'));

export function knownList(profile) {
  return sortWeak(profile && profile.weak || []).slice(0, 20).map(w => ({ title: w.title, section: w.section, level: w.level, last: dateOf(w.last) }));
}

export async function loadProfile(ctx) {
  const p = await ctx.store.kv.get('profile').catch(() => null);
  return p && Array.isArray(p.weak) ? p : emptyProfile();
}
export async function saveProfile(ctx, profile) { await ctx.store.kv.set('profile', profile); return profile; }
