/**
 * 代理入力の場面（チーム練習）。手元の記録 → コーチの画面（入力済み） → 選手それぞれの画面。
 *
 * 入力画面は apps/mobile/screens/TeamPracticeLogBulkFormScreen.tsx の寸法・色・文言をそのまま写したHTML。
 * アプリ側が変わったら、ここの screen() を合わせて直す。
 */
import { ramp, smooth, ease, seg, chrome, mountScene } from './kit.js';

const DAY = { date: '6/13（土）', d: '13', w: '土', title: '午後練', place: '市民プール' };
const MENU = { dist: 50, reps: 3, sets: 1, min: 1, sec: 30, style: '自由形', tag: 'ゴールセット' };
// 手元の紙に見える名前と数字は img/clip.webp に焼き込んである。ここを変えたら画像も直す
const SWIMMERS = [
  { name: '佐藤陽太', times: [48.2, 47.8, 46.8] },
  { name: '橋本美咲', times: [44.1, 43.8, 43.2] },
  { name: '加藤奏太', times: [42.0, 41.6, 40.8] },
];
const avg = (t) => (t.reduce((a, b) => a + b, 0) / t.length).toFixed(2);

/** 場面の区切り（0..1）。タイムは入力済みで、打つ様子は見せない（打つ様子は typing.js） */
const T = { rise: [.10, .30], link: [.27, .44], save: .53, toast: [.555, .70], move: [.68, .84], cards: .76 };
const STILLS = [.03, .46, .60, .985];

export const users = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>';
const step = (label, v, req) => `<div><small>${label}${req ? ' <q>*</q>' : ''}</small><div class="np"><span>−</span><b>${v}</b><span>＋</span></div></div>`;
export const paper = () => `<p class="pt">${DAY.date}　練習メモ</p><p class="ps"><i class="mm">${MENU.dist}m × ${MENU.reps}本　${MENU.min}'${MENU.sec}"　Fr</i></p>
  <table><thead><tr><th>氏名</th>${[1, 2, 3].map((n) => `<th>${n}本目</th>`).join('')}</tr></thead><tbody>${SWIMMERS.map((s) => `<tr><td><i>${s.name}</i></td>${s.times.map((t) => `<td><i class="tm">${t.toFixed(1)}</i></td>`).join('')}</tr>`).join('')}${'<tr><td>&nbsp;</td><td></td><td></td><td></td></tr>'.repeat(4)}</tbody></table>`;
const screen = () => `<div class="sc"><div class="bd">
    <div class="ch"><b class="h">チーム練習ログを追加</b><span class="d">練習参加者の記録を代理で一括入力できます</span><span class="d pl">${DAY.place}</span></div>
    <div class="ts"><span class="a">メニュー 1<em>×</em></span><span class="add">＋ メニューを追加</span></div>
    <div class="pn">
      <div class="fl"><small>タグ</small><span class="tag">${MENU.tag}<em>×</em></span></div>
      <div class="fl"><small>種目 <q>*</q></small>${seg(['自由形', '平泳ぎ', '背泳ぎ', 'バタフライ'], '自由形', 'st')}${seg(['Swim', 'Pull', 'Kick'], 'Swim', 'ct')}</div>
      <div class="fl"><small>距離(m) <q>*</q></small>${seg(['25', '50', '100', '200', 'その他'], '50', 'ds')}</div>
      <div class="rw">${step('本数', MENU.reps, 1)}${step('セット数', MENU.sets, 1)}</div>
      <div class="rw">${step('サークル(分)', MENU.min)}${step('サークル(秒)', MENU.sec)}</div>
      <div class="fl"><small>対象ユーザー</small><span class="sel">${users}ユーザーを選択</span><span class="d cnt">${SWIMMERS.length}名選択中</span></div>
      <div class="ms"><b class="sh">${MENU.sets}セット × ${MENU.reps}本 = ${MENU.sets * MENU.reps}本のタイム入力</b>${SWIMMERS.map((s) => `<div class="mc"><b>${s.name}</b><u>1セット目</u><div class="rp">${s.times.map((t, j) => `<div><span>${j + 1}本目</span><span class="in">${t.toFixed(1)}</span></div>`).join('')}</div></div>`).join('')}</div>
    </div></div></div>
  ${chrome('練習記録')}
  <div class="ft"><span class="cx">キャンセル</span><span class="sv">チーム練習ログを保存</span></div>
  <div class="ok"><i>✓</i>保存しました</div>`;
const card = (s, i) => `<li${i ? '' : ' class="me"'}><p>${s.name}さんの画面</p><div class="rc"><div class="dt"><b>${DAY.d}</b><span>${DAY.w}</span></div><div><b>${DAY.title}<small> · ${DAY.place}</small></b><p class="ml"><span>${MENU.dist}m × ${MENU.reps}<small> @${MENU.min}'${MENU.sec}" ${MENU.style}</small></span><small>平均</small><strong>${avg(s.times)}</strong></p><em>${MENU.tag}</em></div></div></li>`;

export const mountRelay = (root, signal, mq) => mountScene(root.querySelector('.relay'), { stills: STILLS, setup }, signal, mq);

function setup({ pin, $, $$, set, box, narrow, threads, curve, dash, beat }) {
  $('.paper').innerHTML = paper(); $('.ui').innerHTML = screen(); $('.got').innerHTML = SWIMMERS.map(card).join('');
  const paths = threads(SWIMMERS.length), ui = $('.ui'), body = $('.bd'), rows = $$('.paper tbody tr').slice(0, SWIMMERS.length), blocks = $$('.mc'), cards = $$('.got li'), el = { sv: $('.sv'), ok: $('.ok') };
  /** 選手ごとのタイムの欄が見える所まで、画面を送っておく */
  let y = 0; const fit = () => { y = Math.max(0, body.offsetHeight - (846 - 112 - 98)); };
  function draw(p) {
    const nw = narrow(), rise = ease(ramp(p, ...T.rise)), move = ease(ramp(p, ...T.move));
    set(pin, '--r', rise.toFixed(4)); set(pin, '--m', move.toFixed(4)); set(pin, '--s', rise.toFixed(4));
    beat(p < .48 ? 0 : p < .69 ? 1 : 2);
    set(body, 'transform', `translate3d(0,${(-y).toFixed(1)}px,0)`);
    set(el.sv, '.hit', p > T.save && p < T.save + .025); set(el.ok, '.on', p > T.toast[0] && p < T.toast[1]);

    /* 線: 手元のメモの行 → 選手の欄、保存 → それぞれの画面 */
    const back = p > T.cards - .02, h = box(ui.parentElement);
    rows.forEach((r, i) => {
      const link = smooth(ramp(p, T.link[0] + i * .03, T.link[1] - .06 + i * .03)), g = smooth(ramp(p, T.cards - .01 + i * .025, T.cards + .08 + i * .025));
      set(r, '.done', link > .9); set(cards[i], '--c', smooth(ramp(p, T.cards + i * .025 + .03, T.cards + i * .025 + .11)).toFixed(3));
      if (!back) {
        // スマホは、メモに端末が重なる並びなので、線は引かずにチェックだけを付ける
        if (!nw) { const a = box(r), b = box(blocks[i]); curve(paths[i], { x: a.r + 6, y: a.y }, { x: b.l, y: b.y }); }
        dash(paths[i], smooth(ramp(p, T.save - .05, T.save)), nw ? 0 : link); return;
      }
      const b = box(cards[i].lastElementChild), y0 = h.t + 4, x0 = h.x + (i - 1) * 18, g0 = 5 + i * 3.2;
      if (nw) paths[i].setAttribute('d', `M${x0} ${y0}C${x0} ${y0 - 34} ${g0} ${y0 - 6} ${g0} ${y0 - 52}L${g0} ${b.y + 14}Q${g0} ${b.y} ${b.l + 1} ${b.y}`); else curve(paths[i], { x: h.r, y: h.y + (i - 1) * 18 }, { x: b.l, y: b.y });
      dash(paths[i], 0, g);
    });
  }
  return { fit, draw };
}
