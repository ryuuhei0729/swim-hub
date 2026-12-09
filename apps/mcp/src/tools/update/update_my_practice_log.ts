import { formatTime } from "@swim-hub/shared/utils/time";
import { z } from "zod";

import {
  assertNoDbError,
  diffLines,
  idSchema,
  invalidInput,
  modifyErrorResult,
  okResult,
  parseTimeInput,
  styleSchema,
  timeSchema,
  UPDATE_ANNOTATIONS,
  writeDistanceSchema,
  type ToolContext,
  type ToolResult,
} from "../common";
import { summarizeLog } from "../read/list_my_practices";

const MAX_TIMES = 200;

const boundedInt = (field: string, max: number) =>
  z
    .number({ error: `${field} は 1 から ${max} の整数で指定してください。` })
    .int({ error: `${field} は 1 から ${max} の整数で指定してください。` })
    .min(1, { error: `${field} は 1 から ${max} の整数で指定してください。` })
    .max(max, { error: `${field} は 1 から ${max} の整数で指定してください。` });

const inputSchema = {
  practice_log_id: idSchema("practice_log_id"),
  style: styleSchema.optional(),
  swim_category: z
    .enum(["Swim", "Pull", "Kick"], {
      error: "swim_category は Swim・Pull・Kick のどれかで指定してください (ドリルや Choice は note に書いてください)。",
    })
    .optional(),
  distance: writeDistanceSchema.optional(),
  rep_count: boundedInt("rep_count", 200).optional(),
  set_count: boundedInt("set_count", 50).optional(),
  circle: z
    .number({ error: "circle はサークルの秒数 (数値) か null (消す) で指定してください。" })
    .min(0, { error: "circle はサークルの秒数 (0 以上) で指定してください。" })
    .max(3600, { error: "circle は 3600 秒以下で指定してください。" })
    .nullable()
    .optional(),
  note: z.string({ error: "note は文字列か null (消す) で指定してください。" }).nullable().optional(),
  times: z
    .array(timeSchema, { error: "times はタイムの配列で指定してください (例: [\"1:02.34\", \"1:03.10\"])。" })
    .max(MAX_TIMES, { error: `times は 1 つのログに ${MAX_TIMES} 件までです。` })
    .optional(),
};

export const definition = {
  name: "update_my_practice_log",
  title: "練習ログを修正する",
  description:
    "自分の個人の練習のログ (メニュー 1 行。practice_log_id は get_my_practice で確かめる) を直す。直す項目だけを渡す。" +
    "style は Fr・Br・Ba・Fly・IM、swim_category は Swim・Pull・Kick。circle と note は null で消せる。" +
    "times を渡すとタイムを全部入れ替える (1 本目から順に、1:02.34 か 62.34 の形。件数は変更後の rep_count × set_count 以下)。" +
    "rep_count・set_count を減らして今のタイムが収まらなくなるときは、times も一緒に渡す。チームの練習のログは直せない。",
  annotations: UPDATE_ANNOTATIONS,
  inputSchema,
};

type Input = z.infer<z.ZodObject<typeof inputSchema>>;

type Snapshot = {
  style: string;
  swim_category: string;
  distance: number;
  rep_count: number;
  set_count: number;
  circle: number | null;
  note: string | null;
  times: Array<{ set_number: number; rep_number: number; time: number }>;
};

function present(log: Snapshot) {
  return {
    style: log.style,
    swim_category: log.swim_category,
    distance: log.distance,
    rep_count: log.rep_count,
    set_count: log.set_count,
    circle: log.circle,
    note: log.note,
    times: log.times.map((t) => ({ set_number: t.set_number, rep_number: t.rep_number, time: formatTime(t.time) })),
  };
}

export async function handler(ctx: ToolContext, input: Input): Promise<ToolResult> {
  const { practice_log_id, times, ...fields } = input;
  const { style, swim_category, distance, rep_count, set_count, circle, note } = fields;
  if ([style, swim_category, distance, rep_count, set_count, circle, note, times].every((v) => v === undefined)) {
    return invalidInput("practice_log_id", "直す項目を 1 つ以上指定してください (style・swim_category・distance・rep_count・set_count・circle・note・times)。");
  }
  if (times !== undefined && rep_count !== undefined && set_count !== undefined && times.length > rep_count * set_count) {
    return invalidInput("times", `times は rep_count × set_count (${rep_count * set_count} 件) 以下にしてください。`);
  }

  const set = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  const payload: Record<string, unknown> = { id: practice_log_id, set };
  if (times !== undefined) payload.times = times.map((t) => parseTimeInput(t));

  const { data, error } = await ctx.supabase.rpc("mcp_update_practice_log", { p_payload: payload });
  if (error) {
    const known = modifyErrorResult(error, "practice_log_id");
    if (known) return known;
    assertNoDbError(error);
  }
  const saved = data as { before: Snapshot; after: Snapshot };
  const [was, now] = [present(saved.before), present(saved.after)];

  const lines = [
    "練習ログを修正しました。",
    `${summarizeLog(now)} [ID: ${practice_log_id}]`,
    ...diffLines([
      ["種目", was.style, now.style],
      ["区分", was.swim_category, now.swim_category],
      ["距離", was.distance, now.distance],
      ["本数", was.rep_count, now.rep_count],
      ["セット数", was.set_count, now.set_count],
      ["サークル", was.circle, now.circle],
      ["メモ", was.note, now.note],
    ]),
    ...(times === undefined ? [] : now.times.map((t) => `  ${t.set_number}セット目 ${t.rep_number}本目 ${t.time}`)),
  ];
  return okResult(lines.join("\n"), { id: practice_log_id, before: was, after: now });
}
