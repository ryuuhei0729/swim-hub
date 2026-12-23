/**
 * 手書きの「チーム記録表」。SwimHub Scanner が配っているテンプレート（timesheet-template）と同じ配置を、SVGで描く。
 * 数字は、マスの薄い7本の線をなぞって書く様式。鉛筆の揺れは固定の乱数でつける。
 */
export const MENU = { dist: 50, reps: 6, sets: 1, min: 1, sec: 30, date: '6/14' };
export const TEAM = [
  { name: '青木', times: [33.4, 33.1, 32.9, 32.6, 32.4, 31.8] },
  { name: '石田', times: [34.0, 33.8, 33.9, 33.5, 33.2, 32.7] },
  { name: '大野', times: [36.2, 35.9, 35.5, 35.6, 35.1, 34.6] },
  { name: '川村', times: [35.1, 34.7, 34.8, 34.3, 34.4, 33.9] },
  { name: '中西', times: [38.3, 38.0, 37.6, 37.7, 37.2, 36.5] },
  { name: '森下', times: [39.4, 39.0, 38.8, 38.5, 38.1, 37.4] },
];
export const GEO = { w: 1000, h: 708, x0: 13, name: 97, style: 139, cw: 42.4, top: 58, pitch: 30.3, rh: 26 };
/** つながる線は、ひと筆でつなげて書く */
const STROKE = { 0: [[0, 0, 0, 2, 1, 2, 1, 0, 0, 0]], 1: [[1, 0, 1, 2]], 2: [[0, 0, 1, 0, 1, 1, 0, 1, 0, 2, 1, 2]], 3: [[0, 0, 1, 0, 1, 1, .1, 1], [1, 1, 1, 2, 0, 2]], 4: [[0, 0, 0, 1, 1, 1], [1, 0, 1, 2]], 5: [[1, 0, 0, 0, 0, 1, 1, 1, 1, 2, 0, 2]], 6: [[1, 0, 0, 0, 0, 2, 1, 2, 1, 1, 0, 1]], 7: [[0, 0, 1, 0, 1, 2]], 8: [[1, 1, 0, 1, 0, 0, 1, 0, 1, 2, 0, 2, 0, 1]], 9: [[1, 1, 0, 1, 0, 0, 1, 0, 1, 2]] };
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - .5);
export const guide = 'M1.2 0H7.9M1.2 7.85H7.9M1.2 15.7H7.9M0 1.2V6.6M0 9V14.5M9.1 1.2V6.6M9.1 9V14.5';
const glyph = (ch, x, y, last) => STROKE[ch].map((s) => { let d = ''; const ox = rnd() * .9, oy = rnd() * .9; for (let i = 0; i < s.length; i += 2) d += `${i ? 'L' : 'M'}${(x + s[i] * 9.1 + ox + rnd() * 1.1).toFixed(1)} ${(y + s[i + 1] * 7.85 + oy + rnd() * 1.1).toFixed(1)}`; return `<path d="${d}"${last ? ' class="wr" pathLength="1"' : ''}/>`; }).join('');

export const X = (i) => GEO.style + i * GEO.cw, rowY = (b, i) => (b ? 316 : GEO.top) + i * GEO.pitch;
/** 1本分のタイムを、手書きの7セグ風の線で */
export const digit = (t, i, r, last) => [...t.toFixed(1).replace('.', '')].map((ch, k) => glyph(ch, X(i) + 3.7 + k * 12.6, rowY(0, r) + 4.6, last)).join('');
/** 記録表の写真と、最後の1行の鉛筆の線。撮った画面の中では、同じ線を写しで見せる */
const photo = '<img class="shot" src="/lp/img/sheet.webp" alt="" width="2240" height="1642" loading="lazy">', LAST = TEAM.length - 1;
const svg = (x) => `<svg class="sheet" viewBox="0 0 ${GEO.w} ${GEO.h}">${x}</svg>`;
// 起動し直しても同じ線になるよう、乱数を最初に戻してから描く
export const page = () => { seed = 7; return `<div class="page">${photo}${svg(`<g id="last-row" class="pc">${TEAM[LAST].times.map((t, i) => digit(t, i, LAST, true)).join('')}</g>`)}</div>`; };
export const copy = `<div class="page">${photo}${svg('<use href="#last-row"/>')}</div>`;
