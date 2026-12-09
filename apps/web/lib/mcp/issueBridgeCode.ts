import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { signMcpBridgeCode } from "@swim-hub/shared/utils/mcpBridgeCode";

/** 受け渡しコードの有効期間 (docs/specs/mcp-server.md 3章) */
const BRIDGE_CODE_TTL_MS = 300_000;

export type IssueBridgeCodeResult =
  | { ok: true; redirectTo: string }
  | { ok: false; reason: "invalid_state" | "no_email" | "link_failed" };

/**
 * ログイン済みの本人の token_hash を、state に束縛した短命のコードにして、
 * MCP の Worker の固定の /callback へ戻す URL を作る。戻り先は callbackUrl だけで、query に載せるのは code と state。
 * 失敗の理由に Supabase のエラー文・token_hash を含めない。
 */
export async function issueBridgeCode(
  input: {
    user: { id: string; email: string | null | undefined };
    state: string | null | undefined;
    now: Date;
  },
  deps: { admin: SupabaseClient; secret: string; callbackUrl: string },
): Promise<IssueBridgeCodeResult> {
  if (!deps.secret) {
    throw new Error("MCP_BRIDGE_SECRET が設定されていません");
  }

  const state = input.state;
  if (!state || state.trim() === "") return { ok: false, reason: "invalid_state" };
  const email = input.user.email;
  if (!email) return { ok: false, reason: "no_email" };

  let tokenHash: unknown;
  try {
    const { data, error } = await deps.admin.auth.admin.generateLink({ type: "magiclink", email });
    if (error || data.user?.id !== input.user.id) {
      console.error("MCP の受け渡しコードの発行に失敗しました (generateLink)");
      return { ok: false, reason: "link_failed" };
    }
    tokenHash = data.properties?.hashed_token;
  } catch {
    console.error("MCP の受け渡しコードの発行に失敗しました (generateLink が例外)");
    return { ok: false, reason: "link_failed" };
  }
  if (typeof tokenHash !== "string" || tokenHash === "") return { ok: false, reason: "link_failed" };

  const code = await signMcpBridgeCode(
    { tokenHash, state, expiresAt: new Date(input.now.getTime() + BRIDGE_CODE_TTL_MS) },
    deps.secret,
  );
  const redirect = new URL(deps.callbackUrl);
  redirect.search = "";
  redirect.hash = "";
  redirect.searchParams.set("code", code);
  redirect.searchParams.set("state", state);
  return { ok: true, redirectTo: redirect.toString() };
}
