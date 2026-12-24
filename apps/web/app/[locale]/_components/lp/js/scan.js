/**
 * SwimHub Scanner の場面。手書きの記録表 → スマホを横にして撮る → 解析結果の表 → SwimHub へ送る。
 *
 * 画面は swimhub-scanner の apps/mobile/app/(app)/index.tsx・ResultTable.tsx・MenuInfoCard.tsx・SendToSwimHub.tsx と、
 * SwimHub 本体の ScannerHandoffScreen.tsx の寸法・色・文言を写したHTML。
 * Scanner のアプリの文言は、このリポジトリに翻訳が無いので T.demo.scanner に写してある。SwimHub 本体の画面の文言は T.app。
 */
import { clamp, lerp, ramp, smooth, ease, chrome, mountScene } from './kit.js';
import { page, copy, GEO, TEAM } from './sheet.js';

/** 場面の区切り（0..1） */
const TIMING = { write: [.0, .115], rise: [.14, .225], shot: .30, turn: [.335, .42], tap: .462, spin: [.478, .545], read: [.545, .74], down: [.762, .80], send: .825, open: [.843, .885] };
const STILLS = [.115, .285, .45, .72, .985];
const icon = (d) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const I = { send: icon('<path d="M22 2 11 13M22 2l-7 20-4-9-9-4z"/>'), users: icon('<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>'), user: icon('<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>') };

const row = (times, name) => { const lo = Math.min(...times), hi = Math.max(...times), avg = times.reduce((a, b) => a + b, 0) / times.length;
  return `<div class="tr"><span class="nm"><i>${name}</i><em>×</em></span><span class="fr">Fr<em>▼</em></span>${times.map((t) => `<span class="v${t === lo ? ' lo' : t === hi ? ' hi' : ''}"><i>${t.toFixed(1)}</i></span>`).join('')}<span class="av"><i>${avg.toFixed(1)}</i></span></div>`; };
const screens = ({ app, demo: { img, team, scanner: w } }) => { const h = app.handoff; return `
  <div class="lay cam on"><div class="cv"><div class="cd"></div>${copy(img.sheet)}<b class="k1"></b><b class="k2"></b><b class="k3"></b><b class="k4"></b></div><span class="shut"></span></div>
  <div class="lay ap"><div class="sc top"><div class="pv">${copy(img.sheet)}</div><span class="big1">${w.scan}</span></div>${chrome('SwimHub Scanner')}</div>
  <div class="lay ap spinl"><div class="wait"><i></i><b>${w.scanning}</b><span>${w.wait}</span></div>${chrome(w.scanningTitle)}</div>
  <div class="lay ap res"><div class="sc top"><div class="bd">
    <div class="mi"><b>${w.menu}</b><p>${w.menuItems.map((x) => `<span>${x}</span>`).join('')}</p></div>
    <b class="rh">${w.results}</b><div class="tb"><div class="tr th"><span class="nm">${w.name}</span><span class="fr">${w.stroke}</span>${[1, 2, 3, 4, 5, 6].map((n) => `<span class="v">${w.rep.replace('{n}', n)}</span>`).join('')}<span class="av">${w.average}</span></div>${TEAM.map((times, i) => row(times, team[i])).join('')}</div>
    <span class="ad">${w.addSwimmer}</span><span class="big1 sd">${I.send}${w.send}</span><small class="hn">${w.sendHint}</small>
    <b class="rh ex">${w.exportTitle}</b><span class="big1 im">${w.exportImage}</span><p class="two"><span class="big1 cs">CSV</span><span class="big1">Excel</span></p>
  </div></div>${chrome(w.results)}</div>
  <div class="lay ap hub"><div class="sc top"><div class="bd">
    <b class="rh h0">${h.title}</b><div class="cd1"><b>${h.menu}　${h.circle}</b><span>${h.swimmers}</span></div>
    <p class="da"><span>${h.date}</span><i>‹</i><b>2026-06-14</b><i>›</i></p>
    <div class="cd1 go1">${I.users}<div><b>${h.team}</b><span>${h.teamHint}</span></div><i>›</i></div>
    <div class="cd1 go1">${I.user}<div><b>${h.self}</b><span>${h.selfHint}</span></div><i>›</i></div>
    <small class="hn l">${h.next}</small></div></div>${chrome(h.header, app.back)}</div>
  <div class="flash"></div>`; };

export const mountScan = (root, signal, mq, T) => mountScene(root.querySelector('.scan'), { stills: STILLS, setup: (kit) => setup(kit, T) }, signal, mq);

function setup({ pin, $, $$, set, box, narrow, threads, curve, dash, beat, top }, T) {
  $('.table').innerHTML = `${page(T.demo.img.sheet)}<div class="marks">${TEAM.map((_, i) => `<i style="top:${(GEO.top + i * GEO.pitch) / GEO.h * 100}%"></i>`).join('')}<u></u></div>`;
  $('.ui').innerHTML = screens(T);
  const paths = threads(1), hand = $('.hand'), layers = $$('.lay'), hub = $('.hub'), body = $('.res .bd'), rows = $$('.res .tr:not(.th)'), cells = rows.map((r) => [...r.querySelectorAll('i')]), marks = $$('.marks i'), pencil = $$('.table .wr');
  const el = { flash: $('.flash'), shut: $('.shut'), tap: $('.ap .big1'), sd: $('.sd'), spin: $('.wait i'), band: $('.marks u'), cv: $('.cv'), team: $('.go1') };
  let tops = null; const fit = () => { tops = { send: Math.max(0, top(el.sd, body) - 330) }; };
  const each = (TIMING.read[1] - TIMING.read[0]) / TEAM.length;

  function draw(p) {
    const nw = narrow(), rise = ease(ramp(p, ...TIMING.rise)), turn = ease(ramp(p, ...TIMING.turn));
    set(pin, '--r', rise.toFixed(4)); set(pin, '--t', turn.toFixed(4)); beat(p < .16 ? 0 : p < .45 ? 1 : p < .757 ? 2 : 3);

    /* 最後の1行を、鉛筆で書く */
    const w = ramp(p, ...TIMING.write) * pencil.length; pencil.forEach((e, i) => { const q = clamp(w - i); set(e, 'stroke-dasharray', `${q.toFixed(3)} 2`); set(e, 'opacity', q > 0 ? '1' : '0'); });

    /* 画面の切り替え */
    const at = p < TIMING.shot + .02 ? 0 : p < TIMING.tap + .014 ? 1 : p < TIMING.spin[1] ? 2 : 3; layers.forEach((l, i) => i < 4 && set(l, '.on', i === at));
    set(hub, '--x', (1 - ease(ramp(p, ...TIMING.open))).toFixed(4));
    set(el.flash, 'opacity', (p > TIMING.shot ? 1 - ramp(p, TIMING.shot + .003, TIMING.shot + .035) : 0).toFixed(3)); set(el.shut, '.hit', p > TIMING.shot - .012 && p < TIMING.shot + .01);
    set(el.cv, '--w', (Math.sin(p * 60) * (1 - ramp(p, TIMING.rise[1], TIMING.shot - .01))).toFixed(3)); set(el.cv, '.lock', p > TIMING.rise[1] + .015);
    set(el.tap, '.hit', p > TIMING.tap && p < TIMING.tap + .014); set(el.spin, 'rotate', `${(p * 9000).toFixed(0)}deg`);
    const sp = ramp(p, ...TIMING.spin); set(el.band, 'opacity', sp > 0 && sp < 1 ? '1' : '0'); set(el.band, 'top', `${(sp * 42).toFixed(2)}%`);

    /* 読み取った数字が、表に入る */
    const k = (p - TIMING.read[0]) / each, cur = Math.floor(k), q = k - cur, live = k >= 0 && k < TEAM.length;
    cells.forEach((cs, i) => { const f = i < cur ? 1 : i === cur ? ramp(q, .22, .9) : 0; cs.forEach((c, j) => set(c, '.in1', f * cs.length > j + .2)); });
    marks.forEach((m, i) => set(m, '.on', live && i === cur));
    set(body, 'transform', `translate3d(0,${(-tops.send * ease(ramp(p, ...TIMING.down))).toFixed(1)}px,0)`); set(el.sd, '.hit', p > TIMING.send && p < TIMING.send + .016); set(el.team, '.hit', p > .955);

    if (live) {
      const a = box(marks[cur]), b = box(rows[cur]), h = box(hand), s = smooth(ramp(q, .82, 1)), t = smooth(ramp(q, 0, .3));
      if (nw) { const x = 7; paths[0].setAttribute('d', `M${Math.max(a.l, 14)} ${a.y}Q${x} ${a.y} ${x} ${a.y + 12}L${x} ${b.y - 12}Q${x} ${b.y} ${b.l} ${b.y}`); } else curve(paths[0], { x: a.r + 4, y: a.y }, { x: b.l, y: b.y });
      dash(paths[0], s, t);
    } else dash(paths[0], 0, 0);
  }
  return { fit, draw };
}
