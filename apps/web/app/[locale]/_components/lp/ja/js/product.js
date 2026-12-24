/**
 * 読んでいる見出しに合わせて、右の画面を差し替える（.app の2か所: 練習記録と、その他の機能）。画面の中身は screens.js。
 * .long の見出しは .hold が画面に留まり、その間のスクロール量 q（0..1）だけで右の画面が動く。戻せば巻き戻る。
 */
import { attendance, calendar, chat, entries, goalOpen, menuPhoto, menuPick, phone, practiceFilter, raceFilter } from './screens.js';
import { clamp, ramp, smooth } from './kit.js';
import { drawTyping, timeForm } from './typing.js';

const SHOW = {
  type: () => phone(timeForm()),
  pick: menuPick,
  photo: menuPhoto,
  list: () => phone(practiceFilter(), 'back') + phone(raceFilter(), 'front'),
  goal: () => phone(goalOpen()),
  ai: chat,
  calendar,
  team: () => phone(attendance(), 'back') + phone(entries(), 'front'),
};
/** 絞り込みの動き [端末, 押す q, 絞り込む q]。練習のタグ → 大会の種目の順。後ろの半分は、絞り込んだ一覧を読む時間に残す */
const FILTER = [['back', .06, .13], ['front', .30, .37]];
/** goal は、カードを押す → 目標詳細が入る（--g）→ 中を下へ送る（--s。スマホだけ。下の途中目標が切れるため）。still は動きを減らす設定。途中の姿を見せず、行き着いた姿だけにする */
const PLAY = {
  type: drawTyping,
  list: (view, q, still) => FILTER.forEach(([d, tap, cut]) => { const c = view.querySelector(`.${d}`).classList; c.toggle('tap', !still && q > tap); c.toggle('cut', still || q > cut); }),
  goal: (view, q, still) => { const g = still ? Math.round(q) : smooth(ramp(q, .40, .56)); view.querySelector('.go2:last-of-type').classList.toggle('hit', !still && q > .30); const push = view.querySelector('.push').style; push.setProperty('--g', g.toFixed(4)); push.setProperty('--s', still ? 0 : smooth(ramp(q, .66, .88)).toFixed(4)); },
};

export function mountProduct(root, signal, mq) { root.querySelectorAll('.app').forEach((sec) => mountApp(sec, signal, mq)); }

function mountApp(sec, signal, mq) {
  const visual = sec.querySelector('.visual'), arts = [...sec.querySelectorAll('[data-show]')], sets = {};
  for (const { dataset: { show: k } } of arts) { const d = document.createElement('div'); d.className = `view1 ${k}`; d.innerHTML = SHOW[k](); visual.append(d); sets[k] = d; }
  let cur = ''; const show = (v) => { if (v === cur) return; sets[cur]?.classList.remove('on'); cur = v; sets[v].classList.add('on'); };
  show(arts[0].dataset.show);
  // 公開ページは別オリジンの iframe の中で動くことがあり、IntersectionObserver の rootMargin が効かない。
  // そのため、説明文の実際の位置を測って、読んでいる1つを選ぶ。
  const narrow = matchMedia('(max-width:820px),(max-aspect-ratio:9/10)');
  let raf = 0; const pick = () => {
    raf = 0; const H = innerHeight, line = narrow.matches ? H * .80 : H * .52; let best = arts[0], gap = Infinity;
    for (const a of arts) {
      const hold = a.querySelector('.hold'), t = a.querySelector('h3').getBoundingClientRect(), b = (hold ?? a).lastElementChild.getBoundingClientRect(), d = Math.abs((t.top + b.bottom) / 2 - line); if (d < gap) { gap = d; best = a; }
      if (hold) { const r = a.getBoundingClientRect(), top = parseFloat(getComputedStyle(hold).top) || 0; PLAY[a.dataset.show](sets[a.dataset.show], clamp((top - r.top) / Math.max(1, r.height - hold.offsetHeight)), mq.matches); }
    }
    show(best.dataset.show);
  };
  const queue = () => { if (!raf) raf = requestAnimationFrame(pick); }; addEventListener('scroll', queue, { passive: true, signal }); addEventListener('resize', queue, { signal }); pick();
  const fit = () => visual.querySelectorAll('.ui').forEach((u) => u.style.setProperty('--k', (u.parentElement.clientWidth / 390).toFixed(4)));
  const ro = new ResizeObserver(fit); ro.observe(visual); fit();
  signal.addEventListener('abort', () => { cancelAnimationFrame(raf); ro.disconnect(); for (const k in sets) sets[k].remove(); });
}
