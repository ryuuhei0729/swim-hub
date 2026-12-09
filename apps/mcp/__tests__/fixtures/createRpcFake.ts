// 作成ツール (PR2) の単体テスト用: RPC mcp_create_practice_log / mcp_create_competition_result の DB 側の代役。
//
// 本物の RPC (SQL) の振る舞いは supabase/tests/43_mcp_create_rpcs.test.sql が実 DB で確かめる。
// ここはその「約束」だけを supabaseFake の表の上で再現し、Worker (ツールのハンドラ) を DB 無しで動かすためのもの。
// Worker の仕事 (入力の検証・無料の上限の判定・id の導出・表示形式・ベストの判定) はここに書かない。
//
// ===== RPC の payload と返り値の形 (★ QA が決めた。Developer は SQL と Worker をこれに合わせる) =====
//
// mcp_create_practice_log(p_payload jsonb) returns jsonb
//   p_payload = {
//     practice: { id, date: "yyyy-MM-dd", title: text|null, place: text|null, note: text|null },
//     logs: [{ id, style: "Fr"|"Br"|"Ba"|"Fly"|"IM", swim_category: "Swim"|"Pull"|"Kick", distance: int,
//              rep_count: int, set_count: int, circle: number(秒)|null, note: text|null,
//              times: [{ id, set_number: int, rep_number: int, time: number(秒) }] }]
//   }
//   返り値 = { already_saved: boolean,
//             practice: { id, date, title, place, note },
//             logs: [{ id, style, swim_category, distance, rep_count, set_count, circle, note,
//                      times: [{ set_number, rep_number, time }] }] }
//   - user_id は payload に入れない。RPC が auth.uid() を書く (payload に user_id・team_id・created_via があっても無視する)
//   - 練習は個人の練習 (team_id null)。全行 created_via = 'mcp'
//   - practice.id が本人の練習として既にあれば、何も書かず、DB にある今の内容を already_saved: true で返す (上書きしない)
//
// mcp_create_competition_result(p_payload jsonb) returns jsonb
//   p_payload = {
//     competition: { mode: "existing", id }
//                | { mode: "new", id, title, date, end_date: "yyyy-MM-dd"|null, place: text|null, pool_type: 0|1 },
//     records: [{ id, style_id: int, time: number(秒), reaction_time: number|null, note: text|null,
//                 splits: [{ id, distance: int, split_time: number(秒) }] }]
//   }
//   返り値 = { already_saved: boolean,
//             competition: { id, title, date, end_date, place, pool_type },
//             records: [{ id, style_id, time, reaction_time, note, splits: [{ distance, split_time }] }] }
//   - mode "existing" の大会は、本人の個人の大会 (user_id = auth.uid() かつ team_id null) だけ。
//     それ以外 (他人の大会・チームの大会・無い id) は ERRCODE 'P0002' で拒否し、何も書かない
//   - 記録の水路 (pool_type) は大会の水路。記録は team_id null・is_relaying false・created_via 'mcp'。新しい大会も created_via 'mcp'
//   - payload の記録の id のどれか (mode "new" なら大会の id も) が本人の行として既にあれば、何も書かずに
//     DB にある今の内容を already_saved: true で返す (上書きしない)。返す大会は payload の大会ではなく、
//     保存済みの記録が実際に入っている大会 (13.2: 再送で大会の指定が変わっても、null や別の大会を返さない)
//   - 同時に届いた2本目が主キーの重複 (23505) になっても、例外にせず保存済みの内容を already_saved: true で返す
//     (13.2。実 DB での確かめは supabase/tests/fixtures/mcp_create_concurrency.sh)
//   - 他人の練習・大会の id とぶつかったら 23505 で失敗する (他人の内容は返さない)。他人の記録の id なら、
//     自分の行が無いので記録 0件の already_saved になる
//   - 保存済みの記録が入っている大会が消えていれば (competition_id が null)、payload の大会の id で引き、無ければ大会は null
//   返り値の並び: ログ・記録・ラップは created_at の順 (RPC が入力の順に clock_timestamp() で入れる)、タイムはセット・本数の順
//   このファイルは本物の RPC (supabase/migrations/20261209000003_mcp_create_rpcs.sql) の振る舞いに合わせる (13.3)
//
// エラー (PostgREST の error の code / hint):
//   保護者           code 42501・hint guardian_read_only (guardian_read_only_guard。RPC が先に判定しても同じ code と hint)
//   無料の上限 (DB)   code 23514・hint practice_time_limit / split_time_limit (enforce_free_*_limit のトリガ)
//   大会が使えない    code P0002

import type { Row, RpcError, RpcImpl, RpcResponse, Tables } from "./supabaseFake";
import { ME } from "./swimData";

/** 代役が DB に書いた行の created_at の起点 (2026-12-09 12:00 JST)。行ごとに 1 ミリ秒ずつ進める (clock_timestamp() の代わり) */
export const CREATED_AT = "2026-12-09T03:00:00.000Z";

export const GUARDIAN_ERROR: RpcError = {
  code: "42501",
  message: "guardian accounts are read-only",
  details: null,
  hint: "guardian_read_only",
};
export const PRACTICE_TIME_LIMIT_ERROR: RpcError = {
  code: "23514",
  message: "PREMIUM_REQUIRED: practice_time_limit (free plan allows 18 times per practice log)",
  details: null,
  hint: "practice_time_limit",
};
export const SPLIT_TIME_LIMIT_ERROR: RpcError = {
  code: "23514",
  message: "PREMIUM_REQUIRED: split_time_limit (free plan allows 3 split times per record)",
  details: null,
  hint: "split_time_limit",
};
/** RLS の拒否 (保護者ではない 42501。hint が無い) */
export const RLS_ERROR: RpcError = {
  code: "42501",
  message: 'new row violates row-level security policy for table "practices"',
  details: null,
  hint: null,
};
export const COMPETITION_NOT_FOUND_ERROR: RpcError = {
  code: "P0002",
  message: "competition_not_found",
  details: null,
  hint: null,
};
/** 他人の練習・大会の id とぶつかったとき (本物の RPC の RAISE ... USING ERRCODE = 'unique_violation') */
export const DUPLICATE_ID_ERROR: RpcError = {
  code: "23505",
  message: "practice id already exists",
  details: null,
  hint: null,
};

export type CreateRpcOptions = {
  /** auth.uid() */
  userId?: string;
  /** is_guardian_account() の答え */
  guardian?: boolean;
  /** 指定すると、何も書かずにこのエラーを返す (トリガの拒否で関数ごと巻き戻った状態) */
  practiceError?: RpcError;
  competitionError?: RpcError;
};

type Obj = Record<string, unknown>;

const byCreatedAt = (a: Row, b: Row) =>
  String(a.created_at).localeCompare(String(b.created_at)) || String(a.id).localeCompare(String(b.id));

function practiceContent(tables: Tables, practiceId: string, uid: string): Obj {
  const practice = (tables.practices ?? []).find((p) => p.id === practiceId);
  const logs = (tables.practice_logs ?? []).filter((l) => l.practice_id === practiceId && l.user_id === uid).sort(byCreatedAt);
  return {
    practice: practice
      ? { id: practice.id, date: practice.date, title: practice.title, place: practice.place, note: practice.note }
      : null,
    logs: logs.map((l) => ({
      id: l.id,
      style: l.style,
      swim_category: l.swim_category,
      distance: l.distance,
      rep_count: l.rep_count,
      set_count: l.set_count,
      circle: l.circle,
      note: l.note,
      times: (tables.practice_times ?? [])
        .filter((t) => t.practice_log_id === l.id)
        .sort((a, b) => Number(a.set_number) - Number(b.set_number) || Number(a.rep_number) - Number(b.rep_number))
        .map((t) => ({ set_number: t.set_number, rep_number: t.rep_number, time: t.time })),
    })),
  };
}

function competitionContent(tables: Tables, competitionId: string | null, recordIds: string[], uid: string): Obj {
  const c = competitionId === null ? undefined : (tables.competitions ?? []).find((x) => x.id === competitionId);
  const records = (tables.records ?? []).filter((r) => recordIds.includes(String(r.id)) && r.user_id === uid).sort(byCreatedAt);
  return {
    competition: c
      ? { id: c.id, title: c.title, date: c.date, end_date: c.end_date, place: c.place, pool_type: c.pool_type }
      : null,
    records: records.map((r) => ({
      id: r.id,
      style_id: r.style_id,
      time: r.time,
      reaction_time: r.reaction_time,
      note: r.note,
      splits: (tables.split_times ?? [])
        .filter((s) => s.record_id === r.id)
        .sort(byCreatedAt)
        .map((s) => ({ distance: s.distance, split_time: s.split_time })),
    })),
  };
}

export function createRpcFake(options: CreateRpcOptions = {}): Record<string, RpcImpl> {
  const uid = options.userId ?? ME;
  let clock = 0;
  /** clock_timestamp() の代わり: 書くたびに 1 ミリ秒進む */
  const now = () => new Date(Date.parse(CREATED_AT) + clock++).toISOString();
  const stamp = () => {
    const t = now();
    return { created_at: t, updated_at: t };
  };

  const createPracticeLog: RpcImpl = (args, tables): RpcResponse => {
    if (options.guardian) return { data: null, error: GUARDIAN_ERROR };
    if (options.practiceError) return { data: null, error: options.practiceError };
    const payload = (args.p_payload ?? {}) as Obj;
    const practice = payload.practice as Obj;
    const logs = (payload.logs ?? []) as Obj[];
    tables.practices ??= [];
    tables.practice_logs ??= [];
    tables.practice_times ??= [];
    const existing = tables.practices.find((p) => p.id === practice.id);
    if (existing) {
      if (existing.user_id !== uid) return { data: null, error: DUPLICATE_ID_ERROR };
      return { data: { already_saved: true, ...practiceContent(tables, String(practice.id), uid) }, error: null };
    }
    tables.practices.push({
      id: practice.id, user_id: uid, created_by: uid, team_id: null, date: practice.date, title: practice.title ?? null,
      place: practice.place ?? null, note: practice.note ?? null, attendance_status: null, google_event_id: null,
      image_paths: [], ios_calendar_event_id: null, ...stamp(), created_via: "mcp",
    });
    for (const log of logs) {
      tables.practice_logs.push({
        id: log.id, user_id: uid, practice_id: practice.id, style: log.style, swim_category: log.swim_category,
        rep_count: log.rep_count, set_count: log.set_count, distance: log.distance, circle: log.circle ?? null,
        note: log.note ?? null, video_path: null, video_thumbnail_path: null, ...stamp(), created_via: "mcp",
      });
      for (const t of (log.times ?? []) as Obj[]) {
        tables.practice_times.push({
          id: t.id, user_id: uid, practice_log_id: log.id, rep_number: t.rep_number, set_number: t.set_number, time: t.time,
          ...stamp(),
        });
      }
    }
    return { data: { already_saved: false, ...practiceContent(tables, String(practice.id), uid) }, error: null };
  };

  const createCompetitionResult: RpcImpl = (args, tables): RpcResponse => {
    if (options.guardian) return { data: null, error: GUARDIAN_ERROR };
    if (options.competitionError) return { data: null, error: options.competitionError };
    const payload = (args.p_payload ?? {}) as Obj;
    const competition = payload.competition as Obj;
    const records = (payload.records ?? []) as Obj[];
    const recordIds = records.map((r) => String(r.id));
    tables.competitions ??= [];
    tables.records ??= [];
    tables.split_times ??= [];

    const existing = tables.competitions.find((c) => c.id === competition.id);
    let poolType: unknown;
    if (competition.mode === "existing") {
      if (!existing || existing.user_id !== uid || existing.team_id !== null) {
        return { data: null, error: COMPETITION_NOT_FOUND_ERROR };
      }
      poolType = existing.pool_type;
    }

    let already = tables.records.some((r) => recordIds.includes(String(r.id)) && r.user_id === uid);
    if (!already && competition.mode === "new") {
      if (existing) {
        if (existing.user_id !== uid) return { data: null, error: { ...DUPLICATE_ID_ERROR, message: "competition id already exists" } };
        already = true;
      } else {
        poolType = competition.pool_type;
        tables.competitions.push({
          id: competition.id, user_id: uid, created_by: uid, team_id: null, title: competition.title, date: competition.date,
          end_date: competition.end_date ?? null, place: competition.place ?? null, pool_type: poolType, note: null,
          entry_status: "before", attendance_status: null, google_event_id: null, image_paths: [], ios_calendar_event_id: null,
          ...stamp(), created_via: "mcp",
        });
      }
    }
    if (!already) {
      for (const r of records) {
        if (tables.records.some((x) => x.id === r.id)) {
          // 他人の記録の id (か、同時に来た同じ依頼の記録): 本物は ON CONFLICT DO NOTHING で保存済み扱いにする
          already = true;
          break;
        }
        tables.records.push({
          id: r.id, user_id: uid, competition_id: competition.id, style_id: r.style_id, time: r.time, pool_type: poolType,
          reaction_time: r.reaction_time ?? null, note: r.note ?? null, is_relaying: false, team_id: null, video_path: null,
          video_thumbnail_path: null, ...stamp(), created_via: "mcp",
        });
        for (const s of (r.splits ?? []) as Obj[]) {
          tables.split_times.push({ id: s.id, record_id: r.id, distance: s.distance, split_time: s.split_time, ...stamp() });
        }
      }
    }

    // 保存済みのときは、保存済みの記録が入っている大会 (最初の記録。competition_id が null なら payload の大会) を返す
    let competitionId: string | null = String(competition.id);
    if (already) {
      const first = tables.records.filter((r) => recordIds.includes(String(r.id)) && r.user_id === uid).sort(byCreatedAt)[0];
      const savedIn = first?.competition_id;
      competitionId = savedIn === null || savedIn === undefined ? String(competition.id) : String(savedIn);
    }
    return { data: { already_saved: already, ...competitionContent(tables, competitionId, recordIds, uid) }, error: null };
  };

  return {
    mcp_create_practice_log: createPracticeLog,
    mcp_create_competition_result: createCompetitionResult,
    is_guardian_account: () => ({ data: options.guardian ?? false, error: null }),
  };
}
