/**
 * 大会記録の場面。観客席から50m自由形を追いかけながら、15・25・35・50mのタイムを打つ。測る距離は、はじめから並んでいる。
 *
 * 入力画面は apps/mobile/screens/CompetitionTabFormScreen.tsx（レースレコードのタブ）の寸法・色・文言を写したHTML。
 * ラップ表は LapTimeDisplay.tsx、一覧の行は RecordListRows.tsx に合わせている。アプリが変わったら screen() と outcome() を直す。文言は T（LpMount.tsx の LpText）から取る。
 * 進んだ距離も時計も入力も p だけの関数なので、スクロールを戻せばレースも巻き戻る。水面のゆらぎと、腕と脚のゆっくりした動きだけは、止まっていても続く。
 */
import { clamp, lerp, ramp, smooth, ease, seg, chrome, keypad, mountScene } from './kit.js';
import { mountWater } from './surface.js';
import { Pool, Lens, laneY } from './pool.js';

const DAY = '2026-06-14';
const LANE = 4, BEST = 27.13;
/** 通過タイム [距離, 秒, 画面での時刻 p] */
const MARKS = [[15, 6.58, .390], [25, 12.21, .485], [35, 18.02, .580], [50, 26.91, .685]];
const LAST = MARKS.length - 1, GOAL = MARKS[LAST][1], SPLIT = Object.fromEntries(MARKS.map(([d, t]) => [d, t]));
/** ほかのレーンの速さ（自分を1とした所要時間の比） */
const PACE = [1.052, 1.031, 1.006, 1, 1.016, 1.024, 1.043, 1.066];

/** 場面の区切り。スクロール量 0..1 を FROM..1 に置き換えて使う（前にあった「測る距離を並べる」場面を外した分、FROM から始まる） */
const FROM = .145, TIMING = { rise: [.157, .225], start: .285, type: .066, kb: [.205, .235], kbOut: [.765, .79], lap: [.775, .825], all: .842, save: .885, move: [.900, .948], cards: .925 };
const STILLS = [.265, .54, .74, .87, .995].map((p) => (p - FROM) / (1 - FROM));

/** 行き過ぎない3次補間 */
function curve3(k) {
  const n = k.length, d = [], m = []; for (let i = 0; i < n - 1; i++) d.push((k[i + 1][1] - k[i][1]) / (k[i + 1][0] - k[i][0]));
  m[0] = d[0]; m[n - 1] = d[n - 2]; for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : 2 / (1 / d[i - 1] + 1 / d[i]);
  return (x) => { if (x <= k[0][0]) return k[0][1]; if (x >= k[n - 1][0]) return k[n - 1][1]; let i = 0; while (x > k[i + 1][0]) i++; const h = k[i + 1][0] - k[i][0], t = (x - k[i][0]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * k[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (3 * t2 - 2 * t3) * k[i + 1][1] + (t3 - t2) * h * m[i + 1]; };
}
const timeAt = curve3([[TIMING.start, 0], ...MARKS.map(([, t, p]) => [p, t]), [.745, 30.6]]);
const swumAt = curve3([[0, 0], [.55, .15], [1.5, 4.2], ...MARKS.map(([d, t]) => [t, d])]);
const fmt = (t) => (t >= 60 ? `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}` : t.toFixed(2));

const input = (cls, v) => `<span class="fi ph ${cls}">${v}</span>`;
const lapRow = (d) => `<tr><td>${d}m</td><td>${fmt(SPLIT[d])}</td><td>${fmt(SPLIT[d] - (SPLIT[d - 25] ?? 0))}</td></tr>`;
const allLap = MARKS.map(([d, t], i) => `<p><span>${i ? MARKS[i - 1][0] : 0}m - ${d}m</span><b>${fmt(t - (i ? MARKS[i - 1][1] : 0))}</b></p>`).join('');
const screen = ({ app }) => { const w = app.raceForm, r = app.race; return `<div class="sc"><div class="tabs"><span>${w.tabs[0]}</span><span>${w.tabs[1]}</span><span class="a">${w.tabs[2]}</span></div><div class="view"><div class="bd">
    <div class="ts blue"><span class="a">${w.record1}<em>×</em></span><span class="add">＋ ${w.add}</span></div>
    <div class="pn">
      <span class="pill">${w.best}: ${fmt(BEST)}</span>
      <div class="fl"><small>${w.event} <q>*</q></small>${seg(['50m', '100m', '200m', '400m', '800m'], '50m', 'ds')}${seg(STROKES.map(([s]) => app.strokes[s]), app.strokes.Fr, 'st')}</div>
      <span class="tm1"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="13.5" r="8"/><path d="M12 13.5V9M9.500 2h5"/></svg>${w.measure}</span>
      <div class="rt"><div><small>${w.time} <q>*</q></small>${input('time', '2.00.00')}</div><div class="re"><small>${w.reaction}</small>${input('', w.reactionHint)}</div><div class="rl"><small>${w.relay}</small><i></i></div></div>
      <div class="fl"><small>${w.split}</small><div class="ev"><span class="e25">${w.add25}</span><span>${w.add50}</span><span>${w.addOne}</span></div>
        <div class="sp">${MARKS.map(([d]) => `<p><span><b class="km">${d}</b><em>m</em></span><b class="tv ph">2.00.00</b></p>`).join('')}</div>
        <div class="lp"><p class="lt"><span class="l1">${r.byDistance}</span><span class="l2">${r.allLap}</span></p><table><tr><th>${r.distance}</th><th>${r.split}</th><th>25m Lap</th></tr>${[25, 50].map(lapRow).join('')}</table><div class="al">${allLap}</div></div></div>
      <div class="fl"><small>${w.memo}</small><span class="fi ph memo">${w.memoHint}</span></div>
    </div></div></div></div>
  ${chrome(w.header, app.back)}
  <div class="ft"><span class="cx line">${app.form.back}</span><span class="sv">${app.form.saveClose}</span></div>
  ${keypad()}`; };

const STROKES = [['Fr', '#fff3c4', '#92400e'], ['Br', '#d1fae5', '#065f46'], ['Ba', '#fee2e2', '#991b1b'], ['Fly', '#dbeafe', '#1e40af']];
const TABLE = [['50m', fmt(BEST), '', '', '29.80'], ['100m', '58.34', '', '', ''], ['200m', '2:09.44', '', '', '']];
const outcome = ({ app, demo }) => `<li class="me"><p>${demo.captions.raceList}</p><div class="rc"><div class="dt sun"><b>${app.dates[DAY].d}</b><span>${app.dates[DAY].w}</span></div><div><b class="tt">${demo.meets.spring}<small> · ${demo.pools.center}</small><u>${app.list.long}</u></b><p class="ml"><span>50m ${app.strokes.Fr}</span><strong>${fmt(GOAL)}</strong><i class="bb">Best${(GOAL - BEST).toFixed(2)}</i></p></div></div></li>
  <li><p>${demo.captions.bestTimes}</p><div class="rc bt"><table><tr><th></th>${STROKES.map(([n, b, c]) => `<th style="background:${b};color:${c}">${app.strokes[n]}</th>`).join('')}</tr>${TABLE.map((r, i) => `<tr><th>${r[0]}</th>${r.slice(1).map((v, j) => `<td style="background:${STROKES[j][1]};color:${STROKES[j][2]}"${i === 0 && j === 0 ? ' class="hot"' : ''}>${i === 0 && j === 0 ? `<s>${v}</s><b>${fmt(GOAL)}</b>` : v || '<em>—</em>'}</td>`).join('')}</tr>`).join('')}</table></div></li>`;

/* 液晶の数字。7本の棒を、時刻に合わせて出し入れする */
const BAR = '1.300,1 2.300,0 7.700,0 8.700,1 7.700,2 2.300,2', POLE = '1,1.300 2,2.300 2,8.700 1,9.700 0,8.700 0,2.300';
const SEG = [[BAR, 0, 0, '02356789'], [POLE, 8, 0, '01234789'], [POLE, 8, 9, '013456789'], [BAR, 0, 18, '0235689'], [POLE, 0, 9, '0268'], [POLE, 0, 0, '045689'], [BAR, 0, 9, '2345689']];
const DIGITS = [[0, 0, 1], [13, 0, 1], [28.500, 4, .8], [38.500, 4, .8]];
const lcd = () => `${DIGITS.map(([x, y, k]) => `<g transform="translate(${x} ${y}) scale(${k})">${SEG.map(([pts, a, b, on]) => `<polygon points="${pts}" transform="translate(${a} ${b})" data-on="${on}"/>`).join('')}</g>`).join('')}<rect class="on" x="24.700" y="17.800" width="2.200" height="2.200"/>`;

export const mountRace = (root, signal, mq, T) => mountScene(root.querySelector('.race'), { stills: STILLS, setup: (kit) => setup(kit, T) }, signal, mq);

function setup({ sec, pin, $, $$, set, box, narrow, threads, curve, dash, beat, top, signal, mq }, T) {
  $('.ui').innerHTML = screen(T); $('.lcd').innerHTML = lcd(); $('.got').innerHTML = outcome(T);
  $('.marks1').innerHTML = MARKS.map(([x]) => `<i data-x="${x}"><b>${x}m</b></i>`).join('') + MARKS.map(([d, t], i) => `<u data-i="${i}">${d}m<b>${fmt(t)}</b></u>`).join('');
  const paths = threads(3), hand = $('.hand'), body = $('.bd'), keys = $$('.kb span'), cards = $$('.got li'), lines = $$('.marks1 i'), tags = $$('.marks1 u'), rows = $$('.sp p'), vals = $$('.sp .tv'), digits = $$('.lcd g').map((g) => [...g.children]);
  const el = { time: $('.time'), e25: $('.e25'), sp: $('.sp'), lp: $('.lp'), sv: $('.sv'), l1: $('.l1'), l2: $('.l2'), kb: $('.kb'), ft: $('.ft'), hot: $('.hot'), who: $('.clk'), watch: $('.watch') };
  const lens = new Lens(); let shot = null, tops = null, tilt = .74;
  const water = mountWater({ sec, canvas: $('.water'), signal, mq, Type: Pool, view: () => shot });
  const size = () => { const nw = narrow(), W = pin.clientWidth, H = pin.clientHeight; return { nw, W, H, scale: nw ? Math.max(W * .072, H * .030) : Math.max(W * .035, H / 20.5, 34), sy: H * (nw ? .345 : .575) }; };
  const fit = () => {
    water.fit(); tops = { sp: top(el.e25, body) - 42 };
    // 縦長の画面では、奥のプールサイドが見出しの下に来るまで、目線を寝かせる
    const { nw, scale, sy } = size(), edge = box($('.say > p')).b + 14; tilt = .74;
    if (nw) for (tilt = .82; tilt > .38; tilt -= .02) { lens.aim({ x: 0, y: laneY(LANE), sx: 0, sy, scale, dist: 24, pitch: tilt }); if (lens.at(0, -10)[1] >= edge) break; }
  };

  function draw(q0) {
    const p = lerp(FROM, 1, q0);
    const { nw, W, H, scale, sy } = size(), rise = ease(ramp(p, ...TIMING.rise)), move = ease(ramp(p, ...TIMING.move));
    set(pin, '--r', rise.toFixed(4)); set(pin, '--m', move.toFixed(4)); set(pin, '--s', smooth(ramp(p, .775, .815)).toFixed(4));
    beat(p < .765 ? 0 : p < .897 ? 1 : 2);

    /* ── 泳ぎ ── */
    const t = timeAt(p), s = swumAt(t);
    const near = smooth(ramp(s, 0, 14)), end = smooth(ramp(s, 34, 50)), fx = nw ? lerp(.44, .5, near) + .20 * end : lerp(lerp(.27, .36, near), .43, end), ly = laneY(LANE), live = nw ? p < .775 : move < .3;
    lens.aim({ x: s, y: ly, sx: W * fx, sy, scale, dist: 24, pitch: tilt });
    shot = { v: lens.v, swimmers: PACE.map((k) => ({ s: t > 0 ? swumAt(t / k) : 0, on: t > .4 ? 1 : 0, rest: smooth(ramp(t - GOAL * k, .1, 1.8)) })), marks: MARKS.map(([d], i) => [d, live ? smooth(ramp(p, .255 + i * .006, .275 + i * .006)) * (d === 50 ? .5 : 1) : 0]) }; water.now();
    const shown = fmt(clamp(t, 0, GOAL)).replace('.', '').padStart(4, ' '); digits.forEach((g, i) => g.forEach((e) => set(e, '.on', e.dataset.on.includes(shown[i])))); set(el.who, '.on', p > TIMING.start - .02 && (nw ? p < .775 : move < .5));
    const beside = nw ? box(el.watch).r : 0; // 狭い画面では、目盛りと札を時計に重ねない
    lines.forEach((e, i) => { const [x, y] = lens.at(MARKS[i][0], ly - 1.25); set(e, 'transform', `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`); set(e, '.on', live && p > .262 + i * .006 && x > beside); });
    tags.forEach((e, i) => { const [x, y] = lens.at(MARKS[i][0], ly + 1.25), on = p >= MARKS[i][2] && live && p < (MARKS[i + (nw ? 1 : 2)]?.[2] ?? 9) - (nw ? 0 : .03); set(e, '.on', on); set(e, 'transform', `translate(${(nw ? Math.max(x, beside + e.offsetWidth / 2 + 6) : x).toFixed(1)}px,${(y + 8).toFixed(1)}px)`); });

    /* ── 通過タイムを打つ ── */
    let cur = -1, hit = '';
    MARKS.forEach(([, v, m], i) => {
      const txt = fmt(v), q = ramp(p, m + .004, m + .004 + TIMING.type), n = Math.min(txt.length, Math.floor(ramp(q, .22, .86) * txt.length + .001)), on = q > 0 && q < 1; if (on) cur = i;
      set(vals[i], 'text', n ? txt.slice(0, n) : '2.00.00'); set(vals[i], '.ph', !n); set(vals[i], '.fo', on || (!i && q <= 0 && p > TIMING.start - .02)); set(vals[i], '.pop', q >= .86 && q < 1);
      if (on && n < txt.length && q > .22 && ramp(q, .22, .86) * txt.length % 1 < .6) hit = txt[n];
      if (i === LAST) { set(el.time, 'text', n ? txt.slice(0, n) : '2.00.00'); set(el.time, '.ph', !n); }
    });
    keys.forEach((b) => set(b, '.hit', b.dataset.k === hit));

    const kb = smooth(ramp(p, ...TIMING.kb)) * (1 - smooth(ramp(p, ...TIMING.kbOut)));
    set(el.kb, '--y', (1 - kb).toFixed(3)); set(el.ft, '--y', kb.toFixed(3)); set(el.lp, '.on', p > MARKS[LAST][2] + TIMING.type); const all = p > TIMING.all; set(el.l1, '.a', !all); set(el.l2, '.a', all); set(el.lp, '.all', all); set(el.l2, '.hit', all && p < TIMING.all + .014); set(el.sv, '.hit', p > TIMING.save && p < TIMING.save + .014);
    const y = lerp(tops.sp, (p > .7 ? top(el.lp, body) : 0) + el.lp.offsetHeight + 24 - (846 - 112 - 43 - 98), smooth(ramp(p, ...TIMING.lap)));
    set(body, 'transform', `translate3d(0,${(-Math.max(0, y)).toFixed(1)}px,0)`);
    cards.forEach((e, i) => set(e, '--c', smooth(ramp(p, TIMING.cards + i * .014 + .006, TIMING.cards + i * .014 + .032)).toFixed(3))); set(el.hot, '.on', p > .972);

    /* ── 線: 通過タイム → 入力欄、保存 → 一覧とベスト ── */
    if (cur >= 0) {
      const a = box(tags[cur]), b = box(vals[cur]), m = MARKS[cur][2], g = smooth(ramp(p, m, m + .014)), h = smooth(ramp(p, m + .054, m + .070)), row = box(rows[cur]);
      if (nw) curve(paths[0], { x: clamp(a.x, 14, W - 14), y: a.b }, { x: b.l + 26, y: b.t }, true); else curve(paths[0], { x: Math.min(a.r + 4, row.l - 30), y: a.y }, { x: row.l, y: row.y });
      dash(paths[0], h, g);
    } else dash(paths[0], 0, 0);
    const h = box(hand);
    cards.forEach((e, i) => {
      const g = smooth(ramp(p, TIMING.cards - .004 + i * .014, TIMING.cards + .022 + i * .014)); if (g <= 0) return dash(paths[i + 1], 0, 0);
      const b = box(e.lastElementChild), x0 = h.x + (i - .5) * 22, g0 = 7 + i * 4;
      if (nw) paths[i + 1].setAttribute('d', `M${x0} ${h.t + 4}C${x0} ${h.t - 34} ${g0} ${h.t - 6} ${g0} ${h.t - 52}L${g0} ${b.y + 14}Q${g0} ${b.y} ${b.l + 1} ${b.y}`); else curve(paths[i + 1], { x: h.r, y: h.y + (i - .5) * 26 }, { x: b.l, y: b.y });
      dash(paths[i + 1], 0, g);
    });
  }
  return { fit, draw };
}
