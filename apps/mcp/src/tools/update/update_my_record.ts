import { toStyleCode } from "@swim-hub/shared/utils/swimStyles";
import { formatTime } from "@swim-hub/shared/utils/time";
import { z } from "zod";

import { formatEventLabel, formatPoolLabel } from "../../format";
import {
  assertNoDbError,
  bestChanges,
  competitionInputSchema,
  diffLines,
  fetchOwnRecords,
  idSchema,
  invalidInput,
  modifyErrorResult,
  okResult,
  one,
  parseTimeInput,
  poolSchema,
  poolTypeOf,
  readOnlyResult,
  recordNotFound,
  styleSchema,
  timeSchema,
  UPDATE_ANNOTATIONS,
  uuidSchema,
  writeDistanceSchema,
  type ToolContext,
  type ToolResult,
} from "../common";
import { MCP_ID_NAMESPACE, uuidV5 } from "../create/ids";

const MAX_SPLITS = 100;

const inputSchema = {
  record_id: idSchema("record_id"),
  time: timeSchema.optional(),
  reaction_time: z
    .number({ error: "reaction_time はリアクションタイムの秒数 (数値) か null (消す) で指定してください (例: 0.65)。" })
    .min(0, { error: "reaction_time は 0 以上の秒数で指定してください。" })
    .max(10, { error: "reaction_time は 10 秒以下で指定してください。" })
    .nullable()
    .optional(),
  note: z.string({ error: "note は文字列か null (消す) で指定してください。" }).nullable().optional(),
  style: styleSchema.optional(),
  distance: writeDistanceSchema.optional(),
  splits: z
    .array(
      z.object({ distance: writeDistanceSchema, time: timeSchema }).strict(),
      { error: "splits は {distance, time} の配列で指定してください。" },
    )
    .max(MAX_SPLITS, { error: `splits は 1 つの記録に ${MAX_SPLITS} 件までです。` })
    .optional(),
  pool: poolSchema.optional(),
  competition: competitionInputSchema(uuidSchema("competition.id")).optional(),
};

export const definition = {
  name: "update_my_record",
  title: "大会の記録を修正する",
  description:
    "自分の個人の大会の記録 (record_id。list_my_records で確かめる) を直す。直す項目だけを渡す (渡さない項目は変わらない)。" +
    "time は 1:02.34 か 62.34 の形、reaction_time と note は null で消せる。style・distance は片方だけでもよい (もう片方は今の記録のまま)。" +
    "splits を渡すとラップを全部入れ替える ([] で全部消す)。種目の距離が変わって、変更後の距離を超えるラップが残るときは splits も一緒に渡す。" +
    "competition は、別の大会へ移すとき、自分の個人の大会なら {id}、新しい大会なら {title, date, end_date?, place?, pool}。記録の水路は大会に従う。" +
    "pool は大会に紐づかない記録の水路だけ直接変えられる (大会に紐づく記録の水路は update_my_competition で大会の水路を変える)。" +
    "チームで管理されている記録は直せない。返り値は変更前と変更後と、ベストが変わった種目 (best_changes)。",
  annotations: UPDATE_ANNOTATIONS,
  inputSchema,
};

type Input = z.infer<z.ZodObject<typeof inputSchema>>;

type StyleRow = { id: number; style: string; distance: number };
type Snapshot = {
  id: string;
  style_id: number;
  time: number;
  reaction_time: number | null;
  note: string | null;
  pool_type: number;
  competition: { id: string; title: string; date: string } | null;
  splits: Array<{ distance: number; split_time: number }>;
};

function present(record: Snapshot, styleById: Map<number, StyleRow>) {
  const style = styleById.get(record.style_id);
  return {
    event: style ? formatEventLabel(style.style, style.distance) : "-",
    time: formatTime(record.time),
    reaction_time: record.reaction_time === null ? null : record.reaction_time.toFixed(2),
    note: record.note,
    pool: formatPoolLabel(record.pool_type),
    competition: record.competition ? { id: record.competition.id, title: record.competition.title, date: record.competition.date } : null,
    splits: record.splits.map((s) => ({ distance: s.distance, time: formatTime(s.split_time) })),
  };
}

export async function handler(ctx: ToolContext, input: Input): Promise<ToolResult> {
  const { record_id, time, reaction_time, note, style, distance, splits, pool, competition } = input;
  if ([time, reaction_time, note, style, distance, splits, pool, competition].every((v) => v === undefined)) {
    return invalidInput("record_id", "直す項目を 1 つ以上指定してください (time・reaction_time・note・style・distance・splits・pool・competition)。");
  }

  const { data: styleData, error: styleError } = await ctx.supabase.from("styles").select("id, style, distance");
  assertNoDbError(styleError);
  const styles = (styleData ?? []) as StyleRow[];
  const before = await fetchOwnRecords(ctx);

  const set: Record<string, unknown> = {};
  if (time !== undefined) set.time = parseTimeInput(time);
  if (reaction_time !== undefined) set.reaction_time = reaction_time;
  if (note !== undefined) set.note = note;
  if (pool !== undefined) set.pool_type = poolTypeOf(pool);

  if (style !== undefined || distance !== undefined) {
    // 片方だけの指定は、もう片方を今の記録から補う
    const current = one(before.find((r) => r.id === record_id.toLowerCase())?.styles);
    if ((style === undefined || distance === undefined) && !current) {
      // 本人の記録に無い: 保護者なら閲覧専用、そうでなければ対象が無い
      const { data: isGuardian, error: guardianError } = await ctx.supabase.rpc("is_guardian_account");
      assertNoDbError(guardianError);
      return isGuardian === true ? readOnlyResult() : recordNotFound();
    }
    const code = style ?? toStyleCode(current?.style);
    const meters = distance ?? current?.distance;
    const found = styles.find((s) => toStyleCode(s.style) === code && s.distance === meters);
    if (!found) {
      return invalidInput("distance", `${meters}m ${code} という種目はありません。種目と距離の組み合わせを確かめてください。`);
    }
    set.style_id = found.id;
  }

  const payload: Record<string, unknown> = { id: record_id, set };
  if (splits !== undefined) {
    payload.splits = splits.map((s) => ({ distance: s.distance, split_time: parseTimeInput(s.time) }));
  }
  if (competition !== undefined) {
    const { id, title, date, end_date, place, pool: competitionPool } = competition;
    if (id !== undefined) {
      payload.competition = { mode: "existing", id };
    } else if (title !== undefined && date !== undefined && competitionPool !== undefined) {
      // 同じ依頼 (同じ新しい大会) は同じ id にして、再送で大会を増やさない
      const newId = await uuidV5(MCP_ID_NAMESPACE, `update-competition:${ctx.userId}:${JSON.stringify([title, date, end_date ?? null, place ?? null, competitionPool])}`);
      payload.competition = {
        mode: "new", id: newId, title, date, end_date: end_date ?? null, place: place ?? null, pool_type: poolTypeOf(competitionPool),
      };
    }
  }

  const { data, error } = await ctx.supabase.rpc("mcp_update_record", { p_payload: payload });
  if (error) {
    const known = modifyErrorResult(error, "record_id");
    if (known) return known;
    assertNoDbError(error);
  }
  const saved = data as { before: Snapshot; after: Snapshot };

  const after = await fetchOwnRecords(ctx);
  const styleById = new Map(styles.map((s) => [s.id, s]));
  const [was, now] = [present(saved.before, styleById), present(saved.after, styleById)];
  const changes = bestChanges(before, after);

  const headline =
    was.event === now.event ? `${now.event} ${was.time} → ${now.time}` : `${was.event} ${was.time} → ${now.event} ${now.time}`;
  const lines = [
    "記録を修正しました。",
    `${headline} [ID: ${record_id}]`,
    ...diffLines([
      ["リアクション", was.reaction_time, now.reaction_time],
      ["メモ", was.note, now.note],
      ["水路", was.pool, now.pool],
      ["大会", was.competition?.title, now.competition?.title],
      ["ラップ", was.splits.map((s) => `${s.distance}m ${s.time}`).join(" "), now.splits.map((s) => `${s.distance}m ${s.time}`).join(" ")],
    ]),
    ...changes.map((c) => `ベスト変更: ${c.event} ${c.pool} ${c.before ?? "(なし)"} → ${c.after ?? "(なし)"}`),
  ];
  return okResult(lines.join("\n"), { id: record_id, before: was, after: now, best_changes: changes });
}
