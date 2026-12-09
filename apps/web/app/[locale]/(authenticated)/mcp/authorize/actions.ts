"use server";

import { redirect } from "next/navigation";

import { issueBridgeCode } from "@/lib/mcp/issueBridgeCode";
import { createAdminClient } from "@/lib/supabase-server";
import { getServerUser } from "@/lib/supabase-server-auth";

export type McpAuthorizeFormState = { error: "invalidState" | "noEmail" | "linkFailed" } | null;

/**
 * 「連携する」を押したときだけ、受け渡しコードを作って Worker の固定の /callback へ戻す (generateLink はここでだけ呼ぶ)。
 * 戻り先は環境変数の MCP_CALLBACK_URL だけで、フォームからは state しか受け取らない。
 */
export async function issueMcpBridgeCode(
  _previous: McpAuthorizeFormState,
  formData: FormData,
): Promise<McpAuthorizeFormState> {
  const user = await getServerUser();
  const callbackUrl = process.env.MCP_CALLBACK_URL;
  const secret = process.env.MCP_BRIDGE_SECRET;
  if (!user || !callbackUrl || !secret) {
    if (user) console.error("MCP_CALLBACK_URL・MCP_BRIDGE_SECRET が設定されていません");
    return { error: "linkFailed" };
  }

  const state = formData.get("state");
  const result = await issueBridgeCode(
    { user: { id: user.id, email: user.email }, state: typeof state === "string" ? state : null, now: new Date() },
    { admin: createAdminClient(), secret, callbackUrl },
  );
  if (!result.ok) return { error: result.reason === "invalid_state" ? "invalidState" : result.reason === "no_email" ? "noEmail" : "linkFailed" };
  redirect(result.redirectTo);
}
