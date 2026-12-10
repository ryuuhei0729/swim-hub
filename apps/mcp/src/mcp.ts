import { insufficientScope, type OAuthResourceAuth } from "@cloudflare/workers-oauth-provider";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { format } from "date-fns";
import { toZonedTime } from "date-fns-tz";
import { z } from "zod";

import { classifySessionError } from "./auth/session";
import type { Env, Props } from "./env";
import { MCP_SCOPE } from "./scope";
import { createSupabase } from "./supabase";
import { DbError, errorResult, toolInput, validateInput, type ToolResult } from "./tools/common";
import { findTool, TOOL_DEFINITIONS } from "./tools/definitions";

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

function resourceMetadataUrl(env: Env): string {
  return `${env.PUBLIC_ORIGIN}/.well-known/oauth-protected-resource/mcp`;
}

/** Supabase のセッションが失効している: 再認可に誘導する 401 */
function unauthorized(env: Env): Response {
  return new Response(JSON.stringify({ error: "invalid_token", error_description: "SwimHub のセッションが終了しました" }), {
    status: 401,
    headers: {
      "Content-Type": "application/json",
      "WWW-Authenticate": `Bearer error="invalid_token", error_description="session_ended", resource_metadata="${resourceMetadataUrl(env)}"`,
    },
  });
}

/** 通信の一時失敗: 再認可を強いない 503 */
function unavailable(): Response {
  return new Response(JSON.stringify({ error: "temporarily_unavailable" }), {
    status: 503,
    headers: { "Content-Type": "application/json", "Retry-After": "5" },
  });
}

function rpcResultResponse(id: unknown, result: ToolResult): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id, result }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

/** 上限の窓が開く時刻。分は次の1分の始まり、日は日本時間の翌日 0:00 */
function retryAtOf(limitedBy: string | null, now: Date): Date {
  if (limitedBy === "day") {
    const jstDays = Math.floor((now.getTime() + JST_OFFSET_MS) / 86_400_000);
    return new Date((jstDays + 1) * 86_400_000 - JST_OFFSET_MS);
  }
  return new Date((Math.floor(now.getTime() / 60_000) + 1) * 60_000);
}

function rateLimited(id: unknown, limitedBy: string | null, now: Date): Response {
  const retryAt = retryAtOf(limitedBy, now);
  const when = format(toZonedTime(retryAt, "Asia/Tokyo"), "M月d日 HH:mm");
  const reason = limitedBy === "day" ? "1日の呼び出し回数の上限" : "1分あたりの呼び出し回数の上限";
  return rpcResultResponse(
    id,
    errorResult("rate_limited", `${reason}に達しました。${when} (日本時間) 以降にもう一度お試しください。`, {
      retry_at: retryAt.toISOString(),
      limited_by: limitedBy,
    }),
  );
}

type JsonRpcMessage = { id?: unknown; method?: unknown };

function toolsListJson() {
  return TOOL_DEFINITIONS.map((d) => {
    const { $schema: _schema, ...inputSchema } = z.toJSONSchema(toolInput(d.inputSchema), { io: "input" }) as Record<string, unknown>;
    return {
      name: d.name,
      title: d.title,
      description: d.description,
      annotations: { ...d.annotations, title: d.title },
      inputSchema,
    };
  });
}

/** 先頭から文字数 (コードポイント) で切る。バイト数ではない */
function truncate(value: string, max: number): string {
  return [...value].slice(0, max).join("");
}

// mcp_tool_calls の CHECK (tool 64字・client_name 100字) を超えると行ごと拒否されるので、書く前に切り詰める
async function writeLog(
  supabase: SupabaseClient,
  row: { user_id: string; tool: string; client_name: string; status: "ok" | "error"; error_code: string | null; duration_ms: number },
): Promise<void> {
  const { error } = await supabase
    .from("mcp_tool_calls")
    .insert({ ...row, tool: truncate(row.tool, 64), client_name: truncate(row.client_name, 100) });
  if (error) console.error("呼び出しログを書けませんでした", error.code);
}

/** /mcp (トークン検証済みの要求)。ツールを呼ぶたびに Supabase のセッションを確かめ、レート制限を予約し、ログを残す */
export async function handleMcp(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const props = (ctx as unknown as { props: Props }).props;

  // ライブラリは scope を強制しない (requiredScopes は告知だけ)。旧 scope (mcp:read) だけの grant はここで拒否する
  const auth = (ctx as unknown as { auth?: OAuthResourceAuth }).auth;
  if (!auth || !auth.scope.includes(MCP_SCOPE)) {
    return auth ? insufficientScope(auth, [MCP_SCOPE]) : unauthorized(env);
  }

  const { error: sessionError } = await createSupabase(env).auth.getUser(props.sb.access_token);
  if (sessionError) {
    console.error("Supabase のセッションを確かめられませんでした", sessionError.name, sessionError.status);
    return classifySessionError(sessionError) === "reauth" ? unauthorized(env) : unavailable();
  }

  const supabase = createSupabase(env, props.sb.access_token);

  let parsedBody: unknown;
  if (req.method === "POST") {
    try {
      parsedBody = JSON.parse(await req.clone().text());
    } catch {
      parsedBody = undefined;
    }
  }
  const messages: JsonRpcMessage[] = Array.isArray(parsedBody) ? parsedBody : parsedBody ? [parsedBody as JsonRpcMessage] : [];
  const toolCalls = messages.filter((m) => m.method === "tools/call");
  if (toolCalls.length > 1) {
    return new Response(
      JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "ツールの呼び出しは1回ずつ送ってください" } }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
  }

  const call = toolCalls[0];
  if (call) {
    const { data, error } = await supabase.rpc("reserve_mcp_tool_call");
    if (error) {
      console.error("レート制限の予約に失敗しました", error.code);
      // 連携後に保護者にされたアカウント: 503 だと AI アプリが再試行し続けるので、ツールのエラーで返す
      if (error.code === "42501" && error.hint === "guardian_read_only") {
        return rpcResultResponse(call.id, errorResult("read_only_account", "このアカウントは閲覧専用です。保護者アカウントでは AI 連携を使えません。"));
      }
      return unavailable();
    }
    const reservation = (Array.isArray(data) ? data[0] : data) as { allowed?: boolean; limited_by?: string | null } | undefined;
    if (!reservation) return unavailable();
    if (!reservation.allowed) return rateLimited(call.id, reservation.limited_by ?? null, new Date());
  }

  async function runTool(name: string, args: unknown): Promise<ToolResult> {
    const started = Date.now();
    let result: ToolResult;
    const tool = findTool(name);
    if (!tool) {
      result = errorResult("unknown_tool", `「${name}」というツールはありません。tools/list で使えるツールを確かめてください。`);
    } else {
      const input = validateInput(tool.definition.inputSchema, args);
      if (!input.ok) {
        result = input.result;
      } else {
        try {
          result = await tool.handler({ supabase, userId: props.userId, now: new Date() }, input.data as never);
        } catch (e) {
          console.error(`ツール ${name} が失敗しました`, e instanceof DbError ? e.dbCode : e instanceof Error ? e.name : "unknown");
          result = errorResult("internal_error", "処理に失敗しました。時間をおいて、もう一度お試しください。");
        }
      }
    }
    const code = result.isError ? String((result.structuredContent as { code?: unknown } | undefined)?.code ?? "error") : null;
    ctx.waitUntil(
      writeLog(supabase, {
        user_id: props.userId,
        tool: name,
        client_name: props.clientName,
        status: result.isError ? "error" : "ok",
        error_code: code,
        duration_ms: Date.now() - started,
      }),
    );
    return result;
  }

  const server = new Server({ name: "swimhub", version: "0.1.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: toolsListJson() }));
  server.setRequestHandler(CallToolRequestSchema, async (request) =>
    runTool(request.params.name, request.params.arguments),
  );
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(req, { parsedBody });
}
