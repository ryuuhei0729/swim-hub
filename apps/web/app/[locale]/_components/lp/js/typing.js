/**
 * 練習記録の入力イメージ。メニュー（距離・本数・セット・サークル）を選び、タイムを打つまでを、スクロール量 q に合わせて見せる。
 *
 * 画面は apps/mobile/screens/PracticeTabFormScreen.tsx（練習ログのタブ）と PracticeTimeFormScreen.tsx の寸法・色・文言を写したHTML（「テンプレートから作成」と、説明を開くアイコンは省いた）。
 * 「78 → 47.8」は packages/shared/utils/quickTimeCell.ts と同じ挙動（十の位が先に入り、小数点は自動で付く。2セット目の1本目も、直前の1本から引き継ぐ）。
 * アプリ側が変わったら、ここの menuForm() timeForm() と CELLS を合わせて直す。文言は T（LpMount.tsx の LpText）から取る。
 */
import { chrome, clamp, keypad, ramp, seg, smooth } from './kit.js';

const REPS = 3, SETS = 2, TIMES = [48.2, 47.8, 47.5, 47.6, 47.1, 46.8];
/** メニューの入力 [押す q, 欄, 押した後の値]。押す前の値は、アプリの初めの値（タグなし・自由形・100m・4本・1セット・1分30秒）。種目は、言語によらないコードで書く */
export const TAPS = [[.02, 'tag', ''], [.07, 'st', 'Br'], [.12, 'ds', '50'], [.17, 'reps', '3'], [.22, 'sets', '2'], [.27, 'sec', '40'], [.33, 'time', '']];
const FIRST = { st: 'Fr', ds: '100', reps: '4', sets: '1', sec: '30' }, TAP = .03, KB_OUT = [.92, .96];
/** chosen はメニューを選び終えた q、push はタイム入力の画面が入る間 */
export const INPUT = { chosen: .31, push: [.36, .43] };
/** 打ち始める q と、1本にかける長さ。文言で説明している2本目だけ、ゆっくり見せる */
const FROM = .45, LEN = [.07, .17, .06, .05, .05, .05];
let at = FROM;
/** shown は、k 個目のキーまで打ったときの表示（「4」→「47.」→「47.8」） */
export const CELLS = TIMES.map((v, j) => { const text = v.toFixed(1), c = { j, text, typed: j ? text.slice(1).replace('.', '') : text, shown: (k) => (j && k ? text.slice(0, k + 2) : text.slice(0, j ? 1 : k)), from: at, len: LEN[j] }; at += LEN[j]; return c; });
const END = at;
const mean = (a) => (a.reduce((x, y) => x + y, 0) / a.length).toFixed(2);

const STROKES = ['Fr', 'Br', 'Ba', 'Fly'];
const step = (label, k, v, side, req) => `<div><small>${label}${req ? ' <q>*</q>' : ''}</small><div class="np"><span${side < 0 ? ` data-t="${k}"` : ''}>−</span><b${side ? ` data-v="${k}"` : ''}>${v}</b><span${side > 0 ? ` data-t="${k}"` : ''}>＋</span></div></div>`;
const clock = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>';
const menuForm = ({ app: { form: w, strokes, back }, demo }) => `<div class="sc mf"><div class="tabs green"><span>${w.tabs[0]}</span><span class="a">${w.tabs[1]}</span></div><div class="bd">
    <div class="ts"><span class="a">${w.menu1}<em>×</em></span><span class="add">＋ ${w.addMenu}</span></div>
    <div class="pn">
      <div class="fl"><small>${w.tags}</small><span class="tag0" data-t="tag">＋ ${w.addTag}</span><span class="tag">${demo.tags.goalSet}<em>×</em></span></div>
      <div class="fl"><small>${w.stroke} <q>*</q></small>${seg(STROKES.map((s) => strokes[s]), strokes[FIRST.st], 'st')}${seg(['Swim', 'Pull', 'Kick'], 'Swim', 'ct')}</div>
      <div class="fl"><small>${w.distance} <q>*</q></small>${seg(['25', '50', '100', '200', w.other], FIRST.ds, 'ds')}</div>
      <div class="rw">${step(w.reps, 'reps', FIRST.reps, -1, 1)}${step(w.sets, 'sets', FIRST.sets, 1, 1)}</div>
      <div class="rw">${step(w.min, 'min', '1', 0)}${step(w.sec, 'sec', FIRST.sec, 1)}</div>
      <div class="fl"><small>${w.times}</small><span class="tbt" data-t="time">${clock}${w.enterTimes}</span></div>
    </div></div></div>${chrome(w.title, back)}<div class="ft"><span class="cx line">${w.back}</span><span class="sv">${w.saveClose}</span></div>`;
const timeForm = ({ app }) => { const w = app.input; return `<div class="sc top gy tf"><b>${w.title}</b><p>${w.lead}</p>
  ${Array.from({ length: SETS }, (_, s) => `<div class="tf1"><p><b>${w.sets[s]}</b><span class="tav"></span></p><div>${Array.from({ length: REPS }, (_, r) => `<label>${app.practice.reps[r]}<span class="ph">2.00.00</span></label>`).join('')}</div></div>`).join('')}
  <div class="tf2"><p>${w.average}<b class="all"></b></p><p>${w.fastest}<b class="top1"></b></p></div><div class="tf3"><span>${app.cancel}</span><span>${app.save}</span></div></div>${chrome(w.header, app.back)}${keypad(w.next)}`; };
/** メニューの入力に、タイム入力の画面を重ねる。右から入る（--g） */
export const inputForm = (T) => `${menuForm(T)}<div class="push">${timeForm(T)}</div>`;

/** 返すのは、いま打っている1本と、その欄の表示 */
export function drawInput(view, p, { app: { input: w, strokes } }) {
  const $ = (s) => view.querySelector(s), label = (k, v) => (k === 'st' ? strokes[v] : v), text = (n, v) => { if (n.textContent !== v) n.textContent = v; };
  for (const [t, k, v] of TAPS) {
    const on = p >= t + TAP / 2, hit = p >= t && p < t + TAP;
    if (FIRST[k] && k.length === 2) view.querySelectorAll(`[data-g=${k}] span`).forEach((e) => e.classList.toggle('a', e.textContent === label(k, on ? v : FIRST[k])));
    else { $(`[data-t=${k}]`).classList.toggle('hit', hit); if (k === 'tag') $('.mf').classList.toggle('tagged', on); else if (v) text($(`[data-v=${k}]`), on ? v : FIRST[k]); }
  }
  $('.push').style.setProperty('--g', smooth(ramp(p, ...INPUT.push)).toFixed(4));

  let n = -1; CELLS.forEach((c, i) => { if (p >= c.from) n = i; });
  const typing = n >= 0 && p < END, c = CELLS[Math.max(0, n)], r = n < 0 ? 0 : clamp((p - c.from) / c.len), u = ramp(r, .16, .62) * c.typed.length, fixed = r > .76;
  view.querySelectorAll('.tf label span').forEach((e, i) => {
    const done = i < n || (i === n && fixed), now = i === n && !done, part = now ? CELLS[i].shown(Math.floor(u + .001)) : '';
    text(e, done ? CELLS[i].text : part || '2.00.00'); e.classList.toggle('ph', !done && !part); e.classList.toggle('fo', now); e.classList.toggle('pop', typing && i === n && done);
  });
  const key = typing && u > 0 && u < c.typed.length && u % 1 < .7 ? c.typed[Math.floor(u)] : '';
  view.querySelectorAll('.kb span').forEach((b) => b.classList.toggle('hit', b.dataset.k === key));
  const next = $('.kb p b'); next.classList.toggle('hit', typing && fixed && r < .95); text(next, n === CELLS.length - 1 ? w.done : w.next);
  const got = TIMES.slice(0, Math.max(0, n + (fixed ? 1 : 0)));
  view.querySelectorAll('.tav').forEach((e, s) => { const a = got.slice(s * REPS, (s + 1) * REPS); text(e, a.length ? w.setAverage.replace('{avg}', mean(a)).replace('{count}', a.length) : w.none); });
  text($('.all'), got.length ? mean(got) : w.none); text($('.top1'), got.length ? Math.min(...got).toFixed(2) : w.none);
  $('.kb').style.setProperty('--y', smooth(ramp(p, ...KB_OUT)).toFixed(3));
  return { cell: n < 0 ? null : c, shown: n < 0 ? '' : fixed ? c.text : c.shown(Math.floor(u + .001)) };
}
