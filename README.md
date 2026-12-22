# 桃桃学习助手 (web)

A parent's study helper for one middle-school student, used as a Home Screen web app on an iPhone.

- 拍一道题: photograph a problem and get a step-by-step explanation with figures; a second model solves it independently and the two answers are compared
- 问一问: study questions on any subject
- 拍试卷（数学）: analyse a test paper, find the weak points, write a printable practice paper aimed at them, grade the finished paper from photos, and keep a record over time

How it is put together:

- `index.html` + `js/` + `css/`: the app (plain ES modules, no build step, no external CDN)
- `print.html`: prints a practice paper in Safari; the paper travels in the URL fragment, which never reaches a server
- `sw.js`: offline shell cache; bump `VERSION` here and in `js/config.js` on every release
- `vendor/katex/`: KaTeX 0.19.1 for formulas (MIT, see `vendor/katex/LICENSE`)
- `js/mock-data.js`: recorded sample answers for the built-in demo mode (made from simulated photos, no real homework)

The API address and key are typed in on the device and are never stored in this repo. Photos, explanations, papers and the weak-point record live only on the phone.
