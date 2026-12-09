import { FREE_PLAN_LIMITS } from "@swim-hub/shared/constants/premium";
import { formatTime } from "@swim-hub/shared/utils/time";
import { z } from "zod";

import {
  assertNoDbError,
  dateSchema,
  errorResult,
  invalidInput,
  isPremiumUser,
  okResult,
  parseTimeInput,
  REQUEST_ID_REUSED_MESSAGE,
  styleSchema,
  timeSchema,
  uuidSchema,
  WRITE_ANNOTATIONS,
  writeDistanceSchema,
  writeErrorResult,
  type ToolContext,
  type ToolResult,
} from "../common";
import { summarizeLog } from "../read/list_my_practices";
import { idsFor } from "./ids";

const MAX_LOGS = 50;
const MAX_TIMES = 200;

const boundedInt = (field: string, max: number) =>
  z
    .number({ error: `${field} は 1 から ${max} の整数で指定してください。` })
    .int({ error: `${field} は 1 から ${max} の整数で指定してください。` })
    .min(1, { error: `${field} は 1 から ${max} の整数で指定してください。` })
    .max(max, { error: `${field} は 1 から ${max} の整数で指定してください。` });

const text = (field: string) => z.string({ error: `${field} は文字列で指定してください。` });

const logSchema = z
  .object({
    style: styleSchema,
    swim_category: z
      .enum(["Swim", "Pull", "Kick"], {
        error: "swim_category は Swim・Pull・Kick のどれかで指定してください (ドリルや Choice は note に書いてください)。",
      })
      .default("Swim"),
    distance: writeDistanceSchema,
    rep_count: boundedInt("rep_count", 200),
    set_count: boundedInt("set_count", 50),
    circle: z
      .number({ error: "circle はサークルの秒数 (数値) で指定してください。" })
      .min(0, { error: "circle はサークルの秒数 (0 以上) で指定してください。" })
      .max(3600, { error: "circle は 3600 秒以下で指定してください。" })
      .optional(),
    note: text("note").optional(),
    times: z
      .array(timeSchema, { error: "times はタイムの配列で指定してください (例: [\"1:02.34\", \"1:03.10\"])。" })
      .max(MAX_TIMES, { error: `times は 1 つのログに ${MAX_TIMES} 件までです。` })
      .optional(),
  })
  .strict();

const inputSchema = {
  request_id: uuidSchema("request_id"),
  date: dateSchema("date"),
  title: text("title").optional(),
  place: text("place").optional(),
  note: text("note").optional(),
  logs: z
    .array(logSchema, { error: "logs は練習ログ (メニュー) の配列で指定してください。" })
    .min(1, { error: "logs には練習ログを 1 件以上入れてください。" })
    .max(MAX_LOGS, { error: `logs は ${MAX_LOGS} 件までです。分けて登録してください。` }),
};

export const definition = {
  name: "create_practice_log",
  title: "練習ログを登録する",
  description:
    "練習 1 日分 (日付・タイトル・場所・メモ) と、そのメニュー (練習ログ) を登録する。" +
    "style は Fr・Br・Ba・Fly・IM のどれか、swim_category は Swim・Pull・Kick (省略時 Swim)。" +
    "ドリル・Choice などは swim_category ではなく note に書く。" +
    "times は 1 本目から順のタイム (1:02.34 か 62.34 の形) で、件数は rep_count × set_count 以下。" +
    "request_id はこの依頼ごとの UUID。同じ request_id で再送しても二重に登録されず、already_saved: true で保存済みの内容を返す。",
  annotations: WRITE_ANNOTATIONS,
  inputSchema,
};

type Input = z.infer<z.ZodObject<typeof inputSchema>>;

type SavedLog = {
  id: string;
  style: string;
  swim_category: string;
  distance: number;
  rep_count: number;
  set_count: number;
  circle: number | null;
  note: string | null;
  times: Array<{ set_number: number; rep_number: number; time: number }>;
};
type Saved = {
  already_saved: boolean;
  practice: { id: string; date: string; title: string | null; place: string | null; note: string | null };
  logs: SavedLog[];
};

export async function handler(ctx: ToolContext, input: Input): Promise<ToolResult> {
  for (const [i, log] of input.logs.entries()) {
    const times = log.times ?? [];
    if (times.length > log.rep_count * log.set_count) {
      return invalidInput("logs", `logs の ${i + 1} 件目: times は rep_count × set_count (${log.rep_count * log.set_count} 件) 以下にしてください。`);
    }
  }

  if (!(await isPremiumUser(ctx))) {
    const limit = FREE_PLAN_LIMITS.PRACTICE_TIMES_PER_LOG;
    const over = input.logs.findIndex((l) => (l.times ?? []).length > limit);
    if (over >= 0) {
      return errorResult(
        "plan_limit",
        `無料プランでは 1 つのメニュー (ログ) に保存できるタイムは ${limit} 件までです (logs の ${over + 1} 件目は ${(input.logs[over]?.times ?? []).length} 件)。タイムを絞るか、メニューを分けて登録してください。何も保存していません。`,
        { limit },
      );
    }
  }

  const { parentId, childId } = await idsFor(ctx.userId, input.request_id);
  // 通し番号はログを先 (1..L)、タイムをその後に数える。タイムの件数が変わっても、ログの id は変わらない
  let timeNumber = input.logs.length;
  const logs: Array<Omit<SavedLog, "times"> & { times: Array<{ id: string; set_number: number; rep_number: number; time: number | null }> }> = [];
  for (const [logIndex, log] of input.logs.entries()) {
    const id = await childId(logIndex + 1);
    const times = [];
    for (const [i, t] of (log.times ?? []).entries()) {
      times.push({
        id: await childId((timeNumber += 1)),
        set_number: Math.floor(i / log.rep_count) + 1,
        rep_number: (i % log.rep_count) + 1,
        time: parseTimeInput(t),
      });
    }
    logs.push({
      id,
      style: log.style,
      swim_category: log.swim_category,
      distance: log.distance,
      rep_count: log.rep_count,
      set_count: log.set_count,
      circle: log.circle ?? null,
      note: log.note ?? null,
      times,
    });
  }
  const payload = {
    practice: { id: parentId, date: input.date, title: input.title ?? null, place: input.place ?? null, note: input.note ?? null },
    logs,
  };

  const { data, error } = await ctx.supabase.rpc("mcp_create_practice_log", { p_payload: payload });
  if (error) {
    const known = writeErrorResult(error);
    if (known) return known;
    assertNoDbError(error);
  }
  const saved = data as Saved;

  // 同じ request_id で別の内容が送られた (AI が request_id を使い回した) ときは、保存済みの内容を返さない
  if (saved.already_saved) {
    const same =
      saved.practice.date === input.date &&
      saved.logs.length === input.logs.length &&
      saved.logs.every((l, i) => {
        const req = input.logs[i];
        const reqTimes = logs[i]?.times ?? [];
        return (
          req &&
          l.style === req.style &&
          l.distance === req.distance &&
          l.rep_count === req.rep_count &&
          l.set_count === req.set_count &&
          l.times.length === reqTimes.length &&
          l.times.every((t, j) => Number(t.time) === reqTimes[j]?.time)
        );
      });
    if (!same) return invalidInput("request_id", REQUEST_ID_REUSED_MESSAGE);
  }

  const result = {
    already_saved: saved.already_saved,
    practice: saved.practice,
    logs: saved.logs.map((l) => ({
      id: l.id,
      style: l.style,
      swim_category: l.swim_category,
      distance: l.distance,
      rep_count: l.rep_count,
      set_count: l.set_count,
      circle: l.circle,
      note: l.note,
      times: l.times.map((t) => ({ set_number: t.set_number, rep_number: t.rep_number, time: formatTime(t.time) })),
    })),
  };

  const p = result.practice;
  const lines = [
    `${result.already_saved ? "すでに保存済みです (今回は何も書き込んでいません)。" : "練習を登録しました。"}`,
    `${p.date} ${p.title ?? "(タイトルなし)"}${p.place ? ` @${p.place}` : ""}${p.note ? ` メモ: ${p.note}` : ""} [ID: ${p.id}]`,
    ...result.logs.flatMap((log) => [
      `${summarizeLog(log)}${log.circle ? ` サークル${log.circle}秒` : ""}${log.note ? ` メモ: ${log.note}` : ""} [ID: ${log.id}]`,
      ...log.times.map((t) => `  ${t.set_number}セット目 ${t.rep_number}本目 ${t.time}`),
    ]),
  ];
  return okResult(lines.join("\n"), result);
}
