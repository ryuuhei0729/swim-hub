/** サービスの紹介（3スクロール）。暮れ方のプールの水面を進みながら、練習のタイムと大会のタイムを見せる。 */
import { lerp, ramp, ease, smooth, mountScene } from './kit.js';
import { mountWater } from './surface.js';
import { practiceList, raceList } from './screens.js';

const STILLS = [0, .5, 1];
export const mountIntro = (root, signal, mq) => mountScene(root.querySelector('.intro'), { stills: STILLS, setup }, signal, mq);

function setup({ sec, pin, $, set, beat, narrow, signal, mq }) {
  $('.pa .ui').innerHTML = practiceList(); $('.pb .ui').innerHTML = raceList();
  let p = 0;
  // スクロールで水面を進み、少しずつ真下を向く（次の場面の、水を見下ろす眺めへつながる）
  const water = mountWater({ sec, canvas: $('.water'), signal, mq, view: () => ({ go: p * 11, pitch: lerp(.47, .96, smooth(p)), side: narrow() ? 0 : -.9, fov: narrow() ? .82 : .95 }) });
  return {
    fit: water.fit,
    draw(q) { p = q; set(pin, '--a', ease(ramp(q, .16, .42)).toFixed(4)); set(pin, '--b', ease(ramp(q, .58, .84)).toFixed(4)); beat(q < .28 ? 0 : q < .70 ? 1 : 2); water.still(); },
  };
}
