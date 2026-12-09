import { z } from "zod";

import { assertNoDbError, DELETE_ANNOTATIONS, idSchema, modifyErrorResult, okResult, type ToolContext, type ToolResult } from "../common";

const inputSchema = {
  practice_id: idSchema("practice_id"),
};

export const definition = {
  name: "delete_my_practice",
  title: "練習を削除する",
  description:
    "自分の個人の練習 1 件 (practice_id。list_my_practices で確かめる) を、練習ログ・タイムも含めて削除する。元には戻せない。" +
    "まとめての削除はできない。チームの練習は削除できない。返り値は削除した内容。",
  annotations: DELETE_ANNOTATIONS,
  inputSchema,
};

type Input = z.infer<z.ZodObject<typeof inputSchema>>;

export async function handler(ctx: ToolContext, input: Input): Promise<ToolResult> {
  const { data, error } = await ctx.supabase.rpc("mcp_delete_practice", { p_payload: { id: input.practice_id } });
  if (error) {
    const known = modifyErrorResult(error, "practice_id");
    if (known) return known;
    assertNoDbError(error);
  }
  const { deleted } = data as { deleted: { date: string; title: string | null; log_count: number } };

  const result = { id: input.practice_id, date: deleted.date, title: deleted.title, log_count: deleted.log_count };
  const text = [
    "練習を削除しました (元には戻せません)。",
    `${result.date} ${result.title ?? "(タイトルなし)"} メニュー ${result.log_count}件 [ID: ${result.id}]`,
  ].join("\n");
  return okResult(text, { deleted: result });
}
