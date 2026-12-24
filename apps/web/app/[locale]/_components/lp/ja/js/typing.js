/**
 * 練習のタイム入力（練習記録の「入力イメージ」）。2本目以降は「78」と打つだけで 47.8 になる様子を、スクロール量 q に合わせて見せる。
 *
 * 画面は apps/mobile/screens/PracticeTimeFormScreen.tsx の寸法・色・文言を写したHTML。
 * 「78 → 47.8」は packages/shared/utils/quickTimeCell.ts と同じ挙動（十の位が先に入り、小数点は自動で付く）。
 * アプリ側が変わったら、ここの timeForm() と CELLS を合わせて直す。
 */
import { chrome, clamp, keypad, ramp, smooth } from './kit.js';

const TIMES = [48.2, 47.8, 47.5, 47.6, 47.1, 46.8];
/** 打ち始める q と、1本にかける長さ。文言で説明している2本目だけ、ゆっくり見せる */
const FROM = .06, LEN = [.13, .25, .10, .08, .07, .07], KB_OUT = [.80, .87];
let at = FROM;
/** shown は、k 個目のキーまで打ったときの表示（「4」→「47.」→「47.8」） */
export const CELLS = TIMES.map((v, j) => { const text = v.toFixed(1), c = { j, text, typed: j ? text.slice(1).replace('.', '') : text, shown: (k) => (j && k ? text.slice(0, k + 2) : text.slice(0, j ? 1 : k)), from: at, len: LEN[j] }; at += LEN[j]; return c; });
const END = at;
const mean = (a) => (a.reduce((x, y) => x + y, 0) / a.length).toFixed(2);

export const timeForm = () => `<div class="sc top gy tf"><b>タイム入力</b><p>1セット × ${TIMES.length}本のタイムを入力してください</p>
  <div class="tf1"><p><b>セット 1</b><span class="tav"></span></p><div>${TIMES.map((_, j) => `<label>${j + 1}本目<span class="ph">2.00.00</span></label>`).join('')}</div></div>
  <div class="tf2"><p>全体平均:<b class="all"></b></p><p>最速:<b class="top1"></b></p></div><div class="tf3"><span>キャンセル</span><span>保存</span></div></div>${chrome('タイム入力')}${keypad(true)}`;

/** still（動きを減らす設定）では、打ち終わった姿だけを見せる */
export function drawTyping(view, q, still) {
  const p = still ? 1 : q, $ = (s) => view.querySelector(s), text = (n, v) => { if (n.textContent !== v) n.textContent = v; };
  let n = -1; CELLS.forEach((c, i) => { if (p >= c.from) n = i; });
  const typing = n >= 0 && p < END, c = CELLS[Math.max(0, n)], r = n < 0 ? 0 : clamp((p - c.from) / c.len), u = ramp(r, .16, .62) * c.typed.length, fixed = r > .76;
  view.querySelectorAll('.tf label span').forEach((e, i) => {
    const done = i < n || (i === n && fixed), now = i === n && !done, part = now ? CELLS[i].shown(Math.floor(u + .001)) : '';
    text(e, done ? CELLS[i].text : part || '2.00.00'); e.classList.toggle('ph', !done && !part); e.classList.toggle('fo', now); e.classList.toggle('pop', typing && i === n && done);
  });
  const key = typing && u > 0 && u < c.typed.length && u % 1 < .7 ? c.typed[Math.floor(u)] : '';
  view.querySelectorAll('.kb span').forEach((b) => b.classList.toggle('hit', b.dataset.k === key));
  const next = $('.kb p b'); next.classList.toggle('hit', typing && fixed && r < .95); text(next, n === CELLS.length - 1 ? '完了' : '次へ');
  const got = TIMES.slice(0, Math.max(0, n + (fixed ? 1 : 0))), avg = got.length ? mean(got) : '';
  text($('.tav'), avg ? `平均: ${avg} (${got.length}本)` : '未入力'); text($('.all'), avg || '未入力'); text($('.top1'), avg ? Math.min(...got).toFixed(2) : '未入力');
  $('.kb').style.setProperty('--y', smooth(ramp(p, ...KB_OUT)).toFixed(3));
}
