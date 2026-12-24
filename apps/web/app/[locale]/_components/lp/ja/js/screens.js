/**
 * アプリの画面。swim-hub の最新コードの寸法・色・文言を写したHTML。
 *   練習一覧 PracticesScreen / PracticeListRows / PracticeTagChips
 *   大会一覧 RecordsScreen / RecordListRows / RecordEventPicker / RecordEventSummary
 *   練習と大会の詳細 DayDetailModal（PracticeLogDetail / TimeTable / RecordDetail）。一覧の行を押すと開く
 *   目標     GoalsScreen（FocusPointCard / GoalCard）/ GoalDetailScreen / GoalBeforeAfter / MilestoneList
 *   タブ画面の見出しは TabScreenHeader、下のタブは iOS 26 の浮いたタブバー
 *   出欠     TeamAttendanceTab / AttendanceRow    エントリー TeamEntryBulkFormScreen
 *   連携     AccountCalendarScreen（GoogleCalendarSyncSettings / IOSCalendarSyncSettings）
 * 選手・大会・記録はすべて架空。
 */
import { chrome } from './kit.js';

const f = (d, w = 20) => `<svg viewBox="0 0 24 24" width="${w}" height="${w}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const I = {
  home: '<path d="M3 9.5 12 3l9 6.5V21H3z"/><path d="M9 21v-8h6v8"/>', wave: '<path d="M2 8c2.5-2 4.5-2 7 0s4.500 2 7 0 4-1.500 6 0M2 15c2.500-2 4.500-2 7 0s4.500 2 7 0 4-1.500 6 0"/>', cup: '<circle cx="12" cy="8" r="6"/><path d="M8.500 13 7 22l5-3 5 3-1.500-9"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.870M16 3.130a4 4 0 0 1 0 7.750"/>', goal: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/>', drop: '<path d="M12 2.700l5.660 5.660a8 8 0 1 1-11.310 0z"/>', x: '<path d="M18 6 6 18M6 6l12 12"/>', more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  check: '<path d="M20 6 9 17l-5-5"/>', done: '<path d="M22 11v1a10 10 0 1 1-6-9.140"/><path d="M22 4 12 14l-3-3"/>', dot: '<circle cx="12" cy="12" r="10"/>', trash: '<path d="M3 6h18M19 6l-1 15H6L5 6M9 6V3h6v3"/>', plus: '<path d="M12 5v14M5 12h14"/>', up: '<path d="M12 19V5M5 12l7-7 7 7"/>', down: '<path d="m6 9 6 6 6-6"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.730 21a2 2 0 0 1-3.460 0"/>', box: '<path d="m9 11 3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>', user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>', clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>', edit: '<path d="M17 3a2.830 2.830 0 1 1 4 4L7.500 20.500 2 22l1.500-5.500z"/>', undo: '<path d="M1 4v6h6M3.510 15a9 9 0 1 0 2.130-9.360L1 10"/>',
};
const TABS = [['ホーム', 'home'], ['練習', 'wave'], ['大会', 'cup'], ['チーム', 'users'], ['目標', 'goal']];
const tabs = (on) => `<div class="tb5">${TABS.map(([n, i]) => `<span${n === on ? ' class="a"' : ''}>${f(I[i], 22)}${n}</span>`).join('')}</div>`;
/** タブ画面の上（左に画面名、右にお知らせ・出欠・アカウント） */
const tabHead = (title) => `<div class="st g"><b>9:41</b><i></i></div><div class="hd g"><b>${title}</b><span>${['bell', 'box', 'user'].map((i) => f(I[i], 21)).join('')}</span></div>`;
const chips = (list, on, more) => `<div class="cps"><div>${list.map(([n, c]) => `<span${n === on ? ' class="a"' : ''}>${c ? `<i style="background:${n === on ? '#fff' : c}"></i>` : ''}${n}</span>`).join('')}</div>${more ? `<span class="mo">その他${f(I.down, 14)}</span>` : ''}</div>`;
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
export const practiceList = () => `<div class="sc top gy">${chips(TAGS)}<p class="mh">2026年6月</p><div class="ls">${DAYS.map(([d, w, t, p, ms]) => `<div class="lr">${date(d, w)}<div class="lb"><b>${t}<small> · ${p}</small></b>${ms.map(menu).join('')}</div></div>`).join('')}</div></div>${tabHead('練習')}${tabs('練習')}`;
const GOALSET = [['6/18', '木', '33.21'], ['6/11', '木', '33.64'], ['6/4', '木', '33.92'], ['5/28', '木', '34.15'], ['5/21', '木', '34.08'], ['5/14', '木', '34.57'], ['5/7', '木', '34.90'], ['4/30', '木', '35.26']];
const practiceByTag = () => `<div class="sc top gy fx">${chips(TAGS, 'ゴールセット')}<p class="mh">自由形</p><div class="ls">${GOALSET.map(([d, w, a]) => `<div class="lr wide">${date(d, w)}<div class="lb">${menu(['50m × 6 × 3', "1'30\"", '', a])}<small class="sb">朝練 · 市民プール</small></div></div>`).join('')}</div></div>`;
/** 絞り込む前の一覧に、タグで絞り込んだ後の一覧を重ねる。切り替えは product.js */
export const practiceFilter = () => practiceList() + practiceByTag();

/* ── 大会 ── */
const EVENTS = [['100m Fr'], ['50m Fr'], ['200m Fr'], ['50m Fly']];
const best = (b) => `<i class="bb${b[0] === '+' ? ' slow' : ''}">${b === '初' ? b : `Best${b}`}</i>`;
const MEETS = [
  ['14', '日', '春季記録会', '市民総合プール', [['100m 自由形', '58.34', '-0.68'], ['50m 自由形', '26.91', '-0.22']], '6月'],
  ['17', '日', '市民記録会', '市民プール', [['100m 自由形', '59.02', '-0.93'], ['200m 自由形', '2:09.44', '-1.87']], '5月'],
  ['26', '日', '春の短距離大会', '県立プール', [['50m 自由形', '27.13', '-0.35'], ['50m バタフライ', '29.80', '-0.12']], '4月'],
];
export const raceList = () => `<div class="sc top gy">${chips(EVENTS, '', 1)}${MEETS.map(([d, w, t, p, rs, m]) => `<p class="mh">2026年${m}</p><div class="ls"><div class="lr">${date(d, w)}<div class="lb"><b class="tt">${t}<small> · ${p}</small><u>長水路</u></b>${rs.map(([e, v, b]) => `<p class="rl1"><span>${e}</span><strong>${v}</strong>${best(b)}</p>`).join('')}</div></div></div>`).join('')}</div>${tabHead('大会')}${tabs('大会')}`;
/** 長水路（L）と短水路（S）。タイムの右は、そのときの同じ水路のベストとの差 */
const COURSE = { L: '<u class="lg">長水路</u>', S: '<u class="lg s">短水路</u>' };
const HISTORY = [
  ['2026年', [['6/14', '日', '春季記録会', 'L', '58.34', '-0.68'], ['5/17', '日', '市民記録会', 'L', '59.02', '-0.93'], ['2/21', '土', '冬季記録会', 'S', '57.18', '-0.75']]],
  ['2025年', [['11/23', '日', '秋季記録会', 'S', '57.93', '初'], ['8/24', '日', '夏季大会', 'L', '59.95', '-0.79'], ['6/8', '日', '春季記録会', 'L', '1:00.74', '-1.36']]],
  ['2024年', [['8/25', '日', '夏季大会', 'L', '1:02.10', '初']]],
];
const BESTS = [['L', '58.34', '2026/06/14 春季記録会'], ['S', '57.18', '2026/02/21 冬季記録会']];
const raceByEvent = () => `<div class="sc top gy fx">${chips(EVENTS, '100m Fr', 1)}<div class="flt"><div class="sg"><span class="a">全て</span><span>短水路</span><span>長水路</span></div><label><i></i>引き継ぎ</label></div>
  <div class="sum">${BESTS.map(([c, v, m]) => `<div><small>自己ベスト${COURSE[c]}</small><b>${v}</b><small>${m}</small></div>`).join('')}</div>
  ${HISTORY.map(([y, rs]) => `<p class="mh">${y}</p><div class="ls">${rs.map(([d, w, t, c, v, b]) => `<div class="lr wide one">${date(d, w)}<span class="nm1">${t}</span>${COURSE[c]}<strong>${v}</strong><em>${best(b)}</em></div>`).join('')}</div>`).join('')}</div>`;
export const raceFilter = () => raceList() + raceByEvent();

/* ── 練習と大会の詳細（一覧のいちばん上の行を押した後） ── */
const fix = (t) => (t >= 60 ? `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}` : t.toFixed(2));
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const more = `<i class="mo1">${f(I.more, 18)}</i>`;
const dialog = (title, body, cls = '') => `<div class="dlg ${cls}"><div class="dc"><div class="dh"><b>${title}</b><i>${f(I.x, 24)}</i></div><div class="db">${body}</div></div></div>`;
/** 1本ごとのタイム [セット][本]。平均は一覧の 33.21 と同じになる */
export const SETS = [[33.62, 33.41, 33.28, 33.35, 33.20, 32.94], [33.58, 33.38, 33.24, 33.19, 33.12, 32.87], [33.46, 33.30, 33.17, 33.05, 32.96, 32.66]];
export const practiceDetail = (photo = '') => { const [, , t, p, [[m, c, st, , tag]]] = DAYS[0], all = SETS.flat(), row = (h, vs, cls = '') => `<tr${cls && ` class="${cls}"`}><th>${h}</th>${vs.join('')}</tr>`;
  return dialog(t, `<div class="d1"><p class="dk">${`<u class="gr">練習ログ</u>`}${more}</p><b class="dt1">${t}</b><p class="dp">${f(I.pin, 14)}${p}</p>
  <div class="dg"><u class="dtg" style="background:${TAG[tag]}">${tag}</u><div class="dx"><small>練習内容</small>${more}<p><span>${m.replace(/\d+/g, '<b>$&</b>')}</span><span><b>${c}</b>　<b>${st}</b></span></p></div>
  <p class="dm"><i></i>タイム</p><div class="dx"><table>${row('', SETS.map((_, i) => `<th>${i + 1}セット目</th>`), 'h')}${SETS[0].map((_, r) => row(`${r + 1}本目`, SETS.map((s) => `<td${s[r] === Math.min(...s) ? ' class="lo"' : ''}>${fix(s[r])}</td>`))).join('')}${row('セット平均', SETS.map((s) => `<td>${fix(mean(s))}</td>`), 'av1')}</table>
  <p class="ds"><span>全体最速<b>${fix(Math.min(...all))}</b></span><span>全体平均<b>${fix(mean(all))}</b></span></p></div></div>${photo && `<div class="pho"><small>添付画像</small>${photo}</div>`}</div>`, photo && 'end1'); };

/* ── 練習メニュー（紙）。記録するのは main の1行だけ ── */
const MENU = [['アップ', '400m × 1', 'チョイス'], ['ドリル', '50m × 8', "1'20\""], ['キック', '100m × 6', "2'10\""], ['メイン', '50m × 6 × 3', "1'30\"", 1], ['ダウン', '200m × 1', 'イージー']];
export const menuSheet = () => `<div class="menu"><b>朝練メニュー</b><small>6月18日（木）　市民プール</small>${MENU.map(([k, m, c, main]) => `<p${main ? ' class="main"' : ''}><u>${k}</u><span>${m}</span><em>${c}</em>${main ? '<i>記録するのはここだけ</i>' : ''}</p>`).join('')}</div>`;
const photo = () => `<div class="shot1">${menuSheet()}</div>`;
export const menuPick = () => `<div class="desk1">${menuSheet()}</div>` + phone(practiceList(), 'front');
/** 練習の詳細のいちばん下の添付画像と、押した後の全画面表示 */
export const menuPhoto = () => phone(practiceList() + practiceDetail(photo()), 'back') + phone(`<div class="vw">${photo()}<p>1 / 1</p><i>${f(I.x, 24)}</i></div>`, 'front');

/** 途中タイム [距離, 秒]。最後は一覧の 58.34 と同じ */
export const SPLITS = [[25, 13.21], [50, 27.80], [75, 42.91], [100, 58.34]];
export const raceDetail = () => { const [, , t, p, [[e, v, b]]] = MEETS[0], at = Object.fromEntries([[0, 0], ...SPLITS]), lap = (d, n) => (d % n ? '-' : fix(at[d] - at[d - n]));
  return dialog(t, `<div class="d2"><p class="dk"><u>大会</u><b>${t}</b>${more}</p><p class="dp"><span>${f(I.pin, 14)}${p}</span><span>${f(I.drop, 14)}長水路(50m)</span></p>
  <div class="dr"><div class="dx">${more}<p><small>種目</small><b>${e.replace(' ', '')}</b></p><p><small>タイム</small><strong>${v}</strong><i class="bb1">自己ベスト<b>${b}</b></i><em>(RT 0.68)</em></p></div>
  <div class="dl"><p class="lt"><span class="a">距離別 Lap</span><span>All Lap</span></p><table><tr><th>距離</th><th>Split</th><th>25m Lap</th><th>50m Lap</th></tr>${SPLITS.map(([d, s]) => `<tr><td>${d}m</td><td>${fix(s)}</td><td>${lap(d, 25)}</td><td>${lap(d, 50)}</td></tr>`).join('')}</table></div>
  <div class="dn"><small>メモ</small>前半は楽に入れた。後半の50mは、テンポを落とさずに泳げた。</div></div><p class="da1">${f(I.plus, 18)}大会記録を追加</p></div>`); };

/* ── 目標 ── */
const FOCUS = ['右手の入水を遠くに', 'キックとプルのタイミングを合わせる', '腰を浮かせる'];
const GOALS = [['2026/06/28', '夏季記録会', '50m自由形', '26.50', '-0.41'], ['2026/08/23', '夏季大会', '100m自由形', '57.50', '-0.84']];
const goals = () => `<div class="sc top gy"><div class="fo1"><small>フォーカスポイント</small>${FOCUS.map((x) => `<p>${x}</p>`).join('')}</div>
  ${GOALS.map(([d, m, e, t, b]) => `<div class="go2"><p>${d}<span>${m}</span></p><p><b>${e}</b><strong>${t}</strong><em>(Best${b})</em></p></div>`).join('')}<span class="nw1">${f(I.plus, 18)}新規目標作成</span></div>${tabHead('目標')}${tabs('目標')}`;
/** 途中の目標は3種類（練習タイム・サークル・自由記述）。[達成したか, 題名, 内容, 期限, 達成日] */
const MS = [[1, 'ゴールセット', '50m × 6本 × 3セット @33.50 平均', '2026年6月30日', '2026年6月18日'], [0, '後半の持久力', "100m × 8本 (1'30\"サークル) 完遂", '2026年7月31日'], [0, 'ベンチプレス 60kg × 5回', '', '2026年8月10日']];
const pens = `<i class="pens">${f(I.edit, 17)}${f(I.trash, 17)}</i>`;
const goalDetail = () => `<div class="sc top gy"><div class="gc">${pens}<b class="gd">2026/08/23</b><span class="gn">夏季大会　(長水路)</span><div class="gh"><b>100m自由形</b><div class="gt"><small>目標タイム</small><strong>57.50</strong></div><div class="ga"><span>あと64日</span><i></i><span>あと0.84秒</span></div><div class="gb"><small>現在のベスト</small><strong>58.34</strong></div></div></div>
  <div class="gc"><div class="gs"><b>マイルストーン (1/3)</b><span>${f(I.plus, 16)}追加</span></div><p class="gp"><span>マイルストーン達成率</span><span>33%</span></p><div class="gr1"><i></i></div>
  ${MS.map(([ok, t, s, d, on]) => `<div class="mi1${ok ? ' ok1' : ''}">${pens}<p>${f(ok ? I.done : I.clock, 18)}<b>${t}</b>${ok ? '<u>達成！</u>' : ''}</p>${s && `<strong>${s}</strong>`}<small>期限: ${d}${on ? `<em>達成日: ${on}</em>` : ''}</small><span>${ok ? `${f(I.undo, 14)}未完了に戻す` : `${f(I.check, 14)}完了にする`}</span></div>`).join('')}</div></div>${chrome('目標詳細')}`;
/** 目標タブに、カードを押した後の目標詳細を重ねる。右から入れるのは product.js（--g） */
export const goalOpen = () => `${goals()}<div class="push">${goalDetail()}</div>`;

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
