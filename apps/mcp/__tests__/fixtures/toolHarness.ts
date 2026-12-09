// 読み取りツールのテスト用の共通部品。
//
// callTool は MCP SDK と同じ順で呼ぶ: ツール定義の入力スキーマ (zod) で入力を検証し、その結果を handler に渡す。
// 入力の既定値 (limit の 20 など) がスキーマにあってもハンドラにあっても、同じ結果になる。
// 不正な入力の扱い (A3) は SDK の検証の出し方に左右されるので、ここでは扱わず worker.oauth.test.ts で /mcp を通して見る。
//
// 前提にする形 (PM 指定): apps/mcp/src/tools/read/<ツール名>.ts の `handler(ctx: ToolContext, input)`、
// ToolContext = { supabase, userId, now }。返り値は MCP の CallToolResult ({ content, structuredContent, isError? })。
// 作成ツール (PR2) は apps/mcp/src/tools/create/<ツール名>.ts に同じ形で置く (★ QA が決めた)。
//
// callToolRaw は /mcp と同じ経路 (src/mcp.ts の runTool): findTool → validateInput (strict) → handler。
// 不正な入力を渡して、直し方つきの invalid_input が返ること・RPC を呼ばないことを単体で見るのに使う。

import type { SupabaseClient } from "@supabase/supabase-js";
import { expect } from "vitest";
import { z } from "zod";

import { createSupabaseFake, parseSelect, type RecordedQuery, type RpcImpl, type SupabaseFake, type Tables } from "./supabaseFake";
import { ME } from "./swimData";

export type ToolResult = {
  content?: Array<{ type: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

export function toZodObject(schema: unknown): z.ZodType {
  if (schema && typeof schema === "object" && "safeParse" in schema) return schema as z.ZodType;
  return z.object(schema as Record<string, z.ZodType>);
}

type Handler = (ctx: unknown, input: unknown) => Promise<ToolResult>;

/** 動的 import のパスを式にする (tsc はモジュールを解決せず、vitest は実行時に読み込む) */
function unresolved(path: string): string {
  return `${path}`;
}

const LOADERS: Record<string, () => Promise<{ handler: Handler }>> = {
  list_my_records: () => import("../../src/tools/read/list_my_records") as Promise<{ handler: Handler }>,
  get_my_best_times: () => import("../../src/tools/read/get_my_best_times") as Promise<{ handler: Handler }>,
  get_event_progress: () => import("../../src/tools/read/get_event_progress") as Promise<{ handler: Handler }>,
  list_my_practices: () => import("../../src/tools/read/list_my_practices") as Promise<{ handler: Handler }>,
  get_my_practice: () => import("../../src/tools/read/get_my_practice") as Promise<{ handler: Handler }>,
  list_my_goals: () => import("../../src/tools/read/list_my_goals") as Promise<{ handler: Handler }>,
  list_my_competitions: () => import("../../src/tools/read/list_my_competitions") as Promise<{ handler: Handler }>,
  create_practice_log: () => import("../../src/tools/create/create_practice_log") as Promise<{ handler: Handler }>,
  create_competition_result: () => import("../../src/tools/create/create_competition_result") as Promise<{ handler: Handler }>,
  // 修正・削除 (PR2b) は src/tools/update/<ツール名>.ts・src/tools/delete/<ツール名>.ts に同じ形で置く (★ QA が決めた)。
  // Phase A の時点で未実装なので、パスを式にして tsc・vite に解決させない (PR2 と同じ。実装が入ったら普通の import に戻す)
  update_my_record: () => import(/* @vite-ignore */ unresolved("../../src/tools/update/update_my_record")) as Promise<{ handler: Handler }>,
  update_my_competition: () =>
    import(/* @vite-ignore */ unresolved("../../src/tools/update/update_my_competition")) as Promise<{ handler: Handler }>,
  update_my_practice_log: () =>
    import(/* @vite-ignore */ unresolved("../../src/tools/update/update_my_practice_log")) as Promise<{ handler: Handler }>,
  update_my_practice: () => import(/* @vite-ignore */ unresolved("../../src/tools/update/update_my_practice")) as Promise<{ handler: Handler }>,
  delete_my_record: () => import(/* @vite-ignore */ unresolved("../../src/tools/delete/delete_my_record")) as Promise<{ handler: Handler }>,
  delete_my_practice: () => import(/* @vite-ignore */ unresolved("../../src/tools/delete/delete_my_practice")) as Promise<{ handler: Handler }>,
};

/** 2026-12-09 12:00 JST */
export const DEFAULT_NOW = new Date("2026-12-09T03:00:00.000Z");

export function makeCtx(
  tables: Tables,
  now: Date = DEFAULT_NOW,
  options: { rpc?: Record<string, RpcImpl>; userId?: string } = {},
): { fake: SupabaseFake; ctx: { supabase: SupabaseClient; userId: string; now: Date } } {
  const fake = createSupabaseFake(tables, { rpc: options.rpc });
  return { fake, ctx: { supabase: fake.client as unknown as SupabaseClient, userId: options.userId ?? ME, now } };
}

export async function callTool(name: string, input: Record<string, unknown>, ctx: unknown): Promise<ToolResult> {
  const { TOOL_DEFINITIONS } = await import("../../src/tools/definitions");
  const def = (TOOL_DEFINITIONS as unknown as Array<{ name: string; inputSchema: unknown }>).find((d) => d.name === name);
  if (!def) throw new Error(`TOOL_DEFINITIONS に ${name} が無い`);
  const parsed = toZodObject(def.inputSchema).safeParse(input);
  if (!parsed.success) {
    throw new Error(`${name} の入力スキーマが、仕様上正しい入力 ${JSON.stringify(input)} を拒否した: ${parsed.error.message}`);
  }
  const loader = LOADERS[name];
  if (!loader) throw new Error(`${name} のローダーが無い`);
  const mod = await loader();
  return mod.handler(ctx, parsed.data);
}

/** /mcp と同じ経路 (findTool → validateInput → handler) で呼ぶ。入力が不正なら handler を呼ばずに検証の結果を返す */
export async function callToolRaw(name: string, input: unknown, ctx: unknown): Promise<ToolResult> {
  const { findTool } = await import("../../src/tools/definitions");
  const { validateInput } = await import("../../src/tools/common");
  const tool = findTool(name) as unknown as { definition: { inputSchema: Record<string, z.ZodType> }; handler: Handler } | undefined;
  if (!tool) throw new Error(`findTool(${name}) が見つからない (definitions.ts の TOOLS に登録する)`);
  const validated = validateInput(tool.definition.inputSchema as z.ZodRawShape, input);
  if (!validated.ok) return validated.result;
  return tool.handler(ctx, validated.data);
}

export function textOf(result: ToolResult): string {
  return (result.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n");
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 文中に token が「1つの値として」出てくるか (部分一致ではない)。
 * 前後が英数字・コロン・ピリオドなら別の値の一部とみなす (例: "1:02.34" は "11:02.345" の中では数えない)
 */
export function hasToken(text: string, token: string): boolean {
  return new RegExp(`(^|[^0-9A-Za-z:.])${escapeRegex(token)}(?![0-9A-Za-z.])`).test(text);
}

/** 内部列・個人情報のキー (仕様 4章「生の行・内部列・生年月日・性別・メールは返さない」) */
export const FORBIDDEN_KEYS = [
  "user_id",
  "style_id",
  "team_id",
  "created_by",
  "created_at",
  "updated_at",
  "created_via",
  "pool_type",
  "is_relaying",
  "video_path",
  "video_thumbnail_path",
  "image_paths",
  "google_event_id",
  "ios_calendar_event_id",
  "attendance_status",
  "entry_status",
  "birthday",
  "gender",
  "email",
];

export function collectKeys(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) {
    for (const v of value) collectKeys(v, out);
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      out.add(k);
      collectKeys(v, out);
    }
  }
  return out;
}

/** structuredContent と本文に、内部列のキー・利用者の ID・生年月日・指定した文字列が出ていないこと */
export function expectNoInternalData(result: ToolResult, mustNotAppear: string[] = []): void {
  const keys = [...collectKeys(result.structuredContent)];
  expect(keys.filter((k) => FORBIDDEN_KEYS.includes(k))).toEqual([]);
  const whole = `${JSON.stringify(result.structuredContent ?? {})}\n${textOf(result)}`;
  for (const s of mustNotAppear) {
    expect({ leaked: s, found: whole.includes(s) }).toEqual({ leaked: s, found: false });
  }
}

// 1行が1人の利用者のもの (記録・練習ログ・練習タイム・目標)。大会・練習はチームの入れ物になりうる
// (チームの練習・大会の user_id は作成者) ので、ここには入れず、他人の大会・練習が出ないことを結果で見る
const OWNED_TABLES = ["records", "practice_logs", "practice_times", "goals"];
// 共有の親 (チームの練習・大会) の下にぶら下がる、他人の行を含みうる to-many の埋め込み
const SHARED_CHILDREN: Record<string, string[]> = {
  practices: ["practice_logs"],
  competitions: ["records"],
};

function hasOwnerEq(q: RecordedQuery, column: string): boolean {
  return q.ops.some((op) => {
    if ((op.method === "eq" || op.method === "filter") && op.args[0] === column) {
      return op.method === "eq" ? op.args[1] === ME : op.args[1] === "eq" && op.args[2] === ME;
    }
    if (op.method === "match") {
      const obj = (op.args[0] ?? {}) as Record<string, unknown>;
      return obj[column] === ME;
    }
    return false;
  });
}

/**
 * A7: 1行が1人の利用者のもののテーブル (記録・練習ログ・練習タイム・目標) へのクエリには、必ず user_id = 本人 の条件が付いている。
 * チームの練習・大会の下に他人のログ・記録を埋め込むときは、埋め込み側にも user_id = 本人 が付いている。
 * split_times を直接引くときは、本人の記録の ID だけで絞っている。
 */
export function expectEveryQueryFilteredByOwner(fake: SupabaseFake, ownRecordIds: string[]): void {
  const problems: string[] = [];
  for (const q of fake.calls) {
    if (OWNED_TABLES.includes(q.table) && !hasOwnerEq(q, "user_id")) {
      problems.push(`${q.table} への問い合わせに eq("user_id", 本人) が無い: ${JSON.stringify(q.ops)}`);
    }
    if (q.table === "split_times") {
      const idOps = q.ops.filter((op) => (op.method === "in" || op.method === "eq") && op.args[0] === "record_id");
      const ids = idOps.flatMap((op) => (op.method === "in" ? (op.args[1] as unknown[]) : [op.args[1]]));
      if (idOps.length === 0 || ids.some((i) => !ownRecordIds.includes(String(i)))) {
        problems.push(`split_times を本人の記録の ID で絞っていない: ${JSON.stringify(q.ops)}`);
      }
    }
    const shared = SHARED_CHILDREN[q.table];
    if (shared && q.select) {
      for (const e of parseSelect(q.select).embeds) {
        if (!shared.includes(e.relation)) continue;
        if (!hasOwnerEq(q, `${e.alias}.user_id`) && !hasOwnerEq(q, `${e.relation}.user_id`)) {
          problems.push(`${q.table} に埋め込んだ ${e.relation} に eq("${e.alias}.user_id", 本人) が無い`);
        }
      }
    }
  }
  expect(problems).toEqual([]);
}
