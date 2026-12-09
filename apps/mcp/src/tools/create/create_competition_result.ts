import { FREE_PLAN_LIMITS } from "@swim-hub/shared/constants/premium";
import { toStyleCode } from "@swim-hub/shared/utils/swimStyles";
import { formatTime } from "@swim-hub/shared/utils/time";
import { z } from "zod";

import { formatEventLabel, formatPoolLabel } from "../../format";
import {
  assertNoDbError,
  bestTimesOf,
  dateSchema,
  errorResult,
  fetchOwnRecords,
  invalidInput,
  isPremiumUser,
  okResult,
  parseTimeInput,
  poolSchema,
  poolTypeOf,
  REQUEST_ID_REUSED_MESSAGE,
  styleSchema,
  timeSchema,
  uuidSchema,
  WRITE_ANNOTATIONS,
  writeDistanceSchema,
  writeErrorResult,
  type OwnRecord,
  type ToolContext,
  type ToolResult,
} from "../common";
import { idsFor } from "./ids";

const MAX_RESULTS = 50;
const MAX_SPLITS = 100;

const text = (field: string) => z.string({ error: `${field} は文字列で指定してください。` });

const splitSchema = z
  .object({
    distance: writeDistanceSchema,
    time: timeSchema,
  })
  .strict();

const resultSchema = z
  .object({
    style: styleSchema,
    distance: writeDistanceSchema,
    time: timeSchema,
    splits: z
      .array(splitSchema, { error: "splits は {distance, time} の配列で指定してください。" })
      .max(MAX_SPLITS, { error: `splits は 1 つの記録に ${MAX_SPLITS} 件までです。` })
      .optional(),
    reaction_time: z
      .number({ error: "reaction_time はリアクションタイムの秒数 (数値) で指定してください (例: 0.65)。" })
      .min(0, { error: "reaction_time は 0 以上の秒数で指定してください。" })
      .max(10, { error: "reaction_time は 10 秒以下で指定してください。" })
      .optional(),
    note: text("note").optional(),
  })
  .strict();

const COMPETITION_MESSAGE =
  "competition は、既存の大会なら {id}、新しい大会なら {title, date, end_date?, place?, pool} で指定してください (両方は指定できません)。";

const competitionSchema = z
  .object(
    {
      id: uuidSchema("competition.id").optional(),
      title: z.string({ error: "competition.title は大会名の文字列で指定してください。" }).min(1, { error: "competition.title は大会名を 1 文字以上で指定してください。" }).optional(),
      date: dateSchema("competition.date").optional(),
      end_date: dateSchema("competition.end_date").optional(),
      place: text("competition.place").optional(),
      pool: poolSchema.optional(),
    },
    { error: COMPETITION_MESSAGE },
  )
  .strict()
  .superRefine((c, ctx) => {
    const isNew = c.title !== undefined || c.date !== undefined || c.end_date !== undefined || c.place !== undefined || c.pool !== undefined;
    if (c.id !== undefined && isNew) {
      ctx.addIssue({ code: "custom", message: COMPETITION_MESSAGE });
    } else if (c.id === undefined && (c.title === undefined || c.date === undefined || c.pool === undefined)) {
      ctx.addIssue({ code: "custom", message: COMPETITION_MESSAGE });
    } else if (c.date !== undefined && c.end_date !== undefined && c.end_date < c.date) {
      ctx.addIssue({ code: "custom", message: "competition.end_date は date と同じかそれより後の日付にしてください。" });
    }
  });

const inputSchema = {
  request_id: uuidSchema("request_id"),
  competition: competitionSchema,
  results: z
    .array(resultSchema, { error: "results は種目ごとの結果の配列で指定してください。" })
    .min(1, { error: "results には結果を 1 件以上入れてください。" })
    .max(MAX_RESULTS, { error: `results は ${MAX_RESULTS} 件までです。分けて登録してください。` }),
};

export const definition = {
  name: "create_competition_result",
  title: "大会の記録を登録する",
  description:
    "大会の結果 (種目ごとのタイムとラップ) を登録する。competition は、すでに SwimHub にある自分の個人の大会なら {id} (list_my_competitions で確かめる)、" +
    "新しい大会なら {title, date, end_date?, place?, pool: \"25m\"|\"50m\"}。水路は大会の属性で、記録ごとには指定しない。" +
    "style は Fr・Br・Ba・Fly・IM、time と splits[].time は 1:02.34 か 62.34 の形。ラップのゴール (種目の距離と同じ distance) は省いてもよい。" +
    "request_id はこの依頼ごとの UUID。同じ request_id で再送しても二重に登録されず、already_saved: true で保存済みの内容を返す。" +
    "返り値の is_best は、今回の登録でベストを更新したか (同タイムは更新にしない。同じ呼び出しに同じ種目が複数あるときは、最速の 1 本だけ true)。",
  annotations: WRITE_ANNOTATIONS,
  inputSchema,
};

type Input = z.infer<z.ZodObject<typeof inputSchema>>;

type StyleRow = { id: number; style: string; distance: number; name_jp: string };
type Saved = {
  already_saved: boolean;
  /** 大会だけが消えて記録が残っているときは null */
  competition: { id: string; title: string; date: string; end_date: string | null; place: string | null; pool_type: number } | null;
  records: Array<{
    id: string;
    style_id: number;
    time: number;
    reaction_time: number | null;
    note: string | null;
    splits: Array<{ distance: number; split_time: number }>;
  }>;
};

export async function handler(ctx: ToolContext, input: Input): Promise<ToolResult> {
  const { data: styleData, error: styleError } = await ctx.supabase.from("styles").select("id, style, distance, name_jp");
  assertNoDbError(styleError);
  const styles = (styleData ?? []) as StyleRow[];

  const resolved: StyleRow[] = [];
  for (const [i, r] of input.results.entries()) {
    const found = styles.find((s) => toStyleCode(s.style) === r.style && s.distance === r.distance);
    if (!found) {
      return invalidInput("results", `results の ${i + 1} 件目: ${r.distance}m ${r.style} という種目はありません。種目と距離の組み合わせを確かめてください。`);
    }
    const tooFar = (r.splits ?? []).find((s) => s.distance > r.distance);
    if (tooFar) {
      return invalidInput("results", `results の ${i + 1} 件目: ラップの距離 ${tooFar.distance}m が種目の距離 ${r.distance}m を超えています。`);
    }
    resolved.push(found);
  }

  if (!(await isPremiumUser(ctx))) {
    const limit = FREE_PLAN_LIMITS.SPLIT_TIMES_PER_RECORD;
    for (const [i, r] of input.results.entries()) {
      const billable = (r.splits ?? []).filter((s) => s.distance !== r.distance).length;
      if (billable > limit) {
        return errorResult(
          "plan_limit",
          `無料プランでは 1 つの記録に保存できるラップは ${limit} 件まで (ゴールは数えません) です (results の ${i + 1} 件目は ${billable} 件)。ラップを絞るか、記録を分けて登録してください。何も保存していません。`,
          { limit },
        );
      }
    }
  }

  const { parentId, childId } = await idsFor(ctx.userId, input.request_id);
  const { id: existingId, title, date, end_date, place, pool } = input.competition;
  let competition;
  if (existingId !== undefined) {
    competition = { mode: "existing" as const, id: existingId };
  } else if (title !== undefined && date !== undefined && pool !== undefined) {
    competition = { mode: "new" as const, id: parentId, title, date, end_date: end_date ?? null, place: place ?? null, pool_type: poolTypeOf(pool) };
  } else {
    return invalidInput("competition", COMPETITION_MESSAGE);
  }
  const records: Array<{
    id: string;
    style_id: number | undefined;
    time: number | null;
    reaction_time: number | null;
    note: string | null;
    splits: Array<{ id: string; distance: number; split_time: number | null }>;
  }> = [];
  // 通し番号は記録を先 (1..R)、ラップをその後に数える。ラップの件数が変わっても、記録の id は変わらない
  let splitNumber = input.results.length;
  for (const [i, r] of input.results.entries()) {
    const id = await childId(i + 1);
    const splits = [];
    for (const s of r.splits ?? []) {
      splits.push({ id: await childId((splitNumber += 1)), distance: s.distance, split_time: parseTimeInput(s.time) });
    }
    records.push({
      id,
      style_id: resolved[i]?.id,
      time: parseTimeInput(r.time),
      reaction_time: r.reaction_time ?? null,
      note: r.note ?? null,
      splits,
    });
  }

  // ベストの比較元は、この呼び出しの前の本人の記録 (再送のときは、保存済みのこの依頼の記録を除く)
  const before = await fetchOwnRecords(ctx);

  const { data, error } = await ctx.supabase.rpc("mcp_create_competition_result", { p_payload: { competition, records } });
  if (error) {
    if (error.code === "P0002") {
      return errorResult(
        "not_found",
        "その ID の大会は見つかりませんでした。自分の個人の大会の ID を list_my_competitions で確かめるか、competition に title・date・pool を指定して新しい大会を作ってください。",
        { field: "competition" },
      );
    }
    const known = writeErrorResult(error);
    if (known) return known;
    assertNoDbError(error);
  }
  const saved = data as Saved;

  // 同じ request_id で別の内容が送られた (AI が request_id を使い回した) ときは、保存済みの内容を返さない
  // RPC が返すのは payload の id の記録だけなので、この依頼で作りうる記録 (1..MAX_RESULTS 番) を全部読んで比べる (記録を減らした再送を見逃さない)
  if (saved.already_saved) {
    const candidates = await Promise.all(Array.from({ length: MAX_RESULTS }, (_, i) => childId(i + 1)));
    const { data: savedRows, error: savedError } = await ctx.supabase
      .from("records")
      .select("id, style_id, time")
      .eq("user_id", ctx.userId)
      .in("id", candidates);
    assertNoDbError(savedError);
    const own = ((savedRows ?? []) as Array<{ id: string; style_id: number; time: number }>).sort(
      (a, b) => candidates.indexOf(a.id) - candidates.indexOf(b.id),
    );
    const same =
      own.length === records.length &&
      own.every((r, i) => r.style_id === records[i]?.style_id && Number(r.time) === records[i]?.time);
    if (!same) return invalidInput("request_id", REQUEST_ID_REUSED_MESSAGE);
  }
  const savedCompetition = saved.competition;

  const savedIds = new Set(saved.records.map((r) => r.id));
  const previous = before.filter((r) => !savedIds.has(r.id));
  const styleById = new Map(styles.map((s) => [s.id, s]));
  const added: OwnRecord[] = savedCompetition
    ? saved.records.map((r) => {
        const s = styleById.get(r.style_id);
        return {
          id: r.id,
          time: r.time,
          created_at: ctx.now.toISOString(),
          pool_type: savedCompetition.pool_type,
          is_relaying: false,
          note: r.note,
          style_id: r.style_id,
          styles: s ? { name_jp: s.name_jp, style: s.style, distance: s.distance } : null,
          competitions: { title: savedCompetition.title, date: savedCompetition.date },
        };
      })
    : [];
  const bestOf = (rows: OwnRecord[]) => bestTimesOf(rows).filter((b) => !b.is_relaying);
  const bestsBefore = bestOf(previous);
  const bestIdsAfter = new Set(bestOf([...previous, ...added]).map((b) => b.id));

  const result = {
    already_saved: saved.already_saved,
    competition: savedCompetition
      ? {
          id: savedCompetition.id,
          title: savedCompetition.title,
          date: savedCompetition.date,
          end_date: savedCompetition.end_date,
          place: savedCompetition.place,
          pool: formatPoolLabel(savedCompetition.pool_type),
        }
      : null,
    results: saved.records.map((r) => {
      const s = styleById.get(r.style_id);
      const prev = savedCompetition
        ? bestsBefore.find((b) => b.style_id === r.style_id && b.pool_type === savedCompetition.pool_type)
        : undefined;
      return {
        id: r.id,
        event: s ? formatEventLabel(s.style, s.distance) : "-",
        time: formatTime(r.time),
        reaction_time: r.reaction_time === null ? null : r.reaction_time.toFixed(2),
        splits: r.splits.map((sp) => ({ distance: sp.distance, time: formatTime(sp.split_time) })),
        note: r.note,
        is_best: bestIdsAfter.has(r.id),
        previous_best: prev ? formatTime(prev.time) : null,
      };
    }),
  };

  const c = result.competition;
  const lines = [
    result.already_saved ? "すでに保存済みです (今回は何も書き込んでいません)。" : "大会の記録を登録しました。",
    c
      ? `${c.title} ${c.date}${c.end_date ? `〜${c.end_date}` : ""}${c.place ? ` @${c.place}` : ""} ${c.pool} [ID: ${c.id}]`
      : "大会 (この記録が入っていた大会は、すでに削除されています)",
    ...result.results.flatMap((r) => [
      `${r.event} ${r.time}${r.is_best ? " ベスト更新" : ""}${r.previous_best ? ` (これまでのベスト ${r.previous_best})` : ""}${r.reaction_time ? ` リアクション ${r.reaction_time}` : ""}${r.note ? ` メモ: ${r.note}` : ""} [ID: ${r.id}]`,
      ...r.splits.map((s) => `  ${s.distance}m ${s.time}`),
    ]),
  ];
  return okResult(lines.join("\n"), result);
}
