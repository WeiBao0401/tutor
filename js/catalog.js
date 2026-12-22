// The math map of grade 7 (人教版 2024): chapters, sections, knowledge points. Used to file every question and
// every weak point under a section id, so papers taken weeks apart add up.
//   sections() -> [{ id, title, chapter, chapterTitle, book, points }]
//   sectionById(id) -> section | null         tolerant: '5.2', '5.2 解一元一次方程', '第五章', '5' all resolve
//   chapterOf(id) -> { chapter, title, book } | null
//   catalogText({ points }) -> string           one line per section for prompts
import { MATH_CHAPTERS } from './catalog-data.js';

const ALL = MATH_CHAPTERS.flatMap(c => c.sections.map(s => ({ ...s, chapter: c.chapter, chapterTitle: c.title, book: c.book })));
const BY_ID = new Map(ALL.map(s => [s.id, s]));
const CN_NUM = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];

export const chapters = () => MATH_CHAPTERS.map(c => ({ chapter: c.chapter, title: c.title, book: c.book }));
export const sections = () => ALL.slice();

export function sectionById(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  if (BY_ID.has(s)) return BY_ID.get(s);
  const m = /(\d{1,2}(?:\.[\dP]{1,2}){1,2})/.exec(s);
  if (m) {
    if (BY_ID.has(m[1])) return BY_ID.get(m[1]);
    // '5.2.1' when the catalog only has '5.2', or '1.2' when it only has '1.2.1'…
    const up = m[1].split('.').slice(0, 2).join('.');
    if (BY_ID.has(up)) return BY_ID.get(up);
    const down = ALL.find(x => x.id.startsWith(m[1] + '.'));
    if (down) return down;
  }
  const byTitle = ALL.find(x => s.includes(x.title));
  if (byTitle) return byTitle;
  const ch = /^第?\s*(\d{1,2}|[一二三四五六七八九十]{1,2})\s*章?/.exec(s);
  if (ch) {
    const n = /\d/.test(ch[1]) ? Number(ch[1]) : CN_NUM.indexOf(ch[1]);
    const first = ALL.find(x => x.chapter === n);
    if (first) return first;
  }
  return null;
}

export function chapterOf(raw) {
  const s = sectionById(raw);
  return s ? { chapter: s.chapter, title: s.chapterTitle, book: s.book } : null;
}

export function catalogText({ points = false } = {}) {
  return MATH_CHAPTERS.map(c => {
    const head = c.chapter ? `${c.book} 第${CN_NUM[c.chapter]}章 ${c.title}` : c.title;
    return `${head}\n` + c.sections.map(s => `  ${s.id} ${s.title}${points ? '：' + s.points.join('；') : ''}`).join('\n');
  }).join('\n');
}
