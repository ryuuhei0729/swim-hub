/** そのほかの機能。読んでいる見出しに合わせて、右の画面を差し替える。画面の中身は screens.js。 */
import { attendance, calendar, chat, entries, goalDetail, phone, practiceByTag, raceByEvent } from './screens.js';

const SHOW = {
  list: () => phone(practiceByTag(), 'back') + phone(raceByEvent(), 'front'),
  goal: () => phone(goalDetail()),
  ai: chat,
  calendar,
  team: () => phone(attendance(), 'back') + phone(entries(), 'front'),
};
export function mountProduct(root, signal) {
  const visual = root.querySelector('.visual'), arts = [...root.querySelectorAll('[data-show]')], sets = {};
  for (const k in SHOW) { const d = document.createElement('div'); d.className = `view1 ${k}`; d.innerHTML = SHOW[k](); visual.append(d); sets[k] = d; }
  let cur = ''; const show = (v) => { if (v === cur) return; sets[cur]?.classList.remove('on'); cur = v; sets[v].classList.add('on'); }; show('list');
  // 公開ページは別オリジンの iframe の中で動くことがあり、IntersectionObserver の rootMargin が効かない。
  // そのため、説明文の実際の位置を測って、読んでいる1つを選ぶ。
  const narrow = matchMedia('(max-width:820px),(max-aspect-ratio:9/10)');
  let raf = 0; const pick = () => {
    raf = 0; const H = innerHeight, line = narrow.matches ? H * .80 : H * .52; let best = arts[0], gap = Infinity;
    for (const a of arts) { const t = a.querySelector('h3').getBoundingClientRect(), b = a.lastElementChild.getBoundingClientRect(), d = Math.abs((t.top + b.bottom) / 2 - line); if (d < gap) { gap = d; best = a; } }
    show(best.dataset.show);
  };
  const queue = () => { if (!raf) raf = requestAnimationFrame(pick); }; addEventListener('scroll', queue, { passive: true, signal }); addEventListener('resize', queue, { signal }); pick();
  const fit = () => visual.querySelectorAll('.ui').forEach((u) => u.style.setProperty('--k', (u.parentElement.clientWidth / 390).toFixed(4)));
  const ro = new ResizeObserver(fit); ro.observe(visual); fit();
  signal.addEventListener('abort', () => { cancelAnimationFrame(raf); ro.disconnect(); for (const k in sets) sets[k].remove(); });
}
