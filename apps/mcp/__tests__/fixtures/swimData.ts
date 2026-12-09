// 読み取りツールのテスト用のデータ (swim-hub の実スキーマの列名・型に合わせる)。
//
// 登場人物:
//   ME    … MCP の利用者。チーム T の管理者
//   OTHER … チーム T のメンバー。ME より速い記録を持つ (本人で絞り忘れると ME のベストが OTHER の値に化ける)
//
// 期待値の早見表 (ME の記録。pool_type 0 = 短水路 / 1 = 長水路):
//   R_BR1   2026-11-15 冬季記録会       100m Br 1:02.34 短水路  ← 100m Br 短水路のベスト
//   R_BR2   2025-12-20 春季大会         100m Br 1:03.10 短水路
//   R_BR3   2026-07-20 日本選手権予選   100m Br 1:04.00 長水路  ← 100m Br 長水路のベスト
//   R_FR1   2026-11-15 冬季記録会       50m Fr  26.80   短水路  ← 50m Fr 短水路のベスト
//   R_FR2   2025-12-20 春季大会         50m Fr  27.05   短水路
//   R_BR4   2026-12-08 昨日の大会       100m Br 1:02.80 短水路
//   R_TEAM  2026-11-29 チーム記録会     200m IM 2:20.50 短水路 (チームの記録・本人。大会の作成者は ME)
//   R_TEAM2 2026-11-22 合同記録会       100m Fr 58.50   短水路 (チームの記録・本人。大会の作成者は OTHER)
//   R_RELAY 2026-11-15 冬季記録会       50m Fr  26.50   短水路 引き継ぎ (ベストは 26.80 のまま、引き継ぎのベストが 26.50)
//   R_RELAY_ONLY 2026-11-15 冬季記録会  50m Fly 28.00   短水路 引き継ぎ (引き継ぎしか無い種目)
//   (OTHER) R_O1 59.99 / R_O2 24.00 / R_O3 (チームの大会) 2:10.00 / R_O4 55.00 / R_O5 56.00 — どれも ME の結果に出てはいけない
//
// チームの入れ物 (PM 裁定 2: 本人の行がある入れ物だけ返す):
//   C.TEAM_MEET     作成者 ME・本人の記録あり        → 返す
//   C.TEAM_BY_OTHER 作成者 OTHER・本人の記録あり     → 返す
//   C.TEAM_EMPTY    作成者 ME・OTHER の記録だけ       → 返さない
//   C.TEAM_FUTURE   作成者 ME・記録なし (今後の大会)  → 返さない
//   P.TEAM          作成者 ME・本人と OTHER のログ    → 返す (本人のログだけ)
//   P.TEAM_BY_OTHER 作成者 OTHER・本人と OTHER のログ → 返す (本人のログだけ)
//   P.TEAM_EMPTY    作成者 ME・OTHER のログだけ       → 返さない
//   本人の個人の大会・練習 (team_id なし) は、記録・ログが無くても本人の行なので返す

import type { Row, Tables } from "./supabaseFake";

export const ME = "11111111-1111-4111-8111-111111111111";
export const OTHER = "22222222-2222-4222-8222-222222222222";
export const TEAM = "33333333-3333-4333-8333-333333333333";

export const ME_BIRTHDAY = "2010-04-01";
export const ME_EMAIL = "me-swimmer@example.test";

const id = (prefix: string, n: number) => `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const C = {
  WINTER: id("c0000000", 1),
  JAPAN: id("c0000000", 2),
  SPRING: id("c0000000", 3),
  OTHERS: id("c0000000", 4),
  YEAR_END: id("c0000000", 5),
  TODAY: id("c0000000", 6),
  YESTERDAY: id("c0000000", 7),
  TEAM_MEET: id("c0000000", 8),
  TEAM_BY_OTHER: id("c0000000", 9),
  TEAM_EMPTY: id("c0000000", 10),
  TEAM_FUTURE: id("c0000000", 11),
} as const;

export const R = {
  BR1: id("r0000000", 1),
  BR2: id("r0000000", 2),
  BR3: id("r0000000", 3),
  FR1: id("r0000000", 4),
  FR2: id("r0000000", 5),
  BR4: id("r0000000", 6),
  TEAM: id("r0000000", 7),
  RELAY: id("r0000000", 8),
  RELAY_ONLY: id("r0000000", 9),
  TEAM2: id("r0000000", 10),
  O1: id("r0000000", 11),
  O2: id("r0000000", 12),
  O3: id("r0000000", 13),
  O4: id("r0000000", 14),
  O5: id("r0000000", 15),
} as const;

export const P = {
  MORNING: id("p0000000", 1),
  NOTITLE: id("p0000000", 2),
  OTHERS: id("p0000000", 3),
  TEAM: id("p0000000", 4),
  TEAM_BY_OTHER: id("p0000000", 5),
  TEAM_EMPTY: id("p0000000", 6),
} as const;

export const L = {
  M_FR: id("l0000000", 1),
  M_BR: id("l0000000", 2),
  O_FR: id("l0000000", 3),
  T_ME: id("l0000000", 4),
  T_OTHER: id("l0000000", 5),
  TB_ME: id("l0000000", 6),
  TB_OTHER: id("l0000000", 7),
  TE_OTHER: id("l0000000", 8),
} as const;

export const G = {
  BR: id("g0000000", 1),
  FR: id("g0000000", 2),
  OTHER: id("g0000000", 3),
  FR2: id("g0000000", 4),
} as const;

// styles は本番と同じ id (supabase の seed)
export const STYLES: Row[] = [
  [1, "25m自由形", "25Fr", "Fr", 25],
  [2, "50m自由形", "50Fr", "Fr", 50],
  [3, "100m自由形", "100Fr", "Fr", 100],
  [4, "200m自由形", "200Fr", "Fr", 200],
  [5, "400m自由形", "400Fr", "Fr", 400],
  [6, "800m自由形", "800Fr", "Fr", 800],
  [7, "1500m自由形", "1500Fr", "Fr", 1500],
  [8, "25m平泳ぎ", "25Br", "Br", 25],
  [9, "50m平泳ぎ", "50Br", "Br", 50],
  [10, "100m平泳ぎ", "100Br", "Br", 100],
  [11, "200m平泳ぎ", "200Br", "Br", 200],
  [12, "25m背泳ぎ", "25Ba", "Ba", 25],
  [13, "50m背泳ぎ", "50Ba", "Ba", 50],
  [14, "100m背泳ぎ", "100Ba", "Ba", 100],
  [15, "200m背泳ぎ", "200Ba", "Ba", 200],
  [16, "25mバタフライ", "25Fly", "Fly", 25],
  [17, "50mバタフライ", "50Fly", "Fly", 50],
  [18, "100mバタフライ", "100Fly", "Fly", 100],
  [19, "200mバタフライ", "200Fly", "Fly", 200],
  [20, "100m個人メドレー", "100IM", "IM", 100],
  [21, "200m個人メドレー", "200IM", "IM", 200],
  [22, "400m個人メドレー", "400IM", "IM", 400],
].map(([sid, name_jp, name, style, distance]) => ({ id: sid, name_jp, name, style, distance }));

const STAMP = { created_at: "2026-11-16T01:23:45.000Z", updated_at: "2026-11-16T01:23:45.000Z", created_via: "app" };

function competition(cid: string, userId: string, title: string, date: string, pool: 0 | 1, extra: Row = {}): Row {
  return {
    id: cid, user_id: userId, created_by: userId, team_id: null, title, date, end_date: null, place: null, pool_type: pool,
    note: null, entry_status: "before", attendance_status: null, google_event_id: "gcal-secret-1", image_paths: [],
    ios_calendar_event_id: null, ...STAMP, ...extra,
  };
}

function record(rid: string, userId: string, compId: string | null, styleId: number, time: number, pool: 0 | 1, extra: Row = {}): Row {
  return {
    id: rid, user_id: userId, competition_id: compId, style_id: styleId, time, pool_type: pool, reaction_time: null,
    note: null, is_relaying: false, team_id: null, video_path: null, video_thumbnail_path: null, ...STAMP, ...extra,
  };
}

export function buildTables(): Tables {
  return {
    users: [
      { id: ME, name: "本人 太郎", gender: 1, birthday: ME_BIRTHDAY, bio: null, ...STAMP },
      { id: OTHER, name: "他人 花子", gender: 2, birthday: "2009-01-01", bio: null, ...STAMP },
    ],
    styles: STYLES,
    competitions: [
      competition(C.WINTER, ME, "冬季記録会", "2026-11-15", 0, { place: "東京辰巳国際水泳場" }),
      competition(C.JAPAN, ME, "日本選手権予選", "2026-07-20", 1, { place: "横浜国際プール" }),
      competition(C.SPRING, ME, "春季大会", "2025-12-20", 0),
      competition(C.OTHERS, OTHER, "他人の大会", "2026-11-15", 0),
      competition(C.YEAR_END, ME, "年末大会", "2026-12-20", 0, { end_date: "2026-12-21" }),
      competition(C.TODAY, ME, "今日の大会", "2026-12-09", 0),
      competition(C.YESTERDAY, ME, "昨日の大会", "2026-12-08", 0),
      // チームの大会 (作成者 = 管理者の ME。user_id も ME)
      competition(C.TEAM_MEET, ME, "チーム記録会", "2026-11-29", 0, { team_id: TEAM }),
      competition(C.TEAM_BY_OTHER, OTHER, "合同記録会", "2026-11-22", 0, { team_id: TEAM }),
      competition(C.TEAM_EMPTY, ME, "メンバーだけの記録会", "2026-11-23", 0, { team_id: TEAM }),
      competition(C.TEAM_FUTURE, ME, "チームの次の大会", "2026-12-25", 0, { team_id: TEAM }),
    ],
    records: [
      record(R.BR1, ME, C.WINTER, 10, 62.34, 0, { note: "後半バテた" }),
      record(R.BR2, ME, C.SPRING, 10, 63.1, 0),
      record(R.BR3, ME, C.JAPAN, 10, 64.0, 1),
      record(R.FR1, ME, C.WINTER, 2, 26.8, 0),
      record(R.FR2, ME, C.SPRING, 2, 27.05, 0),
      record(R.BR4, ME, C.YESTERDAY, 10, 62.8, 0),
      record(R.TEAM, ME, C.TEAM_MEET, 21, 140.5, 0, { team_id: TEAM }),
      record(R.TEAM2, ME, C.TEAM_BY_OTHER, 3, 58.5, 0, { team_id: TEAM }),
      record(R.RELAY, ME, C.WINTER, 2, 26.5, 0, { is_relaying: true }),
      record(R.RELAY_ONLY, ME, C.WINTER, 17, 28.0, 0, { is_relaying: true }),
      record(R.O1, OTHER, C.OTHERS, 10, 59.99, 0, { note: "他人のメモ" }),
      record(R.O2, OTHER, C.OTHERS, 2, 24.0, 0),
      record(R.O3, OTHER, C.TEAM_MEET, 21, 130.0, 0, { team_id: TEAM }),
      record(R.O4, OTHER, C.TEAM_BY_OTHER, 3, 55.0, 0, { team_id: TEAM }),
      record(R.O5, OTHER, C.TEAM_EMPTY, 3, 56.0, 0, { team_id: TEAM }),
    ],
    split_times: [
      { id: id("s0000000", 1), record_id: R.BR1, distance: 50, split_time: 29.5, ...STAMP },
      { id: id("s0000000", 2), record_id: R.BR1, distance: 100, split_time: 62.34, ...STAMP },
      { id: id("s0000000", 3), record_id: R.O1, distance: 50, split_time: 28.0, ...STAMP },
    ],
    practices: [
      { id: P.MORNING, user_id: ME, created_by: ME, team_id: null, date: "2026-12-01", title: "朝練", place: "市民プール",
        note: "調子よし", attendance_status: null, google_event_id: null, image_paths: [], ios_calendar_event_id: null, ...STAMP },
      { id: P.NOTITLE, user_id: ME, created_by: ME, team_id: null, date: "2026-11-20", title: null, place: null,
        note: null, attendance_status: null, google_event_id: null, image_paths: [], ios_calendar_event_id: null, ...STAMP },
      { id: P.OTHERS, user_id: OTHER, created_by: OTHER, team_id: null, date: "2026-12-01", title: "他人の練習", place: "他人のプール",
        note: null, attendance_status: null, google_event_id: null, image_paths: [], ios_calendar_event_id: null, ...STAMP },
      // チームの練習。作成者 (= user_id) は管理者の ME。メンバー OTHER のログとタイムが入っている
      { id: P.TEAM, user_id: ME, created_by: ME, team_id: TEAM, date: "2026-12-03", title: "チーム練習", place: "学校プール",
        note: null, attendance_status: "open", google_event_id: null, image_paths: [], ios_calendar_event_id: null, ...STAMP },
      { id: P.TEAM_BY_OTHER, user_id: OTHER, created_by: OTHER, team_id: TEAM, date: "2026-12-05", title: "他人が作ったチーム練習",
        place: "学校プール", note: null, attendance_status: "open", google_event_id: null, image_paths: [], ios_calendar_event_id: null, ...STAMP },
      { id: P.TEAM_EMPTY, user_id: ME, created_by: ME, team_id: TEAM, date: "2026-12-06", title: "メンバーだけのチーム練習",
        place: "学校プール", note: null, attendance_status: "open", google_event_id: null, image_paths: [], ios_calendar_event_id: null, ...STAMP },
    ],
    practice_logs: [
      { id: L.M_FR, user_id: ME, practice_id: P.MORNING, style: "Fr", swim_category: "Swim", rep_count: 4, set_count: 2,
        distance: 100, circle: 90, note: "ハード", video_path: null, video_thumbnail_path: null, ...STAMP },
      { id: L.M_BR, user_id: ME, practice_id: P.MORNING, style: "Br", swim_category: "Kick", rep_count: 4, set_count: 1,
        distance: 50, circle: 60, note: null, video_path: null, video_thumbnail_path: null, ...STAMP },
      { id: L.O_FR, user_id: OTHER, practice_id: P.OTHERS, style: "Fr", swim_category: "Swim", rep_count: 1, set_count: 1,
        distance: 50, circle: null, note: null, video_path: null, video_thumbnail_path: null, ...STAMP },
      { id: L.T_ME, user_id: ME, practice_id: P.TEAM, style: "Fly", swim_category: "Swim", rep_count: 2, set_count: 1,
        distance: 50, circle: 60, note: null, video_path: null, video_thumbnail_path: null, ...STAMP },
      { id: L.T_OTHER, user_id: OTHER, practice_id: P.TEAM, style: "Fly", swim_category: "Swim", rep_count: 2, set_count: 1,
        distance: 50, circle: 60, note: "他人のログ", video_path: null, video_thumbnail_path: null, ...STAMP },
      { id: L.TB_ME, user_id: ME, practice_id: P.TEAM_BY_OTHER, style: "Ba", swim_category: "Swim", rep_count: 2, set_count: 1,
        distance: 50, circle: 60, note: null, video_path: null, video_thumbnail_path: null, ...STAMP },
      { id: L.TB_OTHER, user_id: OTHER, practice_id: P.TEAM_BY_OTHER, style: "Ba", swim_category: "Swim", rep_count: 1, set_count: 1,
        distance: 50, circle: 60, note: "他人のログ", video_path: null, video_thumbnail_path: null, ...STAMP },
      { id: L.TE_OTHER, user_id: OTHER, practice_id: P.TEAM_EMPTY, style: "Fr", swim_category: "Swim", rep_count: 1, set_count: 1,
        distance: 50, circle: 60, note: "他人のログ", video_path: null, video_thumbnail_path: null, ...STAMP },
    ],
    practice_times: [
      ...[70.12, 71.0, 70.5, 69.98, 72.3, 71.85, 71.2, 70.05].map((t, i) => ({
        id: id("t0000000", i + 1), user_id: ME, practice_log_id: L.M_FR, rep_number: (i % 4) + 1, set_number: Math.floor(i / 4) + 1,
        time: t, ...STAMP,
      })),
      { id: id("t0000000", 21), user_id: ME, practice_log_id: L.T_ME, rep_number: 1, set_number: 1, time: 33.33, ...STAMP },
      { id: id("t0000000", 22), user_id: ME, practice_log_id: L.T_ME, rep_number: 2, set_number: 1, time: 33.44, ...STAMP },
      { id: id("t0000000", 31), user_id: OTHER, practice_log_id: L.T_OTHER, rep_number: 1, set_number: 1, time: 29.87, ...STAMP },
      { id: id("t0000000", 32), user_id: OTHER, practice_log_id: L.T_OTHER, rep_number: 2, set_number: 1, time: 29.76, ...STAMP },
      { id: id("t0000000", 41), user_id: OTHER, practice_log_id: L.O_FR, rep_number: 1, set_number: 1, time: 28.65, ...STAMP },
      { id: id("t0000000", 51), user_id: ME, practice_log_id: L.TB_ME, rep_number: 1, set_number: 1, time: 35.01, ...STAMP },
      { id: id("t0000000", 52), user_id: ME, practice_log_id: L.TB_ME, rep_number: 2, set_number: 1, time: 35.02, ...STAMP },
      { id: id("t0000000", 61), user_id: OTHER, practice_log_id: L.TB_OTHER, rep_number: 1, set_number: 1, time: 31.11, ...STAMP },
      { id: id("t0000000", 71), user_id: OTHER, practice_log_id: L.TE_OTHER, rep_number: 1, set_number: 1, time: 30.99, ...STAMP },
    ],
    goals: [
      { id: G.BR, user_id: ME, competition_id: C.YEAR_END, style_id: 10, target_time: 60.0, status: "active",
        achieved_at: null, reflection_note: null, ...STAMP },
      { id: G.FR, user_id: ME, competition_id: null, style_id: 2, target_time: 26.0, status: "achieved",
        achieved_at: "2026-11-15T03:00:00.000Z", reflection_note: null, ...STAMP },
      { id: G.OTHER, user_id: OTHER, competition_id: C.YEAR_END, style_id: 10, target_time: 55.55, status: "active",
        achieved_at: null, reflection_note: null, ...STAMP },
      { id: G.FR2, user_id: ME, competition_id: C.YEAR_END, style_id: 2, target_time: 26.0, status: "active",
        achieved_at: null, reflection_note: null, ...STAMP },
    ],
    milestones: MILESTONES_BR,
  };
}

/** G.BR のマイルストーン (3件中1件が達成。達成率は shared の computeMilestoneRatio で計算する) */
export const MILESTONES_BR: Row[] = [
  ["achieved", "2026-10-01T00:00:00.000Z"],
  ["in_progress", null],
  ["not_started", null],
].map(([status, achievedAt], i) => ({
  id: id("m0000000", i + 1), goal_id: G.BR, title: `マイルストーン${i + 1}`, type: "time", params: {}, deadline: null,
  status, achieved_at: achievedAt, reflection_done: false, reflection_note: null, achievement_candidate: null,
  candidate_dismissed_at: null, ...STAMP,
}));

/** ME の個人の記録を n 件だけ持つデータ (ページ送りの検証用)。日付は 2026-01-01 から1日ずつ進む */
export function buildManyRecordsTables(n: number): Tables {
  const base = buildTables();
  const comps: Row[] = [];
  const recs: Row[] = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(Date.UTC(2026, 0, 1 + i));
    const date = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
    const cid = id("cc000000", i + 1);
    comps.push(competition(cid, ME, `記録会${i + 1}`, date, 0));
    recs.push(record(id("rr000000", i + 1), ME, cid, 3, 60 + i / 100, 0));
  }
  return { ...base, competitions: comps, records: recs, split_times: [] };
}

const isoDate = (base: Date, plusDays: number) => {
  const d = new Date(base.getTime() + plusDays * 86_400_000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
};

/**
 * ME の個人の練習を n 件だけ持つデータ (ページ送り・has_more の検証用。Contract 12章 R10)。
 * 日付は 2026-01-01 から1日ずつ進み、配列の後ろほど新しい。id も日付と同じ順に振り、最新ほど id が大きい。
 * → 配列の順でも id の順でも、最新は末尾に来て、先頭 1000 件 (PostgREST の max_rows の1ページ目) に入らない。
 *   「order("id") で1ページだけ取る」実装は最新を取りこぼし、R10 の 1000 件超のテストが赤になる
 */
export function buildManyPracticesTables(n: number): Tables {
  const base = buildTables();
  const practices: Row[] = Array.from({ length: n }, (_, i) => ({
    id: id("pp000000", i + 1), user_id: ME, created_by: ME, team_id: null, date: isoDate(new Date(Date.UTC(2026, 0, 1)), i),
    title: `練習${i + 1}`, place: null, note: null, attendance_status: null, google_event_id: null, image_paths: [],
    ios_calendar_event_id: null, ...STAMP,
  }));
  return { ...base, practices, practice_logs: [], practice_times: [] };
}

/** ME の個人の大会を n 件だけ持つデータ (limit・has_more の検証用。日付と id の振り方は buildManyPracticesTables と同じ) */
export function buildManyCompetitionsTables(n: number): Tables {
  const base = buildTables();
  const competitions: Row[] = Array.from({ length: n }, (_, i) =>
    competition(id("cc000000", i + 1), ME, `大会${i + 1}`, isoDate(new Date(Date.UTC(2026, 0, 1)), i), 0),
  );
  return { ...base, competitions, records: [], split_times: [], goals: [] };
}

/**
 * 同じ日に予選・決勝の2本がある 50m Ba (短水路) のデータ (Contract 12章 R11)。
 * id の順 (UUID) と登録順 (created_at) を逆にしてある: 決勝の方が id は小さいが、登録は後。
 *   10/01 35.00 → 10/05 予選 34.20 (09:00 JST 登録) → 10/05 決勝 33.80 (18:00 JST 登録)
 *   直近との差 = 決勝 − 予選
 */
export const SAME_DAY = {
  DAY1: id("rs000000", 900),
  PRELIM: id("rs000000", 800),
  FINAL: id("rs000000", 100),
  COMP1: id("cs000000", 1),
  COMP2: id("cs000000", 2),
} as const;

export function buildSameDayTables(times: { day1: number; prelim: number; final: number } = { day1: 35.0, prelim: 34.2, final: 33.8 }): Tables {
  const base = buildTables();
  return {
    ...base,
    competitions: [
      competition(SAME_DAY.COMP1, ME, "秋季記録会", "2026-10-01", 0),
      competition(SAME_DAY.COMP2, ME, "県選手権", "2026-10-05", 0),
    ],
    records: [
      record(SAME_DAY.DAY1, ME, SAME_DAY.COMP1, 13, times.day1, 0, { created_at: "2026-10-01T03:00:00.000Z" }),
      record(SAME_DAY.PRELIM, ME, SAME_DAY.COMP2, 13, times.prelim, 0, { created_at: "2026-10-05T00:00:00.000Z" }),
      record(SAME_DAY.FINAL, ME, SAME_DAY.COMP2, 13, times.final, 0, { created_at: "2026-10-05T09:00:00.000Z" }),
    ],
    split_times: [],
  };
}

// -----------------------------------------------------------------------------
// 作成ツール (PR2) 用: user_subscriptions (Premium の判定。Contract 2章・A5)
// 列は実スキーマと同じ (id = 利用者の id)。判定はアプリの checkIsPremium と同じ
// (plan = premium かつ status が active / trialing かつ premium_expires_at が無いか未来)
// -----------------------------------------------------------------------------
export type SubscriptionRow = { plan: string; status: string | null; premium_expires_at: string | null };

export const FREE: SubscriptionRow = { plan: "free", status: null, premium_expires_at: null };
export const PREMIUM: SubscriptionRow = { plan: "premium", status: "active", premium_expires_at: null };
export const PREMIUM_TRIAL: SubscriptionRow = { plan: "premium", status: "trialing", premium_expires_at: "2099-01-01T00:00:00.000Z" };
/** 期限切れ (実時計の now より十分前。checkIsPremium は実時計で比べる) */
export const PREMIUM_EXPIRED: SubscriptionRow = { plan: "premium", status: "active", premium_expires_at: "2020-01-01T00:00:00.000Z" };
export const PREMIUM_CANCELED: SubscriptionRow = { plan: "premium", status: "canceled", premium_expires_at: null };

/** buildTables() に ME (と OTHER) の user_subscriptions を足す。sub が null なら ME の行が無い */
export function buildCreateTables(sub: SubscriptionRow | null = FREE): Tables {
  const base = buildTables();
  const rows: Row[] = [{ id: OTHER, ...PREMIUM, ...STAMP_SUB }];
  if (sub) rows.unshift({ id: ME, ...sub, ...STAMP_SUB });
  return { ...base, user_subscriptions: rows };
}

const STAMP_SUB = {
  created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z", provider: null,
  provider_subscription_id: null, cancel_at_period_end: false, stripe_customer_id: null,
};

// -----------------------------------------------------------------------------
// 修正・削除ツール (PR2b) 用。buildCreateTables に次の行を足す (読み取り・作成のテストの期待値は変えない)
//   大会の google_event_id は null にする (Google カレンダーと連携した大会・練習は MCP から直せない。14.2)。連携しているのは C2.GCAL・P2.GCAL だけ
//   R2.NOCOMP          ME の大会に紐づかない記録 50m Fr 27.50 短水路 (水路を update_my_record で直接変えられる唯一の形)
//   R2.IN_TEAM_COMP    ME の記録 (team_id は null) だが、入っている大会がチームの大会 (C.TEAM_MEET) → 対象外 (Contract 14章)
//   R2.IN_HIDDEN_COMP  ME の記録 (team_id は null) だが、入っている大会が利用者から見えない (チームを抜けた後など。RLS で
//                      読めないので、この表にも無い) → 対象外 (14.2)
//   C2.GCAL / P2.GCAL  Google カレンダーと連携した本人の個人の大会 (記録 R2.IN_GCAL_COMP) と練習 (ログ L2.IN_GCAL)
//   C2.NOTITLE         大会名が null の本人の個人の大会 (14.2: 本文に null と出さない)
//   timer_handoffs     R.BR1 を作ったタイマーの受け渡し (consumed_record_id = R.BR1)。記録を消すと参照が NULL になり行は残る
// -----------------------------------------------------------------------------
export const R2 = {
  NOCOMP: id("r0000000", 21),
  IN_TEAM_COMP: id("r0000000", 22),
  IN_HIDDEN_COMP: id("r0000000", 23),
  IN_GCAL_COMP: id("r0000000", 24),
} as const;
export const C2 = {
  GCAL: id("c0000000", 21),
  NOTITLE: id("c0000000", 22),
  /** 利用者から見えないチームの大会 (表に無い) */
  HIDDEN: id("c0000000", 23),
} as const;
export const P2 = { GCAL: id("p0000000", 21) } as const;
export const L2 = { IN_GCAL: id("l0000000", 21) } as const;
export const TIMER_HANDOFF = id("h0000000", 1);
/** 保護者アカウント (自分の水泳データを持たない) */
export const GUARDIAN = "44444444-4444-4444-8444-444444444444";

export function buildUpdateTables(sub: SubscriptionRow | null = FREE): Tables {
  const base = buildCreateTables(sub);
  return {
    ...base,
    competitions: [
      ...(base.competitions ?? []).map((c) => ({ ...c, google_event_id: null })),
      competition(C2.GCAL, ME, "カレンダー連携の大会", "2026-12-13", 0, { google_event_id: "gcal-qa-competition" }),
      competition(C2.NOTITLE, ME, "", "2026-10-10", 0, { title: null, google_event_id: null }),
    ],
    records: [
      ...(base.records ?? []),
      record(R2.NOCOMP, ME, null, 2, 27.5, 0),
      record(R2.IN_TEAM_COMP, ME, C.TEAM_MEET, 14, 65.0, 0),
      record(R2.IN_HIDDEN_COMP, ME, C2.HIDDEN, 15, 140.0, 0),
      record(R2.IN_GCAL_COMP, ME, C2.GCAL, 13, 33.0, 0),
    ],
    practices: [
      ...(base.practices ?? []),
      { id: P2.GCAL, user_id: ME, created_by: ME, team_id: null, date: "2026-12-07", title: "カレンダー連携の練習", place: null,
        note: null, attendance_status: null, google_event_id: "gcal-qa-practice", image_paths: [], ios_calendar_event_id: null, ...STAMP },
    ],
    practice_logs: [
      ...(base.practice_logs ?? []),
      { id: L2.IN_GCAL, user_id: ME, practice_id: P2.GCAL, style: "Fr", swim_category: "Swim", rep_count: 2, set_count: 1,
        distance: 50, circle: null, note: null, video_path: null, video_thumbnail_path: null, ...STAMP },
    ],
    timer_handoffs: [
      { id: TIMER_HANDOFF, user_id: ME, race_distance: 100, finish_time: 62.34, splits: [], finish_memo: null, video_path: null,
        video_thumbnail_path: null, created_at: "2026-11-15T01:00:00.000Z", expires_at: "2026-11-16T01:00:00.000Z",
        consumed_at: "2026-11-15T01:05:00.000Z", consumed_record_id: R.BR1 },
    ],
  };
}
