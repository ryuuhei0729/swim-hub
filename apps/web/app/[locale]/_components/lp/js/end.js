/** 料金と結び。はじめの水面へ戻り、足もとを見ていた目線が、最後にまた夕暮れの窓へ上がる。 */
import { clamp, lerp, smooth } from './kit.js';
import { mountWater } from './surface.js';

export function mountEnd(root, signal, mq) {
  const sec = root.querySelector('.end'), tide = sec?.querySelector('.tide'); if (!tide) return;
  const water = mountWater({ sec: tide, canvas: tide.querySelector('.water'), signal, mq, view: () => {
    const r = sec.getBoundingClientRect(), p = clamp(-r.top / Math.max(1, r.height - innerHeight)), narrow = tide.clientWidth < 821;
    return { go: 16 + p * 9, pitch: lerp(.98, .43, smooth(mq.matches ? Math.round(p) : p)), side: narrow ? 0 : -.9, fov: narrow ? .82 : .95 };
  } });
  const ro = new ResizeObserver(() => water.fit()); ro.observe(tide); addEventListener('scroll', water.still, { passive: true, signal }); signal.addEventListener('abort', () => ro.disconnect());
}
