import { SWIM_STYLES } from "@swim-hub/shared/types/common";
import { toStyleCode } from "@swim-hub/shared/utils/swimStyles";
import { formatTime } from "@swim-hub/shared/utils/time";
import { z } from "zod";

import { formatEventLabel, formatPoolLabel } from "../../format";
import {
  bestTimesOf,
  fetchOwnRecords,
  NO_DATA_TEXT,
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
  pool: poolSchema.optional(),
  style: styleSchema.optional(),
};

export const definition = {
  name: "get_my_best_times",
  title: "自分のベストタイムを見る",
  description:
    "種目×水路ごとの自己ベストと、その達成日・大会名を返す。引き継ぎ (リレー) のタイムはベストに入れず relaying_time に分ける。" +
    "引き継ぎの記録しか無い種目は relaying: true で返す。水路 (pool)・種目 (style) で絞れる。",
  annotations: READ_ONLY_ANNOTATIONS,
  inputSchema,
};

type Input = z.infer<z.ZodObject<typeof inputSchema>>;

export async function handler(ctx: ToolContext, input: Input): Promise<ToolResult> {
  const all = await fetchOwnRecords(ctx);
  const styleById = new Map(
    all.flatMap((r) => {
      const style = one(r.styles);
      return style ? [[r.style_id, style] as const] : [];
    }),
  );
  const poolType = input.pool ? poolTypeOf(input.pool) : null;

  const rows = bestTimesOf(all)
    .flatMap((b) => {
      const style = styleById.get(b.style_id);
      const code = toStyleCode(style?.style);
      if (!style || !code) return [];
      if (input.style && code !== input.style) return [];
      if (poolType !== null && b.pool_type !== poolType) return [];
      return [{ b, code, distance: style.distance }];
    })
    .sort(
      (x, y) =>
        SWIM_STYLES.indexOf(x.code) - SWIM_STYLES.indexOf(y.code) || x.distance - y.distance || x.b.pool_type - y.b.pool_type,
    );

  const bestTimes = rows.map(({ b, code, distance }) => ({
    event: formatEventLabel(code, distance),
    pool: formatPoolLabel(b.pool_type),
    time: formatTime(b.time),
    date: b.competition?.date ?? null,
    competition_name: b.competition?.title ?? null,
    relaying_time: b.relayingTime ? formatTime(b.relayingTime.time) : null,
    relaying: b.is_relaying,
  }));

  const text =
    bestTimes.length === 0
      ? NO_DATA_TEXT
      : bestTimes
          .map(
            (t) =>
              `${t.event} (${t.pool}) ${t.time}${t.relaying ? " 引き継ぎ" : ""} ${t.date ?? ""} ${t.competition_name ?? ""}` +
              `${t.relaying_time ? ` / 引き継ぎのベスト ${t.relaying_time}` : ""}`.trimEnd(),
          )
          .join("\n");
  return okResult(text, { best_times: bestTimes });
}
