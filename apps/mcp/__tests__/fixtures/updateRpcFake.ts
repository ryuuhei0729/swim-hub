// 修正・削除ツール (PR2b) の単体テスト用: RPC mcp_update_* / mcp_delete_* の DB 側の代役。
//
// 本物の RPC (SQL) の振る舞いは supabase/tests/44_mcp_update_delete_rpcs.test.sql が実 DB で確かめる。
// ここはその「約束」だけを supabaseFake の表の上で再現し、Worker (ツールのハンドラ) を DB 無しで動かすためのもの。
// Worker の仕事 (入力の検証・種目の解決・表示形式・ベストが変わった種目・エラーの読み替え) はここに書かない。
//
// ===== RPC の payload と返り値の形 (★ QA が決めた。Developer は SQL と Worker をこれに合わせる) =====
// 共通:
//   - SECURITY INVOKER・search_path = public・authenticated だけが実行できる。user_id は payload に入れず auth.uid() を使う
//   - 「変えない項目」は set にキーを入れない。キーがあれば値が null でもその値にする (メモを消すなど)。set は常にある (空でもよい)
//   - set に user_id・team_id・created_via・created_by・id があっても使わない (created_via は誰が作った行かなので変えない)
//   - 最初に保護者を判定する: 保護者なら、対象が見つからなくても 42501・hint guardian_read_only (not_found より先。A9)
//   - 対象にできるのは本人の個人の行だけ (Contract 14章)。それ以外 (他人・チーム・存在しない) は、どれも同じ
//     ERRCODE P0002 (no_data_found)・message 'not_found'・hint = 原因になった入力の項目名で拒否し、内容を返さない
//       記録     user_id = 本人・team_id null・(大会があれば) その大会が見えて team_id null  hint 'record_id'
//                (見えない大会 = RLS で読めない大会。チームを抜けた後のチームの大会など。この代役では表に無い大会。14.2)
//       大会     user_id = 本人・team_id null                                              hint 'competition_id' (移し先は 'competition')
//       練習     user_id = 本人・team_id null                                              hint 'practice_id'
//       練習ログ user_id = 本人・その練習が上の条件を満たす                                hint 'practice_log_id'
//   - 入れ替え・変更の結果が成り立たない依頼は ERRCODE 22023 (invalid_parameter_value)・hint = 入力の項目名で拒否し、何も書かない
//   - Google カレンダーと連携した練習・大会 (google_event_id あり) の修正 (mcp_update_practice・mcp_update_competition) と
//     削除 (mcp_delete_practice) は、本人の行かを確かめた後で ERRCODE 22023・hint 'google_calendar' で拒否し、何も書かない (14.2)。
//     他人・チームの行は先に P0002 になる (連携しているかを漏らさない)。記録・練習ログはカレンダーに送らないので拒否しない
//   - 無料プランの上限は DB のトリガ (免除の表を含む) に任せ、拒否されたら関数ごと巻き戻る (23514・hint split_time_limit / practice_time_limit)
//
// mcp_update_record(p_payload jsonb) returns jsonb
//   p_payload = { id, set: { time?, reaction_time?, note?, style_id?, pool_type? },
//                 splits?: [{ distance, split_time }],                                  ← あれば全部入れ替える ([] なら全部消す)
//                 competition?: { mode: "existing", id }
//                             | { mode: "new", id, title, date, end_date, place, pool_type } }  ← 別の大会へ移す
//   返り値    = { before: Rec, after: Rec }
//     Rec = { id, style_id, time, reaction_time, note, pool_type,
//             competition: { id, title, date, end_date, place, pool_type } | null,
//             splits: [{ distance, split_time }] (距離の順) }
//   - set.pool_type の拒否 (22023・hint 'pool') は、移し先の大会を探す (P0002・hint 'competition') より先に判定する
//   - 移し先 existing は本人の個人の大会だけ (それ以外は P0002・hint 'competition')。new は個人の大会を created_via 'mcp' で作る。
//     new の id が本人の個人の大会として既にあれば、作らずにその大会へ移す (同じ依頼の再送で大会を増やさない)。
//     他人・チームの大会の id なら P0002・hint 'competition'。移した後も元の大会は消さない
//   - 記録の水路は大会に従う: 移したら移し先の pool_type。set.pool_type は、変更後に大会が無い記録にだけ使える
//     (大会がある記録・移す依頼と一緒なら 22023・hint 'pool')
//   - 種目を変えて距離が変わり、splits を渡していないとき、既存のラップに変更後の距離を超える地点があれば 22023・hint 'splits'
//     (距離が変わらない種目の変更 (100m Br → 100m Fr) ではゴールのラップを残してよい)。
//     渡した splits に変更後の距離を超える地点があっても 22023・hint 'splits'
//   - ラップを入れ替えるときは、種目の変更より先に古いラップを消す (enforce_free_split_limit_on_style_change に古いラップを数えさせない)
//
// mcp_update_competition(p_payload jsonb) returns jsonb
//   p_payload = { id, set: { title?, date?, end_date?, place?, pool_type? } }
//   返り値    = { before: Comp, after: Comp, pool_changed_record_count: int }
//     Comp = { id, title, date, end_date, place, pool_type }
//   - pool_changed_record_count は、水路が実際に変わった本人の記録の件数 (他人の記録・水路が変わらない更新は数えない)
//   - 記録の水路を揃えるのは既存のトリガ (sync_record_pool_type_with_competition)
//   - 変更後の end_date が date より前なら 22023・hint 'end_date'
//
// mcp_update_practice_log(p_payload jsonb) returns jsonb
//   p_payload = { id, set: { style?, swim_category?, distance?, rep_count?, set_count?, circle?, note? },
//                 times?: [number (秒)] }                                               ← あれば全部入れ替える。並びは 1 本目から
//   返り値    = { before: Log, after: Log }
//     Log = { id, practice_id, style, swim_category, distance, rep_count, set_count, circle, note,
//             times: [{ set_number, rep_number, time }] (セット・本数の順) }
//   - times の i 番目 (0 始まり) は set_number = i / rep_count + 1、rep_number = i % rep_count + 1 (rep_count は変更後)
//   - times の件数が 変更後の rep_count × set_count を超えたら 22023・hint 'times'
//   - 本数・セット数を減らした (どちらかが前より小さい) ときだけ、既存のタイムが変更後の範囲 (rep_number ≤ rep_count・set_number ≤ set_count) に収まらず、
//     times を渡していなければ 22023・hint 'times'
//
// mcp_update_practice(p_payload jsonb) returns jsonb
//   p_payload = { id, set: { date?, title?, place?, note? } }
//   返り値    = { before: Prac, after: Prac }   Prac = { id, date, title, place, note }
//
// mcp_delete_record(p_payload jsonb) returns jsonb
//   p_payload = { id }
//   返り値    = { deleted: Rec }  (消す前の内容。Rec は mcp_update_record と同じ)
//   - ラップ・免除は外部キーで一緒に消える。タイマーの受け渡し (timer_handoffs.consumed_record_id) は NULL になり行は残る
//
// mcp_delete_practice(p_payload jsonb) returns jsonb
//   p_payload = { id }
//   返り値    = { deleted: { id, date, title, place, note, log_count, time_count } }
//   - 練習ログ・タイムは外部キーで一緒に消える。スキャナの受け渡し (scanner_handoffs.consumed_practice_id) は NULL になる
//
// 再送: 修正は同じ値への上書きなので同じ結果になる。削除の再送は P0002 (すでに無い)

import { GUARDIAN_ERROR, PRACTICE_TIME_LIMIT_ERROR, SPLIT_TIME_LIMIT_ERROR } from "./createRpcFake";
import type { Row, RpcError, RpcImpl, RpcResponse, Tables } from "./supabaseFake";
import { ME } from "./swimData";

/** 本物の上限 (DB のトリガ。FREE_PLAN_LIMITS と同じ値) */
const SPLIT_LIMIT = 3;
const TIME_LIMIT = 18;

export const UPDATED_AT = "2026-12-09T03:00:00.000Z";

export function notFoundError(hint: string): RpcError {
  return { code: "P0002", message: "not_found", details: null, hint };
}
export function invalidParameterError(hint: string): RpcError {
  return { code: "22023", message: "invalid_parameter_value", details: null, hint };
}

export type UpdateRpcOptions = {
  /** auth.uid() */
  userId?: string;
  /** is_guardian_account() の答え */
  guardian?: boolean;
  /** is_premium_user(auth.uid()) の答え (DB のトリガが見る) */
  premium?: boolean;
  /** record_split_limit_exemptions (記録の id → allowed_count。ゴールを除く件数) */
  splitExemptions?: Record<string, number>;
  /** practice_log_time_limit_exemptions (練習ログの id → allowed_count) */
  timeExemptions?: Record<string, number>;
};

type Obj = Record<string, unknown>;

const has = (o: Obj, k: string) => Object.prototype.hasOwnProperty.call(o, k);
/** uuid の比較 (Postgres の uuid 型は大文字・小文字を区別しない) */
const sameId = (a: unknown, b: unknown) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();

export function updateRpcFake(options: UpdateRpcOptions = {}): Record<string, RpcImpl> {
  const uid = options.userId ?? ME;
  let seq = 0;
  const newId = (prefix: string) => `${prefix}-ffff-4fff-8fff-${String((seq += 1)).padStart(12, "0")}`;

  const comp = (t: Tables, cid: unknown) => (cid === null || cid === undefined ? undefined : (t.competitions ?? []).find((c) => sameId(c.id, cid)));
  const styleOf = (t: Tables, sid: unknown) => (t.styles ?? []).find((s) => s.id === sid);
  const ownPersonalCompetition = (c: Row | undefined) => Boolean(c && c.user_id === uid && c.team_id === null);
  // 大会に紐づく記録は、その大会が見えて (表にあって) team_id が null のときだけ対象 (14.2)
  const usableRecord = (t: Tables, r: Row | undefined) =>
    Boolean(r && r.user_id === uid && r.team_id === null && (r.competition_id === null || comp(t, r.competition_id)?.team_id === null));
  const usablePractice = (p: Row | undefined) => Boolean(p && p.user_id === uid && p.team_id === null);
  const usableLog = (t: Tables, l: Row | undefined) =>
    Boolean(l && l.user_id === uid && usablePractice((t.practices ?? []).find((p) => p.id === l.practice_id)));

  const compSnap = (c: Row | undefined) =>
    c ? { id: c.id, title: c.title, date: c.date, end_date: c.end_date, place: c.place, pool_type: c.pool_type } : null;
  const recordSnap = (t: Tables, r: Row) => ({
    id: r.id,
    style_id: r.style_id,
    time: r.time,
    reaction_time: r.reaction_time,
    note: r.note,
    pool_type: r.pool_type,
    competition: compSnap(comp(t, r.competition_id)),
    splits: (t.split_times ?? [])
      .filter((s) => s.record_id === r.id)
      .sort((a, b) => Number(a.distance) - Number(b.distance))
      .map((s) => ({ distance: s.distance, split_time: s.split_time })),
  });
  const logSnap = (t: Tables, l: Row) => ({
    id: l.id,
    practice_id: l.practice_id,
    style: l.style,
    swim_category: l.swim_category,
    distance: l.distance,
    rep_count: l.rep_count,
    set_count: l.set_count,
    circle: l.circle,
    note: l.note,
    times: (t.practice_times ?? [])
      .filter((x) => x.practice_log_id === l.id)
      .sort((a, b) => Number(a.set_number) - Number(b.set_number) || Number(a.rep_number) - Number(b.rep_number))
      .map((x) => ({ set_number: x.set_number, rep_number: x.rep_number, time: x.time })),
  });
  const practiceSnap = (p: Row) => ({ id: p.id, date: p.date, title: p.title, place: p.place, note: p.note });

  const guard = (): RpcResponse | null => (options.guardian ? { data: null, error: GUARDIAN_ERROR } : null);
  const fail = (error: RpcError): RpcResponse => ({ data: null, error });

  const updateRecord: RpcImpl = (args, t) => {
    const g = guard();
    if (g) return g;
    const payload = (args.p_payload ?? {}) as Obj;
    const set = (payload.set ?? {}) as Obj;
    const r = (t.records ?? []).find((x) => sameId(x.id, payload.id));
    if (!r || !usableRecord(t, r)) return fail(notFoundError("record_id"));
    const before = recordSnap(t, r);

    // 水路は大会に従う: 大会に入っている記録・移す依頼と一緒の set.pool_type は、移し先を探す前に拒否する (本物と同じ順序)
    if (has(set, "pool_type") && (r.competition_id !== null || has(payload, "competition"))) return fail(invalidParameterError("pool"));

    // 移し先
    let targetId: unknown = r.competition_id;
    let createComp: Row | null = null;
    if (has(payload, "competition")) {
      const c = payload.competition as Obj;
      const existing = comp(t, c.id);
      if (c.mode === "existing") {
        if (!ownPersonalCompetition(existing)) return fail(notFoundError("competition"));
      } else if (c.mode === "new") {
        if (existing && !ownPersonalCompetition(existing)) return fail(notFoundError("competition"));
        if (!existing) {
          createComp = {
            id: c.id, user_id: uid, created_by: uid, team_id: null, title: c.title, date: c.date, end_date: c.end_date ?? null,
            place: c.place ?? null, pool_type: c.pool_type, note: null, entry_status: "before", attendance_status: null,
            google_event_id: null, image_paths: [], ios_calendar_event_id: null, created_at: UPDATED_AT, updated_at: UPDATED_AT,
            created_via: "mcp",
          };
        }
      } else {
        return fail(invalidParameterError("competition"));
      }
      targetId = c.id;
    }
    const targetComp = createComp ?? comp(t, targetId);

    // 水路
    let pool = targetComp ? targetComp.pool_type : r.pool_type;
    if (has(set, "pool_type")) pool = set.pool_type;

    // 種目とラップ
    const styleId = has(set, "style_id") ? set.style_id : r.style_id;
    const style = styleOf(t, styleId);
    if (!style) return fail({ code: "23503", message: "violates foreign key constraint", details: null, hint: null });
    const newDistance = Number(style.distance);
    const oldDistance = Number(styleOf(t, r.style_id)?.distance);
    const existingSplits = (t.split_times ?? []).filter((s) => s.record_id === r.id);
    const replacing = has(payload, "splits");
    const splits = replacing ? (payload.splits as Obj[]) : existingSplits;
    if (replacing && splits.some((s) => Number(s.distance) > newDistance)) return fail(invalidParameterError("splits"));
    if (!replacing && newDistance !== oldDistance && existingSplits.some((s) => Number(s.distance) > newDistance)) {
      return fail(invalidParameterError("splits"));
    }
    if (replacing || styleId !== r.style_id) {
      const billable = splits.filter((s) => Number(s.distance) !== newDistance).length;
      const allowed = options.splitExemptions?.[String(r.id)] ?? 0;
      if (!options.premium && billable > SPLIT_LIMIT && billable > allowed) return fail(SPLIT_TIME_LIMIT_ERROR);
    }

    // 書く (ここまでに拒否が無ければ全部書く。途中で拒否されたら何も書かない = 関数ごと巻き戻る)
    if (createComp) (t.competitions ??= []).push(createComp);
    if (has(set, "time")) r.time = set.time;
    if (has(set, "reaction_time")) r.reaction_time = set.reaction_time;
    if (has(set, "note")) r.note = set.note;
    r.style_id = styleId;
    r.competition_id = targetId ?? null;
    r.pool_type = pool;
    r.updated_at = UPDATED_AT;
    if (replacing) {
      t.split_times = (t.split_times ?? []).filter((s) => s.record_id !== r.id);
      for (const s of splits) {
        t.split_times.push({
          id: newId("5e000000"), record_id: r.id, distance: s.distance, split_time: s.split_time, created_at: UPDATED_AT, updated_at: UPDATED_AT,
        });
      }
    }
    return { data: { before, after: recordSnap(t, r) }, error: null };
  };

  const updateCompetition: RpcImpl = (args, t) => {
    const g = guard();
    if (g) return g;
    const payload = (args.p_payload ?? {}) as Obj;
    const set = (payload.set ?? {}) as Obj;
    const c = comp(t, payload.id);
    if (!c || !ownPersonalCompetition(c)) return fail(notFoundError("competition_id"));
    if (c.google_event_id !== null && c.google_event_id !== undefined) return fail(invalidParameterError("google_calendar"));
    const before = compSnap(c);
    const next = { ...c };
    for (const k of ["title", "date", "end_date", "place", "pool_type"]) if (has(set, k)) next[k] = set[k];
    if (next.end_date !== null && next.end_date !== undefined && String(next.end_date) < String(next.date)) {
      return fail(invalidParameterError("end_date"));
    }
    let count = 0;
    if (next.pool_type !== c.pool_type) {
      for (const r of t.records ?? []) {
        if (r.competition_id !== c.id || r.pool_type === next.pool_type) continue;
        if (r.user_id === uid) count += 1;
        r.pool_type = next.pool_type; // 既存のトリガ (SECURITY DEFINER) はその大会の記録を全部揃える
      }
    }
    Object.assign(c, next, { updated_at: UPDATED_AT });
    return { data: { before, after: compSnap(c), pool_changed_record_count: count }, error: null };
  };

  const updatePracticeLog: RpcImpl = (args, t) => {
    const g = guard();
    if (g) return g;
    const payload = (args.p_payload ?? {}) as Obj;
    const set = (payload.set ?? {}) as Obj;
    const l = (t.practice_logs ?? []).find((x) => sameId(x.id, payload.id));
    if (!l || !usableLog(t, l)) return fail(notFoundError("practice_log_id"));
    const before = logSnap(t, l);
    const rep = Number(has(set, "rep_count") ? set.rep_count : l.rep_count);
    const sets = Number(has(set, "set_count") ? set.set_count : l.set_count);
    const existing = (t.practice_times ?? []).filter((x) => x.practice_log_id === l.id);
    const replacing = has(payload, "times");
    const times = replacing ? (payload.times as number[]) : [];
    if (replacing && times.length > rep * sets) return fail(invalidParameterError("times"));
    const shrinking = rep < Number(l.rep_count) || sets < Number(l.set_count);
    if (!replacing && shrinking && existing.some((x) => Number(x.rep_number) > rep || Number(x.set_number) > sets)) {
      return fail(invalidParameterError("times"));
    }
    if (replacing) {
      const allowed = options.timeExemptions?.[String(l.id)] ?? 0;
      if (!options.premium && times.length > TIME_LIMIT && times.length > allowed) return fail(PRACTICE_TIME_LIMIT_ERROR);
    }
    for (const k of ["style", "swim_category", "distance", "rep_count", "set_count", "circle", "note"]) if (has(set, k)) l[k] = set[k];
    l.updated_at = UPDATED_AT;
    if (replacing) {
      t.practice_times = (t.practice_times ?? []).filter((x) => x.practice_log_id !== l.id);
      times.forEach((time, i) => {
        t.practice_times?.push({
          id: newId("7e000000"), user_id: uid, practice_log_id: l.id, set_number: Math.floor(i / rep) + 1, rep_number: (i % rep) + 1,
          time, created_at: UPDATED_AT, updated_at: UPDATED_AT,
        });
      });
    }
    return { data: { before, after: logSnap(t, l) }, error: null };
  };

  const updatePractice: RpcImpl = (args, t) => {
    const g = guard();
    if (g) return g;
    const payload = (args.p_payload ?? {}) as Obj;
    const set = (payload.set ?? {}) as Obj;
    const p = (t.practices ?? []).find((x) => sameId(x.id, payload.id));
    if (!p || !usablePractice(p)) return fail(notFoundError("practice_id"));
    if (p.google_event_id !== null && p.google_event_id !== undefined) return fail(invalidParameterError("google_calendar"));
    const before = practiceSnap(p);
    for (const k of ["date", "title", "place", "note"]) if (has(set, k)) p[k] = set[k];
    p.updated_at = UPDATED_AT;
    return { data: { before, after: practiceSnap(p) }, error: null };
  };

  const deleteRecord: RpcImpl = (args, t) => {
    const g = guard();
    if (g) return g;
    const payload = (args.p_payload ?? {}) as Obj;
    const r = (t.records ?? []).find((x) => sameId(x.id, payload.id));
    if (!r || !usableRecord(t, r)) return fail(notFoundError("record_id"));
    const deleted = recordSnap(t, r);
    t.records = (t.records ?? []).filter((x) => x.id !== r.id);
    t.split_times = (t.split_times ?? []).filter((s) => s.record_id !== r.id);
    for (const h of t.timer_handoffs ?? []) if (h.consumed_record_id === r.id) h.consumed_record_id = null;
    return { data: { deleted }, error: null };
  };

  const deletePractice: RpcImpl = (args, t) => {
    const g = guard();
    if (g) return g;
    const payload = (args.p_payload ?? {}) as Obj;
    const p = (t.practices ?? []).find((x) => sameId(x.id, payload.id));
    if (!p || !usablePractice(p)) return fail(notFoundError("practice_id"));
    if (p.google_event_id !== null && p.google_event_id !== undefined) return fail(invalidParameterError("google_calendar"));
    const logIds = (t.practice_logs ?? []).filter((l) => l.practice_id === p.id).map((l) => l.id);
    const timeCount = (t.practice_times ?? []).filter((x) => logIds.includes(x.practice_log_id)).length;
    const deleted = { ...practiceSnap(p), log_count: logIds.length, time_count: timeCount };
    t.practices = (t.practices ?? []).filter((x) => x.id !== p.id);
    t.practice_logs = (t.practice_logs ?? []).filter((l) => l.practice_id !== p.id);
    t.practice_times = (t.practice_times ?? []).filter((x) => !logIds.includes(x.practice_log_id));
    return { data: { deleted }, error: null };
  };

  return {
    mcp_update_record: updateRecord,
    mcp_update_competition: updateCompetition,
    mcp_update_practice_log: updatePracticeLog,
    mcp_update_practice: updatePractice,
    mcp_delete_record: deleteRecord,
    mcp_delete_practice: deletePractice,
    is_guardian_account: () => ({ data: options.guardian ?? false, error: null }),
  };
}
