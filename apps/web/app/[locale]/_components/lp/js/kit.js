/**
 * 場面の土台。
 * どの場面も「スクロール量 p（0..1）だけの関数」。戻せば正確に巻き戻り、スクロールは奪わない。
 * mountScene に渡す setup は { fit, draw(p) } を返す。draw は p が動いた時だけ呼ばれる。
 */
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const ramp = (x, a, b) => clamp((x - a) / (b - a));
export const smooth = (t) => t * t * (3 - 2 * t);
export const ease = (t) => (t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

const NS = 'http://www.w3.org/2000/svg';
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '⌫'];
/** next は、キーの上に出すボタンの文言。無ければ出さない */
export const keypad = (next) => `<div class="kb${next ? '' : ' bare'}">${next ? `<p><b>${next}</b></p>` : ''}${KEYS.map((k) => `<span data-k="${k}">${k}</span>`).join('')}</div>`;
/** 画面の上。back は戻るボタンの文言。無ければ出さない */
export const chrome = (title, back = '') => `<div class="st"><b>9:41</b><i></i></div><div class="hd">${back ? `<span class="bk">${back}</span>` : ''}<b>${title}</b></div>`;
export const seg = (a, sel, k) => `<div class="sg" data-g="${k}">${a.map((x) => `<span${x === sel ? ' class="a"' : ''}>${x}</span>`).join('')}</div>`;

export function mountScene(sec, { stills, setup }, signal, mq) {
  if (!sec) return;
  const $ = (s) => sec.querySelector(s), $$ = (s) => [...sec.querySelectorAll(s)], pin = $('.pin'), copies = $$('.say > p, .say > div');
  const put = new Map();
  /** 変わった時だけDOMに書く。'text' / '.class' / CSSプロパティ */
  const set = (n, k, v) => { let m = put.get(n); if (!m) put.set(n, (m = {})); if (m[k] === v) return; m[k] = v; if (k === 'text') n.textContent = v; else if (k[0] === '.') n.classList.toggle(k.slice(1), v); else n.style.setProperty(k, v); };
  const narrow = () => pin.clientWidth < 821 || pin.clientWidth < pin.clientHeight * .9;
  /** pin の左上を原点にした矩形 */
  const box = (e) => { const o = pin.getBoundingClientRect(), r = e.getBoundingClientRect(); return { l: r.left - o.left, r: r.right - o.left, t: r.top - o.top, b: r.bottom - o.top, x: (r.left + r.right) / 2 - o.left, y: (r.top + r.bottom) / 2 - o.top }; };
  const threads = (n) => { const svg = $('.thread'), ps = Array.from({ length: n }, () => { const p = document.createElementNS(NS, 'path'); p.setAttribute('pathLength', '1'); svg.append(p); return p; }); signal.addEventListener('abort', () => ps.forEach((p) => p.remove())); return ps; };
  const curve = (e, a, b, vert) => { const d = vert ? (b.y - a.y) * .5 : (b.x - a.x) * .5; e.setAttribute('d', vert ? `M${a.x} ${a.y}C${a.x} ${a.y + d} ${b.x} ${b.y - d} ${b.x} ${b.y}` : `M${a.x} ${a.y}C${a.x + d} ${a.y} ${b.x - d} ${b.y} ${b.x} ${b.y}`); };
  /** 線のうち a..b だけを見せる */
  const dash = (e, a, b) => { e.style.strokeDasharray = `0 ${a.toFixed(4)} ${Math.max(0, b - a).toFixed(4)} 2`; e.style.opacity = b - a > .001 ? 1 : 0; };
  /** 言葉は1つずつ */
  const beat = (i) => copies.forEach((c, j) => { set(c, '.on', i === j); });
  /** 390pt で組んだ画面を、端末の幅に合わせる */
  const fitUI = () => $$('.ui').forEach((u) => set(u, '--k', (u.parentElement.clientWidth / 390).toFixed(4)));
  /** スクロールする本文の中での高さ */
  const top = (n, body) => { let t = 0; while (n && n !== body) { t += n.offsetTop; n = n.offsetParent; } return t; };

  const s = setup({ sec, pin, $, $$, set, box, narrow, threads, curve, dash, beat, top, signal, mq });
  let p = -1, raf = 0, last = 0, seen = false, fitted = false;
  const fit = () => { fitUI(); s.fit?.(); fitted = true; };
  const goal = () => { const r = sec.getBoundingClientRect(), x = clamp(-r.top / Math.max(1, r.height - pin.clientHeight)); return mq.matches ? stills.reduce((a, b) => (Math.abs(b - x) < Math.abs(a - x) ? b : a)) : x; };
  function frame(now) {
    raf = 0; const g = goal(), dt = Math.min(.05, (now - last) / 1000 || .016); last = now;
    const next = p < 0 || mq.matches || Math.abs(g - p) > .4 ? g : p + (g - p) * (1 - Math.exp(-dt * 12)), rest = Math.abs(g - next) < .0003;
    p = rest ? g : next; if (!fitted) fit(); s.draw(p); if (!rest) loop();
  }
  const loop = () => { if (!raf && seen) raf = requestAnimationFrame(frame); };
  const io = new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (seen) { fit(); loop(); } }, { rootMargin: '20% 0px' }); io.observe(sec);
  const ro = new ResizeObserver(() => { fit(); loop(); }); ro.observe(pin);
  addEventListener('scroll', loop, { passive: true, signal });
  signal.addEventListener('abort', () => { io.disconnect(); ro.disconnect(); cancelAnimationFrame(raf); });
}
