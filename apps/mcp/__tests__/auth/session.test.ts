/**
 * apps/mcp/src/auth/session.ts — classifySessionError(err): "reauth" | "retry"  (完了条件 A14 の判定部分)
 *
 * 仕様: docs/specs/mcp-server.md 3章
 *   - ツールを呼ぶたびに getUser で Supabase のセッションを確かめる。セッションが無い (AuthSessionMissingError など) なら
 *     401 (invalid_token) で再認可に誘導する。通信の一時失敗 (AuthRetryableFetchError) は 503 (再認可を強いない)
 *   - refresh も同じ考え方: Supabase が 4xx なら invalid_grant、通信失敗・5xx なら temporarily_unavailable
 *   → 4xx の認証エラーは reauth、通信失敗・5xx・正体不明は retry とする (★ 正体不明を retry に倒すのは QA の判断。
 *     一時的な障害で利用者に再ログインを強いないため。本当に失効していれば次の呼び出しで 4xx が返る)
 *
 * エラーは手で組み立てたものと、実物の supabase-js の getUser に GoTrue の応答を返させて得たものの両方で確かめる。
 */
import {
  AuthApiError,
  AuthRetryableFetchError,
  AuthSessionMissingError,
  AuthUnknownError,
  createClient,
} from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { classifySessionError } from "../../src/auth/session";

describe("classifySessionError — エラーの種類から", () => {
  it.each<[string, unknown, "reauth" | "retry"]>([
    ["AuthSessionMissingError (セッションが消えた)", new AuthSessionMissingError(), "reauth"],
    ["AuthApiError 401 bad_jwt", new AuthApiError("invalid JWT", 401, "bad_jwt"), "reauth"],
    ["AuthApiError 403 bad_jwt", new AuthApiError("invalid JWT: token is expired", 403, "bad_jwt"), "reauth"],
    ["AuthApiError 404 user_not_found (退会済み)", new AuthApiError("User not found", 404, "user_not_found"), "reauth"],
    ["AuthApiError 400 refresh_token_not_found", new AuthApiError("Invalid Refresh Token", 400, "refresh_token_not_found"), "reauth"],
    ["AuthRetryableFetchError status 0 (通信失敗)", new AuthRetryableFetchError("fetch failed", 0), "retry"],
    ["AuthRetryableFetchError 503", new AuthRetryableFetchError("Service Unavailable", 503), "retry"],
    ["AuthApiError 500", new AuthApiError("Internal Server Error", 500, "unexpected_failure"), "retry"],
    ["AuthUnknownError (JSON でない応答)", new AuthUnknownError("Unexpected token <", new SyntaxError("x")), "retry"],
    ["素の TypeError", new TypeError("fetch failed"), "retry"],
    ["null", null, "retry"],
  ])("%s → %s", (_label, err, expected) => {
    expect(classifySessionError(err)).toBe(expected);
  });
});

describe("classifySessionError — 実物の supabase-js の getUser が返すエラー", () => {
  async function errorFromGetUser(respond: () => Promise<Response>): Promise<unknown> {
    const client = createClient("https://sb.test", "anon-key", {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: () => respond() },
    });
    const { error } = await client.auth.getUser("header.payload.signature");
    return error;
  }

  const json = (status: number, body: unknown) => async () =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  it.each<[string, () => Promise<Response>, "reauth" | "retry"]>([
    ["403 session_not_found (ログアウトで失効)", json(403, { code: 403, error_code: "session_not_found", msg: "Session from session_id claim in JWT does not exist" }), "reauth"],
    ["403 bad_jwt (期限切れ)", json(403, { code: 403, error_code: "bad_jwt", msg: "invalid JWT: token is expired" }), "reauth"],
    ["404 user_not_found (退会)", json(404, { code: 404, error_code: "user_not_found", msg: "User from sub claim in JWT does not exist" }), "reauth"],
    ["502", json(502, { message: "Bad Gateway" }), "retry"],
    ["503", json(503, { message: "Service Unavailable" }), "retry"],
    ["504", json(504, { message: "Gateway Timeout" }), "retry"],
    ["500 (JSON)", json(500, { code: 500, error_code: "unexpected_failure", msg: "Internal" }), "retry"],
    ["520 (HTML)", async () => new Response("<html>origin error</html>", { status: 520, headers: { "content-type": "text/html" } }), "retry"],
    ["通信失敗 (fetch が throw)", async () => {
      throw new TypeError("fetch failed");
    }, "retry"],
  ])("%s → %s", async (_label, respond, expected) => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const err = await errorFromGetUser(respond);
    consoleError.mockRestore();
    expect(err).toBeTruthy();
    expect(classifySessionError(err)).toBe(expected);
  });
});
