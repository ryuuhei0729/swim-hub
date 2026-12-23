/**
 * 代理入力の場面（チーム練習）。手元の記録 → コーチの画面 → 選手それぞれの画面。
 *
 * 入力画面は apps/mobile/screens/TeamPracticeLogBulkFormScreen.tsx の寸法・色・文言をそのまま写したHTML。
 * 「78 → 47.8」は packages/shared/utils/quickTimeCell.ts と同じ挙動（十の位が先に入り、小数点は自動で付く）。
 * アプリ側が変わったら、ここの screen() と CELLS を合わせて直す。
 */
import { clamp, lerp, ramp, smooth, ease, seg, chrome, keypad, mountScene } from './kit.js';

const DAY = { date: '6/13（土）', d: '13', w: '土', title: '午後練', place: '市民プール' };
const MENU = { dist: 50, reps: 3, sets: 1, min: 1, sec: 30, style: '自由形', tag: 'ゴールセット' };
// 手元の紙に見える名前と数字は img/clip.webp に焼き込んである。ここを変えたら画像も直す
const SWIMMERS = [
  { name: '佐藤陽太', times: [48.2, 47.8, 46.8] },
  { name: '橋本美咲', times: [44.1, 43.8, 43.2] },
  { name: '加藤奏太', times: [42.0, 41.6, 40.8] },
];
const avg = (t) => (t.reduce((a, b) => a + b, 0) / t.length).toFixed(2);

/** 場面の区切り（0..1） */
const T = { rise: [.07, .15], form: [.17, .35], down: [.355, .405], slow: .415, slowEach: .052, fastEach: .021, kbOut: [.705, .73], save: .742, toast: [.758, .835], move: [.835, .905], cards: .87 };
// 打つ順番。選手ごとの1本目は全部の数字、2本目以降は直前の十の位が先に入るので「78」のように短く打てる。
// shown は、k 個目のキーまで打ったときの表示（「4」→「47.」→「47.8」）
let at = T.slow;
export const CELLS = SWIMMERS.flatMap((s, i) => s.times.map((v, j) => {
  const text = v.toFixed(1), len = i === 0 ? T.slowEach : T.fastEach, c = { i, j, text, typed: j ? text.slice(1).replace('.', '') : text, shown: (k) => (j && k ? text.slice(0, k + 2) : text.slice(0, j ? 1 : k)), from: at, len }; at += len; return c;
}));
const TYPED = at;
const STILLS = [.03, .30, .47, .515, .60, .775, .985];

export const users = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>';
const step = (label, k, req) => `<div><small>${label}${req ? ' <q>*</q>' : ''}</small><div class="np"><span>−</span><b data-n="${k}"></b><span data-p="${k}">＋</span></div></div>`;
export const paper = () => `<p class="pt">${DAY.date}　練習メモ</p><p class="ps"><i class="mm">${MENU.dist}m × ${MENU.reps}本　${MENU.min}'${MENU.sec}"　Fr</i></p>
  <table><thead><tr><th>氏名</th>${[1, 2, 3].map((n) => `<th>${n}本目</th>`).join('')}</tr></thead><tbody>${SWIMMERS.map((s) => `<tr><td><i>${s.name}</i></td>${s.times.map((t) => `<td><i class="tm">${t.toFixed(1)}</i></td>`).join('')}</tr>`).join('')}${'<tr><td>&nbsp;</td><td></td><td></td><td></td></tr>'.repeat(4)}</tbody></table>`;
const screen = () => `<div class="sc"><div class="bd">
    <div class="ch"><b class="h">チーム練習ログを追加</b><span class="d">練習参加者の記録を代理で一括入力できます</span><span class="d pl">${DAY.place}</span></div>
    <div class="ts"><span class="a">メニュー 1<em>×</em></span><span class="add">＋ メニューを追加</span></div>
    <div class="pn">
      <div class="fl"><small>タグ</small><span class="tag">${MENU.tag}<em>×</em></span></div>
      <div class="fl"><small>種目 <q>*</q></small>${seg(['自由形', '平泳ぎ', '背泳ぎ', 'バタフライ'], '自由形', 'st')}${seg(['Swim', 'Pull', 'Kick'], 'Swim', 'ct')}</div>
      <div class="fl"><small>距離(m) <q>*</q></small>${seg(['25', '50', '100', '200', 'その他'], '', 'ds')}</div>
      <div class="rw">${step('本数', 'reps', 1)}${step('セット数', 'sets', 1)}</div>
      <div class="rw">${step('サークル(分)', 'min')}${step('サークル(秒)', 'sec')}</div>
      <div class="fl"><small>対象ユーザー</small><span class="sel">${users}ユーザーを選択</span><span class="d cnt"></span></div>
      <div class="ms"><b class="sh">${MENU.sets}セット × ${MENU.reps}本 = ${MENU.sets * MENU.reps}本のタイム入力</b>${SWIMMERS.map((s) => `<div class="mc"><b>${s.name}</b><u>1セット目</u><div class="rp">${s.times.map((_, j) => `<div><span>${j + 1}本目</span><span class="in ph">2.00.00</span></div>`).join('')}</div></div>`).join('')}</div>
    </div></div></div>
  ${chrome('練習記録')}
  <div class="ft"><span class="cx">キャンセル</span><span class="sv">チーム練習ログを保存</span></div>
  ${keypad(true)}
  <div class="ok"><i>✓</i>保存しました</div>`;
const card = (s, i) => `<li${i ? '' : ' class="me"'}><p>${s.name}さんの画面</p><div class="rc"><div class="dt"><b>${DAY.d}</b><span>${DAY.w}</span></div><div><b>${DAY.title}<small> · ${DAY.place}</small></b><p class="ml"><span>${MENU.dist}m × ${MENU.reps}<small> @${MENU.min}'${MENU.sec}" ${MENU.style}</small></span><small>平均</small><strong>${avg(s.times)}</strong></p><em>${MENU.tag}</em></div></div></li>`;

export const mountRelay = (root, signal, mq) => mountScene(root.querySelector('.relay'), { stills: STILLS, setup }, signal, mq);

function setup({ pin, $, $$, set, box, narrow, threads, curve, dash, beat, top }) {
  $('.paper').innerHTML = paper(); $('.ui').innerHTML = screen(); $('.got').innerHTML = SWIMMERS.map(card).join('');
  const paths = threads(1 + SWIMMERS.length), ui = $('.ui'), body = $('.bd'), rows = $$('.paper tbody tr'), marks = $$('.paper .tm'), inputs = $$('.mc .in'), blocks = $$('.mc'), keys = $$('.kb span'), cards = $$('.got li'), dist = $$('[data-g=ds] span');
  const el = { ms: $('.ms'), menu: $('.mm'), form: $('[data-g=ds]'), cnt: $('.cnt'), sel: $('.sel'), sv: $('.sv'), ok: $('.ok'), kb: $('.kb'), next: $('.kb p b'), ft: $('.ft') };
  const num = Object.fromEntries($$('[data-n]').map((n) => [n.dataset.n, n])), plus = Object.fromEntries($$('[data-p]').map((n) => [n.dataset.p, n]));
  let tops = null;
  const fit = () => {
    const y = (n) => top(n, body);
    tops = { form: y($('.ts')) - 14, dist: y(el.form) - 60, user: y(el.sel) - 190, blocks: blocks.map((b) => y(b) - 12) };
  };
  function draw(p) {
    const nw = narrow(), rise = ease(ramp(p, ...T.rise)), move = ease(ramp(p, ...T.move));
    set(pin, '--r', rise.toFixed(4)); set(pin, '--m', move.toFixed(4)); set(pin, '--s', smooth(ramp(p, .70, .735)).toFixed(4));
    beat(p < .375 ? 0 : p < .712 ? 1 : p < .85 ? 2 : 3);

    /* メニューをつくる */
    const f = ramp(p, ...T.form), on = (a) => f >= a, tap = (a) => f > a && f < a + .055;
    dist.forEach((d) => set(d, '.a', d.textContent === (on(.12) ? '50' : '100')));
    set(num.reps, 'text', on(.36) ? '3' : on(.30) ? '2' : on(.24) ? '1' : '4'); set(num.reps, '.ph', !on(.24)); set(plus.reps, '.hit', tap(.24) || tap(.30) || tap(.36));
    set(num.sets, 'text', '1');
    set(num.min, 'text', on(.48) ? '1' : '--'); set(num.min, '.ph', !on(.48)); set(plus.min, '.hit', tap(.48));
    set(num.sec, 'text', on(.72) ? '30' : on(.66) ? '20' : on(.60) ? '10' : '--'); set(num.sec, '.ph', !on(.60)); set(plus.sec, '.hit', tap(.60) || tap(.66) || tap(.72));
    set(el.sel, '.hit', tap(.86)); set(el.cnt, 'text', `${on(.92) ? SWIMMERS.length : 0}名選択中`); set(el.ms, '.no', !on(.92));

    /* 続けて打つ */
    let n = -1; for (let i = 0; i < CELLS.length; i++) if (p >= CELLS[i].from) n = i;
    const typing = n >= 0 && p < TYPED + .012, c = CELLS[Math.max(0, n)], q = n < 0 ? 0 : clamp((p - c.from) / c.len);
    inputs.forEach((e, i) => {
      const s = CELLS[i], done = i < n || (i === n && q > .74), part = i === n && !done ? s.shown(Math.floor(ramp(q, .16, .60) * s.typed.length + .001)) : '';
      set(e, 'text', done ? s.text : part || '2.00.00'); set(e, '.ph', !done && !part); set(e, '.fo', typing && i === n && !done); set(e, '.pop', i === n && done && typing);
    });
    const u = ramp(q, .16, .60) * c.typed.length, hit = typing && u > 0 && u < c.typed.length && u % 1 < .7 ? c.typed[Math.floor(u)] : '';
    keys.forEach((b) => set(b, '.hit', b.dataset.k === hit)); set(el.next, '.hit', typing && q > .74 && q < .94);
    marks.forEach((m, i) => { set(m.parentElement, '.now', typing && i === n); }); rows.slice(0, SWIMMERS.length).forEach((r, i) => set(r, '.done', n > i * 3 + 2 || (n === i * 3 + 2 && q > .74)));
    set(el.menu, '.now', p > T.form[0] - .01 && p < T.down[0]);

    /* 画面のスクロール */
    const kb = smooth(ramp(p, T.down[1] - .02, T.down[1])) * (1 - smooth(ramp(p, ...T.kbOut)));
    let y = nw ? lerp(tops.form + 100, tops.user, smooth(ramp(f, .1, .85))) : tops.form;
    y = lerp(y, tops.blocks[0], ease(ramp(p, ...T.down)));
    for (let i = 1; i < SWIMMERS.length; i++) y = lerp(y, tops.blocks[i] - (nw ? 0 : 60), smooth(ramp(p, CELLS[i * 3].from - .008, CELLS[i * 3].from + .004)));
    const room = 846 - 112 - lerp(98, 291 + 44 + 82, kb); y = clamp(y, 0, Math.max(0, body.offsetHeight - (nw ? lerp(330, room, smooth(ramp(p, .70, .735)) * (1 - move)) : room)));
    set(body, 'transform', `translate3d(0,${(-y).toFixed(1)}px,0)`);
    set(el.kb, '--y', (1 - kb).toFixed(3)); set(el.ft, '--y', kb.toFixed(3));
    set(el.sv, '.hit', p > T.save && p < T.save + .014); set(el.ok, '.on', p > T.toast[0] && p < T.toast[1]);
    cards.forEach((e, i) => set(e, '--c', smooth(ramp(p, T.cards + i * .016 + .015, T.cards + i * .016 + .055)).toFixed(3)));

    /* 線: 手元のメモ → 入力欄、保存 → それぞれの画面 */
    // 隣のマスに重ならないよう、線は行の右端から出て、入力欄の列の外側へ入る
    const join = (a, b, edge, s, t) => {
      if (nw) { const top = box(ui.parentElement).t, x = a.r + 4, m = box(rows[0]).r + 14; paths[0].setAttribute('d', `M${x} ${a.y}C${m + 14} ${a.y - 4} ${m + 12} ${lerp(a.y, top, .6)} ${m - 4} ${top + 26}S${b.x} ${b.t - 60} ${b.x} ${b.t}`); }
      else curve(paths[0], { x: a.r + 6, y: a.y }, { x: edge, y: b.y });
      dash(paths[0], s, t);
    };
    if (p > T.form[0] - .01 && p < T.down[0] + .01) join(box(el.menu), box(el.form), box(el.form).l, nw ? smooth(ramp(f, .2, .34)) : smooth(ramp(p, T.down[0] - .02, T.down[0])), smooth(ramp(f, 0, .12)));
    else if (typing) join({ ...box(rows[c.i]), y: box(marks[n]).y }, box(inputs[n]), box(blocks[c.i]).l, c.i ? 0 : smooth(ramp(q, .80, 1)), c.i ? 1 : smooth(ramp(q, 0, .18)));
    else dash(paths[0], 0, 0);
    if (p > T.cards - .01) { const h = box(ui.parentElement); cards.forEach((e, i) => { const b = box(e.lastElementChild), g = smooth(ramp(p, T.cards - .005 + i * .016, T.cards + .04 + i * .016)), y0 = h.t + 4, x0 = h.x + (i - 1) * 18, g0 = 5 + i * 3.2;
      if (nw) paths[i + 1].setAttribute('d', `M${x0} ${y0}C${x0} ${y0 - 34} ${g0} ${y0 - 6} ${g0} ${y0 - 52}L${g0} ${b.y + 14}Q${g0} ${b.y} ${b.l + 1} ${b.y}`); else curve(paths[i + 1], { x: h.r, y: h.y + (i - 1) * 18 }, { x: b.l, y: b.y });
      dash(paths[i + 1], 0, g); }); } else for (let i = 1; i <= SWIMMERS.length; i++) dash(paths[i], 0, 0);
  }
  return { fit, draw };
}
