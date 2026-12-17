/**
 * チーム練習ログの代理入力の差分計算 (mobile・web 共通)。
 *
 * 開いた時点のログ (loaded) と保存しようとしている内容 (current) を比べ、
 * RPC `save_team_practice_logs` に送るログ (upserts) と削除するログ (deletes) だけを返す。
 * 触っていないログは送らないので、本人が後から直した値・メモ・タグを管理者の保存で巻き込まない。
 *
 * 次は同じとみなす: note の "" と null / tag_ids・practice_times の並び順 /
 * time が 0 以下のタイム (空欄) の有無 / style の大文字小文字 (toStyleCode で揃える)。
 * circle の 0 と null は区別する (開いたときの値を保つため)。
 */
import { toStyleCode } from "./swimStyles";

export interface TeamPracticeLogPayload {
  id: string;
  user_id: string;
  style: string;
  swim_category: "Swim" | "Pull" | "Kick";
  distance: number;
  rep_count: number;
  set_count: number;
  circle: number | null;
  note: string | null;
  tag_ids: string[];
  practice_times: { set_number: number; rep_number: number; time: number }[];
}

function signature(log: TeamPracticeLogPayload): string {
  const times = log.practice_times
    .filter((t) => t.time > 0)
    .map((t) => [t.set_number, t.rep_number, t.time] as const)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  return JSON.stringify([
    log.user_id,
    toStyleCode(log.style) ?? log.style,
    log.swim_category,
    log.distance,
    log.rep_count,
    log.set_count,
    log.circle,
    log.note === "" ? null : log.note,
    [...log.tag_ids].sort(),
    times,
  ]);
}

export function computeTeamPracticeLogDiff(
  loaded: readonly TeamPracticeLogPayload[],
  current: readonly TeamPracticeLogPayload[],
): { upserts: TeamPracticeLogPayload[]; deletes: TeamPracticeLogPayload[] } {
  const loadedById = new Map(loaded.map((log) => [log.id, log]));
  const currentIds = new Set(current.map((log) => log.id));

  const upserts = current.filter((log) => {
    const before = loadedById.get(log.id);
    return before === undefined || signature(before) !== signature(log);
  });
  const deletes = loaded.filter((log) => !currentIds.has(log.id));
  return { upserts, deletes };
}
