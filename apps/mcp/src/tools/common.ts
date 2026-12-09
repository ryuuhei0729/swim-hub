import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import { aggregateBestTimes, type BestTimeSourceRecord } from "@swim-hub/shared/api/records";
import type { SubscriptionInfo } from "@swim-hub/shared/types/auth";
import { SWIM_STYLES } from "@swim-hub/shared/types/common";
import { checkIsPremium } from "@swim-hub/shared/utils/premium";
import { FREE_PLAN_LIMITS } from "@swim-hub/shared/constants/premium";
import { z } from "zod";

import { formatEventLabel } from "../format";

export type ToolContext = { supabase: SupabaseClient; userId: string; now: Date };

export type ToolResult = {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

export const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  openWorldHint: false,
} as const;

export const WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: false,
} as const;

export function okResult(text: string, structured: Record<string, unknown>): ToolResult {
  return { content: [{ type: "text", text }], structuredContent: structured };
}

/** `isError: true` と code・field・直し方を書いた日本語の文で返す。生の Postgres・zod のエラーは返さない */
export function errorResult(code: string, message: string, extra: Record<string, unknown> = {}): ToolResult {
  return {
    content: [{ type: "text", text: message }],
    structuredContent: { code, ...extra, message },
    isError: true,
  };
}

export function invalidInput(field: string, message: string): ToolResult {
  return errorResult("invalid_input", message, { field });
}

/** DB のエラー。ツールの外で捕まえて、利用者には定型文だけを返す */
export class DbError extends Error {
  constructor(readonly dbCode: string | undefined) {
    super(`db error ${dbCode ?? "unknown"}`);
    this.name = "DbError";
  }
}

export function assertNoDbError(error: PostgrestError | null): void {
  if (error) throw new DbError(error.code);
}

// ---------------------------------------------------------------------------
// 入力スキーマ (メッセージは利用者に見せる日本語。SDK ではなくこのスキーマで検証する)
// ---------------------------------------------------------------------------
export const styleSchema = z.enum(SWIM_STYLES, {
  error: "style は Fr・Br・Ba・Fly・IM のどれかで指定してください (例: Fr)。",
});

export const distanceSchema = z
  .number({ error: "distance は距離 (m) を整数で指定してください (例: 100)。" })
  .int({ error: "distance は距離 (m) を整数で指定してください (例: 100)。" })
  .positive({ error: "distance は距離 (m) を整数で指定してください (例: 100)。" });

/** 書き込みの距離。DB の integer があふれる値を入れさせない */
export const writeDistanceSchema = distanceSchema.max(10000, { error: "distance は 10000 (m) 以下で指定してください。" });

export const poolSchema = z.enum(["25m", "50m"], {
  error: "pool は 25m (短水路) か 50m (長水路) で指定してください。",
});

export const limitSchema = z
  .number({ error: "limit は 1 から 50 の整数で指定してください。" })
  .int({ error: "limit は 1 から 50 の整数で指定してください。" })
  .min(1, { error: "limit は 1 から 50 の整数で指定してください。" })
  .max(50, { error: "limit は 1 から 50 の整数で指定してください。" })
  .default(20);

function isRealDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

export function dateSchema(field: string) {
  const message = `${field} は実在する日付を yyyy-MM-dd の形で指定してください (例: 2026-12-01)。`;
  return z.string({ error: message }).refine(isRealDate, { error: message });
}

/** 8-4-4-4-12 の形。実在しない ID は DB の問い合わせで「見つからない」になる */
export const idSchema = (field: string) =>
  z
    .string({ error: `${field} は ID (8-4-4-4-12 の形) で指定してください。` })
    .regex(/^[0-9A-Za-z]{8}-[0-9A-Za-z]{4}-[0-9A-Za-z]{4}-[0-9A-Za-z]{4}-[0-9A-Za-z]{12}$/, {
      error: `${field} は ID (8-4-4-4-12 の形) で指定してください。`,
    });

/** UUID (8-4-4-4-12 の16進)。request_id と、DB の uuid 列に渡す ID に使う。文に例の UUID を入れない (AI が使い回す) */
export const uuidSchema = (field: string) =>
  z
    .string({ error: `${field} は UUID で指定してください。` })
    .regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/, {
      error: `${field} は UUID で指定してください。`,
    });

const TIME_MESSAGE = "タイムは 1:02.34 か 62.34 の形で、小数第2位までで指定してください (分があるときの秒は 0〜59)。";
const TIME_PATTERN = /^(?:(\d{1,3}):([0-5]?\d)|(\d{1,5}))(?:\.(\d{1,2}))?$/;

export function parseTimeInput(value: string): number | null {
  const m = TIME_PATTERN.exec(value);
  if (!m) return null;
  const seconds = m[1] !== undefined ? Number(m[1]) * 60 + Number(m[2]) : Number(m[3]);
  const total = Number((seconds + (m[4] ? Number(`0.${m[4]}`) : 0)).toFixed(2));
  return total > 0 ? total : null;
}

export const timeSchema = z
  .string({ error: TIME_MESSAGE })
  .refine((v) => parseTimeInput(v) !== null, { error: TIME_MESSAGE });

export const REQUEST_ID_REUSED_MESSAGE = "この request_id は別の内容の登録に使われています。新しい UUID で送ってください。";

/** 呼び出しのたびに user_subscriptions の本人の行を読んで判定する */
export async function isPremiumUser(ctx: ToolContext): Promise<boolean> {
  const { data, error } = await ctx.supabase
    .from("user_subscriptions")
    .select("plan, status, premium_expires_at")
    .eq("id", ctx.userId)
    .maybeSingle();
  assertNoDbError(error);
  if (!data) return false;
  const row = data as { plan: SubscriptionInfo["plan"]; status: SubscriptionInfo["status"]; premium_expires_at: string | null };
  return checkIsPremium({ plan: row.plan, status: row.status, cancelAtPeriodEnd: false, premiumExpiresAt: row.premium_expires_at, trialEnd: null });
}

/** RPC の書き込みエラーのうち、利用者に伝えるもの。それ以外は DbError にする (生のエラーは返さない) */
export function writeErrorResult(error: PostgrestError): ToolResult | null {
  if (error.code === "42501" && error.hint === "guardian_read_only") {
    return errorResult("read_only_account", "このアカウントは閲覧専用です。保護者アカウントでは記録を作成できません。");
  }
  if (error.code === "23514" && error.hint === "practice_time_limit") {
    return errorResult(
      "plan_limit",
      `無料プランでは 1 つのメニュー (ログ) に保存できるタイムは ${FREE_PLAN_LIMITS.PRACTICE_TIMES_PER_LOG} 件までです。タイムを絞るか、メニューを分けて登録してください。`,
      { limit: FREE_PLAN_LIMITS.PRACTICE_TIMES_PER_LOG },
    );
  }
  if (error.code === "23514" && error.hint === "split_time_limit") {
    return errorResult(
      "plan_limit",
      `無料プランでは 1 つの記録に保存できるラップは ${FREE_PLAN_LIMITS.SPLIT_TIMES_PER_RECORD} 件まで (ゴールは数えません) です。ラップを絞るか、記録を分けて登録してください。`,
      { limit: FREE_PLAN_LIMITS.SPLIT_TIMES_PER_RECORD },
    );
  }
  return null;
}

/** ツールの入力。知らない項目は捨てずに拒否する (絞り込みを黙って無視した結果を返さない) */
export function toolInput<T extends z.ZodRawShape>(shape: T) {
  return z.object(shape).strict();
}

/** 入力を検証し、直し方つきの isError にする。field は最初の問題の項目 */
export function validateInput<T extends z.ZodRawShape>(
  shape: T,
  args: unknown,
): { ok: true; data: z.infer<z.ZodObject<T>> } | { ok: false; result: ToolResult } {
  const parsed = toolInput(shape).safeParse(args ?? {});
  if (parsed.success) return { ok: true, data: parsed.data };
  const issue = parsed.error.issues[0];
  if (issue?.code === "unrecognized_keys") {
    const key = issue.keys[0] ?? "";
    // 入れ子の中の知らないキーは、field を最上位のキーにして、どの項目の中かを文に書く
    if (issue.path.length > 0) {
      const parent = issue.path.join(".");
      return { ok: false, result: invalidInput(String(issue.path[0]), `${parent} に「${key}」という入力項目はありません。項目名を確かめてください。`) };
    }
    return {
      ok: false,
      result: invalidInput(key, `「${key}」という入力項目はありません。使える項目は ${Object.keys(shape).join("・")} です。`),
    };
  }
  return { ok: false, result: invalidInput(String(issue?.path[0] ?? ""), issue?.message ?? "入力が正しくありません。") };
}

export function poolTypeOf(pool: "25m" | "50m"): 0 | 1 {
  return pool === "25m" ? 0 : 1;
}

/** from が to より後ならエラー */
export function checkDateOrder(from: string | undefined, to: string | undefined): ToolResult | null {
  if (from && to && from > to) {
    return invalidInput("from", "from は to と同じかそれより前の日付にしてください。");
  }
  return null;
}

/** 種目と距離の組み合わせが styles にあるか (50m IM・400m Br などは無い) */
export async function checkEventExists(
  ctx: ToolContext,
  style: string,
  distance: number,
): Promise<ToolResult | null> {
  const { data, error } = await ctx.supabase
    .from("styles")
    .select("id")
    .ilike("style", style)
    .eq("distance", distance)
    .limit(1);
  assertNoDbError(error);
  if (!data || data.length === 0) {
    return invalidInput("distance", `${distance}m ${style} という種目はありません。種目と距離の組み合わせを確かめてください。`);
  }
  return null;
}

export function encodeCursor(offset: number): string {
  return btoa(JSON.stringify({ o: offset })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeCursor(cursor: string): number | null {
  try {
    const value: unknown = JSON.parse(atob(cursor.replace(/-/g, "+").replace(/_/g, "/")));
    const offset = (value as { o?: unknown } | null)?.o;
    return typeof offset === "number" && Number.isInteger(offset) && offset >= 0 ? offset : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 本人の記録 (ベスト・一覧・進捗・目標が共有する)
// ---------------------------------------------------------------------------
type StyleRel = { name_jp: string; style: string; distance: number };
type CompetitionRel = { title: string; date: string };

export type OwnRecord = {
  id: string;
  time: number;
  created_at: string;
  pool_type: number;
  is_relaying: boolean;
  note: string | null;
  style_id: number;
  styles: StyleRel | null;
  competitions: CompetitionRel | null;
};

const PAGE_SIZE = 1000;

/** PostgREST の既定の上限 (1000件) を超えて全件読む */
export async function fetchAllPages<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: PostgrestError | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await page(from, from + PAGE_SIZE - 1);
    assertNoDbError(error);
    const chunk = (data ?? []) as T[];
    rows.push(...chunk);
    if (chunk.length < PAGE_SIZE) return rows;
  }
}

/** to-one の埋め込みは、PostgREST の版によって配列で来ることがある */
export function one<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

/** 本人の記録すべて (チームに紐づくもの・引き継ぎを含む)。records の RLS は他人の行も見せるので user_id を明示する */
export function fetchOwnRecords(ctx: ToolContext): Promise<OwnRecord[]> {
  return fetchAllPages<OwnRecord>((from, to) =>
    ctx.supabase
      .from("records")
      .select(
        "id, time, created_at, pool_type, is_relaying, note, style_id, styles!records_style_id_fkey(name_jp, style, distance), competitions!records_competition_id_fkey(title, date)",
      )
      .eq("user_id", ctx.userId)
      .order("id")
      .range(from, to),
  );
}

export function eventLabelOf(record: Pick<OwnRecord, "styles">): string {
  const style = one(record.styles);
  return style ? formatEventLabel(style.style, style.distance) : "-";
}

export function dateOf(record: Pick<OwnRecord, "competitions">): string | null {
  return one(record.competitions)?.date ?? null;
}

/** アプリのベスト (shared の aggregateBestTimes。引き継ぎは relayingTime に分ける) */
export function bestTimesOf(records: OwnRecord[]) {
  const sources: BestTimeSourceRecord[] = records.map((r) => {
    const style = one(r.styles);
    const competition = one(r.competitions);
    return {
      id: r.id,
      time: r.time,
      created_at: r.created_at,
      pool_type: r.pool_type,
      is_relaying: r.is_relaying,
      note: r.note,
      style_id: r.style_id,
      styles: style ? { name_jp: style.name_jp, distance: style.distance } : null,
      competitions: competition ? { title: competition.title, date: competition.date } : null,
    };
  });
  return aggregateBestTimes(sources);
}

export const NO_DATA_TEXT = "該当するデータはありません。";
