import { z } from "zod";

import { formatPoolLabel } from "../../format";
import {
  assertNoDbError,
  bestChanges,
  dateSchema,
  diffLines,
  fetchOwnRecords,
  idSchema,
  invalidInput,
  modifyErrorResult,
  okResult,
  poolSchema,
  poolTypeOf,
  UPDATE_ANNOTATIONS,
  type ToolContext,
  type ToolResult,
} from "../common";

const inputSchema = {
  competition_id: idSchema("competition_id"),
  title: z
    .string({ error: "title は大会名の文字列で指定してください。" })
    .min(1, { error: "title は大会名を 1 文字以上で指定してください。" })
    .optional(),
  date: dateSchema("date").optional(),
  end_date: dateSchema("end_date").nullable().optional(),
  place: z.string({ error: "place は文字列か null (消す) で指定してください。" }).nullable().optional(),
  pool: poolSchema.optional(),
};

export const definition = {
  name: "update_my_competition",
  title: "大会を修正する",
  description:
    "自分の個人の大会 (competition_id。list_my_competitions で確かめる) の大会名・日付・終了日・場所・水路を直す。直す項目だけを渡す。" +
    "end_date と place は null で消せる。水路 (pool: 25m か 50m) を変えると、その大会に入っている自分の記録の水路も一緒に変わる" +
    " (返り値の pool_changed_records に件数、best_changes にベストが変わった種目)。チームの大会は直せない。",
  annotations: UPDATE_ANNOTATIONS,
  inputSchema,
};

type Input = z.infer<z.ZodObject<typeof inputSchema>>;

type Snapshot = { title: string | null; date: string; end_date: string | null; place: string | null; pool_type: number };

function present(c: Snapshot) {
  return { title: c.title, date: c.date, end_date: c.end_date, place: c.place, pool: formatPoolLabel(c.pool_type) };
}

export async function handler(ctx: ToolContext, input: Input): Promise<ToolResult> {
  const { competition_id, title, date, end_date, place, pool } = input;
  if ([title, date, end_date, place, pool].every((v) => v === undefined)) {
    return invalidInput("competition_id", "直す項目を 1 つ以上指定してください (title・date・end_date・place・pool)。");
  }
  if (date !== undefined && typeof end_date === "string" && end_date < date) {
    return invalidInput("end_date", "end_date は date と同じかそれより後の日付にしてください。");
  }

  const set: Record<string, unknown> = {};
  if (title !== undefined) set.title = title;
  if (date !== undefined) set.date = date;
  if (end_date !== undefined) set.end_date = end_date;
  if (place !== undefined) set.place = place;
  if (pool !== undefined) set.pool_type = poolTypeOf(pool);

  const before = await fetchOwnRecords(ctx);
  const { data, error } = await ctx.supabase.rpc("mcp_update_competition", { p_payload: { id: competition_id, set } });
  if (error) {
    const known = modifyErrorResult(error, "competition_id");
    if (known) return known;
    assertNoDbError(error);
  }
  const saved = data as { before: Snapshot; after: Snapshot; pool_changed_record_count: number };
  const after = await fetchOwnRecords(ctx);

  const [was, now] = [present(saved.before), present(saved.after)];
  const changes = bestChanges(before, after);
  const count = saved.pool_changed_record_count;
  const lines = [
    "大会を修正しました。",
    `${now.title ?? "(大会名なし)"} ${now.date}${now.end_date ? `〜${now.end_date}` : ""} ${now.pool} [ID: ${competition_id}]`,
    ...diffLines([
      ["大会名", was.title, now.title],
      ["日付", was.date, now.date],
      ["終了日", was.end_date, now.end_date],
      ["場所", was.place, now.place],
      ["水路", was.pool, now.pool],
    ]),
    ...(count > 0 ? [`この大会の記録 ${count}件の水路も ${was.pool} → ${now.pool} に変わりました`] : []),
    ...changes.map((c) => `ベスト変更: ${c.event} ${c.pool} ${c.before ?? "(なし)"} → ${c.after ?? "(なし)"}`),
  ];
  return okResult(lines.join("\n"), { id: competition_id, before: was, after: now, pool_changed_records: count, best_changes: changes });
}
