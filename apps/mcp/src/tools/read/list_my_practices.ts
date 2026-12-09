import { toStyleCode } from "@swim-hub/shared/utils/swimStyles";
import { z } from "zod";

import {
  checkDateOrder,
  dateSchema,
  fetchAllPages,
  limitSchema,
  NO_DATA_TEXT,
  okResult,
  one,
  READ_ONLY_ANNOTATIONS,
  type ToolContext,
  type ToolResult,
} from "../common";

const inputSchema = {
  from: dateSchema("from"),
  to: dateSchema("to"),
  limit: limitSchema,
};

export const definition = {
  name: "list_my_practices",
  title: "自分の練習を一覧する",
  description:
    "期間 (from・to) の練習を新しい順に返す。自分が作った個人の練習と、自分の練習ログがあるチームの練習が対象。" +
    "メニューの要約は自分のログだけ。詳細は get_my_practice に ID を渡す。",
  annotations: READ_ONLY_ANNOTATIONS,
  inputSchema,
};

type Input = z.infer<z.ZodObject<typeof inputSchema>>;

type PracticeRow = { id: string; date: string; title: string | null; place: string | null };
type LogRow = {
  practice_id: string;
  style: string;
  swim_category: string;
  distance: number;
  rep_count: number;
  set_count: number;
  created_at: string;
  practices: PracticeRow | PracticeRow[] | null;
};

/** 例: `Fr 100m×4本×2セット` (Swim 以外は `Br(Kick) 50m×4本×1セット`) */
export function summarizeLog(log: Pick<LogRow, "style" | "swim_category" | "distance" | "rep_count" | "set_count">): string {
  const style = toStyleCode(log.style) ?? log.style;
  const category = log.swim_category === "Swim" ? "" : `(${log.swim_category})`;
  return `${style}${category} ${log.distance}m×${log.rep_count}本×${log.set_count}セット`;
}

export async function handler(ctx: ToolContext, input: Input): Promise<ToolResult> {
  const dateError = checkDateOrder(input.from, input.to);
  if (dateError) return dateError;

  // 本人が作った個人の練習 (ログが無くても本人の行)
  const own = await fetchAllPages<PracticeRow>((from, to) =>
    ctx.supabase
      .from("practices")
      .select("id, date, title, place")
      .eq("user_id", ctx.userId)
      .is("team_id", null)
      .gte("date", input.from)
      .lte("date", input.to)
      .order("id")
      .range(from, to),
  );

  // 本人のログがある練習 (チームの練習の入れ物として)
  const logs = await fetchAllPages<LogRow>((from, to) =>
    ctx.supabase
      .from("practice_logs")
      .select(
        "practice_id, style, swim_category, distance, rep_count, set_count, created_at, practices!inner(id, date, title, place)",
      )
      .eq("user_id", ctx.userId)
      .gte("practices.date", input.from)
      .lte("practices.date", input.to)
      .order("id")
      .range(from, to),
  );

  const practices = new Map<string, PracticeRow>();
  for (const p of own) practices.set(p.id, p);
  const summaries = new Map<string, LogRow[]>();
  for (const log of logs) {
    const practice = one(log.practices);
    if (!practice) continue;
    practices.set(practice.id, practice);
    summaries.set(practice.id, [...(summaries.get(practice.id) ?? []), log]);
  }

  const sorted = [...practices.values()].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  const hasMore = sorted.length > input.limit;
  const list = sorted
    .slice(0, input.limit)
    .map((p) => {
      const own = (summaries.get(p.id) ?? []).sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
      return {
        id: p.id,
        date: p.date,
        title: p.title,
        place: p.place,
        menu_summary: own.length > 0 ? own.map(summarizeLog).join(" / ") : null,
      };
    });

  const text =
    list.length === 0
      ? NO_DATA_TEXT
      : list
          .map(
            (p) =>
              `${p.date} ${p.title ?? "(タイトルなし)"}${p.place ? ` @${p.place}` : ""}` +
              `${p.menu_summary ? ` ${p.menu_summary}` : ""} [ID: ${p.id}]`,
          )
          .join("\n") + (hasMore ? `\n他にもあります。from・to を狭めて取り直してください (limit は最大 50 件)。` : "");
  return okResult(text, { practices: list, has_more: hasMore });
}
