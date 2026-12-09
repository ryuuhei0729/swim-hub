import { z } from "zod";

import {
  assertNoDbError,
  dateSchema,
  diffLines,
  idSchema,
  invalidInput,
  modifyErrorResult,
  okResult,
  UPDATE_ANNOTATIONS,
  type ToolContext,
  type ToolResult,
} from "../common";

const nullableText = (field: string) => z.string({ error: `${field} は文字列か null (消す) で指定してください。` }).nullable().optional();

const inputSchema = {
  practice_id: idSchema("practice_id"),
  date: dateSchema("date").optional(),
  title: nullableText("title"),
  place: nullableText("place"),
  note: nullableText("note"),
};

export const definition = {
  name: "update_my_practice",
  title: "練習を修正する",
  description:
    "自分の個人の練習 (practice_id。list_my_practices で確かめる) の日付・タイトル・場所・メモを直す。直す項目だけを渡す。" +
    "title・place・note は null で消せる。メニュー (練習ログ) は update_my_practice_log で直す。チームの練習は直せない。",
  annotations: UPDATE_ANNOTATIONS,
  inputSchema,
};

type Input = z.infer<z.ZodObject<typeof inputSchema>>;

type Snapshot = { date: string; title: string | null; place: string | null; note: string | null };

const present = (p: Snapshot) => ({ date: p.date, title: p.title, place: p.place, note: p.note });

export async function handler(ctx: ToolContext, input: Input): Promise<ToolResult> {
  const { practice_id, ...fields } = input;
  const set = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  if (Object.keys(set).length === 0) {
    return invalidInput("practice_id", "直す項目を 1 つ以上指定してください (date・title・place・note)。");
  }

  const { data, error } = await ctx.supabase.rpc("mcp_update_practice", { p_payload: { id: practice_id, set } });
  if (error) {
    const known = modifyErrorResult(error, "practice_id");
    if (known) return known;
    assertNoDbError(error);
  }
  const saved = data as { before: Snapshot; after: Snapshot };
  const [was, now] = [present(saved.before), present(saved.after)];

  const lines = [
    "練習を修正しました。",
    `${now.date} ${now.title ?? "(タイトルなし)"}${now.place ? ` @${now.place}` : ""} [ID: ${practice_id}]`,
    ...diffLines([
      ["日付", was.date, now.date],
      ["タイトル", was.title, now.title],
      ["場所", was.place, now.place],
      ["メモ", was.note, now.note],
    ]),
  ];
  return okResult(lines.join("\n"), { id: practice_id, before: was, after: now });
}
