// print.html：在 Safari 里打开的练习卷。卷子内容在网址的 # 后面（不会发给服务器），这里排成 A4 版面，点“打印”。
import { buildSheet, ensureSheetStyle, unpackQuiz } from './sheet.js';

const box = document.getElementById('sheet');
const bar = document.getElementById('bar');
try {
  const quiz = await unpackQuiz(location.hash.slice(1));
  ensureSheetStyle();
  document.title = quiz.title || '练习卷';
  box.replaceChildren(buildSheet(quiz, { part: 'both' }));
  bar.hidden = false;
  document.getElementById('print').addEventListener('click', () => window.print());
} catch (e) {
  const p = document.createElement('p');
  p.className = 'msg';
  p.textContent = '这个链接里没有练习卷的内容。请回到 App 里，在练习卷页面重新点一次“在 Safari 里打印”。';
  box.replaceChildren(p);
}
