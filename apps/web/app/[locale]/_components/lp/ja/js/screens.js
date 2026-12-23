/**
 * アプリの画面。swim-hub の最新コードの寸法・色・文言を写したHTML。
 *   練習一覧 PracticesScreen / PracticeListRows / PracticeTagChips
 *   大会一覧 RecordsScreen / RecordListRows / RecordEventPicker / RecordEventSummary
 *   練習と大会の詳細 DayDetailModal（PracticeLogDetail / TimeTable / RecordDetail）。一覧の行を押すと開く
 *   目標     GoalDetailScreen / GoalBeforeAfter / MilestoneList
 *   出欠     TeamAttendanceTab / AttendanceRow    エントリー TeamEntryBulkFormScreen
 *   連携     AccountCalendarScreen（GoogleCalendarSyncSettings / IOSCalendarSyncSettings）
 * 選手・大会・記録はすべて架空。
 */
import { chrome } from './kit.js';

const f = (d, w = 20) => `<svg viewBox="0 0 24 24" width="${w}" height="${w}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const I = {
  home: '<path d="M3 9.5 12 3l9 6.5V21H3z"/><path d="M9 21v-8h6v8"/>', wave: '<path d="M2 8c2.5-2 4.5-2 7 0s4.500 2 7 0 4-1.500 6 0M2 15c2.500-2 4.500-2 7 0s4.500 2 7 0 4-1.500 6 0"/>', cup: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM17 5h4a4 4 0 0 1-4 5M7 5H3a4 4 0 0 0 4 5"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.870M16 3.130a4 4 0 0 1 0 7.750"/>', goal: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/>', drop: '<path d="M12 2.700l5.660 5.660a8 8 0 1 1-11.310 0z"/>', x: '<path d="M18 6 6 18M6 6l12 12"/>', more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  check: '<path d="M20 6 9 17l-5-5"/>', done: '<path d="M22 11v1a10 10 0 1 1-6-9.140"/><path d="M22 4 12 14l-3-3"/>', dot: '<circle cx="12" cy="12" r="10"/>', trash: '<path d="M3 6h18M19 6l-1 15H6L5 6M9 6V3h6v3"/>', plus: '<path d="M12 5v14M5 12h14"/>', up: '<path d="M12 19V5M5 12l7-7 7 7"/>', down: '<path d="m6 9 6 6 6-6"/>',
};
const TABS = [['ホーム', 'home'], ['練習', 'wave'], ['大会', 'cup'], ['チーム', 'users'], ['目標', 'goal']];
const tabs = (on) => `<div class="tb5">${TABS.map(([n, i]) => `<span${n === on ? ' class="a"' : ''}>${f(I[i], 22)}${n}</span>`).join('')}</div>`;
const chips = (list, on, more) => `<div class="cps">${list.map(([n, c]) => `<span${n === on ? ' class="a"' : ''}>${c ? `<i style="background:${n === on ? '#fff' : c}"></i>` : ''}${n}</span>`).join('')}${more ? `<span class="mo">その他${f(I.down, 14)}</span>` : ''}</div>`;
const date = (d, w) => `<div class="dt ${w === '日' ? 'sun' : w === '土' ? 'sat' : ''}"><b>${d}</b><span>${w}</span></div>`;

/* ── 練習 ── */
const TAG = { ゴールセット: '#fecaca', 持久力: '#bfdbfe', スプリント: '#fde68a', フォーム: '#bbf7d0' };
const TAGS = [['ゴールセット', '#f87171'], ['持久力', '#60a5fa'], ['スプリント', '#fbbf24'], ['フォーム', '#4ade80']];
const menu = ([m, c, st, avg, tag]) => `<div class="mn"><p><span>${m}<em> @${c}${st ? ` ${st}` : ''}</em></span><small>平均</small><strong>${avg}</strong></p>${tag ? `<u style="background:${TAG[tag]}">${tag}</u>` : ''}</div>`;
const DAYS = [
  ['18', '木', '朝練', '市民プール', [['50m × 6 × 3', "1'30\"", '自由形', '33.21', 'ゴールセット']]],
  ['16', '火', '午後練', '市民プール', [['100m × 8', "1'40\"", '自由形', '1:12.46', '持久力'], ['25m × 8', "1'00\"", 'バタフライ', '14.82', 'スプリント']]],
  ['13', '土', '午後練', '市民総合プール', [['200m × 4', "3'30\"", '自由形', '2:31.05', '持久力']]],
  ['11', '木', '朝練', '市民プール', [['50m × 6 × 3', "1'30\"", '自由形', '33.64', 'ゴールセット']]],
  ['9', '火', '午後練', '市民プール', [['50m × 8', "1'20\"", '背泳ぎ', '39.17', 'フォーム'], ['50m × 4', "2'00\"", '自由形', '29.88', 'スプリント']]],
];
export const practiceList = () => `<div class="sc top gy">${chips(TAGS)}<p class="mh">2026年6月</p><div class="ls">${DAYS.map(([d, w, t, p, ms]) => `<div class="lr">${date(d, w)}<div class="lb"><b>${t}<small> · ${p}</small></b>${ms.map(menu).join('')}</div></div>`).join('')}</div></div>${chrome('練習', '')}${tabs('練習')}`;
const GOALSET = [['6/18', '木', '33.21'], ['6/11', '木', '33.64'], ['6/4', '木', '33.92'], ['5/28', '木', '34.15'], ['5/21', '木', '34.08'], ['5/14', '木', '34.57'], ['5/7', '木', '34.90'], ['4/30', '木', '35.26']];
const practiceByTag = () => `<div class="sc top gy fx">${chips(TAGS, 'ゴールセット')}<p class="mh">自由形</p><div class="ls">${GOALSET.map(([d, w, a]) => `<div class="lr wide">${date(d, w)}<div class="lb">${menu(['50m × 6 × 3', "1'30\"", '', a])}<small class="sb">朝練 · 市民プール</small></div></div>`).join('')}</div></div>`;
/** 絞り込む前の一覧に、タグで絞り込んだ後の一覧を重ねる。切り替えは product.js */
export const practiceFilter = () => practiceList() + practiceByTag();

/* ── 大会 ── */
const EVENTS = [['100m 自由形'], ['50m 自由形'], ['200m 自由形']];
const best = (b) => `<i class="bb${b[0] === '+' ? ' slow' : ''}">${b === '初' ? b : `Best${b}`}</i>`;
const MEETS = [
  ['14', '日', '春季記録会', '市民総合プール', [['100m 自由形', '58.34', '-0.68'], ['50m 自由形', '26.91', '-0.22']], '6月'],
  ['17', '日', '市民記録会', '市民プール', [['100m 自由形', '59.02', '-0.41'], ['200m 自由形', '2:09.44', '-1.87']], '5月'],
  ['26', '日', '春の短距離大会', '県立プール', [['50m 自由形', '27.13', '-0.35'], ['50m バタフライ', '29.80', '-0.12']], '4月'],
];
export const raceList = () => `<div class="sc top gy">${chips(EVENTS, '', 1)}${MEETS.map(([d, w, t, p, rs, m]) => `<p class="mh">2026年${m}</p><div class="ls"><div class="lr">${date(d, w)}<div class="lb"><b class="tt">${t}<small> · ${p}</small><u>長水路</u></b>${rs.map(([e, v, b]) => `<p class="rl1"><span>${e}</span><strong>${v}</strong>${best(b)}</p>`).join('')}</div></div></div>`).join('')}</div>${chrome('大会', '')}${tabs('大会')}`;
const HISTORY = [['2026年', [['6/14', '日', '春季記録会', '58.34', '-0.68'], ['5/17', '日', '市民記録会', '59.02', '-0.41']]], ['2025年', [['11/23', '日', '秋季記録会', '59.43', '-0.52'], ['8/24', '日', '夏季大会', '59.95', '-0.79'], ['6/8', '日', '春季記録会', '1:00.74', '-1.36']]], ['2024年', [['8/25', '日', '夏季大会', '1:02.10', '初']]]];
const raceByEvent = () => `<div class="sc top gy fx">${chips(EVENTS, '100m 自由形', 1)}<div class="flt"><div class="sg"><span>全て</span><span>短水路</span><span class="a">長水路</span></div><label><i></i>引き継ぎ</label></div>
  <div class="sum"><div><small>自己ベスト</small><b>58.34</b><small>2026/06/14 春季記録会</small></div><div class="ago"><small>1年前の自己ベスト</small><b>1:00.74</b><small>2025/06/20 時点</small></div><p><span>${f(I.up, 14)}この1年で 2.40 速くなった</span></p></div>
  ${HISTORY.map(([y, rs]) => `<p class="mh">${y}</p><div class="ls">${rs.map(([d, w, t, v, b]) => `<div class="lr wide one">${date(d, w)}<span class="nm1">${t}</span><u class="lg">長水路</u><strong>${v}</strong>${best(b)}</div>`).join('')}</div>`).join('')}</div>`;
export const raceFilter = () => raceList() + raceByEvent();

/* ── 練習と大会の詳細（一覧のいちばん上の行を押した後） ── */
const fix = (t) => (t >= 60 ? `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}` : t.toFixed(2));
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const more = `<i class="mo1">${f(I.more, 18)}</i>`;
const dialog = (title, body) => `<div class="dlg"><div class="dc"><div class="dh"><b>${title}</b><i>${f(I.x, 24)}</i></div><div class="db">${body}</div></div></div>`;
/** 1本ごとのタイム [セット][本]。平均は一覧の 33.21 と同じになる */
export const SETS = [[33.62, 33.41, 33.28, 33.35, 33.20, 32.94], [33.58, 33.38, 33.24, 33.19, 33.12, 32.87], [33.46, 33.30, 33.17, 33.05, 32.96, 32.66]];
export const practiceDetail = () => { const [, , t, p, [[m, c, st, , tag]]] = DAYS[0], all = SETS.flat(), row = (h, vs, cls = '') => `<tr${cls && ` class="${cls}"`}><th>${h}</th>${vs.join('')}</tr>`;
  return dialog(t, `<div class="d1"><p class="dk">${`<u class="gr">練習ログ</u>`}${more}</p><b class="dt1">${t}</b><p class="dp">${f(I.pin, 14)}${p}</p>
  <div class="dg"><u class="dtg" style="background:${TAG[tag]}">${tag}</u><div class="dx"><small>練習内容</small>${more}<p><span>${m.replace(/\d+/g, '<b>$&</b>')}</span><span><b>${c}</b>　<b>${st}</b></span></p></div>
  <p class="dm"><i></i>タイム</p><div class="dx"><table>${row('', SETS.map((_, i) => `<th>${i + 1}セット目</th>`), 'h')}${SETS[0].map((_, r) => row(`${r + 1}本目`, SETS.map((s) => `<td${s[r] === Math.min(...s) ? ' class="lo"' : ''}>${fix(s[r])}</td>`))).join('')}${row('セット平均', SETS.map((s) => `<td>${fix(mean(s))}</td>`), 'av1')}</table>
  <p class="ds"><span>全体最速<b>${fix(Math.min(...all))}</b></span><span>全体平均<b>${fix(mean(all))}</b></span></p></div></div></div>`); };
/** 途中タイム [距離, 秒]。最後は一覧の 58.34 と同じ */
export const SPLITS = [[25, 13.21], [50, 27.80], [75, 42.91], [100, 58.34]];
export const raceDetail = () => { const [, , t, p, [[e, v, b]]] = MEETS[0], at = Object.fromEntries([[0, 0], ...SPLITS]), lap = (d, n) => (d % n ? '-' : fix(at[d] - at[d - n]));
  return dialog(t, `<div class="d2"><p class="dk"><u>大会</u><b>${t}</b>${more}</p><p class="dp"><span>${f(I.pin, 14)}${p}</span><span>${f(I.drop, 14)}長水路(50m)</span></p>
  <div class="dr"><div class="dx">${more}<p><small>種目</small><b>${e.replace(' ', '')}</b></p><p><small>タイム</small><strong>${v}</strong><i class="bb1">自己ベスト<b>${b}</b></i><em>(RT 0.68)</em></p></div>
  <div class="dl"><p class="lt"><span class="a">距離別 Lap</span><span>All Lap</span></p><table><tr><th>距離</th><th>Split</th><th>25m Lap</th><th>50m Lap</th></tr>${SPLITS.map(([d, s]) => `<tr><td>${d}m</td><td>${fix(s)}</td><td>${lap(d, 25)}</td><td>${lap(d, 50)}</td></tr>`).join('')}</table></div>
  <div class="dn"><small>メモ</small>前半は楽に入れた。後半の50mは、テンポを落とさずに泳げた。</div></div><p class="da1">${f(I.plus, 18)}大会記録を追加</p></div>`); };

/* ── 目標 ── */
const MS = [[1, '前半のタイム', '50m: 27.80', '2026年5月31日'], [1, 'ゴールセット', '50m × 6本 × 3セット @33.50 平均', '2026年6月30日'], [0, 'ゴールセット', '50m × 6本 × 3セット @32.80 平均', '2026年7月31日'], [0, '後半の持久力', "100m × 8本 (1'30\"サークル) 完遂", '2026年8月10日']];
export const goalDetail = () => `<div class="sc top gy"><div class="gc"><b class="gd">2026/08/23</b><span class="gn">夏季大会 (長水路)</span><div class="gh"><b>100m 自由形</b><div class="gt"><small>目標タイム</small><strong>57.50</strong></div><div class="ga"><span>あと64日</span><i></i><span>あと0.84秒</span></div><div class="gb"><small>現在のベスト</small><strong>58.34</strong></div></div></div>
  <div class="gc"><div class="gs"><b>マイルストーン (2/4)</b><span>${f(I.plus, 16)}追加</span></div><p class="gp"><span>マイルストーン達成率</span><span>50%</span></p><div class="gr1"><i></i></div>
  ${MS.map(([ok, t, s, d]) => `<div class="mi1${ok ? ' ok1' : ''}"><p>${f(ok ? I.done : I.dot, 18)}<b>${t}</b>${ok ? '<u>達成！</u>' : ''}</p><strong>${s}</strong><small>期限: ${d}</small></div>`).join('')}</div></div>${chrome('目標詳細')}`;

/* ── チーム ── */
const EVS = [['20', '土', '午後練', '市民プール', 0], ['21', '日', '合同練習', '県立プール', 0], ['23', '火', '午後練', '市民プール', 1], ['25', '木', '朝練', '市民プール', 0], ['28', '日', '夏季記録会', '市民総合プール', 0, 1], ['30', '火', '午後練', '市民プール', -1]];
export const attendance = () => `<div class="sc top gy"><p class="mh">2026年6月</p><div class="ls att">${EVS.map(([d, w, t, p, a, c]) => `<div class="ar">${date(d, w)}<div class="ab"><b${c ? ' class="cp"' : ''}>${a < 0 ? '<i></i>' : ''}${t}</b><small>@ ${p}</small></div><div class="as">${['出席', '欠席', 'その他'].map((x, i) => `<span${i === a ? ` class="s${i}"` : ''}>${x}</span>`).join('')}</div></div>`).join('')}</div></div>${chrome('出欠')}${tabs('チーム')}`;
const ENT = [['青木 凪', '100m 自由形', '58.34'], ['石田 蒼', '200m 個人メドレー', '2:24.61'], ['大野 紬', '50m 平泳ぎ', '35.90']];
export const entries = () => `<div class="sc top"><div class="bd e0"><div class="ch"><b class="h">夏季記録会</b><span class="d">選手を選択して、大会エントリーを代理入力できます。</span></div><span class="ad1">${f(I.users, 16)}選手を追加</span>
  ${ENT.map(([n, e, t]) => `<div class="ec"><b>${n}</b><div class="er"><div class="e2"><div><small>種目 1</small><span class="fi">${e}</span></div><div><small>メモ</small><span class="fi ph">メモ（任意）</span></div></div><p><small>エントリータイム</small><em>ベストタイムを流用</em></p><span class="fi">${t}</span><i class="pill">ベストタイム: ${t}</i></div></div>`).join('')}</div></div>${chrome('エントリー代理入力')}<div class="ft"><span class="cx">キャンセル</span><span class="sv">まとめて登録</span></div>`;

/* ── 連携 ── */
const sync = (t) => `<div class="syn"><p><b>${t}</b><u>連携中</u></p><div><span>練習記録を自動同期</span><i></i></div><div><span>大会記録を自動同期</span><i></i></div></div>`;
const CAL = { 2: ['p', '午後練'], 4: ['p', '朝練'], 6: ['p', '午後練'], 9: ['p', '午後練'], 11: ['p', '朝練'], 13: ['p', '午後練'], 14: ['r', '春季記録会'], 16: ['p', '午後練'], 18: ['p', '朝練'], 20: ['p', '午後練'], 23: ['p', '午後練'], 25: ['p', '朝練'], 28: ['r', '夏季記録会'], 30: ['p', '午後練'] };
const month = () => `<div class="sc top cal"><b>2026年6月</b><div class="cg">${['日', '月', '火', '水', '木', '金', '土'].map((d) => `<small>${d}</small>`).join('')}<div></div>${Array.from({ length: 30 }, (_, i) => { const e = CAL[i + 1]; return `<div><span>${i + 1}</span>${e ? `<i class="${e[0]}" style="--n:${i}">${e[1]}</i>` : ''}</div>`; }).join('')}</div></div>${chrome('カレンダー', '')}`;
const account = () => `<div class="sc top gy syns">${sync('Googleカレンダー連携')}${sync('iOSカレンダー連携')}</div>${chrome('カレンダー')}`;
export const calendar = () => phone(month(), 'back') + phone(account(), 'front');
export const chat = () => phone(`<div class="sc top chat"><p class="cht"><span>SwimHub と連携中</span></p>
  <p class="me1">100m自由形、この1年でどれくらい速くなった？</p>
  <div class="ai"><small>SwimHub　種目の記録の推移を見る</small><p>1年前の自己ベスト <b>1:00.74</b> から <b>58.34</b> へ、<b>2.40秒</b>速くなりました。直近の大会でも0.68秒更新しています。</p></div>
  <p class="me1">今日の朝練を登録して。50mを4本、2分サークル。タイムは29.8、29.9、30.1、29.7。</p>
  <div class="ai"><small>SwimHub　練習ログを登録する</small><p>6月18日の朝練に、50m × 4本を登録しました。平均は29.88秒です。</p></div></div>${chrome('AIアプリ', '')}`);
export function phone(html, cls = '') { return `<div class="dev ${cls}"><div class="glass"><div class="ui">${html}</div></div></div>`; }
