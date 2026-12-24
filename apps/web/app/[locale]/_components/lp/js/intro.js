/** サービスの紹介（3スクロール）。暮れ方のプールの水面を進みながら、練習のタイムと大会のタイムを見せる。 */
import { lerp, ramp, ease, smooth, mountScene } from './kit.js';
import { mountWater } from './surface.js';
import { practiceDetail, practiceList, raceDetail, raceList } from './screens.js';

const STILLS = [0, .5, 1];
/** 一覧の行を押して、詳細が開く区間（練習、大会） */
const OPEN = [[.34, .42], [.76, .84]];
export const mountIntro = (root, signal, mq, T) => mountScene(root.querySelector('.intro'), { stills: STILLS, setup: (kit) => setup(kit, T) }, signal, mq);

function setup({ sec, pin, $, set, beat, narrow, signal, mq }, T) {
  $('.pa .ui').innerHTML = practiceList(T) + practiceDetail(T); $('.pb .ui').innerHTML = raceList(T) + raceDetail(T);
  const rows = [$('.pa .mn'), $('.pb .rl1')], details = [$('.pa .dlg'), $('.pb .dlg')];
  let p = 0;
  // スクロールで水面を進み、少しずつ真下を向く（次の場面の、水を見下ろす眺めへつながる）
  const water = mountWater({ sec, canvas: $('.water'), signal, mq, view: () => ({ go: p * 11, pitch: lerp(.47, .96, smooth(p)), side: narrow() ? 0 : -.9, fov: narrow() ? .82 : .95 }) });
  return {
    fit: water.fit,
    draw(q) { p = q; set(pin, '--a', ease(ramp(q, .16, .42)).toFixed(4)); set(pin, '--b', ease(ramp(q, .58, .84)).toFixed(4)); beat(q < .28 ? 0 : q < .70 ? 1 : 2); OPEN.forEach(([a, b], i) => { set(rows[i], '.hit', q > a - .05 && q < b); set(details[i], '--o', smooth(ramp(q, a, b)).toFixed(4)); }); water.still(); },
  };
}
