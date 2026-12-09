import { formatTime, formatTimeDiff } from "@swim-hub/shared/utils/time";
import { toStyleCode } from "@swim-hub/shared/utils/swimStyles";
import { z } from "zod";

import { formatEventLabel, formatPoolLabel } from "../../format";
import {
  checkDateOrder,
  checkEventExists,
  dateOf,
  dateSchema,
  distanceSchema,
  fetchOwnRecords,
  okResult,
  one,
  poolSchema,
  poolTypeOf,
  READ_ONLY_ANNOTATIONS,
  styleSchema,
  type ToolContext,
  type ToolResult,
} from "../common";

const inputSchema = {
  style: styleSchema,
  distance: distanceSchema,
  pool: poolSchema,
  from: dateSchema("from").optional(),
  to: dateSchema("to").optional(),
};

export const definition = {
  name: "get_event_progress",
  title: "種目の記録の推移を見る",
  description:
    "1つの種目・水路のタイムを古い順に返し、期間内のベスト・件数・直近との差 (最新のタイム − 1つ前のタイム。" +
    "+は遅くなった、-は速くなった) を添える。大会に紐づく記録だけを数え、引き継ぎ (リレー) は除く。",
  annotations: READ_ONLY_ANNOTATIONS,
  inputSchema,
};

type Input = z.infer<z.ZodObject<typeof inputSchema>>;

export async function handler(ctx: ToolContext, input: Input): Promise<ToolResult> {
  const dateError = checkDateOrder(input.from, input.to);
  if (dateError) return dateError;
  const missing = await checkEventExists(ctx, input.style, input.distance);
  if (missing) return missing;

  const poolType = poolTypeOf(input.pool);
  const series = (await fetchOwnRecords(ctx))
    .flatMap((r) => {
      const style = one(r.styles);
      const date = dateOf(r);
      if (date === null || r.is_relaying || r.pool_type !== poolType) return [];
      if (toStyleCode(style?.style) !== input.style || style?.distance !== input.distance) return [];
      if ((input.from && date < input.from) || (input.to && date > input.to)) return [];
      return [{ id: r.id, date, createdAt: r.created_at, time: r.time, competitionName: one(r.competitions)?.title ?? null }];
    })
    // 同じ日は登録順 (created_at)。UUID の順では「最新」が不定になる
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));

  const latest = series[series.length - 1];
  const previous = series[series.length - 2];
  const result = {
    event: formatEventLabel(input.style, input.distance),
    pool: formatPoolLabel(poolType),
    count: series.length,
    best: series.length > 0 ? formatTime(Math.min(...series.map((s) => s.time))) : null,
    latest_diff: latest && previous ? formatTimeDiff(latest.time, previous.time) : null,
    records: series.map((s) => ({ date: s.date, time: formatTime(s.time), competition_name: s.competitionName })),
  };

  const header = `${result.event} (${result.pool}) ${result.count}件` +
    `${result.best ? ` ベスト ${result.best}` : ""}${result.latest_diff ? ` 直近との差 ${result.latest_diff}` : ""}`;
  const text = [header, ...result.records.map((r) => `${r.date} ${r.time} ${r.competition_name ?? ""}`.trimEnd())].join("\n");
  return okResult(text, result);
}
