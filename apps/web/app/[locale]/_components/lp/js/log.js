/**
 * 練習記録の入力イメージ。ホワイトボードの練習メニューから1行を選び → メニューを入力 → タイムを打つ。
 * 左の言葉は、入力した欄に合わせて1つずつ濃くなる。端末の中の動きは typing.js。
 *
 * ボードの文字は画像（T.demo.img.board）に焼き込んである。Main の行（50m × 3 × 2、Br、1'40"）は typing.js の TAPS と同じ。変えたら画像も直す。
 */
import { CELLS, drawInput, INPUT, inputForm, TAPS } from './typing.js';
import { ease, mountScene, ramp, smooth } from './kit.js';

/** 場面の区切り（0..1）。play の間に、端末の中（drawInput の q）が 0 から 1 まで進む */
const TIMING = { mark: [.03, .10], rise: [.14, .23], link: [.20, .26], play: [.23, .97] };
const at = (q) => TIMING.play[0] + (TIMING.play[1] - TIMING.play[0]) * q;
/** 動きを減らす設定で見せる姿: 囲んだ1行、入力し終えたメニュー、打ち終わったタイム */
const STILLS = [.12, at(INPUT.chosen), 1];
/** Main の行を囲むマーカーの線。座標は画像の画素で、どの言語の画像でも同じ */
const RING = 'M1040 846C860 806 330 800 212 868C120 924 176 1030 420 1046C700 1064 1080 1052 1148 962C1192 890 1080 834 930 826';

export const mountLog = (root, signal, mq, T) => mountScene(root.querySelector('.log'), { stills: STILLS, setup: (kit) => setup(kit, T) }, signal, mq);

function setup({ pin, $, $$, set, box, narrow, threads, curve, dash, beat }, T) {
  $('.post').innerHTML = `<img src="${T.demo.img.board}" alt="" width="1300" height="1560" loading="lazy"><svg viewBox="0 0 1300 1560"><path d="${RING}" pathLength="1"/></svg>`;
  $('.ui').innerHTML = inputForm(T);
  $('.adt').innerHTML = `<p>${'<b></b>'.repeat(4)}</p><small><i class="me">${T.demo.captions.typed}</i><i>${T.demo.captions.auto}</i></small>`;
  const ui = $('.ui'), ring = $('.post path'), [line] = threads(1), words = $$('.say [data-w]'), digits = $$('.adt b');
  function draw(p) {
    const q = ramp(p, ...TIMING.play), { cell, shown } = drawInput(ui, q, T), push = ramp(q, ...INPUT.push);
    set(pin, '--r', ease(ramp(p, ...TIMING.rise)).toFixed(4)); set(pin, '--s', 0); set(pin, '--m', 0);
    set(pin, '--x', smooth(push).toFixed(4)); set(ring, '--c', smooth(ramp(p, ...TIMING.mark)).toFixed(4));
    beat(p < (TIMING.rise[0] + TIMING.rise[1]) / 2 ? 0 : push < .5 ? 1 : 2);
    for (const n of words) set(n, '.fill', q >= TAPS.find(([, k]) => k === n.dataset.w)[0]);
    // 囲んだ行から端末へ。スマホは端末がボードに重なる並びなので引かない
    const link = narrow() ? 0 : smooth(ramp(p, ...TIMING.link)) * (1 - ramp(push, 0, .4));
    if (link) { const a = box(ring), b = box(ui.parentElement); curve(line, { x: a.r + 4, y: a.y }, { x: b.l - 4, y: b.y }); }
    dash(line, 0, link);
    // 大きな数字。1本目と2本目だけを追い、文言の 47.8 で止める。打った字と、自動で入る字（十の位と小数点）を塗り分ける
    const past = cell?.j > 1, text = past ? CELLS[1].text : shown;
    digits.forEach((n, i) => { set(n, 'text', text[i] ?? ''); set(n, '.me', !cell?.j || i === 1 || i === 3); });
  }
  return { draw };
}
