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
 * 文言は T（LpMount.tsx の LpText）から取る。T.app がアプリの翻訳、T.demo が選手名や大会名。日付は ISO で書き、T.app.dates で言語ごとの表記にする。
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
const TABS = [['home', 'home'], ['practices', 'wave'], ['competitions', 'cup'], ['teams', 'users'], ['goals', 'goal']];
const tabs = ({ app }, on) => `<div class="tb5">${TABS.map(([n, i]) => `<span${n === on ? ' class="a"' : ''}>${f(I[i], 22)}${app.tabs[n]}</span>`).join('')}</div>`;
/** タブ画面の上（左に画面名、右にお知らせ・出欠・アカウント） */
const tabHead = (title) => `<div class="st g"><b>9:41</b><i></i></div><div class="hd g"><b>${title}</b><span>${['bell', 'box', 'user'].map((i) => f(I[i], 21)).join('')}</span></div>`;
const chips = (list, on, more) => `<div class="cps"><div>${list.map(([n, c]) => `<span${n === on ? ' class="a"' : ''}>${c ? `<i style="background:${n === on ? '#fff' : c}"></i>` : ''}${n}</span>`).join('')}</div>${more ? `<span class="mo">${more}${f(I.down, 14)}</span>` : ''}</div>`;
/** 日付の列。k は d（日だけ）か md（月と日） */
const date = ({ app }, iso, k = 'd') => { const day = new Date(`${iso}T00:00:00Z`).getUTCDay(), { [k]: d, w } = app.dates[iso]; return `<div class="dt ${day === 0 ? 'sun' : day === 6 ? 'sat' : ''}"><b>${d}</b><span>${w}</span></div>`; };

/* ── 練習 ── */
/** [一覧のタグの色, 絞り込みの丸の色] */
const TAG = { goalSet: ['#fecaca', '#f87171'], endurance: ['#bfdbfe', '#60a5fa'], sprint: ['#fde68a', '#fbbf24'], technique: ['#bbf7d0', '#4ade80'] };
const tagChips = ({ demo }, on) => chips(Object.entries(TAG).map(([k, [, c]]) => [demo.tags[k], c]), demo.tags[on]);
const menu = ({ app, demo }, [m, c, st, avg, tag]) => `<div class="mn"><p><span>${m}<em> @${c}${st ? ` ${app.strokes[st]}` : ''}</em></span><small>${app.list.average}</small><strong>${avg}</strong></p>${tag ? `<u style="background:${TAG[tag][0]}">${demo.tags[tag]}</u>` : ''}</div>`;
const DAYS = [
  ['2026-06-18', 'morning', 'city', [['50m × 6 × 3', "1'30\"", 'Fr', '33.21', 'goalSet']]],
  ['2026-06-16', 'afternoon', 'city', [['100m × 8', "1'40\"", 'Fr', '1:12.46', 'endurance'], ['25m × 8', "1'00\"", 'Fly', '14.82', 'sprint']]],
  ['2026-06-13', 'afternoon', 'center', [['200m × 4', "3'30\"", 'Fr', '2:31.05', 'endurance']]],
  ['2026-06-11', 'morning', 'city', [['50m × 6 × 3', "1'30\"", 'Fr', '33.64', 'goalSet']]],
  ['2026-06-09', 'afternoon', 'city', [['50m × 8', "1'20\"", 'Ba', '39.17', 'technique'], ['50m × 4', "2'00\"", 'Fr', '29.88', 'sprint']]],
];
export const practiceList = (T) => `<div class="sc top gy">${tagChips(T)}<p class="mh">${T.app.dates['2026-06-18'].ym}</p><div class="ls">${DAYS.map(([iso, t, p, ms]) => `<div class="lr">${date(T, iso)}<div class="lb"><b>${T.demo.practices[t]}<small> · ${T.demo.pools[p]}</small></b>${ms.map((m) => menu(T, m)).join('')}</div></div>`).join('')}</div></div>${tabHead(T.app.tabs.practices)}${tabs(T, 'practices')}`;
const GOALSET = [['2026-06-18', '33.21'], ['2026-06-11', '33.64'], ['2026-06-04', '33.92'], ['2026-05-28', '34.15'], ['2026-05-21', '34.08'], ['2026-05-14', '34.57'], ['2026-05-07', '34.90'], ['2026-04-30', '35.26']];
const practiceByTag = (T) => `<div class="sc top gy fx">${tagChips(T, 'goalSet')}<p class="mh">${T.app.strokes.Fr}</p><div class="ls">${GOALSET.map(([iso, a]) => `<div class="lr wide">${date(T, iso, 'md')}<div class="lb">${menu(T, ['50m × 6 × 3', "1'30\"", '', a])}<small class="sb">${T.demo.practices.morning} · ${T.demo.pools.city}</small></div></div>`).join('')}</div></div>`;
/** 絞り込む前の一覧に、タグで絞り込んだ後の一覧を重ねる。切り替えは product.js */
export const practiceFilter = (T) => practiceList(T) + practiceByTag(T);

/* ── 大会 ── */
const EVENTS = [['100m Fr'], ['50m Fr'], ['200m Fr'], ['50m Fly']];
/** そのときのベストとの差。null は初めての記録 */
const best = ({ app }, b) => `<i class="bb${b?.[0] === '+' ? ' slow' : ''}">${b ? `Best${b}` : app.list.first}</i>`;
/** 種目 [距離, 泳法] */
const event = ({ app }, [d, s]) => `${d}m ${app.strokes[s]}`;
const MEETS = [
  ['2026-06-14', 'spring', 'center', [[[100, 'Fr'], '58.34', '-0.68'], [[50, 'Fr'], '26.91', '-0.22']]],
  ['2026-05-17', 'city', 'city', [[[100, 'Fr'], '59.02', '-0.93'], [[200, 'Fr'], '2:09.44', '-1.87']]],
  ['2026-04-26', 'sprint', 'county', [[[50, 'Fr'], '27.13', '-0.35'], [[50, 'Fly'], '29.80', '-0.12']]],
];
export const raceList = (T) => `<div class="sc top gy">${chips(EVENTS, '', T.app.list.more)}${MEETS.map(([iso, t, p, rs]) => `<p class="mh">${T.app.dates[iso].ym}</p><div class="ls"><div class="lr">${date(T, iso)}<div class="lb"><b class="tt">${T.demo.meets[t]}<small> · ${T.demo.pools[p]}</small><u>${T.app.list.long}</u></b>${rs.map(([e, v, b]) => `<p class="rl1"><span>${event(T, e)}</span><strong>${v}</strong>${best(T, b)}</p>`).join('')}</div></div></div>`).join('')}</div>${tabHead(T.app.tabs.competitions)}${tabs(T, 'competitions')}`;
/** 長水路（L）と短水路（S）。タイムの右は、そのときの同じ水路のベストとの差 */
const course = ({ app }, c) => (c === 'L' ? `<u class="lg">${app.list.long}</u>` : `<u class="lg s">${app.list.short}</u>`);
const HISTORY = [
  [2026, [['2026-06-14', 'spring', 'L', '58.34', '-0.68'], ['2026-05-17', 'city', 'L', '59.02', '-0.93'], ['2026-02-21', 'winter', 'S', '57.18', '-0.75']]],
  [2025, [['2025-11-23', 'autumn', 'S', '57.93', null], ['2025-08-24', 'summer', 'L', '59.95', '-0.79'], ['2025-06-08', 'spring', 'L', '1:00.74', '-1.36']]],
  [2024, [['2024-08-25', 'summer', 'L', '1:02.10', null]]],
];
const BESTS = [['L', '58.34', '2026-06-14', 'spring'], ['S', '57.18', '2026-02-21', 'winter']];
const raceByEvent = (T) => { const { app, demo } = T; return `<div class="sc top gy fx">${chips(EVENTS, '100m Fr', app.list.more)}<div class="flt"><div class="sg"><span class="a">${app.list.all}</span><span>${app.list.short}</span><span>${app.list.long}</span></div><label><i></i>${app.list.relay}</label></div>
  <div class="sum">${BESTS.map(([c, v, iso, m]) => `<div><small>${app.list.best}${course(T, c)}</small><b>${v}</b><small>${app.dates[iso].num} ${demo.meets[m]}</small></div>`).join('')}</div>
  ${HISTORY.map(([y, rs]) => `<p class="mh">${app.years[y]}</p><div class="ls">${rs.map(([iso, t, c, v, b]) => `<div class="lr wide one">${date(T, iso, 'md')}<span class="nm1">${demo.meets[t]}</span>${course(T, c)}<strong>${v}</strong><em>${best(T, b)}</em></div>`).join('')}</div>`).join('')}</div>`; };
export const raceFilter = (T) => raceList(T) + raceByEvent(T);

/* ── 練習と大会の詳細（一覧のいちばん上の行を押した後） ── */
const fix = (t) => (t >= 60 ? `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}` : t.toFixed(2));
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const more = `<i class="mo1">${f(I.more, 18)}</i>`;
const dialog = (title, body) => `<div class="dlg"><div class="dc"><div class="dh"><b>${title}</b><i>${f(I.x, 24)}</i></div><div class="db">${body}</div></div></div>`;
/** 1本ごとのタイム [セット][本]。平均は一覧の 33.21 と同じになる */
export const SETS = [[33.62, 33.41, 33.28, 33.35, 33.20, 32.94], [33.58, 33.38, 33.24, 33.19, 33.12, 32.87], [33.46, 33.30, 33.17, 33.05, 32.96, 32.66]];
export const practiceDetail = ({ app, demo }) => { const [, t, p, [[m, c, st, , tag]]] = DAYS[0], w = app.practice, title = demo.practices[t], all = SETS.flat(), row = (h, vs, cls = '') => `<tr${cls && ` class="${cls}"`}><th>${h}</th>${vs.join('')}</tr>`;
  return dialog(title, `<div class="d1"><p class="dk">${`<u class="gr">${w.log}</u>`}${more}</p><b class="dt1">${title}</b><p class="dp">${f(I.pin, 14)}${demo.pools[p]}</p>
  <div class="dg"><u class="dtg" style="background:${TAG[tag][0]}">${demo.tags[tag]}</u><div class="dx"><small>${w.content}</small>${more}<p><span>${m.replace(/\d+/g, '<b>$&</b>')}</span><span><b>${c}</b>　<b>${app.strokes[st]}</b></span></p></div>
  <p class="dm"><i></i>${w.time}</p><div class="dx"><table>${row('', SETS.map((_, i) => `<th>${w.sets[i]}</th>`), 'h')}${SETS[0].map((_, r) => row(w.reps[r], SETS.map((s) => `<td${s[r] === Math.min(...s) ? ' class="lo"' : ''}>${fix(s[r])}</td>`))).join('')}${row(w.setAverage, SETS.map((s) => `<td>${fix(mean(s))}</td>`), 'av1')}</table>
  <p class="ds"><span>${w.fastest}<b>${fix(Math.min(...all))}</b></span><span>${w.average}<b>${fix(mean(all))}</b></span></p></div></div></div>`); };

/** 途中タイム [距離, 秒]。最後は一覧の 58.34 と同じ */
export const SPLITS = [[25, 13.21], [50, 27.80], [75, 42.91], [100, 58.34]];
export const raceDetail = (T) => { const { app, demo } = T, w = app.race, [, t, p, [[e, v, b]]] = MEETS[0], title = demo.meets[t], at = Object.fromEntries([[0, 0], ...SPLITS]), lap = (d, n) => (d % n ? '-' : fix(at[d] - at[d - n]));
  return dialog(title, `<div class="d2"><p class="dk"><u>${w.competition}</u><b>${title}</b>${more}</p><p class="dp"><span>${f(I.pin, 14)}${demo.pools[p]}</span><span>${f(I.drop, 14)}${w.long}</span></p>
  <div class="dr"><div class="dx">${more}<p><small>${w.event}</small><b>${joined(T, e)}</b></p><p><small>${w.time}</small><strong>${v}</strong><i class="bb1">${w.personalBest}<b>${b}</b></i><em>(RT 0.68)</em></p></div>
  <div class="dl"><p class="lt"><span class="a">${w.byDistance}</span><span>${w.allLap}</span></p><table><tr><th>${w.distance}</th><th>Split</th><th>25m Lap</th><th>50m Lap</th></tr>${SPLITS.map(([d, s]) => `<tr><td>${d}m</td><td>${fix(s)}</td><td>${lap(d, 25)}</td><td>${lap(d, 50)}</td></tr>`).join('')}</table></div>
  <div class="dn"><small>${w.note}</small>${demo.raceNote}</div></div><p class="da1">${f(I.plus, 18)}${w.add}</p></div>`); };
/** 詳細と目標の種目は、日本語だけ「100m自由形」と空けずに書く */
const joined = (T, e) => (T.app.strokes.Fr === 'Fr' ? event(T, e) : event(T, e).replace(' ', ''));

/* ── 目標 ── */
const GOALS = [['2026-06-28', 'summerTrial', [50, 'Fr'], '26.50', '-0.41'], ['2026-08-23', 'summer', [100, 'Fr'], '57.50', '-0.84']];
const goals = (T) => { const { app, demo } = T; return `<div class="sc top gy"><div class="fo1"><small>${app.goals.focus}</small>${demo.focus.map((x) => `<p>${x}</p>`).join('')}</div>
  ${GOALS.map(([iso, m, e, t, b]) => `<div class="go2"><p>${app.dates[iso].num}<span>${demo.meets[m]}</span></p><p><b>${joined(T, e)}</b><strong>${t}</strong><em>${app.goals.diff.replace('{diff}', b)}</em></p></div>`).join('')}<span class="nw1">${f(I.plus, 18)}${app.goals.create}</span></div>${tabHead(app.tabs.goals)}${tabs(T, 'goals')}`; };
/** 途中の目標は3種類（練習タイム・サークル・自由記述）。[達成したか, 題名, 内容, 期限, 達成日] */
const milestones = ({ app, demo }) => [[1, demo.tags.goalSet, app.goals.goalSet, '2026-06-30', '2026-06-18'], [0, demo.endurance, app.goals.interval, '2026-07-31'], [0, demo.benchPress, '', '2026-08-10']];
const pens = `<i class="pens">${f(I.edit, 17)}${f(I.trash, 17)}</i>`;
const goalDetail = (T) => { const { app, demo } = T, w = app.goals, [iso, m, e, t] = GOALS[1], day = (x) => app.dates[x].long; return `<div class="sc top gy"><div class="gc">${pens}<b class="gd">${app.dates[iso].num}</b><span class="gn">${demo.meets[m]}　(${w.long})</span><div class="gh"><b>${joined(T, e)}</b><div class="gt"><small>${w.target}</small><strong>${t}</strong></div><div class="ga"><span>${w.days}</span><i></i><span>${w.seconds}</span></div><div class="gb"><small>${w.best}</small><strong>58.34</strong></div></div></div>
  <div class="gc"><div class="gs"><b>${w.milestones} (1/3)</b><span>${f(I.plus, 16)}${w.add}</span></div><p class="gp"><span>${w.ratio}</span><span>33%</span></p><div class="gr1"><i></i></div>
  ${milestones(T).map(([ok, name, s, d, on]) => `<div class="mi1${ok ? ' ok1' : ''}">${pens}<p>${f(ok ? I.done : I.clock, 18)}<b>${name}</b>${ok ? `<u>${w.achieved}</u>` : ''}</p>${s && `<strong>${s}</strong>`}<small>${w.deadline} ${day(d)}${on ? `<em>${w.achievedOn} ${day(on)}</em>` : ''}</small><span>${ok ? `${f(I.undo, 14)}${w.undo}` : `${f(I.check, 14)}${w.complete}`}</span></div>`).join('')}</div></div>${chrome(w.detail, app.back)}`; };
/** 目標タブに、カードを押した後の目標詳細を重ねる。右から入れるのは product.js（--g） */
export const goalOpen = (T) => `${goals(T)}<div class="push">${goalDetail(T)}</div>`;

/* ── チーム ── */
/** [日付, 'practices' か 'meets', 名前, プール, 出欠（0 出席 1 欠席 -1 未回答）] */
const EVS = [['2026-06-20', 'practices', 'afternoon', 'city', 0], ['2026-06-21', 'practices', 'joint', 'county', 0], ['2026-06-23', 'practices', 'afternoon', 'city', 1], ['2026-06-25', 'practices', 'morning', 'city', 0], ['2026-06-28', 'meets', 'summerTrial', 'center', 0], ['2026-06-30', 'practices', 'afternoon', 'city', -1]];
export const attendance = (T) => { const { app, demo } = T; return `<div class="sc top gy"><p class="mh">${app.dates['2026-06-20'].ym}</p><div class="ls att">${EVS.map(([iso, kind, t, p, a]) => `<div class="ar">${date(T, iso)}<div class="ab"><b${kind === 'meets' ? ' class="cp"' : ''}>${a < 0 ? '<i></i>' : ''}${demo[kind][t]}</b><small>@ ${demo.pools[p]}</small></div><div class="as">${app.team.statuses.map((x, i) => `<span${i === a ? ` class="s${i}"` : ''}>${x}</span>`).join('')}</div></div>`).join('')}</div></div>${chrome(app.team.attendance, app.back)}${tabs(T, 'teams')}`; };
const ENT = [[[100, 'Fr'], '58.34'], [[200, 'IM'], '2:24.61'], [[50, 'Br'], '35.90']];
export const entries = (T) => { const { app, demo } = T, w = app.team; return `<div class="sc top"><div class="bd e0"><div class="ch"><b class="h">${demo.meets.summerTrial}</b><span class="d">${w.entriesLead}</span></div><span class="ad1">${f(I.users, 16)}${w.addSwimmer}</span>
  ${ENT.map(([e, t], i) => `<div class="ec"><b>${demo.entrants[i]}</b><div class="er"><div class="e2"><div><small>${w.event1}</small><span class="fi">${event(T, e)}</span></div><div><small>${w.memo}</small><span class="fi ph">${w.memoHint}</span></div></div><p><small>${w.entryTime}</small><em>${w.useBest}</em></p><span class="fi">${t}</span><i class="pill">${w.best}: ${t}</i></div></div>`).join('')}</div></div>${chrome(w.entries, app.back)}<div class="ft"><span class="cx">${app.cancel}</span><span class="sv">${w.saveAll}</span></div>`; };

/* ── 連携 ── */
/** 6月の予定。p は練習、r は大会 */
const CAL = { 2: ['p', 'afternoon'], 4: ['p', 'morning'], 6: ['p', 'afternoon'], 9: ['p', 'afternoon'], 11: ['p', 'morning'], 13: ['p', 'afternoon'], 14: ['r', 'spring'], 16: ['p', 'afternoon'], 18: ['p', 'morning'], 20: ['p', 'afternoon'], 23: ['p', 'afternoon'], 25: ['p', 'morning'], 28: ['r', 'summer'], 30: ['p', 'afternoon'] };
const month = ({ app, demo }) => `<div class="sc top cal"><b>${app.dates['2026-06-18'].ym}</b><div class="cg">${app.weekdays.map((d) => `<small>${d}</small>`).join('')}<div></div>${Array.from({ length: 30 }, (_, i) => { const e = CAL[i + 1]; return `<div><span>${i + 1}</span>${e ? `<i class="${e[0]}" style="--n:${i}">${demo.cells[e[1]]}</i>` : ''}</div>`; }).join('')}</div></div>${chrome(app.calendar.title)}`;
const account = ({ app }) => { const w = app.calendar, sync = (t) => `<div class="syn"><p><b>${t}</b><u>${w.connected}</u></p><div><span>${w.practices}</span><i></i></div><div><span>${w.competitions}</span><i></i></div></div>`; return `<div class="sc top gy syns">${sync(w.google)}${sync(w.ios)}</div>${chrome(w.title, app.back)}`; };
export const calendar = (T) => phone(month(T), 'back') + phone(account(T), 'front');
export const chat = ({ demo: { chat: w } }) => phone(`<div class="sc top chat"><p class="cht"><span>${w.linked}</span></p>
  <p class="me1">${w.ask}</p>
  <div class="ai"><small>SwimHub　${w.askTool}</small><p>${w.answer}</p></div>
  <p class="me1">${w.log}</p>
  <div class="ai"><small>SwimHub　${w.logTool}</small><p>${w.logged}</p></div></div>${chrome(w.title)}`);
export function phone(html, cls = '') { return `<div class="dev ${cls}"><div class="glass"><div class="ui">${html}</div></div></div>`; }
