// =============================================================================
// Free プランの件数上限を DB が拒否したエラーの判別
// =============================================================================
// practice_times (1 練習ログあたり 18 件) と split_times (1 記録あたり 3 件) の上限は、
// DB 側のトリガでも強制する (別ブランチで作成中)。トリガは HINT に practice_time_limit /
// split_time_limit を付け、メッセージは "PREMIUM_REQUIRED: practice_time_limit ..." の形。
// トリガの拒否をアプリの上限メッセージ (forms.premium.practiceTimeLimit / splitTimeLimit) に
// 置き換えるため、次の順に判定する:
//   1. hint が既知の値 (practice_time_limit / split_time_limit など)
//   2. code が既知の値 (practice_time_limit_exceeded など。トリガが独自のコードを返す場合に備える)
//   3. message / details に既知の識別子 (practice_time_limit など) が語としてそのまま入っている
//   4. hint も code も無いエラー (文字列や素の Error) に限り、文言で緩く判定する:
//      対象 (practice_times / 練習タイム など) と上限の語 (limit / exceed / 上限 など) の両方を、
//      語の区切りつきで含むもの。"rate limit" と、列・テーブル・スキーマの話 (例: PostgREST の
//      PGRST204 "Could not find the 'limit' column of 'practice_times'") は除く
// hint や code があるのに 1〜3 に当たらないエラー (RLS・PGRST204 など) は、上限エラーとみなさない。

export type PlanLimitKind = "practice_times" | "split_times" | "practice_log_templates";

/** 識別子 (hint・code・メッセージ中の語) → 対象 */
const KNOWN_IDENTIFIERS: Record<string, PlanLimitKind> = {
  practice_time_limit: "practice_times",
  practice_times_limit: "practice_times",
  practice_time_limit_exceeded: "practice_times",
  practice_times_limit_exceeded: "practice_times",
  split_time_limit: "split_times",
  split_times_limit: "split_times",
  split_time_limit_exceeded: "split_times",
  split_times_limit_exceeded: "split_times",
  // 練習ログテンプレートは Premium を含む全員 10 件まで (トリガの HINT)
  template_limit: "practice_log_templates",
};

const IDENTIFIER_IN_TEXT = new RegExp(
  `(?:^|[^a-z0-9_])(${Object.keys(KNOWN_IDENTIFIERS).join("|")})(?![a-z0-9_])`,
);

const PRACTICE_TIMES = /\bpractice[_ ]?times?\b|練習タイム/;
const SPLIT_TIMES = /\bsplit[_ ]?times?\b|スプリット/;
const LIMIT_WORDS = /\blimits?\b|\bexceed(?:s|ed|ing)?\b|\btoo many\b|\bmaximum\b|上限|超え/;
const NOT_A_LIMIT = /\brate[ _-]?limit|\bcolumn\b|\brelation\b|\bschema\b/;

interface ErrorFields {
  code?: string;
  message?: string;
  details?: string;
  hint?: string;
}

function fieldsOf(error: unknown): ErrorFields {
  if (typeof error === "string") return { message: error };
  if (!error || typeof error !== "object") return {};
  const e = error as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? v : undefined);
  return { code: str(e.code), message: str(e.message), details: str(e.details), hint: str(e.hint) };
}

function lookup(value: string | undefined): PlanLimitKind | null {
  if (!value) return null;
  return KNOWN_IDENTIFIERS[value.trim().toLowerCase()] ?? null;
}

/**
 * DB が Free の件数上限で書き込みを拒否したエラーなら、その対象を返す。そうでなければ null。
 */
export function detectPlanLimitError(error: unknown): PlanLimitKind | null {
  const { code, message, details, hint } = fieldsOf(error);

  const byHint = lookup(hint);
  if (byHint) return byHint;
  const byCode = lookup(code);
  if (byCode) return byCode;

  const text = [message, details].filter(Boolean).join(" ").toLowerCase();
  const identifier = IDENTIFIER_IN_TEXT.exec(text)?.[1];
  if (identifier) return KNOWN_IDENTIFIERS[identifier] ?? null;

  // 文言での緩い判定は、hint も code も無いときだけ
  if (hint || code) return null;
  if (!text || NOT_A_LIMIT.test(text) || !LIMIT_WORDS.test(text)) return null;
  if (PRACTICE_TIMES.test(text)) return "practice_times";
  if (SPLIT_TIMES.test(text)) return "split_times";
  return null;
}
