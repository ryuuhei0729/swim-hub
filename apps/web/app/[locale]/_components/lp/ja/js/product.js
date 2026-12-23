/** そのほかの機能。読んでいる見出しに合わせて、右の画面を差し替える。画面の中身は screens.js。 */
import { attendance, calendar, chat, entries, goalDetail, phone, practiceFilter, raceFilter } from './screens.js';

const SHOW = {
  list: () => phone(practiceFilter(), 'back') + phone(raceFilter(), 'front'),
  goal: () => phone(goalDetail()),
  ai: chat,
  calendar,
  team: () => phone(attendance(), 'back') + phone(entries(), 'front'),
};
/** 絞り込みの動き [ミリ秒, 端末, クラス]。練習のタグ → 大会の種目の順に、押して（tap）、絞り込む（cut） */
const FILTER = [[1000, 'back', 'tap'], [1450, 'back', 'cut'], [2300, 'front', 'tap'], [2750, 'front', 'cut']];
export function mountProduct(root, signal, mq) {
  const visual = root.querySelector('.visual'), arts = [...root.querySelectorAll('[data-show]')], sets = {};
  for (const k in SHOW) { const d = document.createElement('div'); d.className = `view1 ${k}`; d.innerHTML = SHOW[k](); visual.append(d); sets[k] = d; }
  let cur = ''; const show = (v) => { if (v === cur) return; sets[cur]?.classList.remove('on'); cur = v; sets[v].classList.add('on'); };
  // 絞り込む前の一覧から始め、画面が見えてから絞り込む。離れたら元に戻し、次に来た時にまた見せる
  let timers = [], playing = false; const devs = FILTER.map(([, d]) => sets.list.querySelector(`.${d}`));
  const filter = (on) => {
    if (on === playing) return; playing = on; timers.forEach(clearTimeout); timers = [];
    FILTER.forEach(([ms, , c], i) => { if (!on) devs[i].classList.remove(c); else if (mq.matches) { if (c === 'cut') devs[i].classList.add(c); } else timers.push(setTimeout(() => devs[i].classList.add(c), ms)); });
  };
  show('list');
  // 公開ページは別オリジンの iframe の中で動くことがあり、IntersectionObserver の rootMargin が効かない。
  // そのため、説明文の実際の位置を測って、読んでいる1つを選ぶ。
  const narrow = matchMedia('(max-width:820px),(max-aspect-ratio:9/10)');
  let raf = 0; const pick = () => {
    raf = 0; const H = innerHeight, line = narrow.matches ? H * .80 : H * .52; let best = arts[0], gap = Infinity;
    for (const a of arts) { const t = a.querySelector('h3').getBoundingClientRect(), b = a.lastElementChild.getBoundingClientRect(), d = Math.abs((t.top + b.bottom) / 2 - line); if (d < gap) { gap = d; best = a; } }
    show(best.dataset.show); const v = visual.getBoundingClientRect(); filter(cur === 'list' && v.top < H * .45 && v.bottom > H * .3);
  };
  const queue = () => { if (!raf) raf = requestAnimationFrame(pick); }; addEventListener('scroll', queue, { passive: true, signal }); addEventListener('resize', queue, { signal }); pick();
  const fit = () => visual.querySelectorAll('.ui').forEach((u) => u.style.setProperty('--k', (u.parentElement.clientWidth / 390).toFixed(4)));
  const ro = new ResizeObserver(fit); ro.observe(visual); fit();
  signal.addEventListener('abort', () => { cancelAnimationFrame(raf); filter(false); ro.disconnect(); for (const k in sets) sets[k].remove(); });
}
