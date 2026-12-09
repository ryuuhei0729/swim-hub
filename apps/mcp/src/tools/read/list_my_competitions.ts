import { SWIM_STYLES } from "@swim-hub/shared/types/common";
import { toStyleCode } from "@swim-hub/shared/utils/swimStyles";
import { formatTime } from "@swim-hub/shared/utils/time";
import { z } from "zod";

import { todayInTokyo } from "../../date";
import { formatEventLabel, formatPoolLabel } from "../../format";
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
  from: dateSchema("from").optional(),
  to: dateSchema("to").optional(),
  limit: limitSchema,
  upcoming: z.boolean({ error: "upcoming は true か false で指定してください。" }).optional(),
};

export const definition = {
  name: "list_my_competitions",
  title: "自分の大会を一覧する",
  description:
    "自分の大会を、出場種目と結果つきで返す。期間 (from・to) か upcoming: true (今日以降の大会。日本時間で今日を含む) で絞れる。1回に limit 件 (既定 20・最大 50)。続きがあるときは has_more: true。" +
    "自分が作った個人の大会と、自分の記録があるチームの大会が対象。結果は自分の記録だけ。",
  annotations: READ_ONLY_ANNOTATIONS,
  inputSchema,
};

type Input = z.infer<z.ZodObject<typeof inputSchema>>;

type CompetitionRow = {
  id: string;
  title: string;
  date: string;
  end_date: string | null;
  place: string | null;
  pool_type: number;
};
type RecordRow = {
  time: number;
  is_relaying: boolean;
  styles: { style: string; distance: number } | { style: string; distance: number }[] | null;
  competitions: CompetitionRow | CompetitionRow[] | null;
};

export async function handler(ctx: ToolContext, input: Input): Promise<ToolResult> {
  const dateError = checkDateOrder(input.from, input.to);
  if (dateError) return dateError;
  const from = input.upcoming ? todayInTokyo(ctx.now) : input.from;
  const to = input.to;

  // 本人が作った個人の大会 (記録が無くても本人の行)
  const own = await fetchAllPages<CompetitionRow>((rangeFrom, rangeTo) => {
    let query = ctx.supabase
      .from("competitions")
      .select("id, title, date, end_date, place, pool_type")
      .eq("user_id", ctx.userId)
      .is("team_id", null);
    if (from) query = query.gte("date", from);
    if (to) query = query.lte("date", to);
    return query.order("id").range(rangeFrom, rangeTo);
  });

  // 本人の記録がある大会 (チームの大会の入れ物として)。結果は本人の記録だけ
  const records = await fetchAllPages<RecordRow>((rangeFrom, rangeTo) => {
    let query = ctx.supabase
      .from("records")
      .select(
        "id, time, is_relaying, styles!records_style_id_fkey(style, distance), competitions!records_competition_id_fkey!inner(id, title, date, end_date, place, pool_type)",
      )
      .eq("user_id", ctx.userId);
    if (from) query = query.gte("competitions.date", from);
    if (to) query = query.lte("competitions.date", to);
    return query.order("id").range(rangeFrom, rangeTo);
  });

  const competitions = new Map<string, CompetitionRow>();
  for (const c of own) competitions.set(c.id, c);
  const resultsById = new Map<string, RecordRow[]>();
  for (const r of records) {
    const c = one(r.competitions);
    if (!c) continue;
    competitions.set(c.id, c);
    resultsById.set(c.id, [...(resultsById.get(c.id) ?? []), r]);
  }

  const sorted = [...competitions.values()].sort((a, b) => {
    const byDate = a.date === b.date ? 0 : a.date < b.date ? -1 : 1;
    return (input.upcoming ? byDate : -byDate) || a.id.localeCompare(b.id);
  });
  const hasMore = sorted.length > input.limit;
  const list = sorted
    .slice(0, input.limit)
    .map((c) => ({
      id: c.id,
      title: c.title,
      date: c.date,
      end_date: c.end_date,
      place: c.place,
      pool: formatPoolLabel(c.pool_type),
      results: (resultsById.get(c.id) ?? [])
        .flatMap((r) => {
          const style = one(r.styles);
          const code = toStyleCode(style?.style);
          return style && code ? [{ r, code, distance: style.distance }] : [];
        })
        .sort(
          (x, y) =>
            SWIM_STYLES.indexOf(x.code) - SWIM_STYLES.indexOf(y.code) || x.distance - y.distance || x.r.time - y.r.time,
        )
        .map(({ r, code, distance }) => ({
          event: formatEventLabel(code, distance),
          time: formatTime(r.time),
          relaying: r.is_relaying,
        })),
    }));

  const text =
    list.length === 0
      ? NO_DATA_TEXT
      : list
          .map(
            (c) =>
              `${c.date}${c.end_date ? `〜${c.end_date}` : ""} ${c.title}${c.place ? ` @${c.place}` : ""} (${c.pool}) [ID: ${c.id}]` +
              c.results.map((r) => `\n  ${r.event} ${r.time}${r.relaying ? " 引き継ぎ" : ""}`).join(""),
          )
          .join("\n") + (hasMore ? `\n他にもあります。from・to を狭めて取り直してください (limit は最大 50 件)。` : "");
  return okResult(text, { competitions: list, has_more: hasMore });
}
