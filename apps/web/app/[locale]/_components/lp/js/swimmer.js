/**
 * クロールの骨格。泳いだ距離と腕の位相から、関節の位置を返す（体の肉付けと色は pool.js）。
 *   腕: 入水 → 伸び → キャッチ → かき → フィニッシュ → ひじを立てたリカバリー。左右は半周ずれる
 *   体: 息つぎをする側へローリング。脚: 腕とは別の速さのキック
 * 飛び込みの後は、浮き上がるまで腕を伸ばしてドルフィンキック。タッチした後は、壁につかまって脚を沈める。
 *
 *   座標はメートル。頭の中心が x=0・y=0 で、進む向きが x の正、z は水面が0。
 */
import { clamp, lerp, ramp, smooth } from './kit.js';

/** 腕の回転を、実際の泳ぎの何分の1にするか。スクロールで早送りになるので、ゆったり見せる */
export const SLOW = 4;
/** 1mあたりの腕の回転数（左右で1回）。実際の泳ぎは .47 ほど */
export const RATE = .47 / SLOW;
/** 腕が1周するあいだのキックの数（片脚）。実際は3回。腕ほど遅くすると脚が止まって見えるので、半分の速さにとどめる */
export const KICKS = 3 * SLOW / 2;
/** 関節の並び。[肩 ひじ 手首 指先]×左右、[腰 ひざ 足首 つま先]×左右、頭 */
export const JOINTS = 17;
const TAU = Math.PI * 2, UPPER = .29, FORE = .27, HAND = .18, THIGH = .42, SHIN = .42, FOOT = .20;
/** 腕の1周。[位相, 手首 x・外向き・z, 指先の向き x・外向き・z] */
const STROKE = [
  [.00, .33, .17, .02, .88, -.05, -.46], [.09, .40, .18, -.07, .99, .00, -.12], [.24, .29, .25, -.30, .35, .00, -.94], [.38, -.08, .19, -.45, -.08, -.22, -.97],
  [.50, -.47, .20, -.34, -.38, .00, -.92], [.59, -.70, .26, -.08, -.86, .05, -.50], [.65, -.71, .33, .07, -.80, .10, -.58], [.75, -.48, .46, .16, -.35, .10, -.93], [.86, -.06, .43, .18, .42, .00, -.90], [.94, .20, .28, .12, .78, -.05, -.62],
];
const N = STROKE.length;
function stroke(z) {
  let i = N - 1; while (STROKE[i][0] > z) i--;
  const at = (k) => STROKE[(k + N) % N], when = (k) => at(k)[0] + Math.floor(k / N), h = when(i + 1) - when(i), t = (z - when(i)) / h, t2 = t * t, t3 = t2 * t;
  return Array.from({ length: 6 }, (_, c) => { const v = (k) => at(k)[c + 1], m = (k) => (v(k + 1) - v(k - 1)) / (when(k + 1) - when(k - 1)) * h; return (2 * t3 - 3 * t2 + 1) * v(i) + (t3 - 2 * t2 + t) * m(i) + (3 * t2 - 2 * t3) * v(i + 1) + (t3 - t2) * m(i + 1); });
}
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((x) => x / l); }, mix = (a, b, t) => a.map((x, i) => lerp(x, b[i], t));
/** 肩と手首から、ひじを決める。届かない時は手首を引き寄せる */
function elbow(s, w, hint) {
  const u = unit(add(w, s, -1)), d = clamp(Math.hypot(...add(w, s, -1)), .08, UPPER + FORE - .004), x = (UPPER * UPPER - FORE * FORE + d * d) / (2 * d);
  return [add(add(s, u, x), unit(add(hint, u, -dot(hint, u))), Math.sqrt(Math.max(0, UPPER * UPPER - x * x))), add(s, u, d)];
}
const turn = (p, a, z0) => { const c = Math.cos(a), s = Math.sin(a), z = p[2] - z0; return [p[0], p[1] * c - z * s, p[1] * s + z * c + z0]; };

/**
 * out に関節の位置を書く。ph = 腕の位相、swim = 0（水中で伸びている）〜1（泳いでいる）、hold = 0〜1（壁にタッチ）、rest = 0〜1（泳ぎ終えた）、dive = 沈んでいる深さ
 */
export function pose(out, o, { ph, swim, hold, rest, dive }) {
  const f = (x) => x - Math.floor(x), live = 1 - rest, roll = .62 * Math.cos(TAU * (f(ph) - .80)) * swim * (1 - hold * .7), put = (k, p) => { out[o + k * 3] = p[0]; out[o + k * 3 + 1] = p[1]; out[o + k * 3 + 2] = p[2] - dive - .028; };
  // 壁につかまる: 肩を軸に、腰から下を沈める
  const sink = (p) => { const a = rest * 1.05, c = Math.cos(a), s = Math.sin(a), x = p[0] + .24, z = p[2] + .06; return [x * c - z * s - .24, p[1], x * s + z * c - .06]; };
  for (let j = 0; j < 2; j++) {
    const side = j ? -1 : 1, z = f(ph + j * .5), k = stroke(z), reach = Math.max(0, 1 - Math.min(z, 1 - z) / .2) * swim, first = j === 0;
    let sh = turn([-.24 + .05 * reach, .175 * side, -.035], roll, -.07), w = [k[0], k[1] * side, k[2]], h = [k[3], k[4] * side, k[5]], hint = [.05, .50 * side, .86];
    w = mix([.42, .035 * side, .01], w, swim); h = mix([1, -.08 * side, 0], h, swim); hint = mix([0, side, .1], hint, swim); sh = mix([-.16, .15 * side, -.02], sh, swim);
    // タッチ: 片手を壁へ。もう片方は体の横に
    if (hold > 0) { if (first) sh = mix(sh, [-.17, .15, -.03], hold); w = mix(w, first ? [.38, .12 * side, .02 + rest * .05] : [-.70, .27 * side, -.12 - rest * .2], hold); h = mix(h, first ? [1, 0, -.05] : [-.9, 0, -.4], hold); }
    const [e, wr] = elbow(sh, w, hint); put(j * 4, sh); put(j * 4 + 1, e); put(j * 4 + 2, wr); put(j * 4 + 3, add(wr, unit(h), HAND));

    // 脚。ひざが先に下り、足先がしなって追いかける。水中では両脚をそろえる
    const a = TAU * KICKS * ph + j * Math.PI * swim, amp = lerp(.20, .15, swim) * (1 - rest * .75), hip = turn([-.98, .082 * side, -.095], roll * .55, -.09);
    const kn = [hip[0] - THIGH, lerp(hip[1], .075 * side, .5), hip[2] - .015 - amp * .55 * Math.sin(a + 1.1)], an = [kn[0] - SHIN, .070 * side, hip[2] + .035 - amp * Math.sin(a)], to = [an[0] - FOOT, .055 * side, an[2] - .045 * live - amp * .45 * Math.sin(a - .9)];
    [hip, kn, an, to].forEach((p, i) => put(8 + j * 4 + i, sink(p)));
  }
  put(16, [0, .012 * Math.sign(roll) * smooth(Math.abs(roll) / .62), .012 + rest * .06]);
}
/**
 * i 番目の人の腕の位相。s は進んだ距離、t は止まらない時計（秒）。
 * t に、進むにつれて小さくなる係数を掛けないこと。たまった分を一気に巻き戻して、脚が震える（泳ぎ終えた後は hold と rest で止める）
 */
export const phase = (s, i, t) => s * RATE * (1 + ((i * 5) % 8 - 3.5) * .012) + i * .37 + t * .42 / SLOW;
/** 飛び込みから浮き上がるまで */
export const surface = (s) => ({ swim: smooth(ramp(s, 7, 9.5)), dive: .62 * (1 - smooth(ramp(s, 4.5, 9))) });
