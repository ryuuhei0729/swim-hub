import { formatTime } from "@swim-hub/shared/utils/time";
import { z } from "zod";

import { formatEventLabel, formatPoolLabel } from "../../format";
import { assertNoDbError, DELETE_ANNOTATIONS, idSchema, modifyErrorResult, okResult, type ToolContext, type ToolResult } from "../common";

const inputSchema = {
  record_id: idSchema("record_id"),
};

export const definition = {
  name: "delete_my_record",
  title: "大会の記録を削除する",
  description:
    "自分の個人の大会の記録 1 件 (record_id。list_my_records で確かめる) を、ラップも含めて削除する。元には戻せない。" +
    "まとめての削除はできない。チームで管理されている記録は削除できない。返り値は削除した内容。",
  annotations: DELETE_ANNOTATIONS,
  inputSchema,
};

type Input = z.infer<z.ZodObject<typeof inputSchema>>;

export async function handler(ctx: ToolContext, input: Input): Promise<ToolResult> {
  const { data, error } = await ctx.supabase.rpc("mcp_delete_record", { p_payload: { id: input.record_id } });
  if (error) {
    const known = modifyErrorResult(error, "record_id");
    if (known) return known;
    assertNoDbError(error);
  }
  const { deleted } = data as {
    deleted: { style_id: number; time: number; pool_type: number; competition: { title: string; date: string } | null };
  };

  const { data: style, error: styleError } = await ctx.supabase.from("styles").select("style, distance").eq("id", deleted.style_id).maybeSingle();
  assertNoDbError(styleError);
  const row = style as { style: string; distance: number } | null;

  const result = {
    id: input.record_id,
    event: row ? formatEventLabel(row.style, row.distance) : "-",
    time: formatTime(deleted.time),
    date: deleted.competition?.date ?? null,
    pool: formatPoolLabel(deleted.pool_type),
    competition: deleted.competition?.title ?? null,
  };
  const text = [
    "記録を削除しました (元には戻せません)。",
    `${result.event} ${result.time} ${result.pool}${result.date ? ` ${result.date}` : ""}${result.competition ? ` ${result.competition}` : ""} [ID: ${result.id}]`,
  ].join("\n");
  return okResult(text, { deleted: result });
}
