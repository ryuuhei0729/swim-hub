/**
 * 大会記録の場面。観客席から50m自由形を追いかけながら、15・25・35・50mのタイムを打つ。
 *
 * 入力画面は apps/mobile/screens/CompetitionTabFormScreen.tsx（レースレコードのタブ）の寸法・色・文言を写したHTML。
 * ラップ表は LapTimeDisplay.tsx、一覧の行は RecordListRows.tsx に合わせている。アプリが変わったら screen() と outcome() を直す。
 * 泳ぎも時計も入力も p だけの関数なので、スクロールを戻せばレースも巻き戻る。水面のゆらぎだけは、止まっていても続く。
 */
import { clamp, lerp, ramp, smooth, ease, seg, chrome, keypad, mountScene } from './kit.js';
import { mountWater } from './surface.js';
import { Pool, Lens, laneY } from './pool.js';

const MEET = { d: '14', w: '日', name: '春季記録会', place: '市民総合プール' };
const LANE = 4, BEST = 27.13, EVENT = '50m 自由形';
/** 通過タイム [距離, 秒, 画面での時刻 p] */
const MARKS = [[15, 6.58, .390], [25, 12.21, .485], [35, 18.02, .580], [50, 26.91, .685]];
const LAST = MARKS.length - 1, GOAL = MARKS[LAST][1], SPLIT = Object.fromEntries(MARKS.map(([d, t]) => [d, t]));
/** ほかのレーンの速さ（自分を1とした所要時間の比） */
const PACE = [1.052, 1.031, 1.006, 1, 1.016, 1.024, 1.043, 1.066];

/** 場面の区切り（0..1） */
const T = { rise: [.015, .09], every: .110, adds: [[.138, .150, .184, .190], [.202, .214, .248, .254]], start: .285, type: .066, kb: [.140, .155], kbOut: [.765, .79], lap: [.775, .825], all: .842, save: .885, move: [.900, .948], cards: .925 };
const STILLS = [.265, .54, .74, .87, .995];

/** 行き過ぎない3次補間 */
function curve3(k) {
  const n = k.length, d = [], m = []; for (let i = 0; i < n - 1; i++) d.push((k[i + 1][1] - k[i][1]) / (k[i + 1][0] - k[i][0]));
  m[0] = d[0]; m[n - 1] = d[n - 2]; for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : 2 / (1 / d[i - 1] + 1 / d[i]);
  return (x) => { if (x <= k[0][0]) return k[0][1]; if (x >= k[n - 1][0]) return k[n - 1][1]; let i = 0; while (x > k[i + 1][0]) i++; const h = k[i + 1][0] - k[i][0], t = (x - k[i][0]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * k[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (3 * t2 - 2 * t3) * k[i + 1][1] + (t3 - t2) * h * m[i + 1]; };
}
const timeAt = curve3([[T.start, 0], ...MARKS.map(([, t, p]) => [p, t]), [.745, 30.6]]);
const swumAt = curve3([[0, 0], [.55, .15], [1.5, 4.2], ...MARKS.map(([d, t]) => [t, d])]);
const fmt = (t) => (t >= 60 ? `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}` : t.toFixed(2));

const input = (cls, v) => `<span class="fi ph ${cls}">${v}</span>`;
const lapRow = (d) => `<tr><td>${d}m</td><td>${fmt(SPLIT[d])}</td><td>${fmt(SPLIT[d] - (SPLIT[d - 25] ?? 0))}</td></tr>`;
const allLap = MARKS.map(([d, t], i) => `<p><span>${i ? MARKS[i - 1][0] : 0}m - ${d}m</span><b>${fmt(t - (i ? MARKS[i - 1][1] : 0))}</b></p>`).join('');
const screen = () => `<div class="sc"><div class="tabs"><span>大会</span><span>エントリー</span><span class="a">レースレコード</span></div><div class="view"><div class="bd">
    <div class="ts blue"><span class="a">記録 1<em>×</em></span><span class="add">＋ 記録を追加</span></div>
    <div class="pn">
      <span class="pill">ベストタイム(長水路): ${fmt(BEST)}</span>
      <div class="fl"><small>種目 <q>*</q></small>${seg(['50m', '100m', '200m', '400m', '800m'], '50m', 'ds')}${seg(['自由形', '平泳ぎ', '背泳ぎ', 'バタフライ'], '自由形', 'st')}</div>
      <span class="tm1"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="13.5" r="8"/><path d="M12 13.5V9M9.500 2h5"/></svg>SwimHub Timer で計測</span>
      <div class="rt"><div><small>タイム <q>*</q></small>${input('time', '2.00.00')}</div><div class="re"><small>リアクション</small>${input('', '0.69')}</div><div class="rl"><small>リレー</small><i></i></div></div>
      <div class="fl"><small>スプリットタイム</small><div class="ev"><span class="e25">追加 /25m</span><span>追加 /50m</span><span class="e1">追加</span></div>
        <div class="sp">${MARKS.map(([d]) => `<p data-d="${d}"><span><b class="km">${d}</b><em>m</em></span><b class="tv ph">2.00.00</b></p>`).join('')}</div>
        <div class="lp"><p class="lt"><span class="l1">距離別 Lap</span><span class="l2">All Lap</span></p><table><tr><th>距離</th><th>Time</th><th>25m Lap</th></tr>${[25, 50].map(lapRow).join('')}</table><div class="al">${allLap}</div></div></div>
      <div class="fl"><small>メモ</small><span class="fi ph memo">メモ（任意）</span></div>
    </div></div></div></div>
  ${chrome('大会情報')}
  <div class="ft"><span class="cx line">前に戻る</span><span class="sv">保存して終了</span></div>
  ${keypad(false)}`;

const STROKES = [['自由形', '#fff3c4', '#92400e'], ['平泳ぎ', '#d1fae5', '#065f46'], ['背泳ぎ', '#fee2e2', '#991b1b'], ['バタフライ', '#dbeafe', '#1e40af']];
const TABLE = [['50m', fmt(BEST), '', '', '29.80'], ['100m', '58.34', '', '', ''], ['200m', '2:09.44', '', '', '']];
const outcome = () => `<li class="me"><p>大会の一覧</p><div class="rc"><div class="dt sun"><b>${MEET.d}</b><span>${MEET.w}</span></div><div><b class="tt">${MEET.name}<small> · ${MEET.place}</small><u>長水路</u></b><p class="ml"><span>${EVENT}</span><strong>${fmt(GOAL)}</strong><i class="bb">Best${(GOAL - BEST).toFixed(2)}</i></p></div></div></li>
  <li><p>ベストタイム</p><div class="rc bt"><table><tr><th></th>${STROKES.map(([n, b, c]) => `<th style="background:${b};color:${c}">${n}</th>`).join('')}</tr>${TABLE.map((r, i) => `<tr><th>${r[0]}</th>${r.slice(1).map((v, j) => `<td style="background:${STROKES[j][1]};color:${STROKES[j][2]}"${i === 0 && j === 0 ? ' class="hot"' : ''}>${i === 0 && j === 0 ? `<s>${v}</s><b>${fmt(GOAL)}</b>` : v || '<em>—</em>'}</td>`).join('')}</tr>`).join('')}</table></div></li>`;

export const mountRace = (root, signal, mq) => mountScene(root.querySelector('.race'), { stills: STILLS, setup }, signal, mq);

function setup({ sec, pin, $, $$, set, box, narrow, threads, curve, dash, beat, top, signal, mq }) {
  $('.ui').innerHTML = screen(); $('.got').innerHTML = outcome();
  $('.marks1').innerHTML = MARKS.map(([x]) => `<i data-x="${x}"><b>${x}m</b></i>`).join('') + MARKS.map(([d, t], i) => `<u data-i="${i}">${d}m<b>${fmt(t)}</b></u>`).join('');
  const paths = threads(3), hand = $('.hand'), body = $('.bd'), keys = $$('.kb span'), cards = $$('.got li'), lines = $$('.marks1 i'), tags = $$('.marks1 u'), rows = $$('.sp p'), vals = $$('.sp .tv'), dists = $$('.sp .km');
  const el = { time: $('.time'), e25: $('.e25'), e1: $('.e1'), sp: $('.sp'), lp: $('.lp'), sv: $('.sv'), l1: $('.l1'), l2: $('.l2'), kb: $('.kb'), ft: $('.ft'), hot: $('.hot'), clk: $('.clk b'), who: $('.clk') };
  const lens = new Lens(); let shot = null, tops = null, tilt = .74;
  const water = mountWater({ sec, canvas: $('.water'), signal, mq, Type: Pool, view: () => shot });
  const size = () => { const nw = narrow(), W = pin.clientWidth, H = pin.clientHeight; return { nw, W, H, scale: nw ? Math.max(W * .072, H * .030) : Math.max(W * .035, H / 20.5, 34), sy: H * (nw ? .345 : .60) }; };
  const fit = () => {
    water.fit(); tops = { time: 0, sp: top(el.e25, body) - 42 };
    // 縦長の画面では、奥のプールサイドが見出しの下に来るまで、目線を寝かせる
    const { nw, scale, sy } = size(), edge = box($('.say > p')).b + 14; tilt = .74;
    if (nw) for (tilt = .82; tilt > .38; tilt -= .02) { lens.aim({ x: 0, y: laneY(LANE), sx: 0, sy, scale, dist: 24, pitch: tilt }); if (lens.at(0, -10)[1] >= edge) break; }
  };

  function draw(p) {
    const { nw, W, H, scale, sy } = size(), rise = ease(ramp(p, ...T.rise)), move = ease(ramp(p, ...T.move));
    set(pin, '--r', rise.toFixed(4)); set(pin, '--m', move.toFixed(4)); set(pin, '--s', smooth(ramp(p, .775, .815)).toFixed(4));
    beat(p < .275 ? 0 : p < .765 ? 1 : p < .897 ? 2 : 3);

    /* ── 泳ぎ ── */
    const t = timeAt(p), s = swumAt(t);
    const near = smooth(ramp(s, 0, 14)), end = smooth(ramp(s, 34, 50)), fx = nw ? lerp(.16, .5, near) + .20 * end : lerp(lerp(.17, .34, near), .43, end), ly = laneY(LANE), live = nw ? p < .775 : move < .3;
    lens.aim({ x: s, y: ly, sx: W * fx, sy, scale, dist: 24, pitch: tilt });
    shot = { v: lens.v, swimmers: PACE.map((k) => ({ s: t > 0 ? swumAt(t / k) : 0, on: t > .4 ? 1 : 0 })), marks: MARKS.map(([d], i) => [d, live ? smooth(ramp(p, .255 + i * .006, .275 + i * .006)) * (d === 50 ? .5 : 1) : 0]) }; water.now();
    set(el.clk, 'text', fmt(Math.min(t, GOAL))); set(el.who, '.on', p > T.start - .02 && (nw ? p < .775 : move < .5)); set(el.who, '.end', t >= GOAL);
    lines.forEach((e, i) => { const [x, y] = lens.at(MARKS[i][0], ly - 1.25); set(e, 'transform', `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`); set(e, '.on', live && p > .262 + i * .006); });
    tags.forEach((e, i) => { const [x, y] = lens.at(MARKS[i][0], ly + 1.25), on = p >= MARKS[i][2] && live && p < (MARKS[i + 2]?.[2] ?? 9) - .03; set(e, '.on', on); set(e, 'transform', `translate(${x.toFixed(1)}px,${(y + 8).toFixed(1)}px)`); });

    /* ── 距離を並べる: 25mごとに足してから、15mと35mを1つずつ ── */
    set(el.e25, '.hit', p > T.every && p < T.every + .014);
    let hit = '', busy = -1; const turn = [0, -1, 1, -1];
    rows.forEach((r, i) => {
      const k = turn[i]; if (k < 0) { set(r, '.on', p > T.every + .01); set(r, 'order', String(i)); return; }
      const [tap, a, b, done] = T.adds[k], text = String(MARKS[i][0]), q = ramp(p, a, b), n = Math.floor(ramp(q, .2, .8) * 2 + .001);
      set(r, '.on', p > tap + .009); set(r, 'order', p >= done ? String(i) : '9'); set(dists[i], 'text', text.slice(0, n)); set(dists[i], '.fo', p > tap + .009 && p < done);
      if (p > a && n < 2 && q > .2 && ramp(q, .2, .8) * 2 % 1 < .6) hit = text[n];
      if (p > tap && p < tap + .012) busy = k;
    });
    set(el.e1, '.hit', busy >= 0);

    /* ── 通過タイムを打つ ── */
    let cur = -1;
    MARKS.forEach(([, v, m], i) => {
      const txt = fmt(v), q = ramp(p, m + .004, m + .004 + T.type), n = Math.min(txt.length, Math.floor(ramp(q, .22, .86) * txt.length + .001)), on = q > 0 && q < 1; if (on) cur = i;
      set(vals[i], 'text', n ? txt.slice(0, n) : '2.00.00'); set(vals[i], '.ph', !n); set(vals[i], '.fo', on || (!i && q <= 0 && p > T.start - .02)); set(vals[i], '.pop', q >= .86 && q < 1);
      if (on && n < txt.length && q > .22 && ramp(q, .22, .86) * txt.length % 1 < .6) hit = txt[n];
      if (i === LAST) { set(el.time, 'text', n ? txt.slice(0, n) : '2.00.00'); set(el.time, '.ph', !n); }
    });
    keys.forEach((b) => set(b, '.hit', b.dataset.k === hit));

    const kb = smooth(ramp(p, ...T.kb)) * (1 - smooth(ramp(p, ...T.kbOut)));
    set(el.kb, '--y', (1 - kb).toFixed(3)); set(el.ft, '--y', kb.toFixed(3)); set(el.lp, '.on', p > MARKS[LAST][2] + T.type); const all = p > T.all; set(el.l1, '.a', !all); set(el.l2, '.a', all); set(el.lp, '.all', all); set(el.l2, '.hit', all && p < T.all + .014); set(el.sv, '.hit', p > T.save && p < T.save + .014);
    let y = lerp(0, tops.sp, ease(ramp(p, T.every - .04, T.every - .008))); y = lerp(y, (p > .7 ? top(el.lp, body) : 0) + el.lp.offsetHeight + 24 - (846 - 112 - 43 - 98), smooth(ramp(p, ...T.lap)));
    set(body, 'transform', `translate3d(0,${(-Math.max(0, y)).toFixed(1)}px,0)`);
    cards.forEach((e, i) => set(e, '--c', smooth(ramp(p, T.cards + i * .014 + .006, T.cards + i * .014 + .032)).toFixed(3))); set(el.hot, '.on', p > .972);

    /* ── 線: 通過タイム → 入力欄、保存 → 一覧とベスト ── */
    if (cur >= 0) {
      const a = box(tags[cur]), b = box(vals[cur]), m = MARKS[cur][2], g = smooth(ramp(p, m, m + .014)), h = smooth(ramp(p, m + .054, m + .070)), row = box(rows[cur]);
      if (nw) curve(paths[0], { x: clamp(a.x, 14, W - 14), y: a.b }, { x: b.l + 26, y: b.t }, true); else curve(paths[0], { x: Math.min(a.r + 4, row.l - 30), y: a.y }, { x: row.l, y: row.y });
      dash(paths[0], h, g);
    } else dash(paths[0], 0, 0);
    const h = box(hand);
    cards.forEach((e, i) => {
      const g = smooth(ramp(p, T.cards - .004 + i * .014, T.cards + .022 + i * .014)); if (g <= 0) return dash(paths[i + 1], 0, 0);
      const b = box(e.lastElementChild), x0 = h.x + (i - .5) * 22, g0 = 7 + i * 4;
      if (nw) paths[i + 1].setAttribute('d', `M${x0} ${h.t + 4}C${x0} ${h.t - 34} ${g0} ${h.t - 6} ${g0} ${h.t - 52}L${g0} ${b.y + 14}Q${g0} ${b.y} ${b.l + 1} ${b.y}`); else curve(paths[i + 1], { x: h.r, y: h.y + (i - .5) * 26 }, { x: b.l, y: b.y });
      dash(paths[i + 1], 0, g);
    });
  }
  return { fit, draw };
}
