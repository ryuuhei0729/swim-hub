// =============================================================================
// Free プランの件数上限を DB が拒否したエラーの判別
// =============================================================================
// practice_times (1 練習ログあたり 18 件) と split_times (1 記録あたり 3 件) の上限は、
// DB 側でもトリガで強制する予定 (別ブランチで作成中。エラーコード・文言は未確定)。
// トリガの拒否をアプリの上限メッセージ (forms.premium.practiceTimeLimit / splitTimeLimit) に
// 置き換えるため、ここでは判別を緩めにしている:
//   - エラーの code / message / details / hint をまとめて小文字にした文字列について
//   - 「対象 (practice_times / split_times など)」と「上限を表す語 (limit / exceed / 上限 など)」
//     の両方を含むときに、その対象の上限エラーとみなす
//   - "rate limit" (通信の回数制限) は除く
// トリガが確定したら、そのエラーコードをここの KNOWN_CODES に足せば、文言に頼らず判定できる。

export type PlanLimitKind = "practice_times" | "split_times";

/** トリガが返す (予定の) コード。確定したらここに足す。文言だけでも下の判定で拾える */
const KNOWN_CODES: Record<string, PlanLimitKind> = {
  practice_times_limit_exceeded: "practice_times",
  practice_time_limit_exceeded: "practice_times",
  split_times_limit_exceeded: "split_times",
  split_time_limit_exceeded: "split_times",
};

const PRACTICE_TIMES = /practice[_ ]?times?|練習タイム/;
const SPLIT_TIMES = /split[_ ]?times?|スプリット/;
const LIMIT_WORDS = /limit|exceed|too many|maximum|上限|超え/;
const RATE_LIMIT = /rate[ _-]?limit/;

function errorText(error: unknown): string {
  if (typeof error === "string") return error;
  if (!error || typeof error !== "object") return "";
  const e = error as { code?: unknown; message?: unknown; details?: unknown; hint?: unknown };
  return [e.code, e.message, e.details, e.hint]
    .filter((v): v is string => typeof v === "string")
    .join(" ");
}

/**
 * DB が Free の件数上限で書き込みを拒否したエラーなら、その対象を返す。そうでなければ null。
 */
export function detectPlanLimitError(error: unknown): PlanLimitKind | null {
  if (error && typeof error === "object") {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && KNOWN_CODES[code.toLowerCase()]) {
      return KNOWN_CODES[code.toLowerCase()]!;
    }
  }
  const text = errorText(error).toLowerCase();
  if (!text || RATE_LIMIT.test(text) || !LIMIT_WORDS.test(text)) return null;
  if (PRACTICE_TIMES.test(text)) return "practice_times";
  if (SPLIT_TIMES.test(text)) return "split_times";
  return null;
}
