/**
 * 起動。場面はそれぞれ独立していて、並べ替えも取り外しも、ここと Lp.tsx のセクション1つずつで済む。
 * LpMount.tsx の useEffect から mount() を呼び、返り値をそのまま cleanup に渡す。
 * 開発時は「起動 → 後片付け → 起動」と続くので、後片付けでは足した部品を取り除き、もう一度起動できる状態に戻す。
 */
import { mountIntro } from './intro.js';
import { mountRace } from './race.js';
import { mountLog } from './log.js';
import { mountRelay } from './relay.js';
import { mountScan } from './scan.js';
import { mountProduct } from './product.js';
import { mountEnd } from './end.js';

/**
 * @param {HTMLElement} root
 * @param {import('../LpMount').LpText} text その言語の文言。各ファイルでは T
 */
export function mount(root, text) {
  const ac = new AbortController(), mq = matchMedia('(prefers-reduced-motion: reduce)');
  for (const f of [mountIntro, mountRace, mountLog, mountRelay, mountScan, mountProduct, mountEnd]) f(root, ac.signal, mq, text);
  const bar = root.querySelector('.bar'), tone = () => bar.classList.toggle('past', scrollY > 24);
  addEventListener('scroll', tone, { passive: true, signal: ac.signal }); tone();
  return () => ac.abort();
}
