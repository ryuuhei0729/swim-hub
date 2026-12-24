/**
 * 代理入力の場面（チーム練習）。手元の記録 → コーチの画面（入力済み） → 選手それぞれの画面。
 *
 * 入力画面は apps/mobile/screens/TeamPracticeLogBulkFormScreen.tsx の寸法・色・文言をそのまま写したHTML。
 * アプリ側が変わったら、ここの screen() を合わせて直す。文言は T（LpMount.tsx の LpText）から取る。
 */
import { ramp, smooth, ease, seg, chrome, mountScene } from './kit.js';

const DAY = '2026-06-13';
const MENU = { dist: 50, reps: 3, sets: 1, min: 1, sec: 30 };
// 手元の紙に見える名前と数字は、画像（T.demo.img.clip）に焼き込んである。ここと T.demo.swimmers を変えたら画像も直す
const TIMES = [[48.2, 47.8, 46.8], [44.1, 43.8, 43.2], [42.0, 41.6, 40.8]];
const avg = (t) => (t.reduce((a, b) => a + b, 0) / t.length).toFixed(2);

/** 場面の区切り（0..1）。タイムは入力済みで、打つ様子は見せない（打つ様子は typing.js） */
const TIMING = { rise: [.10, .30], link: [.27, .44], save: .53, toast: [.555, .70], move: [.68, .84], cards: .76 };
const STILLS = [.03, .46, .60, .985];

export const users = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>';
const step = (label, v, req) => `<div><small>${label}${req ? ' <q>*</q>' : ''}</small><div class="np"><span>−</span><b>${v}</b><span>＋</span></div></div>`;
/** 写真の紙に重ねる、見えない表。行の位置だけを使う（線をつなぐ・囲む）ので、文字は言語で変えない */
export const paper = () => `<p class="pt">6/13</p><p class="ps"><i class="mm">${MENU.dist}m × ${MENU.reps}  ${MENU.min}'${MENU.sec}"　Fr</i></p>
  <table><thead><tr><th>-</th>${[1, 2, 3].map((n) => `<th>${n}</th>`).join('')}</tr></thead><tbody>${TIMES.map((times) => `<tr><td><i>-</i></td>${times.map((t) => `<td><i class="tm">${t.toFixed(1)}</i></td>`).join('')}</tr>`).join('')}${'<tr><td>&nbsp;</td><td></td><td></td><td></td></tr>'.repeat(4)}</tbody></table>`;
const screen = ({ app, demo }) => { const w = app.form, x = app.proxy; return `<div class="sc"><div class="bd">
    <div class="ch"><b class="h">${x.title}</b><span class="d">${x.lead}</span><span class="d pl">${demo.pools.city}</span></div>
    <div class="ts"><span class="a">${w.menu1}<em>×</em></span><span class="add">＋ ${w.addMenu}</span></div>
    <div class="pn">
      <div class="fl"><small>${w.tags}</small><span class="tag">${demo.tags.goalSet}<em>×</em></span></div>
      <div class="fl"><small>${w.stroke} <q>*</q></small>${seg(['Fr', 'Br', 'Ba', 'Fly'].map((s) => app.strokes[s]), app.strokes.Fr, 'st')}${seg(['Swim', 'Pull', 'Kick'], 'Swim', 'ct')}</div>
      <div class="fl"><small>${w.distance} <q>*</q></small>${seg(['25', '50', '100', '200', w.other], '50', 'ds')}</div>
      <div class="rw">${step(w.reps, MENU.reps, 1)}${step(w.sets, MENU.sets, 1)}</div>
      <div class="rw">${step(w.min, MENU.min)}${step(w.sec, MENU.sec)}</div>
      <div class="fl"><small>${x.members}</small><span class="sel">${users}${x.select}</span><span class="d cnt">${x.selected}</span></div>
      <div class="ms"><b class="sh">${x.summary}</b>${TIMES.map((times, i) => `<div class="mc"><b>${demo.swimmers[i]}</b><u>${app.practice.sets[0]}</u><div class="rp">${times.map((t, j) => `<div><span>${app.practice.reps[j]}</span><span class="in">${t.toFixed(1)}</span></div>`).join('')}</div></div>`).join('')}</div>
    </div></div></div>
  ${chrome(x.header, app.back)}
  <div class="ft"><span class="cx">${app.cancel}</span><span class="sv">${x.save}</span></div>
  <div class="ok"><i>✓</i>${app.saved}</div>`; };
const card = ({ app, demo }, times, i) => `<li${i ? '' : ' class="me"'}><p>${demo.captions.screenOf.replace('{name}', demo.swimmers[i])}</p><div class="rc"><div class="dt"><b>${app.dates[DAY].d}</b><span>${app.dates[DAY].w}</span></div><div><b>${demo.practices.afternoon}<small> · ${demo.pools.city}</small></b><p class="ml"><span>${MENU.dist}m × ${MENU.reps}<small> @${MENU.min}'${MENU.sec}" ${app.strokes.Fr}</small></span><small>${app.list.average}</small><strong>${avg(times)}</strong></p><em>${demo.tags.goalSet}</em></div></div></li>`;

export const mountRelay = (root, signal, mq, T) => mountScene(root.querySelector('.relay'), { stills: STILLS, setup: (kit) => setup(kit, T) }, signal, mq);

function setup({ pin, $, $$, set, box, narrow, threads, curve, dash, beat }, T) {
  $('.paper').innerHTML = paper(); $('.ui').innerHTML = screen(T); $('.got').innerHTML = TIMES.map((times, i) => card(T, times, i)).join('');
  const paths = threads(TIMES.length), ui = $('.ui'), body = $('.bd'), rows = $$('.paper tbody tr').slice(0, TIMES.length), blocks = $$('.mc'), cards = $$('.got li'), el = { sv: $('.sv'), ok: $('.ok') };
  /** 選手ごとのタイムの欄が見える所まで、画面を送っておく */
  let y = 0; const fit = () => { y = Math.max(0, body.offsetHeight - (846 - 112 - 98)); };
  function draw(p) {
    const nw = narrow(), rise = ease(ramp(p, ...TIMING.rise)), move = ease(ramp(p, ...TIMING.move));
    set(pin, '--r', rise.toFixed(4)); set(pin, '--m', move.toFixed(4)); set(pin, '--s', rise.toFixed(4));
    beat(p < .48 ? 0 : p < .75 ? 1 : 2);
    set(body, 'transform', `translate3d(0,${(-y).toFixed(1)}px,0)`);
    set(el.sv, '.hit', p > TIMING.save && p < TIMING.save + .025); set(el.ok, '.on', p > TIMING.toast[0] && p < TIMING.toast[1]);

    /* 線: 手元のメモの行 → 選手の欄、保存 → それぞれの画面 */
    const back = p > TIMING.cards - .02, h = box(ui.parentElement);
    rows.forEach((r, i) => {
      const link = smooth(ramp(p, TIMING.link[0] + i * .03, TIMING.link[1] - .06 + i * .03)), g = smooth(ramp(p, TIMING.cards - .01 + i * .025, TIMING.cards + .08 + i * .025));
      set(r, '.done', link > .9); set(cards[i], '--c', smooth(ramp(p, TIMING.cards + i * .025 + .03, TIMING.cards + i * .025 + .11)).toFixed(3));
      if (!back) {
        // スマホは、メモに端末が重なる並びなので、線は引かない
        if (!nw) { const a = box(r), b = box(blocks[i]); curve(paths[i], { x: a.r + 6, y: a.y }, { x: b.l, y: b.y }); }
        dash(paths[i], smooth(ramp(p, TIMING.save - .05, TIMING.save)), nw ? 0 : link); return;
      }
      const b = box(cards[i].lastElementChild), y0 = h.t + 4, x0 = h.x + (i - 1) * 18, g0 = 5 + i * 3.2;
      if (nw) paths[i].setAttribute('d', `M${x0} ${y0}C${x0} ${y0 - 34} ${g0} ${y0 - 6} ${g0} ${y0 - 52}L${g0} ${b.y + 14}Q${g0} ${b.y} ${b.l + 1} ${b.y}`); else curve(paths[i], { x: h.r, y: h.y + (i - 1) * 18 }, { x: b.l, y: b.y });
      dash(paths[i], 0, g);
    });
  }
  return { fit, draw };
}
