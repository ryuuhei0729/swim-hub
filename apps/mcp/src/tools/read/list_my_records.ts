import { toStyleCode } from "@swim-hub/shared/utils/swimStyles";
import { formatTime } from "@swim-hub/shared/utils/time";

import { formatPoolLabel } from "../../format";
import {
  bestTimesOf,
  checkDateOrder,
  checkEventExists,
  dateOf,
  dateSchema,
  decodeCursor,
  distanceSchema,
  encodeCursor,
  eventLabelOf,
  fetchOwnRecords,
  invalidInput,
  limitSchema,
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
import { z } from "zod";

const inputSchema = {
  style: styleSchema.optional(),
  distance: distanceSchema.optional(),
  pool: poolSchema.optional(),
  from: dateSchema("from").optional(),
  to: dateSchema("to").optional(),
  limit: limitSchema,
  cursor: z.string({ error: "cursor は前回の応答の next_cursor をそのまま指定してください。" }).optional(),
};

export const definition = {
  name: "list_my_records",
  title: "自分の大会記録を一覧する",
  description:
    "自分の大会記録を新しい順に返す。種目 (style・distance)・水路 (pool: 25m=短水路 / 50m=長水路)・期間 (from・to) で絞れる。" +
    "1回に limit 件 (既定 20・最大 50)。続きがあれば next_cursor を cursor に渡して取る。",
  annotations: READ_ONLY_ANNOTATIONS,
  inputSchema,
};

type Input = z.infer<z.ZodObject<typeof inputSchema>>;

export async function handler(ctx: ToolContext, input: Input): Promise<ToolResult> {
  const dateError = checkDateOrder(input.from, input.to);
  if (dateError) return dateError;
  const offset = input.cursor === undefined ? 0 : decodeCursor(input.cursor);
  if (offset === null) {
    return invalidInput("cursor", "cursor が正しくありません。前回の応答の next_cursor をそのまま指定してください。");
  }
  if (input.style && input.distance) {
    const missing = await checkEventExists(ctx, input.style, input.distance);
    if (missing) return missing;
  }

  const all = await fetchOwnRecords(ctx);
  const bestByKey = new Map(bestTimesOf(all).map((b) => [`${b.style_id}_${b.pool_type}`, b.time]));

  const poolType = input.pool ? poolTypeOf(input.pool) : null;
  const matched = all
    .filter((r) => {
      const style = one(r.styles);
      const date = dateOf(r);
      if (input.style && toStyleCode(style?.style) !== input.style) return false;
      if (input.distance && style?.distance !== input.distance) return false;
      if (poolType !== null && r.pool_type !== poolType) return false;
      if ((input.from || input.to) && date === null) return false;
      if (input.from && date !== null && date < input.from) return false;
      if (input.to && date !== null && date > input.to) return false;
      return true;
    })
    .sort((a, b) => {
      const da = dateOf(a);
      const db = dateOf(b);
      if (da !== db) {
        if (da === null) return 1;
        if (db === null) return -1;
        return da < db ? 1 : -1;
      }
      return b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id);
    });

  const page = matched.slice(offset, offset + input.limit);
  const nextCursor = offset + input.limit < matched.length ? encodeCursor(offset + input.limit) : null;

  const records = page.map((r) => {
    const best = bestByKey.get(`${r.style_id}_${r.pool_type}`);
    return {
      id: r.id,
      date: dateOf(r),
      competition_name: one(r.competitions)?.title ?? null,
      event: eventLabelOf(r),
      time: formatTime(r.time),
      pool: formatPoolLabel(r.pool_type),
      is_best: !r.is_relaying && best !== undefined && r.time <= best,
      relaying: r.is_relaying,
      note: r.note,
    };
  });

  const text =
    records.length === 0
      ? NO_DATA_TEXT
      : records
          .map(
            (r) =>
              `${r.date ?? "日付なし"} ${r.competition_name ?? "大会なし"} ${r.event} ${r.time} (${r.pool})` +
              `${r.is_best ? " ベスト" : ""}${r.relaying ? " 引き継ぎ" : ""}${r.note ? ` メモ: ${r.note}` : ""} [ID: ${r.id}]`,
          )
          .join("\n") + (nextCursor ? `\n続きがあります (next_cursor: ${nextCursor})` : "");
  return okResult(text, { records, next_cursor: nextCursor });
}
