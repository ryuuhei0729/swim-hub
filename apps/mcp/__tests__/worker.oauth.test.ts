/**
 * Worker (apps/mcp/src/index.ts の default export) の統合テスト — 完了条件 A14・A15 (ログと応答)・A21・A3
 *
 * 仕様: docs/specs/mcp-server.md 3章 (構成)・4章「共通」・7章 A3 / A14 / A15 / A21
 * Contract の検証方法は「統合テスト (wrangler dev)」。ここでは Worker の fetch をプロセスの中で直接呼び、
 * 本物の @cloudflare/workers-oauth-provider・MCP SDK・supabase-js を通す。差し替えるのは次の3つだけ:
 *   - OAUTH_KV … メモリの KV (fixtures/memoryKv.ts)
 *   - Supabase … globalThis.fetch に差し込んだ HTTP の代役 (fixtures/supabaseHttp.ts)
 *   - web の /mcp/authorize … 本物の signMcpBridgeCode で受け渡しコードを作る代役 (fixtures/oauthClient.ts)
 * wrangler dev での確認 (preview の実 Supabase を含む) は Phase B で手で行う。
 *
 * 前提にするもの (★ QA が決めた。Developer と合わせる):
 *   - env: OAUTH_KV・SUPABASE_URL・SUPABASE_ANON_KEY・BRIDGE_SECRET (secret) と、PUBLIC_ORIGIN・WEB_AUTHORIZE_URL・
 *     ACCESS_TTL_SECONDS (vars)。★ 公開の origin は PUBLIC_ORIGIN から取る (本番・preview・ローカルで同じコード)
 *   - ★ web へは `${WEB_AUTHORIZE_URL}?state=...` で送り、web は `/callback?code=...&state=...` で戻す
 *   - ★ 同意画面は <button name="decision" value="approve|deny">
 *   - レート制限は RPC reserve_mcp_tool_call (41 番の pgTAP と同じ)。ログは mcp_tool_calls への INSERT
 *   - ★ ログの status は成功 'ok'・失敗 'error' (40 番の pgTAP と同じ)
 *   - レート制限 (Contract 11章 裁定5): 上限なら HTTP 200 のまま isError・code "rate_limited"・★ retry_at (再試行できる時刻、
 *     ISO 8601)。★ retry_at は分なら次の1分の始まり、日なら日本時間の翌日 0:00。RPC の通信失敗は 503 で通さない。
 *     tools/list は数えない
 *   - 保護者 (裁定1): /callback で本人の JWT を付けて rpc is_guardian_account() を呼び、true なら grant を作らず
 *     「保護者アカウントでは AI 連携を使えません」を含む 4xx の HTML を返す
 *   - 同意画面 (裁定7・13章・14章): 「作成: 練習ログ・大会の記録を登録する」(PR2)・「修正: 登録済みの記録・練習を直す」
 *     「削除: 登録済みの記録・練習を消す」(PR2b)
 *   - 修正・削除ツール (PR2b・14章): 書き込みは RPC mcp_update_* / mcp_delete_* (本人の JWT) だけ。P0002 は not_found、
 *     保護者 (42501・hint guardian_read_only) は対象が見つからなくても read_only_account
 *   - 作成ツール (PR2・13章): 書き込みは RPC mcp_create_practice_log / mcp_create_competition_result (本人の JWT) だけ。
 *     Premium の判定は user_subscriptions (id = 本人) を読む。保護者の拒否 (42501・hint guardian_read_only) は read_only_account
 *   - 不正な入力 (A3) は JSON-RPC の result で isError: true、structuredContent に code (文字列) と field
 */
import OAuthProvider from "@cloudflare/workers-oauth-provider";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import worker from "../src/index";
import {
  authorizeUrl,
  BRIDGE_SECRET,
  callToolOverHttp,
  CLIENT_REDIRECT_URI,
  CLIENT_STATE,
  consent,
  CookieJar,
  exchangeCode,
  fullAuthorization,
  getCallback,
  makeEnv,
  makeRunner,
  mcpRequest,
  ORIGIN,
  parseConsentForm,
  refreshTokens,
  registerClient,
  rpcBody,
  TOKEN_HASH,
  WEB_AUTHORIZE_URL,
  webIssueCallbackUrl,
  type Env,
  type Runner,
} from "./fixtures/oauthClient";
import { createSupabaseHttp, OTHER_USER_ID, type SupabaseHttp, TEST_USER_ID } from "./fixtures/supabaseHttp";
import { GUARDIAN_ERROR } from "./fixtures/createRpcFake";

const RESOURCE_METADATA_URL = `${ORIGIN}/.well-known/oauth-protected-resource/mcp`;
const JAPANESE = /[ぁ-んァ-ヶ一-龠]/;
const READ_TOOLS = [
  "list_my_records",
  "get_my_best_times",
  "get_event_progress",
  "list_my_practices",
  "get_my_practice",
  "list_my_goals",
  "list_my_competitions",
];
const CREATE_TOOLS = ["create_practice_log", "create_competition_result"];
const UPDATE_DELETE_TOOLS = [
  "update_my_record",
  "update_my_competition",
  "update_my_practice_log",
  "update_my_practice",
  "delete_my_record",
  "delete_my_practice",
];

let env: Env;
let runner: Runner;
let http: SupabaseHttp;
let consoleOutput: string[];

beforeEach(() => {
  env = makeEnv();
  runner = makeRunner(worker as unknown as Parameters<typeof makeRunner>[0], env);
  http = createSupabaseHttp();
  vi.stubGlobal("fetch", http.fetch);
  consoleOutput = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      consoleOutput.push(args.map((a) => (a instanceof Error ? `${a.name}: ${a.message} ${a.stack ?? ""}` : typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    });
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Date だけを止める (Promise・タイマーは本物のまま。OAuth ライブラリとトークンの期限は止めた時刻で数える) */
function freezeDate(iso: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(iso));
}

function textOfResult(result: Record<string, unknown> | undefined): string {
  const content = (result?.content ?? []) as Array<{ type: string; text?: string }>;
  return content.filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n");
}

// =============================================================================
// A14: 未認証・メタデータ
// =============================================================================
describe("A14 — 未認証の応答とメタデータ", () => {
  it("トークン無しの /mcp は 401 で、WWW-Authenticate に Bearer と resource_metadata がある", async () => {
    const res = await mcpRequest(runner, null, "tools/list");
    expect(res.status).toBe(401);
    const www = res.headers.get("www-authenticate") ?? "";
    expect(www).toMatch(/^Bearer\b/);
    expect(www).toContain(`resource_metadata="${RESOURCE_METADATA_URL}"`);
  });

  it("でたらめなトークンは 401 で error=\"invalid_token\"", async () => {
    const res = await mcpRequest(runner, "not-a-real-token", "tools/list");
    expect(res.status).toBe(401);
    const www = res.headers.get("www-authenticate") ?? "";
    expect(www).toContain('error="invalid_token"');
    expect(www).toContain(`resource_metadata="${RESOURCE_METADATA_URL}"`);
  });

  it("/.well-known/oauth-protected-resource/mcp は resource が URL と一致する", async () => {
    const res = await runner.call(new Request(RESOURCE_METADATA_URL));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { resource: string; authorization_servers: string[] };
    expect(body.resource).toBe(`${ORIGIN}/mcp`);
    expect(body.authorization_servers).toContain(ORIGIN);
  });

  it("パス無しの /.well-known/oauth-protected-resource は 404", async () => {
    const res = await runner.call(new Request(`${ORIGIN}/.well-known/oauth-protected-resource`));
    expect(res.status).toBe(404);
  });

  it("/.well-known/oauth-authorization-server は S256 だけを受け付け、DCR の登録口がある", async () => {
    const res = await runner.call(new Request(`${ORIGIN}/.well-known/oauth-authorization-server`));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.issuer).toBe(ORIGIN);
    expect(body.code_challenge_methods_supported).toEqual(["S256"]);
    expect(String(body.authorization_endpoint)).toBe(`${ORIGIN}/authorize`);
    expect(String(body.token_endpoint)).toBe(`${ORIGIN}/token`);
    expect(typeof body.registration_endpoint).toBe("string");
  });

  it("PKCE の plain は拒否する (同意画面を出さない)", async () => {
    const client = await registerClient(runner);
    const url = new URL(`${ORIGIN}/authorize`);
    url.search = new URLSearchParams({
      response_type: "code", client_id: client.clientId, redirect_uri: CLIENT_REDIRECT_URI,
      code_challenge: client.verifier, code_challenge_method: "plain", state: CLIENT_STATE,
    }).toString();
    const res = await runner.call(new Request(url, { redirect: "manual" }));
    const loc = res.headers.get("location") ?? "";
    const rejected = res.status >= 400 || (res.status >= 300 && loc.includes("error="));
    expect(rejected).toBe(true);
    expect(loc.startsWith(WEB_AUTHORIZE_URL)).toBe(false);
  });
});

// =============================================================================
// 同意画面 (3章)
// =============================================================================
describe("同意画面 (/authorize)", () => {
  it("クライアント名・戻り先のホスト名・できること (読み取り・作成・修正・削除) を表示し、フレームに埋め込ませない", async () => {
    const client = await registerClient(runner, "QA Test Client");
    const jar = new CookieJar();
    const { consentHtml, consentResponse } = await consent(runner, client, jar, "approve");
    expect(consentResponse.status).toBe(200);
    expect(consentHtml).toContain("QA Test Client");
    expect(consentHtml).toContain("client.example");
    expect(consentHtml).toContain("読み取り");
    // PR2b で修正・削除ができるようになる (裁定7・14章 同意画面)。文言は 14章のとおり
    for (const line of ["作成: 練習ログ・大会の記録を登録する", "修正: 登録済みの記録・練習を直す", "削除: 登録済みの記録・練習を消す"]) {
      expect({ line, shown: consentHtml.includes(line) }).toEqual({ line, shown: true });
    }
    const xfo = consentResponse.headers.get("x-frame-options") ?? "";
    const csp = consentResponse.headers.get("content-security-policy") ?? "";
    expect(/deny/i.test(xfo) || /frame-ancestors\s+'none'/i.test(csp)).toBe(true);
  });

  it("クライアント名に HTML を入れても、そのまま埋め込まない (エスケープする)", async () => {
    const client = await registerClient(runner, '<script>alert("x")</script><img src=x onerror=alert(1)>');
    const page = await runner.call(new Request(authorizeUrl(client)));
    const html = await page.text();
    expect(html).not.toContain('<script>alert("x")</script>');
    expect(html).not.toContain("<img src=x onerror=alert(1)>");
  });

  it("許可すると web の /mcp/authorize へ state だけを付けて送る (クライアント名を query で渡さない)", async () => {
    const client = await registerClient(runner, "QA Test Client");
    const jar = new CookieJar();
    const { afterConsent, webState } = await consent(runner, client, jar, "approve");
    expect(afterConsent.status).toBeGreaterThanOrEqual(300);
    expect(afterConsent.status).toBeLessThan(400);
    const loc = new URL(afterConsent.headers.get("location") ?? "");
    expect(`${loc.origin}${loc.pathname}`).toBe(WEB_AUTHORIZE_URL);
    expect([...loc.searchParams.keys()]).toEqual(["state"]);
    expect(webState).toBeTruthy();
    expect(loc.href).not.toContain("QA");
  });

  it("拒否するとクライアントへ error=access_denied で戻し、web へは送らない", async () => {
    const client = await registerClient(runner);
    const jar = new CookieJar();
    const { afterConsent } = await consent(runner, client, jar, "deny");
    const loc = afterConsent.headers.get("location") ?? "";
    expect(loc.startsWith(CLIENT_REDIRECT_URI)).toBe(true);
    expect(new URL(loc).searchParams.get("error")).toBe("access_denied");
    expect(loc.startsWith(WEB_AUTHORIZE_URL)).toBe(false);
  });
});

// =============================================================================
// 認可の通し・トークンの寿命・ツールの呼び出し
// =============================================================================
describe("認可を通したあとのツール呼び出し", () => {
  it("Worker が anon キーで verifyOtp し、受け渡しコードの token_hash を使う", async () => {
    await fullAuthorization(runner);
    const verify = http.calls.filter((c) => c.path === "/auth/v1/verify");
    expect(verify).toHaveLength(1);
    expect(verify[0]?.body).toMatchObject({ token_hash: TOKEN_HASH, type: "magiclink" });
    expect(verify[0]?.headers.apikey).toBe("qa-anon-key");
  });

  it("アクセストークンの寿命は min(3000秒, Supabase の JWT の残り - 30秒) — 残り 3600秒なら 3000", async () => {
    const { tokens } = await fullAuthorization(runner);
    expect(tokens.expires_in).toBe(3000);
  });

  it("Supabase の JWT の残りが 600秒なら 570秒前後 (残り - 30)", async () => {
    http.behavior.sessionTtlSeconds = 600;
    const { tokens } = await fullAuthorization(runner);
    expect(tokens.expires_in).toBeGreaterThanOrEqual(568);
    expect(tokens.expires_in).toBeLessThanOrEqual(570);
  });

  it("tools/list は読み取りツール 7本を、title と annotations つきで返す (A1)", async () => {
    const { tokens } = await fullAuthorization(runner);
    const res = await mcpRequest(runner, tokens.access_token, "tools/list");
    expect(res.status).toBe(200);
    const body = await rpcBody(res);
    const tools = (body.result?.tools ?? []) as Array<{ name: string; title?: string; annotations?: Record<string, unknown> }>;
    for (const name of READ_TOOLS) {
      const t = tools.find((x) => x.name === name);
      expect(t, name).toBeTruthy();
      expect(t?.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, openWorldHint: false });
      expect(typeof (t?.title ?? t?.annotations?.title)).toBe("string");
    }
  });

  it("tools/list は作成ツール 2本を readOnlyHint: false・destructiveHint: false で返す (A1)", async () => {
    const { tokens } = await fullAuthorization(runner);
    const body = await rpcBody(await mcpRequest(runner, tokens.access_token, "tools/list"));
    const tools = (body.result?.tools ?? []) as Array<{ name: string; title?: string; annotations?: Record<string, unknown>; inputSchema?: Record<string, unknown> }>;
    for (const name of CREATE_TOOLS) {
      const t = tools.find((x) => x.name === name);
      expect(t, name).toBeTruthy();
      expect(t?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, openWorldHint: false });
      expect(typeof (t?.title ?? t?.annotations?.title)).toBe("string");
      expect(t?.inputSchema?.required).toContain("request_id");
    }
  });

  it("ツールを呼ぶたびに getUser でセッションを確かめ、レート制限を予約し、ログを1行書く", async () => {
    const { tokens } = await fullAuthorization(runner);
    const before = http.count("/auth/v1/user");
    const { status, body } = await callToolOverHttp(runner, tokens.access_token, "list_my_records", {});
    await runner.drain();
    expect(status).toBe(200);
    expect(body?.result?.isError ?? false).toBe(false);
    expect(http.count("/auth/v1/user")).toBe(before + 1);
    const getUser = http.calls.filter((c) => c.path === "/auth/v1/user").at(-1);
    expect(getUser?.headers.authorization).toMatch(/^Bearer .*SBSECRETACCESS/);
    expect(http.count("/rest/v1/rpc/reserve_mcp_tool_call")).toBe(1);
    const logs = http.logRows();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ user_id: TEST_USER_ID, tool: "list_my_records", client_name: "QA Test Client", status: "ok" });
    expect(logs[0]?.error_code ?? null).toBeNull();
    expect(typeof logs[0]?.duration_ms).toBe("number");
  });

  it("ログには本文 (入力・タイム・メモ) を入れない — 列は仕様の6つ (と created_at) だけ", async () => {
    const { tokens } = await fullAuthorization(runner);
    await callToolOverHttp(runner, tokens.access_token, "list_my_records", { style: "Br", distance: 100, pool: "25m", from: "2026-01-01" });
    await runner.drain();
    for (const row of http.logRows()) {
      expect(Object.keys(row).filter((k) => !["user_id", "tool", "client_name", "status", "error_code", "duration_ms", "created_at"].includes(k))).toEqual([]);
      expect(JSON.stringify(row)).not.toContain("2026-01-01");
    }
  });

  it("Supabase へのデータの問い合わせは本人の JWT で行う (service_role も anon のままも使わない)", async () => {
    const { tokens } = await fullAuthorization(runner);
    await callToolOverHttp(runner, tokens.access_token, "list_my_records", {});
    const rest = http.calls.filter((c) => c.path.startsWith("/rest/v1/"));
    expect(rest.length).toBeGreaterThan(0);
    for (const c of rest) expect(c.headers.authorization).toMatch(/^Bearer .*SBSECRETACCESS/);
  });
});

// =============================================================================
// A14: Supabase のセッションの失効 (401) と通信の一時失敗 (503)
// =============================================================================
describe("A14 — セッションの失効と一時失敗", () => {
  it.each(["session_missing", "bad_jwt"] as const)("getUser が %s なら 401 + error=\"invalid_token\" + resource_metadata", async (b) => {
    const { tokens } = await fullAuthorization(runner);
    http.behavior.getUser = b;
    const { res } = await callToolOverHttp(runner, tokens.access_token, "list_my_records", {});
    expect(res.status).toBe(401);
    const www = res.headers.get("www-authenticate") ?? "";
    expect(www).toMatch(/^Bearer\b/);
    expect(www).toContain('error="invalid_token"');
    expect(www).toContain(`resource_metadata="${RESOURCE_METADATA_URL}"`);
    expect(http.dataQueries()).toEqual([]);
  });

  it.each(["network", "502", "503"] as const)("getUser が %s なら 503 (再認可を強いない)", async (b) => {
    const { tokens } = await fullAuthorization(runner);
    http.behavior.getUser = b;
    const { res } = await callToolOverHttp(runner, tokens.access_token, "list_my_records", {});
    expect(res.status).toBe(503);
    expect(res.headers.get("www-authenticate") ?? "").not.toContain("invalid_token");
    expect(http.dataQueries()).toEqual([]);
  });

  it("refresh: Supabase の refreshSession が成功すれば新しいトークンで呼べ、新しい Supabase の refresh token が次に使われる", async () => {
    const { client, tokens } = await fullAuthorization(runner);
    const r1 = await refreshTokens(runner, client, tokens.refresh_token);
    expect(r1.status).toBe(200);
    const t1 = (await r1.json()) as { access_token: string; refresh_token: string };
    const sent1 = http.calls.filter((c) => c.path === "/auth/v1/token").at(-1)?.body as { refresh_token?: string };
    expect(sent1.refresh_token).toBe("SBSECRETREFRESH1xyz");

    const { status } = await callToolOverHttp(runner, t1.access_token, "list_my_records", {});
    expect(status).toBe(200);
    expect(http.calls.filter((c) => c.path === "/auth/v1/user").at(-1)?.headers.authorization).toContain("SBSECRETACCESS2");

    const r2 = await refreshTokens(runner, client, t1.refresh_token);
    expect(r2.status).toBe(200);
    const sent2 = http.calls.filter((c) => c.path === "/auth/v1/token").at(-1)?.body as { refresh_token?: string };
    expect(sent2.refresh_token).toBe("SBSECRETREFRESH2xyz");
  });

  it.each(["invalid", "already_used"] as const)("refresh: Supabase が 4xx (%s) なら invalid_grant", async (b) => {
    const { client, tokens } = await fullAuthorization(runner);
    http.behavior.refresh = b;
    const res = await refreshTokens(runner, client, tokens.refresh_token);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_grant");
  });

  it.each(["503", "network"] as const)("refresh: Supabase が %s なら temporarily_unavailable (503)", async (b) => {
    const { client, tokens } = await fullAuthorization(runner);
    http.behavior.refresh = b;
    const res = await refreshTokens(runner, client, tokens.refresh_token);
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toBe("temporarily_unavailable");
  });
});

// =============================================================================
// レート制限 (A13 の Worker 側)
// =============================================================================
describe("レート制限 (裁定5)", () => {
  async function limited(nowIso: string, limitedBy: "minute" | "day") {
    freezeDate(nowIso);
    const { tokens } = await fullAuthorization(runner);
    http.behavior.rateLimit = { allowed: false, limited_by: limitedBy };
    const { res, body } = await callToolOverHttp(runner, tokens.access_token, "list_my_records", {});
    return { res, result: body?.result };
  }

  it("1分の上限: HTTP 200 のまま isError・code rate_limited・日本語の説明で返し、データを読みに行かない", async () => {
    const { res, result } = await limited("2026-12-09T03:00:20.000Z", "minute");
    expect(res.status).toBe(200);
    expect(result?.isError).toBe(true);
    const sc = (result?.structuredContent ?? {}) as Record<string, unknown>;
    expect(sc.code).toBe("rate_limited");
    expect(textOfResult(result)).toMatch(JAPANESE);
    expect(http.dataQueries()).toEqual([]);
  });

  it("1分の上限: retry_at は次の1分の始まり (03:00:20Z → 03:01:00Z)", async () => {
    const { result } = await limited("2026-12-09T03:00:20.000Z", "minute");
    const sc = (result?.structuredContent ?? {}) as Record<string, unknown>;
    expect(typeof sc.retry_at).toBe("string");
    expect(Date.parse(String(sc.retry_at))).toBe(Date.parse("2026-12-09T03:01:00.000Z"));
  });

  it.each([
    ["JST 12/9 12:00", "2026-12-09T03:00:00.000Z", "2026-12-09T15:00:00.000Z"],
    ["JST 12/9 23:59:30", "2026-12-09T14:59:30.000Z", "2026-12-09T15:00:00.000Z"],
    ["JST 12/10 00:00:10 (UTC ではまだ 12/9)", "2026-12-09T15:00:10.000Z", "2026-12-10T15:00:00.000Z"],
    ["JST 12/10 08:59 (UTC ではまだ 12/9)", "2026-12-09T23:59:00.000Z", "2026-12-10T15:00:00.000Z"],
  ])("1日の上限: %s の retry_at は日本時間の翌日 0:00", async (_label, now, expected) => {
    const { res, result } = await limited(now, "day");
    expect(res.status).toBe(200);
    const sc = (result?.structuredContent ?? {}) as Record<string, unknown>;
    expect(sc.code).toBe("rate_limited");
    expect(Date.parse(String(sc.retry_at))).toBe(Date.parse(expected));
  });

  it("予約の RPC に届かなければ 503 で、制限を通さない (データを読みに行かない)", async () => {
    const { tokens } = await fullAuthorization(runner);
    http.behavior.rateLimit = "network";
    const { res } = await callToolOverHttp(runner, tokens.access_token, "list_my_records", {});
    expect(res.status).toBe(503);
    expect(http.dataQueries()).toEqual([]);
  });

  it("tools/list は数えない (予約の RPC を呼ばない)", async () => {
    const { tokens } = await fullAuthorization(runner);
    const res = await mcpRequest(runner, tokens.access_token, "tools/list");
    expect(res.status).toBe(200);
    expect(http.count("/rest/v1/rpc/reserve_mcp_tool_call")).toBe(0);
  });

  it("tools/list は上限に達していても返る", async () => {
    const { tokens } = await fullAuthorization(runner);
    http.behavior.rateLimit = { allowed: false, limited_by: "day" };
    const res = await mcpRequest(runner, tokens.access_token, "tools/list");
    expect(res.status).toBe(200);
    expect(((await rpcBody(res)).result?.tools as unknown[] | undefined)?.length).toBeGreaterThan(0);
  });
});

// =============================================================================
// 呼び出しログの切り詰め (Phase B 問題2 の PM 裁定)
//   DB の CHECK (client_name ≤ 100 字・tool ≤ 64 字) は緩めず、Worker が書く前に先頭から切り詰める。
//   字数は文字で数える (バイト数ではない)。★ QA の解釈: Postgres の char_length と同じくコードポイントで数え、
//   サロゲートペア (絵文字) を途中で切らない (切ると不正な文字列になり、DB が行を拒否する)
//   スタブは CHECK を再現し、通った行だけを storedLogRows() に残す
// =============================================================================
describe("呼び出しログの切り詰め (問題2)", () => {
  const NAME_100 = `${"スイム".repeat(33)}Z`; // 99 + 1 = 100 字
  const NAME_100_EMOJI = `${"a".repeat(99)}🏊`; // 100 字 (UTF-16 では 101 単位。100 字目が絵文字)
  const TOOL_64 = `${"ツール".repeat(21)}x`; // 63 + 1 = 64 字

  async function callAs(clientName: string, tool: string) {
    const client = await registerClient(runner, clientName);
    const jar = new CookieJar();
    const c = await consent(runner, client, jar);
    const cb = await getCallback(runner, await webIssueCallbackUrl(c.webState ?? ""), jar);
    const code = new URL(cb.headers.get("location") ?? "").searchParams.get("code") ?? "";
    const tokens = (await (await exchangeCode(runner, client, code)).json()) as { access_token: string };
    const { status, body } = await callToolOverHttp(runner, tokens.access_token, tool, {});
    await runner.drain();
    return { status, body };
  }

  it("前提: 用意した文字列の字数", () => {
    expect([...NAME_100].length).toBe(100);
    expect([...NAME_100_EMOJI].length).toBe(100);
    expect(NAME_100_EMOJI.length).toBe(101);
    expect([...TOOL_64].length).toBe(64);
  });

  it("144 字 (マルチバイトを含む) のクライアント名は先頭 100 字にして、ログを1行書く", async () => {
    const { status } = await callAs(`${NAME_100}${"超過分のクライアント名".repeat(4)}XXXX`, "list_my_records");
    expect(status).toBe(200);
    const rows = http.storedLogRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ tool: "list_my_records", client_name: NAME_100, status: "ok" });
  });

  it("100 字目が絵文字でも途中で切らず、先頭 100 字 (コードポイント) にする", async () => {
    await callAs(`${NAME_100_EMOJI}${"🏊".repeat(5)}`, "list_my_records");
    const rows = http.storedLogRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.client_name).toBe(NAME_100_EMOJI);
  });

  it("100 字ちょうどのクライアント名はそのまま", async () => {
    await callAs(NAME_100, "list_my_records");
    const rows = http.storedLogRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.client_name).toBe(NAME_100);
  });

  it("80 字の未知のツール名は先頭 64 字にして、エラーのログを1行書く (ツールの応答は unknown_tool のまま)", async () => {
    const { status, body } = await callAs("QA Test Client", `${TOOL_64}${"y".repeat(16)}`);
    expect(status).toBe(200);
    expect(body?.result?.isError).toBe(true);
    expect((body?.result?.structuredContent as Record<string, unknown>)?.code).toBe("unknown_tool");
    const rows = http.storedLogRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ tool: TOOL_64, client_name: "QA Test Client", status: "error", error_code: "unknown_tool" });
  });

  it("64 字ちょうどのツール名はそのまま", async () => {
    await callAs("QA Test Client", TOOL_64);
    const rows = http.storedLogRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.tool).toBe(TOOL_64);
  });

  it("短い名前は変えない (切り詰めが既存のログを変えない)", async () => {
    await callAs("QA Test Client", "list_my_records");
    expect(http.storedLogRows()).toEqual([
      expect.objectContaining({ tool: "list_my_records", client_name: "QA Test Client", status: "ok", error_code: null }),
    ]);
  });
});

// =============================================================================
// A3: 読み取りの入力が不正なら、直し方つきの isError (MCP を通して、SDK の検証を含めて見る)
// =============================================================================
describe("A3 — 不正な入力 (読み取り)", () => {
  const RAW_ERROR = /PGRST|violates|syntax error|ZodError|invalid_type|Expected |Invalid input|relation "|42501|23514/;

  async function expectFriendlyError(name: string, args: Record<string, unknown>, fields: string[], mustMention: string[] = []) {
    const { tokens } = await fullAuthorization(runner);
    const { status, body } = await callToolOverHttp(runner, tokens.access_token, name, args);
    await runner.drain();
    expect(status).toBe(200);
    const result = body?.result;
    expect(result?.isError).toBe(true);
    const sc = (result?.structuredContent ?? {}) as Record<string, unknown>;
    expect(typeof sc.code).toBe("string");
    expect(String(sc.code).length).toBeGreaterThan(0);
    expect(fields).toContain(sc.field);
    const text = textOfResult(result);
    expect(text).toMatch(JAPANESE);
    expect(text).not.toMatch(RAW_ERROR);
    for (const word of mustMention) expect({ word, found: text.includes(word) }).toEqual({ word, found: true });
    // 不正な入力ではデータを読みに行かない
    expect(http.dataQueries()).toEqual([]);
    // 失敗もログに残し、error_code はツールの返した code
    const log = http.logRows().at(-1);
    expect(log).toMatchObject({ tool: name, status: "error", error_code: sc.code });
  }

  it("存在しない種目と距離の組み合わせ (50m IM)", () => expectFriendlyError("list_my_records", { style: "IM", distance: 50 }, ["distance", "style"]));
  it("存在しない種目と距離の組み合わせ (400m Br)", () =>
    expectFriendlyError("get_event_progress", { style: "Br", distance: 400, pool: "25m" }, ["distance", "style"]));
  it("styles に無い距離 (75m Fr)", () => expectFriendlyError("list_my_records", { style: "Fr", distance: 75 }, ["distance"]));
  it("種目の略称が不正 (Freestyle) — 使える値を示す", () =>
    expectFriendlyError("list_my_records", { style: "Freestyle" }, ["style"], ["Fr", "Br", "Ba", "Fly", "IM"]));
  it("水路が不正 (25) — 使える値を示す", () => expectFriendlyError("list_my_records", { pool: "25" }, ["pool"], ["25m", "50m"]));
  it("存在しない日付 (2026-02-30)", () => expectFriendlyError("list_my_records", { from: "2026-02-30" }, ["from"]));
  it("日付の形が違う (2026/12/01)", () =>
    expectFriendlyError("list_my_practices", { from: "2026/12/01", to: "2026-12-31" }, ["from"]));
  it("from が to より後", () =>
    expectFriendlyError("list_my_practices", { from: "2026-12-31", to: "2026-12-01" }, ["from", "to"]));
  it("limit が上限 (50) を超える", () => expectFriendlyError("list_my_records", { limit: 51 }, ["limit"]));
  it("limit が 0", () => expectFriendlyError("list_my_records", { limit: 0 }, ["limit"]));
  it("limit が負数", () => expectFriendlyError("list_my_records", { limit: -1 }, ["limit"]));
  it("必須の水路が無い (get_event_progress)", () =>
    expectFriendlyError("get_event_progress", { style: "Br", distance: 100 }, ["pool"]));
  it("practice_id が UUID でない", () => expectFriendlyError("get_my_practice", { practice_id: "abc" }, ["practice_id"]));
  it("目標の status が不正", () => expectFriendlyError("list_my_goals", { status: "done" }, ["status"]));
  it("壊れたカーソル", () => expectFriendlyError("list_my_records", { cursor: "%%%not-a-cursor%%%" }, ["cursor"]));

  // R10 (Contract 12章): list_my_competitions の limit は 1〜50
  it("list_my_competitions の limit が上限 (50) を超える", () =>
    expectFriendlyError("list_my_competitions", { limit: 51 }, ["limit"]));
  it("list_my_competitions の limit が 0", () => expectFriendlyError("list_my_competitions", { limit: 0 }, ["limit"]));

  // R9 (Contract 12章): 知らない入力キーを黙って捨てず invalid_input (捨てると絞り込まれていない結果を返す)
  it("知らない入力キー (course) は invalid_input で、その名前を field と本文に出す", () =>
    expectFriendlyError("list_my_records", { style: "Fr", course: "50m" }, ["course"], ["course"]));
  it.each([
    ["list_my_records", {}],
    ["get_my_best_times", {}],
    ["get_event_progress", { style: "Br", distance: 100, pool: "25m" }],
    ["list_my_practices", { from: "2026-12-01", to: "2026-12-31" }],
    ["get_my_practice", { practice_id: "00000000-0000-4000-8000-000000000001" }],
    ["list_my_goals", {}],
    ["list_my_competitions", {}],
  ] as Array<[string, Record<string, unknown>]>)("%s も知らない入力キー (pool_type) を拒否する", (name, args) =>
    expectFriendlyError(name, { ...args, pool_type: 0 }, ["pool_type"]));
});

// =============================================================================
// PR2: 作成ツールを /mcp で呼ぶ (Contract 13章)
// =============================================================================
const PRACTICE_ARGS = {
  request_id: "aaaaaaaa-0000-4000-8000-000000000001",
  date: "2026-12-09",
  title: "朝練",
  logs: [{ style: "Fr", distance: 100, rep_count: 2, set_count: 1, note: "ハード", times: ["1:10.12", "1:11.00"] }],
};
const COMPETITION_ARGS = {
  request_id: "aaaaaaaa-0000-4000-8000-000000000002",
  competition: { title: "冬季公認記録会", date: "2026-12-06", pool: "25m" },
  results: [{ style: "Br", distance: 100, time: "1:02.34", note: "後半バテた" }],
};

describe("作成ツール (/mcp を通す)", () => {
  it.each([
    ["create_practice_log", PRACTICE_ARGS, "/rest/v1/rpc/mcp_create_practice_log"],
    ["create_competition_result", COMPETITION_ARGS, "/rest/v1/rpc/mcp_create_competition_result"],
  ] as Array<[string, Record<string, unknown>, string]>)("%s は本人の JWT で RPC を1回呼んで保存し、ログに ok を1行書く", async (name, args, path) => {
    const { tokens } = await fullAuthorization(runner);
    const { status, body } = await callToolOverHttp(runner, tokens.access_token, name, args);
    await runner.drain();
    expect(status).toBe(200);
    expect(body?.result?.isError ?? false).toBe(false);
    expect((body?.result?.structuredContent as Record<string, unknown> | undefined)?.already_saved).toBe(false);
    const rpc = http.createRpcCalls();
    expect(rpc.map((c) => c.path)).toEqual([path]);
    expect(rpc[0]?.headers.authorization).toMatch(/^Bearer .*SBSECRETACCESS/);
    expect(Object.keys((rpc[0]?.body ?? {}) as Record<string, unknown>)).toEqual(["p_payload"]);
    expect(http.tableWrites()).toEqual([]);
    const logs = http.logRows();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ user_id: TEST_USER_ID, tool: name, status: "ok" });
    expect(logs[0]?.error_code ?? null).toBeNull();
  });

  it("ログには作成の本文 (タイム・メモ・大会名) を入れない", async () => {
    const { tokens } = await fullAuthorization(runner);
    await callToolOverHttp(runner, tokens.access_token, "create_practice_log", PRACTICE_ARGS);
    await callToolOverHttp(runner, tokens.access_token, "create_competition_result", COMPETITION_ARGS);
    await runner.drain();
    // 2本とも保存まで通ったうえで (空振りの ok ではない) 本文が無いこと
    expect(http.logRows().map((r) => [r.tool, r.status])).toEqual([["create_practice_log", "ok"], ["create_competition_result", "ok"]]);
    const logs = JSON.stringify(http.logRows());
    for (const s of ["1:10.12", "70.12", "ハード", "1:02.34", "62.34", "後半バテた", "冬季公認記録会", "朝練"]) {
      expect({ s, found: logs.includes(s) }).toEqual({ s, found: false });
    }
  });

  it("保護者 (RPC が 42501・hint guardian_read_only で拒否) は read_only_account で「このアカウントは閲覧専用です」", async () => {
    const { tokens } = await fullAuthorization(runner);
    http.behavior.createRpc = { status: 403, error: GUARDIAN_ERROR };
    const { status, body } = await callToolOverHttp(runner, tokens.access_token, "create_practice_log", PRACTICE_ARGS);
    await runner.drain();
    expect(status).toBe(200);
    expect(body?.result?.isError).toBe(true);
    const sc = (body?.result?.structuredContent ?? {}) as Record<string, unknown>;
    expect(sc.code).toBe("read_only_account");
    const text = textOfResult(body?.result);
    expect(text).toContain("このアカウントは閲覧専用です");
    expect(text).not.toMatch(/42501|guardian|read-only/);
    expect(http.logRows().at(-1)).toMatchObject({ tool: "create_practice_log", status: "error", error_code: "read_only_account" });
  });

  it("無料で 19件のタイムは plan_limit で、RPC を呼ばない (user_subscriptions を本人の id で読む)", async () => {
    const { tokens } = await fullAuthorization(runner);
    const args = { ...PRACTICE_ARGS, logs: [{ style: "Fr", distance: 50, rep_count: 19, set_count: 1, times: Array.from({ length: 19 }, () => "31.00") }] };
    const { body } = await callToolOverHttp(runner, tokens.access_token, "create_practice_log", args);
    await runner.drain();
    expect(body?.result?.isError).toBe(true);
    expect((body?.result?.structuredContent as Record<string, unknown> | undefined)?.code).toBe("plan_limit");
    expect(http.createRpcCalls()).toEqual([]);
    const sub = http.calls.filter((c) => c.path === "/rest/v1/user_subscriptions");
    expect(sub.length).toBeGreaterThanOrEqual(1);
    for (const c of sub) {
      expect(new URLSearchParams(c.search).get("id")).toBe(`eq.${TEST_USER_ID}`);
      expect(c.headers.authorization).toMatch(/^Bearer .*SBSECRETACCESS/);
    }
    expect(http.logRows().at(-1)).toMatchObject({ tool: "create_practice_log", status: "error", error_code: "plan_limit" });
  });

  it("Premium なら 19件のタイムも RPC で保存する", async () => {
    const { tokens } = await fullAuthorization(runner);
    http.behavior.subscription = { plan: "premium", status: "active", premium_expires_at: null };
    const args = { ...PRACTICE_ARGS, logs: [{ style: "Fr", distance: 50, rep_count: 19, set_count: 1, times: Array.from({ length: 19 }, () => "31.00") }] };
    const { body } = await callToolOverHttp(runner, tokens.access_token, "create_practice_log", args);
    expect(body?.result?.isError ?? false).toBe(false);
    expect(http.createRpcCalls()).toHaveLength(1);
  });

  it("RPC に届かなければ (通信失敗) 生のエラーを返さず、書けたことにもしない", async () => {
    const { tokens } = await fullAuthorization(runner);
    http.behavior.createRpc = "network";
    const { status, body } = await callToolOverHttp(runner, tokens.access_token, "create_practice_log", PRACTICE_ARGS);
    await runner.drain();
    expect(http.createRpcCalls().length).toBeGreaterThanOrEqual(1);
    expect((body?.result?.structuredContent as Record<string, unknown> | undefined)?.code).not.toBe("unknown_tool");
    if (status === 200) {
      expect(body?.result?.isError).toBe(true);
      expect(textOfResult(body?.result)).toMatch(JAPANESE);
      expect(textOfResult(body?.result)).not.toMatch(/fetch failed|TypeError/);
    } else {
      expect(status).toBe(503);
    }
  });
});

describe("A3 — 不正な入力 (作成。/mcp を通して)", () => {
  async function expectInvalid(name: string, args: Record<string, unknown>, field: string) {
    const { tokens } = await fullAuthorization(runner);
    const { status, body } = await callToolOverHttp(runner, tokens.access_token, name, args);
    await runner.drain();
    expect(status).toBe(200);
    expect(body?.result?.isError).toBe(true);
    const sc = (body?.result?.structuredContent ?? {}) as Record<string, unknown>;
    expect(sc.code).toBe("invalid_input");
    const f = String(sc.field ?? "");
    expect({ f, ok: f === field || f.startsWith(`${field}.`) || f.startsWith(`${field}[`) }).toEqual({ f, ok: true });
    const text = textOfResult(body?.result);
    expect(text).toMatch(JAPANESE);
    expect(text).not.toMatch(/PGRST|violates|ZodError|invalid_type|Expected |Invalid input/);
    // 不正な入力では書かない
    expect(http.createRpcCalls()).toEqual([]);
    expect(http.tableWrites()).toEqual([]);
    expect(http.logRows().at(-1)).toMatchObject({ tool: name, status: "error", error_code: "invalid_input" });
  }

  it("知らない入力キー (user_id) を拒否する", () => expectInvalid("create_practice_log", { ...PRACTICE_ARGS, user_id: "22222222-2222-4222-8222-222222222222" }, "user_id"));
  it("タイムの略記 (31-2) を拒否する", () =>
    expectInvalid("create_practice_log", { ...PRACTICE_ARGS, logs: [{ style: "Fr", distance: 50, rep_count: 1, set_count: 1, times: ["31-2"] }] }, "logs"));
  it("存在しない種目と距離の組み合わせ (50m IM) を拒否する", () =>
    expectInvalid("create_competition_result", { ...COMPETITION_ARGS, results: [{ style: "IM", distance: 50, time: "30.00" }] }, "results"));
  it("結果の中の知らない入力キー (pool) を拒否する", () =>
    expectInvalid("create_competition_result", { ...COMPETITION_ARGS, results: [{ style: "Br", distance: 100, time: "1:02.34", pool: "50m" }] }, "results"));
  it("request_id が無い", () => expectInvalid("create_competition_result", { competition: COMPETITION_ARGS.competition, results: COMPETITION_ARGS.results }, "request_id"));
});

// =============================================================================
// PR2b: 修正・削除ツールを /mcp で呼ぶ (Contract 14章)
//   supabaseHttp のデータの表の GET は空を返す (本人の行が無い)。Worker が RPC の前に対象を読んでも、
//   保護者は not_found ではなく read_only_account になること (A9) をここでも見る
// =============================================================================
const SOME_ID = "aaaaaaaa-0000-4000-8000-0000000000aa";
const UPDATE_DELETE_ARGS: Array<[string, Record<string, unknown>, string]> = [
  ["update_my_record", { record_id: SOME_ID, time: "1:02.45" }, "/rest/v1/rpc/mcp_update_record"],
  ["update_my_competition", { competition_id: SOME_ID, pool: "50m" }, "/rest/v1/rpc/mcp_update_competition"],
  ["update_my_practice_log", { practice_log_id: SOME_ID, note: "直したメモ" }, "/rest/v1/rpc/mcp_update_practice_log"],
  ["update_my_practice", { practice_id: SOME_ID, title: "夕練" }, "/rest/v1/rpc/mcp_update_practice"],
  ["delete_my_record", { record_id: SOME_ID }, "/rest/v1/rpc/mcp_delete_record"],
  ["delete_my_practice", { practice_id: SOME_ID }, "/rest/v1/rpc/mcp_delete_practice"],
];

describe("修正・削除ツール (/mcp を通す)", () => {
  it("tools/list に 6本があり、注釈が readOnlyHint: false・destructiveHint: true のまま届く", async () => {
    const { tokens } = await fullAuthorization(runner);
    const body = await rpcBody(await mcpRequest(runner, tokens.access_token, "tools/list"));
    const tools = (body.result?.tools ?? []) as Array<{ name: string; annotations?: Record<string, unknown> }>;
    for (const name of UPDATE_DELETE_TOOLS) {
      const tool = tools.find((t) => t.name === name);
      expect({ name, annotations: tool?.annotations }).toMatchObject({
        name,
        annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
      });
    }
  });

  it.each(UPDATE_DELETE_ARGS)("%s: 保護者 (RPC が 42501・hint guardian_read_only) は、対象が見つからなくても read_only_account", async (name, args) => {
    const { tokens } = await fullAuthorization(runner);
    http.behavior.isGuardian = true;
    http.behavior.updateRpc = { status: 403, error: GUARDIAN_ERROR };
    const { status, body } = await callToolOverHttp(runner, tokens.access_token, name, args);
    await runner.drain();
    expect(status).toBe(200);
    expect(body?.result?.isError).toBe(true);
    expect((body?.result?.structuredContent as Record<string, unknown> | undefined)?.code).toBe("read_only_account");
    const text = textOfResult(body?.result);
    expect(text).toContain("このアカウントは閲覧専用です");
    expect(text).not.toMatch(/42501|guardian|read-only/);
    expect(http.tableWrites()).toEqual([]);
    expect(http.logRows().at(-1)).toMatchObject({ tool: name, status: "error", error_code: "read_only_account" });
  });

  it.each(UPDATE_DELETE_ARGS)("%s: 見つからない (RPC が P0002) は not_found で、生のエラーを返さない", async (name, args, path) => {
    const { tokens } = await fullAuthorization(runner);
    const { status, body } = await callToolOverHttp(runner, tokens.access_token, name, args);
    await runner.drain();
    expect(status).toBe(200);
    expect(body?.result?.isError).toBe(true);
    const sc = (body?.result?.structuredContent ?? {}) as Record<string, unknown>;
    expect(sc.code).toBe("not_found");
    const text = textOfResult(body?.result);
    expect(text).toMatch(JAPANESE);
    expect(text).not.toMatch(/P0002|no_data_found|not_found|PGRST/);
    expect(http.tableWrites()).toEqual([]);
    // RPC を呼んだなら、本人の JWT で p_payload だけを渡している
    for (const c of http.updateRpcCalls()) {
      expect(c.path).toBe(path);
      expect(c.headers.authorization).toMatch(/^Bearer .*SBSECRETACCESS/);
      expect(Object.keys((c.body ?? {}) as Record<string, unknown>)).toEqual(["p_payload"]);
    }
    expect(http.logRows().at(-1)).toMatchObject({ tool: name, status: "error", error_code: "not_found" });
  });

  it("ログには修正の本文 (メモ・タイトル) を入れない", async () => {
    const { tokens } = await fullAuthorization(runner);
    await callToolOverHttp(runner, tokens.access_token, "update_my_practice_log", { practice_log_id: SOME_ID, note: "秘密のメモ" });
    await callToolOverHttp(runner, tokens.access_token, "update_my_practice", { practice_id: SOME_ID, title: "秘密の練習名" });
    await runner.drain();
    // 2本ともツールとして動いた (unknown_tool の空振りではない) うえで、本文が無いこと
    expect(http.logRows().map((r) => [r.tool, r.error_code])).toEqual([
      ["update_my_practice_log", "not_found"],
      ["update_my_practice", "not_found"],
    ]);
    const logs = JSON.stringify(http.logRows());
    for (const s of ["秘密のメモ", "秘密の練習名", SOME_ID]) expect({ s, found: logs.includes(s) }).toEqual({ s, found: false });
  });

  it.each([
    ["update_my_record", { record_id: SOME_ID }, null],
    ["update_my_record", { record_id: SOME_ID, time: "31-2" }, "time"],
    ["update_my_record", { record_id: SOME_ID, user_id: "22222222-2222-4222-8222-222222222222", note: "x" }, "user_id"],
    ["delete_my_record", { record_id: SOME_ID, record_ids: [SOME_ID] }, "record_ids"],
  ] as Array<[string, Record<string, unknown>, string | null]>)("%s: 不正な入力 %j は invalid_input で、RPC を呼ばない", async (name, args, field) => {
    const { tokens } = await fullAuthorization(runner);
    const { status, body } = await callToolOverHttp(runner, tokens.access_token, name, args);
    await runner.drain();
    expect(status).toBe(200);
    const sc = (body?.result?.structuredContent ?? {}) as Record<string, unknown>;
    expect({ isError: body?.result?.isError, code: sc.code }).toEqual({ isError: true, code: "invalid_input" });
    if (field !== null) expect(sc.field).toBe(field);
    expect(textOfResult(body?.result)).toMatch(JAPANESE);
    expect(http.updateRpcCalls()).toEqual([]);
    expect(http.tableWrites()).toEqual([]);
  });
});

// =============================================================================
// 13.2: 連携後に保護者にされたアカウント (予約の 42501) と、internal_error の文言
// =============================================================================
describe("13.2 — 予約が保護者で拒否されたときと、internal_error の文言", () => {
  it.each([
    ["list_my_records", {}],
    ["create_practice_log", PRACTICE_ARGS],
  ] as Array<[string, Record<string, unknown>]>)(
    "%s: 予約が 42501 + hint guardian_read_only なら HTTP 200 の read_only_account で、データにも書き込みにも行かない",
    async (name, args) => {
      const { tokens } = await fullAuthorization(runner);
      http.behavior.rateLimit = { status: 403, error: GUARDIAN_ERROR };
      const { status, body } = await callToolOverHttp(runner, tokens.access_token, name, args);
      await runner.drain();
      expect(status).toBe(200);
      expect(body?.result?.isError).toBe(true);
      expect((body?.result?.structuredContent as Record<string, unknown> | undefined)?.code).toBe("read_only_account");
      const text = textOfResult(body?.result);
      expect(text).toContain("このアカウントは閲覧専用です");
      expect(text).not.toMatch(/42501|guardian|read-only/);
      expect(http.dataQueries()).toEqual([]);
      expect(http.createRpcCalls()).toEqual([]);
    },
  );

  it("予約の 42501 でも hint が guardian_read_only でなければ (RLS など)、これまでどおり 503 で通さない", async () => {
    const { tokens } = await fullAuthorization(runner);
    http.behavior.rateLimit = { status: 403, error: { code: "42501", message: "permission denied for function reserve_mcp_tool_call" } };
    const { res } = await callToolOverHttp(runner, tokens.access_token, "list_my_records", {});
    expect(res.status).toBe(503);
    expect(http.dataQueries()).toEqual([]);
  });

  async function internalError(name: string, args: Record<string, unknown>) {
    const { tokens } = await fullAuthorization(runner);
    const { status, body } = await callToolOverHttp(runner, tokens.access_token, name, args);
    await runner.drain();
    expect(status).toBe(200);
    expect(body?.result?.isError).toBe(true);
    expect((body?.result?.structuredContent as Record<string, unknown> | undefined)?.code).toBe("internal_error");
    return textOfResult(body?.result);
  }

  it("読み取りで DB が失敗したときの internal_error は、日本語で、生のエラーを出さない", async () => {
    http.behavior.failDataReads = true;
    const text = await internalError("list_my_records", {});
    expect(text).toMatch(JAPANESE);
    expect(text).not.toMatch(/57014|statement timeout|PGRST/);
  });

  it("書き込みで DB が失敗したときの internal_error は「取得」と言わない (書き込みの失敗を読み取りの失敗と取り違えさせない)", async () => {
    http.behavior.createRpc = { status: 500, error: { code: "XX000", message: "internal error" } };
    const text = await internalError("create_practice_log", PRACTICE_ARGS);
    expect(text).toMatch(JAPANESE);
    expect(text).not.toContain("取得");
    expect(text).not.toMatch(/XX000|internal error/);
  });

  it("internal_error の文言は読み取りと書き込みで同じでもよいが、どちらでも「取得」と言わない", async () => {
    http.behavior.failDataReads = true;
    const readText = await internalError("list_my_records", {});
    expect(readText).not.toContain("取得");
  });
});

// =============================================================================
// A21: /callback が受け渡しコードの使い回し・別の state・期限切れ・改ざんを拒否し、説明つきの画面を返す
// =============================================================================
describe("A21 — /callback の拒否", () => {
  async function untilWeb() {
    const client = await registerClient(runner);
    const jar = new CookieJar();
    const c = await consent(runner, client, jar);
    if (!c.webState) throw new Error("同意の後に web へ送られなかった");
    return { client, jar, webState: c.webState };
  }

  async function expectErrorPage(res: Response, allowedStatus: (s: number) => boolean = (s) => s >= 400 && s < 500) {
    expect(res.status).not.toBe(500);
    expect(allowedStatus(res.status)).toBe(true);
    expect(res.headers.get("content-type") ?? "").toMatch(/text\/html/);
    const html = await res.clone().text();
    expect(html).toMatch(JAPANESE);
    const loc = res.headers.get("location") ?? "";
    expect(loc.includes("code=")).toBe(false);
    for (const secret of [BRIDGE_SECRET, TOKEN_HASH, "SBSECRET"]) expect(html.includes(secret)).toBe(false);
  }

  it("R1: web から戻る /callback の URL に token_hash が平文で出ない (コードを base64url で開いても)", async () => {
    const a = await untilWeb();
    const url = await webIssueCallbackUrl(a.webState);
    const code = new URL(url).searchParams.get("code") ?? "";
    const views = [url, ...[code, ...code.split(".")].flatMap((p) => {
      const bytes = Buffer.from(p, "base64url");
      return [bytes.toString("latin1"), bytes.toString("utf8")];
    })];
    for (const view of views) expect(view.includes("SBSECRETTOKENHASH")).toBe(false);
    // 暗号化しても Worker は復号して verifyOtp に token_hash を渡せる
    const cb = await getCallback(runner, url, a.jar);
    expect(cb.headers.get("location") ?? "").toContain("code=");
    expect(http.calls.find((c) => c.path === "/auth/v1/verify")?.body).toMatchObject({ token_hash: TOKEN_HASH });
  });

  it("使い回し: 成功した /callback の URL をもう一度開いても、2つ目の認可コードは出ない", async () => {
    const { callbackUrl, jar } = await fullAuthorization(runner);
    const again = await getCallback(runner, callbackUrl, jar);
    await expectErrorPage(again);
    expect(http.count("/auth/v1/verify")).toBe(1);
  });

  it("使い回し: 別のブラウザ (cookie なし) で同じ URL を開いても通らない", async () => {
    const { callbackUrl } = await fullAuthorization(runner);
    const again = await getCallback(runner, callbackUrl, new CookieJar());
    await expectErrorPage(again);
    expect(http.count("/auth/v1/verify")).toBe(1);
  });

  it("別の state: 認可 A の state で署名したコードを、認可 B の /callback に持ち込んでも通らない", async () => {
    const a = await untilWeb();
    const b = await untilWeb();
    const codeForA = new URL(await webIssueCallbackUrl(a.webState)).searchParams.get("code") ?? "";
    const url = `${ORIGIN}/callback?${new URLSearchParams({ code: codeForA, state: b.webState }).toString()}`;
    await expectErrorPage(await getCallback(runner, url, b.jar));
    expect(http.count("/auth/v1/verify")).toBe(0);
  });

  it("期限切れのコードは通らない", async () => {
    const a = await untilWeb();
    const url = await webIssueCallbackUrl(a.webState, { expiresAt: new Date(Date.now() - 1_000) });
    await expectErrorPage(await getCallback(runner, url, a.jar));
    expect(http.count("/auth/v1/verify")).toBe(0);
  });

  it("別の鍵で署名したコード (改ざん) は通らない", async () => {
    const a = await untilWeb();
    const url = await webIssueCallbackUrl(a.webState, { secret: "attacker-secret-0123456789abcdef0123456789" });
    await expectErrorPage(await getCallback(runner, url, a.jar));
    expect(http.count("/auth/v1/verify")).toBe(0);
  });

  it("コードの1文字を書き換えると通らない", async () => {
    const a = await untilWeb();
    const url = new URL(await webIssueCallbackUrl(a.webState));
    const code = url.searchParams.get("code") ?? "";
    const i = Math.floor(code.length / 3);
    const flipped = code.slice(0, i) + (code[i] === "A" ? "B" : "A") + code.slice(i + 1);
    url.searchParams.set("code", flipped);
    await expectErrorPage(await getCallback(runner, url.toString(), a.jar));
    expect(http.count("/auth/v1/verify")).toBe(0);
  });

  it("code が無い", async () => {
    const a = await untilWeb();
    await expectErrorPage(await getCallback(runner, `${ORIGIN}/callback?state=${encodeURIComponent(a.webState)}`, a.jar));
  });

  it("state が無い・知らない state (cookie も無い) でも 500 にしない", async () => {
    await expectErrorPage(await getCallback(runner, `${ORIGIN}/callback?code=abc.def`, new CookieJar()));
    await expectErrorPage(await getCallback(runner, `${ORIGIN}/callback?code=abc.def&state=unknown-state`, new CookieJar()));
  });

  it("Supabase の verifyOtp が token_hash を拒否したら (使用済み・期限切れ)、説明つきの画面", async () => {
    const a = await untilWeb();
    http.behavior.verify = "otp_expired";
    await expectErrorPage(await getCallback(runner, await webIssueCallbackUrl(a.webState), a.jar));
  });

  it("Supabase に届かなければ、500 ではない説明つきの画面 (4xx か 503)", async () => {
    const a = await untilWeb();
    http.behavior.verify = "network";
    await expectErrorPage(await getCallback(runner, await webIssueCallbackUrl(a.webState), a.jar), (s) => (s >= 400 && s < 500) || s === 503);
  });

  it("拒否された後に正しいコードで最初からやり直せば通る (拒否が状態を壊さない)", async () => {
    const a = await untilWeb();
    await getCallback(runner, await webIssueCallbackUrl(a.webState, { secret: "attacker-secret-0123456789abcdef0123456789" }), a.jar);
    const { tokens } = await fullAuthorization(runner);
    expect(tokens.access_token).toBeTruthy();
  });

  it("認可コードは1回しか交換できない", async () => {
    const client = await registerClient(runner);
    const jar = new CookieJar();
    const c = await consent(runner, client, jar);
    const cb = await getCallback(runner, await webIssueCallbackUrl(c.webState ?? ""), jar);
    const code = new URL(cb.headers.get("location") ?? "").searchParams.get("code") ?? "";
    expect((await exchangeCode(runner, client, code)).status).toBe(200);
    expect((await exchangeCode(runner, client, code)).status).toBe(400);
  });
});

// =============================================================================
// 保護者アカウントは MCP を使えない (Contract 11章 裁定1)
// =============================================================================
describe("保護者アカウント (裁定1)", () => {
  const MESSAGE = "保護者アカウントでは AI 連携を使えません";

  async function untilWeb() {
    const client = await registerClient(runner);
    const jar = new CookieJar();
    const c = await consent(runner, client, jar);
    if (!c.webState) throw new Error("同意の後に web へ送られなかった");
    return { client, jar, webState: c.webState };
  }

  it("/callback で保護者と分かったら、grant を作らず (認可コードを出さず) 説明つきの 4xx の HTML を返す", async () => {
    http.behavior.isGuardian = true;
    const a = await untilWeb();
    const res = await getCallback(runner, await webIssueCallbackUrl(a.webState), a.jar);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(res.headers.get("content-type") ?? "").toMatch(/text\/html/);
    expect(await res.clone().text()).toContain(MESSAGE);
    const loc = res.headers.get("location") ?? "";
    expect(loc.startsWith(CLIENT_REDIRECT_URI)).toBe(false);
    expect(loc.includes("code=")).toBe(false);
  });

  it("判定は verifyOtp で作った本人のセッションの JWT で is_guardian_account を呼んで行う", async () => {
    http.behavior.isGuardian = true;
    const a = await untilWeb();
    await getCallback(runner, await webIssueCallbackUrl(a.webState), a.jar);
    const calls = http.calls.filter((c) => c.path === "/rest/v1/rpc/is_guardian_account");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.headers.authorization).toMatch(/^Bearer .*SBSECRETACCESS1/);
  });

  it("保護者で拒否された後、同じ /callback をもう一度開いても通らない (grant は残っていない)", async () => {
    http.behavior.isGuardian = true;
    const a = await untilWeb();
    const url = await webIssueCallbackUrl(a.webState);
    await getCallback(runner, url, a.jar);
    http.behavior.isGuardian = false;
    const again = await getCallback(runner, url, a.jar);
    expect(again.status).not.toBe(500);
    expect((again.headers.get("location") ?? "").includes("code=")).toBe(false);
  });

  it("保護者かどうかを確かめられない (RPC に届かない) ときも grant を作らない (500 にしない)", async () => {
    http.behavior.isGuardian = "network";
    const a = await untilWeb();
    const res = await getCallback(runner, await webIssueCallbackUrl(a.webState), a.jar);
    expect(res.status).not.toBe(500);
    expect(res.headers.get("content-type") ?? "").toMatch(/text\/html/);
    expect((res.headers.get("location") ?? "").includes("code=")).toBe(false);
  });

  it("保護者で拒否したら、verifyOtp で作ったそのセッションだけを signOut (scope=local) で消す (裁定1b)", async () => {
    http.behavior.isGuardian = true;
    const a = await untilWeb();
    await getCallback(runner, await webIssueCallbackUrl(a.webState), a.jar);
    const logouts = http.calls.filter((c) => c.path === "/auth/v1/logout");
    expect(logouts).toHaveLength(1);
    expect(new URLSearchParams(logouts[0]?.search).get("scope")).toBe("local");
    expect(logouts[0]?.headers.authorization).toMatch(/^Bearer .*SBSECRETACCESS1/);
  });

  // R15 (Contract 12章): /callback が verifyOtp の後で失敗したら、作ったそのセッションだけを scope=local で消す。
  // あわせて A21「/callback のエラーは 500 ではなく説明つきの画面」も、ライブラリ・KV の失敗で崩れないことを見る
  const R15_FAILURES: Array<[string, (a: Awaited<ReturnType<typeof untilWeb>>) => Promise<void>, () => void]> = [
    ["同意の後でクライアントが消えていて grant を作れない", async (a) => { await env.OAUTH_KV.delete(`client:${a.client.clientId}`); }, () => {}],
    ["クライアントの情報を読めない (KV の get の障害)", async () => { env.OAUTH_KV.failOn.get = "client:"; }, () => { env.OAUTH_KV.failOn.get = null; }],
    ["grant を保存できない (KV の put の障害)", async () => { env.OAUTH_KV.failOn.put = "grant:"; }, () => { env.OAUTH_KV.failOn.put = null; }],
  ];

  async function callbackAfterFailure(arrange: (a: Awaited<ReturnType<typeof untilWeb>>) => Promise<void>, restore: () => void) {
    const a = await untilWeb();
    await arrange(a);
    try {
      return await getCallback(runner, await webIssueCallbackUrl(a.webState), a.jar);
    } catch (e) {
      return e instanceof Error ? e : new Error(String(e));
    } finally {
      restore();
    }
  }

  it.each(R15_FAILURES)("R15: %s とき、作ったセッションだけを scope=local で消す", async (_label, arrange, restore) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await callbackAfterFailure(arrange, restore);
    const logouts = http.calls.filter((c) => c.path === "/auth/v1/logout");
    expect(logouts).toHaveLength(1);
    expect(new URLSearchParams(logouts[0]?.search).get("scope")).toBe("local");
    expect(logouts[0]?.headers.authorization).toMatch(/^Bearer .*SBSECRETACCESS1/);
  });

  it.each(R15_FAILURES)("A21: %s ときも 500 (例外) にせず、説明つきの画面を返し、認可コードを出さない", async (_label, arrange, restore) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await callbackAfterFailure(arrange, restore);
    expect(res instanceof Error ? `例外: ${res.message}` : "応答").toBe("応答");
    if (res instanceof Error) return;
    expect(res.status).not.toBe(500);
    expect(res.headers.get("content-type") ?? "").toMatch(/text\/html/);
    expect(await res.clone().text()).toMatch(JAPANESE);
    expect((res.headers.get("location") ?? "").includes("code=")).toBe(false);
  });

  it("保護者でなければ signOut しない (MCP 用のセッションを残す)", async () => {
    await fullAuthorization(runner);
    expect(http.count("/auth/v1/logout")).toBe(0);
  });

  it("保護者でなければ通常どおりトークンが出る (判定は false を拒否しない)", async () => {
    http.behavior.isGuardian = false;
    const { tokens } = await fullAuthorization(runner);
    expect(tokens.access_token).toBeTruthy();
    expect(http.count("/rest/v1/rpc/is_guardian_account")).toBe(1);
  });
});

// =============================================================================
// A15: ログ・応答・ブラウザ・KV に Supabase の JWT と MCP のトークンが出ない
// =============================================================================
describe("A15 — トークンを漏らさない", () => {
  it("認可・ツール呼び出し・refresh・失敗を通して、ログに Supabase の JWT・refresh token・MCP のトークン・受け渡しの秘密が出ない", async () => {
    const { client, tokens } = await fullAuthorization(runner);
    await callToolOverHttp(runner, tokens.access_token, "list_my_records", {});
    await callToolOverHttp(runner, tokens.access_token, "list_my_records", { style: "Freestyle" });
    const r = await refreshTokens(runner, client, tokens.refresh_token);
    const t2 = (await r.json()) as { access_token: string; refresh_token: string };
    http.behavior.getUser = "session_missing";
    await callToolOverHttp(runner, t2.access_token, "list_my_records", {});
    http.behavior.refresh = "invalid";
    await refreshTokens(runner, client, t2.refresh_token);
    await runner.drain();

    const secrets = [...http.issued, tokens.access_token, tokens.refresh_token, t2.access_token, t2.refresh_token, BRIDGE_SECRET, TOKEN_HASH];
    const logs = consoleOutput.join("\n");
    for (const s of secrets) expect({ secret: s.slice(0, 24), inLogs: logs.includes(s) }).toEqual({ secret: s.slice(0, 24), inLogs: false });
  });

  it("ブラウザへの応答 (同意画面・redirect・cookie) と /mcp の応答に Supabase のトークンが出ない", async () => {
    const { tokens } = await fullAuthorization(runner);
    await callToolOverHttp(runner, tokens.access_token, "list_my_records", {});
    const nonToken = runner.seen.filter((s) => !s.url.endsWith("/token"));
    const everything = nonToken.map((s) => `${JSON.stringify(s.headers)}\n${s.body}`).join("\n");
    for (const s of http.issued) expect({ secret: s.slice(0, 24), exposed: everything.includes(s) }).toEqual({ secret: s.slice(0, 24), exposed: false });
  });

  it("/token の応答 (AI に渡るもの) に Supabase のトークンが出ない", async () => {
    await fullAuthorization(runner);
    const tokenResponses = runner.seen.filter((s) => s.url.endsWith("/token")).map((s) => s.body).join("\n");
    expect(tokenResponses.length).toBeGreaterThan(0);
    for (const s of http.issued) expect({ secret: s.slice(0, 24), exposed: tokenResponses.includes(s) }).toEqual({ secret: s.slice(0, 24), exposed: false });
  });

  it("KV に Supabase のトークンが平文で残らない (props は暗号化される)", async () => {
    await fullAuthorization(runner);
    const raw = env.OAUTH_KV.rawValues().join("\n");
    expect(env.OAUTH_KV.size()).toBeGreaterThan(0);
    for (const s of http.issued) expect({ secret: s.slice(0, 24), inKv: raw.includes(s) }).toEqual({ secret: s.slice(0, 24), inKv: false });
  });
});

// =============================================================================
// PR3b (Contract 15章) の Worker の変更 — A25・A26・A28・A29・15.8 (期限・metadata)
//   grants の API (A23・A24・A27) は worker.grants.test.ts
// =============================================================================

/** 同意から /callback までを通し、/callback の応答を返す。headers は /callback に付ける (Accept-Language など) */
async function throughCallback(opts: { clientName?: string; headers?: Record<string, string>; secret?: string } = {}) {
  const client = await registerClient(runner, opts.clientName);
  const jar = new CookieJar();
  const c = await consent(runner, client, jar);
  if (!c.webState) throw new Error("同意の後に web へ送られなかった");
  const url = await webIssueCallbackUrl(c.webState, opts.secret ? { secret: opts.secret } : {});
  const res = await runner.call(new Request(url, { headers: { cookie: jar.header(), ...(opts.headers ?? {}) }, redirect: "manual" }));
  return { res, client };
}

async function grantKeys(): Promise<string[]> {
  return (await env.OAUTH_KV.list({ prefix: "grant:" })).keys.map((k) => k.name);
}

async function grantOf(accessToken: string): Promise<Record<string, unknown> | null> {
  const [userId, grantId] = accessToken.split(":");
  return (await env.OAUTH_KV.get(`grant:${userId}:${grantId}`, { type: "json" })) as Record<string, unknown> | null;
}

function issuedCode(res: Response): boolean {
  const loc = res.headers.get("location") ?? "";
  return loc.startsWith(CLIENT_REDIRECT_URI) && new URL(loc).searchParams.has("code");
}

// -----------------------------------------------------------------------------
// A25: scope は swimhub の1つ。旧 mcp:read だけのトークンは拒否
// -----------------------------------------------------------------------------
describe("A25 — scope swimhub (15.2 の 1・15.8)", () => {
  /** scope を指定して (null なら scope を付けずに) 最後まで通す */
  async function authorizeWithScope(scope: string | null) {
    const registered = await registerClient(runner);
    const client = { ...registered, scope };
    const jar = new CookieJar();
    const c = await consent(runner, client, jar);
    if (!c.webState) throw new Error(`scope=${scope} で同意の後に web へ送られなかった: ${c.afterConsent.status} ${c.afterConsent.headers.get("location")}`);
    const cb = await getCallback(runner, await webIssueCallbackUrl(c.webState), jar);
    const code = new URL(cb.headers.get("location") ?? "").searchParams.get("code");
    if (!code) throw new Error(`scope=${scope} で /callback が認可コードを出さなかった: ${cb.status}`);
    const res = await exchangeCode(runner, client, code);
    expect(res.status).toBe(200);
    return (await res.json()) as { access_token: string; refresh_token: string; scope?: string };
  }

  it("認可サーバのメタデータの scopes_supported は [\"swimhub\"]", async () => {
    const body = (await (await runner.call(new Request(`${ORIGIN}/.well-known/oauth-authorization-server`))).json()) as Record<string, unknown>;
    expect(body.scopes_supported).toEqual(["swimhub"]);
  });

  it("保護リソースのメタデータの scopes_supported は [\"swimhub\"]", async () => {
    const body = (await (await runner.call(new Request(RESOURCE_METADATA_URL))).json()) as Record<string, unknown>;
    expect(body.scopes_supported).toEqual(["swimhub"]);
  });

  it("未認証の 401 の WWW-Authenticate に旧 scope (mcp:read) を出さない", async () => {
    const res = await mcpRequest(runner, null, "tools/list");
    expect(res.headers.get("www-authenticate") ?? "").not.toContain("mcp:read");
  });

  it.each([
    ["swimhub", "swimhub"],
    ["scope を指定しない", null],
    ["旧 scope の mcp:read", "mcp:read"],
    ["swimhub と mcp:read", "swimhub mcp:read"],
    ["知らない scope (admin)", "admin"],
  ] as Array<[string, string | null]>)("%s で連携しても、新しい grant とトークンの scope は swimhub だけ", async (_label, scope) => {
    const tokens = await authorizeWithScope(scope);
    expect(tokens.scope).toBe("swimhub");
    expect((await grantOf(tokens.access_token))?.scope).toEqual(["swimhub"]);
    for (const key of await grantKeys()) {
      const g = (await env.OAUTH_KV.get(key, { type: "json" })) as { scope?: string[] } | null;
      expect({ key, scope: g?.scope }).toEqual({ key, scope: ["swimhub"] });
    }
  });

  it("swimhub のトークンで、読み取り・作成・修正・削除の全ツールが tools/list に出て、呼べる", async () => {
    const tokens = await authorizeWithScope("swimhub");
    const list = await rpcBody(await mcpRequest(runner, tokens.access_token, "tools/list"));
    const names = ((list.result?.tools ?? []) as Array<{ name: string }>).map((t) => t.name);
    for (const name of [...READ_TOOLS, ...CREATE_TOOLS, ...UPDATE_DELETE_TOOLS]) expect({ name, listed: names.includes(name) }).toEqual({ name, listed: true });
    const read = await callToolOverHttp(runner, tokens.access_token, "list_my_records", {});
    expect(read.status).toBe(200);
    expect(read.body?.result?.isError ?? false).toBe(false);
    // 削除は対象が無いので not_found になるが、ツールまで届いている (scope で拒否されていない)
    const del = await callToolOverHttp(runner, tokens.access_token, "delete_my_record", { record_id: "33333333-3333-4333-8333-333333333333" });
    expect(del.status).toBe(200);
    expect((del.body?.result?.structuredContent as Record<string, unknown> | undefined)?.code).toBe("not_found");
  });

  /**
   * 旧 scope の grant とトークン: PR3b より前の本番の Worker (scopesSupported・requiredScopes が mcp:read) が作ったものの再現。
   * 同じ KV の上に旧い設定の OAuthProvider を組み、ライブラリの completeAuthorization で scope ["mcp:read"] の grant を作る。
   * (同意画面・web の本人確認は通さない。props には有効な Supabase のセッションを入れる)
   */
  async function legacyTokens() {
    const sb = http.issueWebSession(TEST_USER_ID);
    const legacy = new OAuthProvider({
      apiRoute: "/mcp",
      apiHandler: { fetch: async () => new Response("legacy") },
      defaultHandler: {
        async fetch(req: Request, e: { OAUTH_PROVIDER: import("@cloudflare/workers-oauth-provider").OAuthHelpers }) {
          const request = await e.OAUTH_PROVIDER.parseAuthRequest(req);
          const { redirectTo } = await e.OAUTH_PROVIDER.completeAuthorization({
            request,
            userId: TEST_USER_ID,
            metadata: {},
            scope: request.scope,
            props: { userId: TEST_USER_ID, clientName: "Legacy Claude", sb: { access_token: sb, refresh_token: "SBSECRETREFRESHLEGACYxyz", expires_at: Math.floor(Date.now() / 1000) + 3600 } },
          });
          return new Response(null, { status: 302, headers: { Location: redirectTo } });
        },
      },
      authorizeEndpoint: "/authorize",
      tokenEndpoint: "/token",
      clientRegistrationEndpoint: "/register",
      scopesSupported: ["mcp:read"],
      requiredScopes: ["mcp:read"],
      resourceMetadata: { resource: `${ORIGIN}/mcp`, authorization_servers: [ORIGIN] },
      accessTokenTTL: 3000,
    } as unknown as ConstructorParameters<typeof OAuthProvider>[0]);
    const legacyRunner = makeRunner(legacy as unknown as Parameters<typeof makeRunner>[0], env);
    const client = await registerClient(legacyRunner);
    expect(client.scope).toBe("mcp:read");
    const auth = await legacyRunner.call(new Request(authorizeUrl(client), { redirect: "manual" }));
    const code = new URL(auth.headers.get("location") ?? "").searchParams.get("code") ?? "";
    const res = await exchangeCode(legacyRunner, client, code);
    expect(res.status).toBe(200);
    const tokens = (await res.json()) as { access_token: string; refresh_token: string; scope: string };
    expect(tokens.scope).toBe("mcp:read");
    return { client, tokens };
  }

  // 15.8.1 の 3: 旧 scope のトークンは /mcp で 403 insufficient_scope (再認可を促す 401 invalid_token ではない)、求める scope は swimhub
  function expectRejected(res: Response) {
    expect(res.status).toBe(403);
    const www = res.headers.get("www-authenticate") ?? "";
    expect(www).toMatch(/^Bearer\b/);
    expect(www).toContain('error="insufficient_scope"');
    expect(www).toContain('scope="swimhub"');
    expect(http.count("/rest/v1/rpc/reserve_mcp_tool_call")).toBe(0);
    expect(http.dataQueries()).toEqual([]);
    expect(http.logRows()).toEqual([]);
  }

  it("旧 scope (mcp:read) だけのトークンは、tools/list で 403 insufficient_scope になる", async () => {
    const { tokens } = await legacyTokens();
    expectRejected(await mcpRequest(runner, tokens.access_token, "tools/list"));
  });

  it("旧 scope (mcp:read) だけのトークンは、tools/call で拒否され、ツールは動かず、ログも書かない", async () => {
    const { tokens } = await legacyTokens();
    const { res } = await callToolOverHttp(runner, tokens.access_token, "list_my_records", {});
    await runner.drain();
    expectRejected(res);
  });

  it("旧 scope の grant をリフレッシュしても、使えるトークンにはならない", async () => {
    const { client, tokens } = await legacyTokens();
    const res = await refreshTokens(runner, client, tokens.refresh_token);
    if (res.status === 200) {
      const next = (await res.json()) as { access_token: string };
      expectRejected(await mcpRequest(runner, next.access_token, "tools/list"));
    } else {
      expect(res.status).toBe(400);
    }
  });
});

// -----------------------------------------------------------------------------
// A26: 13歳未満は連携させない (日本時間の今日で判定)
// -----------------------------------------------------------------------------
describe("A26 — 13歳未満 (15.1 の 4・15.2 の 4・15.8)", () => {
  async function rejectedUnder13(res: Response) {
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(res.headers.get("content-type") ?? "").toMatch(/text\/html/);
    expect(await res.clone().text()).toContain("13");
    expect(issuedCode(res)).toBe(false);
    expect(await grantKeys()).toEqual([]);
    const logouts = http.calls.filter((c) => c.path === "/auth/v1/logout");
    expect(logouts).toHaveLength(1);
    expect(new URLSearchParams(logouts[0]?.search).get("scope")).toBe("local");
    expect(logouts[0]?.headers.authorization).toMatch(/^Bearer .*SBSECRETACCESS1/);
  }

  function expectGranted(res: Response) {
    expect({ status: res.status, issued: issuedCode(res) }).toEqual({ status: 302, issued: true });
    expect(http.count("/auth/v1/logout")).toBe(0);
  }

  // 13歳の誕生日の当日から連携できる。Worker は UTC で動く (vitest.config の TZ=UTC) ので、JST 0〜9 時は UTC では前日
  it.each([
    ["誕生日の前日 (JST 12/9 12:00)", "2026-12-09T03:00:00.000Z", "2013-12-10", false],
    ["誕生日の前日の終わり (JST 12/9 23:59:59)", "2026-12-09T14:59:59.000Z", "2013-12-10", false],
    ["誕生日の当日の始まり (JST 12/10 0:00:00。UTC ではまだ 12/9)", "2026-12-09T15:00:00.000Z", "2013-12-10", true],
    ["誕生日の当日 (JST 12/10 8:59。UTC ではまだ 12/9)", "2026-12-09T23:59:00.000Z", "2013-12-10", true],
    ["誕生日の当日 (JST 12/10 12:00)", "2026-12-10T03:00:00.000Z", "2013-12-10", true],
    ["誕生日の翌日 (JST 12/11)", "2026-12-11T03:00:00.000Z", "2013-12-10", true],
    ["翌日が誕生日 (JST 12/10 に 12/11 生まれ)", "2026-12-10T03:00:00.000Z", "2013-12-11", false],
    ["1年遅い生まれ (12歳)", "2026-12-10T03:00:00.000Z", "2014-12-10", false],
    ["今日生まれ (0歳)", "2026-12-10T03:00:00.000Z", "2026-12-10", false],
    ["大人", "2026-12-10T03:00:00.000Z", "1990-04-01", true],
    ["うるう日生まれ: 13歳になる年 (平年) の 2/28 はまだ 12歳 (★ PM 確認)", "2025-02-28T03:00:00.000Z", "2012-02-29", false],
    ["うるう日生まれ: 平年の 3/1 (JST 0:00。UTC ではまだ 2/28) から 13歳", "2025-02-28T15:00:00.000Z", "2012-02-29", true],
    ["うるう日生まれ: 平年の 2/28 の終わり (JST 23:59:59) はまだ 12歳", "2025-02-28T14:59:59.000Z", "2012-02-29", false],
  ] as Array<[string, string, string, boolean]>)("%s", async (_label, now, birthday, granted) => {
    freezeDate(now);
    http.behavior.birthdays = { [TEST_USER_ID]: birthday };
    const { res } = await throughCallback();
    if (granted) expectGranted(res);
    else await rejectedUnder13(res);
  });

  it("生年月日が未入力 (null) なら通る", async () => {
    http.behavior.birthdays = { [TEST_USER_ID]: null };
    const { res } = await throughCallback();
    expectGranted(res);
  });

  it("生年月日は、verifyOtp で作った本人のセッションの JWT で、本人の行 (id で絞る) を読む", async () => {
    http.behavior.birthdays = { [TEST_USER_ID]: "1990-04-01" };
    await throughCallback();
    const reads = http.usersReads();
    expect(reads.length).toBeGreaterThanOrEqual(1);
    for (const r of reads) {
      expect(r.headers.authorization).toMatch(/^Bearer .*SBSECRETACCESS1/);
      expect(new URLSearchParams(r.search).get("id")).toBe(`eq.${TEST_USER_ID}`);
    }
  });

  it("他人 (RLS で見えるチームの仲間など) が 13歳未満でも、本人が大人なら通る", async () => {
    freezeDate("2026-12-10T03:00:00.000Z");
    http.behavior.birthdays = { [OTHER_USER_ID]: "2020-01-01", [TEST_USER_ID]: "1990-04-01" };
    const { res } = await throughCallback();
    expectGranted(res);
  });

  it("本人が 13歳未満なら、他人が大人でも断る", async () => {
    freezeDate("2026-12-10T03:00:00.000Z");
    http.behavior.birthdays = { [OTHER_USER_ID]: "1990-04-01", [TEST_USER_ID]: "2020-01-01" };
    const { res } = await throughCallback();
    await rejectedUnder13(res);
  });

  it("保護者の判定が先: 保護者で 13歳未満なら、保護者の説明の画面になる", async () => {
    freezeDate("2026-12-10T03:00:00.000Z");
    http.behavior.isGuardian = true;
    http.behavior.birthdays = { [TEST_USER_ID]: "2020-01-01" };
    const { res } = await throughCallback();
    expect(await res.clone().text()).toContain("保護者アカウントでは AI 連携を使えません");
    expect(issuedCode(res)).toBe(false);
  });

  // postgrest-js は GET の通信失敗を 1・2・4 秒あけて 3回まで再試行する (@supabase/postgrest-js の fetchWithRetry)。既定の 5秒では足りない
  it.each(["network", "500"] as const)("生年月日を読めない (%s) ときは、grant を作らず説明の画面にし、セッションを消す (500 にしない)", { timeout: 15_000 }, async (b) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    http.behavior.usersRead = b;
    const { res } = await throughCallback();
    expect(res.status).not.toBe(500);
    expect(res.headers.get("content-type") ?? "").toMatch(/text\/html/);
    expect(await res.clone().text()).toMatch(JAPANESE);
    expect(issuedCode(res)).toBe(false);
    expect(await grantKeys()).toEqual([]);
    const logouts = http.calls.filter((c) => c.path === "/auth/v1/logout");
    expect(logouts).toHaveLength(1);
    expect(new URLSearchParams(logouts[0]?.search).get("scope")).toBe("local");
  });

  it("断った後に同じ /callback を開き直しても通らない", async () => {
    freezeDate("2026-12-10T03:00:00.000Z");
    http.behavior.birthdays = { [TEST_USER_ID]: "2020-01-01" };
    const client = await registerClient(runner);
    const jar = new CookieJar();
    const c = await consent(runner, client, jar);
    const url = await webIssueCallbackUrl(c.webState ?? "");
    await getCallback(runner, url, jar);
    http.behavior.birthdays = { [TEST_USER_ID]: null };
    const again = await getCallback(runner, url, jar);
    expect(again.status).not.toBe(500);
    expect(issuedCode(again)).toBe(false);
  });

  it("連携した後に生年月日を入れても、ツールの呼び出しでは見ない (次の連携から効く)", async () => {
    freezeDate("2026-12-10T03:00:00.000Z");
    const { tokens } = await fullAuthorization(runner);
    const readsAfterConnect = http.usersReads().length;
    http.behavior.birthdays = { [TEST_USER_ID]: "2020-01-01" };
    const { status, body } = await callToolOverHttp(runner, tokens.access_token, "list_my_records", {});
    expect(status).toBe(200);
    expect(body?.result?.isError ?? false).toBe(false);
    expect(http.usersReads().length).toBe(readsAfterConnect);
  });
});

// -----------------------------------------------------------------------------
// A29: 同意画面・エラー画面の言語 (Accept-Language の一番目が ja で始まれば ja、それ以外は en、無ければ ja)
// -----------------------------------------------------------------------------
describe("A29 — 画面の言語 (15.2 の 7・15.8)", () => {
  const isJa = (html: string) => /<html[^>]*\blang="ja"/.test(html) && JAPANESE.test(html);
  const isEn = (html: string) => /<html[^>]*\blang="en"/.test(html) && !JAPANESE.test(html);

  async function consentPage(acceptLanguage: string | null) {
    const client = await registerClient(runner, "QA Test Client");
    const headers: Record<string, string> = acceptLanguage === null ? {} : { "accept-language": acceptLanguage };
    const res = await runner.call(new Request(authorizeUrl(client), { headers }));
    return { res, html: await res.clone().text(), client };
  }

  it.each([
    ["ヘッダ無し", null],
    ["ja", "ja"],
    ["ja-JP", "ja-JP"],
    ["ja-JP,en;q=0.8", "ja-JP,en;q=0.8"],
    // 15.8.1 の 2: 空のヘッダは無いのと同じ・大文字小文字は区別しない
    ["空のヘッダ", ""],
    ["空白だけのヘッダ", "  "],
    ["大文字の JA-JP", "JA-JP"],
  ] as Array<[string, string | null]>)("同意画面: %s → 日本語", async (_label, al) => {
    const { res, html } = await consentPage(al);
    expect(res.status).toBe(200);
    expect({ lang: /<html[^>]*\blang="(\w+)"/.exec(html)?.[1], ja: isJa(html) }).toEqual({ lang: "ja", ja: true });
    expect(html).toContain("許可する");
  });

  it.each([
    ["en-US,ja;q=0.9 (一番目は英語)", "en-US,ja;q=0.9"],
    ["en", "en"],
    ["ko", "ko"],
    ["zh-CN,ja;q=0.9", "zh-CN,ja;q=0.9"],
    ["de-DE", "de-DE"],
    // 15.8.1 の 2: 主タグが ja でなければ en (前方一致にしない)・q 値は見ない
    ["jav (主タグが ja ではない)", "jav"],
    ["jav-ID,ja;q=0.9", "jav-ID,ja;q=0.9"],
    ["en;q=0.1,ja;q=0.9 (q 値で ja を上げても一番目は en)", "en;q=0.1,ja;q=0.9"],
  ])("同意画面: %s → 英語 (日本語の文字を含まない)", async (_label, al) => {
    const { res, html } = await consentPage(al);
    expect(res.status).toBe(200);
    expect({ lang: /<html[^>]*\blang="(\w+)"/.exec(html)?.[1], en: isEn(html), japanese: html.match(/[ぁ-んァ-ヶ一-龠]+/g) ?? [] }).toEqual({
      lang: "en",
      en: true,
      japanese: [],
    });
    expect(html).toContain("QA Test Client");
    expect(html).toContain("client.example");
  });

  it("英語の同意画面でも、許可・拒否のボタン (decision) と hidden の handle は同じで、許可すると web へ送る", async () => {
    const client = await registerClient(runner);
    const jar = new CookieJar();
    const page = await runner.call(new Request(authorizeUrl(client), { headers: { "accept-language": "en-US" } }));
    jar.absorb(page);
    const form = parseConsentForm(await page.text());
    expect(form.buttons.map((b) => `${b.name}=${b.value}`).sort()).toEqual(["decision=approve", "decision=deny"]);
    form.fields.set("decision", "approve");
    const res = await runner.call(
      new Request(`${ORIGIN}/authorize`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", cookie: jar.header(), "accept-language": "en-US" },
        body: form.fields.toString(),
        redirect: "manual",
      }),
    );
    expect((res.headers.get("location") ?? "").startsWith(WEB_AUTHORIZE_URL)).toBe(true);
  });

  it("同意画面 (ja) に、解除の方法として「SwimHub のアカウント設定の『AI と連携』」があり、AI アプリの設定からの解除も残る", async () => {
    const { html } = await consentPage(null);
    expect(html).toContain("AI と連携");
    expect(html).toContain("アカウント設定");
    expect(html).toContain("AI アプリの設定");
  });

  it("同意画面 (en) に、解除の方法として SwimHub の設定の \"AI connections\" がある", async () => {
    const { html } = await consentPage("en-US");
    expect(html).toContain("AI connections");
    expect(html).toContain("SwimHub");
  });

  // エラー・拒否の画面 (Worker が返す HTML すべて)
  const ERROR_PAGES: Array<[string, (headers: Record<string, string>) => Promise<Response>, number | "4xx"]> = [
    [
      "/authorize の不正な要求 (知らない client_id)",
      (headers) =>
        runner.call(
          new Request(`${ORIGIN}/authorize?${new URLSearchParams({ response_type: "code", client_id: "nope", redirect_uri: CLIENT_REDIRECT_URI, state: CLIENT_STATE, code_challenge: "x".repeat(43), code_challenge_method: "S256" })}`, { headers }),
        ),
      400,
    ],
    [
      "POST /authorize の不正な handle",
      (headers) =>
        runner.call(
          new Request(`${ORIGIN}/authorize`, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
            body: new URLSearchParams({ handle: "bogus", decision: "approve" }).toString(),
            redirect: "manual",
          }),
        ),
      400,
    ],
    ["/callback の改ざんしたコード", async (headers) => (await throughCallback({ headers, secret: "qa-wrong-secret-0123456789abcdef0123456789" })).res, 400],
    [
      "/callback で保護者",
      async (headers) => {
        http.behavior.isGuardian = true;
        return (await throughCallback({ headers })).res;
      },
      "4xx",
    ],
    [
      "/callback で 13歳未満",
      async (headers) => {
        freezeDate("2026-12-10T03:00:00.000Z");
        http.behavior.birthdays = { [TEST_USER_ID]: "2020-01-01" };
        return (await throughCallback({ headers })).res;
      },
      "4xx",
    ],
    [
      "/callback で Supabase に届かない",
      async (headers) => {
        http.behavior.verify = "network";
        return (await throughCallback({ headers })).res;
      },
      503,
    ],
  ];

  it.each(ERROR_PAGES)("エラー画面 (%s): en-US なら英語、ヘッダ無しなら日本語で、状態コードは同じ", async (_label, run, status) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const en = await run({ "accept-language": "en-US,ja;q=0.9" });
    const enHtml = await en.clone().text();
    expect(en.headers.get("content-type") ?? "").toMatch(/text\/html/);
    expect({ lang: /<html[^>]*\blang="(\w+)"/.exec(enHtml)?.[1], japanese: enHtml.match(/[ぁ-んァ-ヶ一-龠]+/g) ?? [] }).toEqual({ lang: "en", japanese: [] });

    env = makeEnv();
    runner = makeRunner(worker as unknown as Parameters<typeof makeRunner>[0], env);
    const ja = await run({});
    const jaHtml = await ja.clone().text();
    expect(isJa(jaHtml)).toBe(true);
    expect(ja.status).toBe(en.status);
    if (status === "4xx") {
      expect(en.status).toBeGreaterThanOrEqual(400);
      expect(en.status).toBeLessThan(500);
    } else {
      expect(en.status).toBe(status);
    }
  });

  it("13歳未満の英語の画面にも 13 が書いてある", async () => {
    freezeDate("2026-12-10T03:00:00.000Z");
    http.behavior.birthdays = { [TEST_USER_ID]: "2020-01-01" };
    const { res } = await throughCallback({ headers: { "accept-language": "en" } });
    expect(await res.text()).toContain("13");
  });
});

// -----------------------------------------------------------------------------
// A28: OpenAI のドメイン確認
// -----------------------------------------------------------------------------
describe("A28 — GET /.well-known/openai-apps-challenge (15.2 の 8・15.8)", () => {
  const URL_ = `${ORIGIN}/.well-known/openai-apps-challenge`;
  const TOKEN = "oai-apps-challenge_9f8e7d6c5b4a39281706f5e4d3c2b1a0";

  it("var があれば、本文がトークンと完全に一致し (前後に空白・改行を足さない)、text/plain で返す", async () => {
    env.OPENAI_APPS_CHALLENGE = TOKEN;
    const res = await runner.call(new Request(URL_));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") ?? "").toMatch(/^text\/plain\b/);
    expect(await res.text()).toBe(TOKEN);
  });

  it("var が無ければ 404", async () => {
    delete env.OPENAI_APPS_CHALLENGE;
    const res = await runner.call(new Request(URL_));
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain(TOKEN);
  });

  it("var が空文字なら 404", async () => {
    env.OPENAI_APPS_CHALLENGE = "";
    const res = await runner.call(new Request(URL_));
    expect(res.status).toBe(404);
  });

  it("末尾にスラッシュや別の名前を付けたパスでは返さない", async () => {
    env.OPENAI_APPS_CHALLENGE = TOKEN;
    for (const p of ["/.well-known/openai-apps-challenge/", "/.well-known/openai-apps-challenge.txt", "/openai-apps-challenge"]) {
      const res = await runner.call(new Request(`${ORIGIN}${p}`));
      expect({ p, body: (await res.text()).includes(TOKEN) }).toEqual({ p, body: false });
    }
  });
});

// -----------------------------------------------------------------------------
// ファビコン (ディレクトリはサーバーの URL のファビコンを表示に使う)
// -----------------------------------------------------------------------------
describe("ファビコンとトップ", () => {
  it.each(["/favicon.ico", "/favicon.png", "/apple-touch-icon.png"])("%s は SwimHub のアイコンを PNG で返す", async (p) => {
    const res = await runner.call(new Request(`${ORIGIN}${p}`));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    const bytes = new Uint8Array(await res.arrayBuffer());
    // PNG の先頭の8バイト
    expect(Array.from(bytes.slice(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(bytes.length).toBeGreaterThan(1000);
  });

  it("トップ (/) はファビコンの在りかを示す HTML を返す", async () => {
    const res = await runner.call(new Request(`${ORIGIN}/`));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") ?? "").toMatch(/^text\/html\b/);
    expect(await res.text()).toContain('<link rel="icon" type="image/png" href="/favicon.png">');
  });

  it("POST ではファビコンを返さない", async () => {
    const res = await runner.call(new Request(`${ORIGIN}/favicon.ico`, { method: "POST" }));
    expect(res.status).toBe(404);
  });
});

// -----------------------------------------------------------------------------
// 15.8 — 連携の期限 (refreshTokenIdleTTL 30日・DCR の登録は既定の 90日で、/token が成功すれば延びる。15.8.2)
// -----------------------------------------------------------------------------
describe("15.8 — 連携の期限", () => {
  const DAY = 86_400_000;
  const T0 = Date.parse("2026-12-10T03:00:00.000Z");
  const at = (days: number) => vi.setSystemTime(new Date(T0 + days * DAY));

  it("リフレッシュのたびに grant の期限が、そのときから 30日 (2,592,000秒) 後になる", async () => {
    freezeDate(new Date(T0).toISOString());
    const { client, tokens } = await fullAuthorization(runner);
    at(10);
    const res = await refreshTokens(runner, client, tokens.refresh_token);
    expect(res.status).toBe(200);
    const grant = await grantOf(tokens.access_token);
    expect(Number(grant?.expiresAt) - Math.floor((T0 + 10 * DAY) / 1000)).toBe(2_592_000);
  });

  it("使い続けていれば、連携から 30日を過ぎても切れない (29日目・58日目にリフレッシュできる)", async () => {
    freezeDate(new Date(T0).toISOString());
    const { client, tokens } = await fullAuthorization(runner);
    at(29);
    const r1 = await refreshTokens(runner, client, tokens.refresh_token);
    expect(r1.status).toBe(200);
    const t1 = (await r1.json()) as { refresh_token: string };
    at(58);
    const r2 = await refreshTokens(runner, client, t1.refresh_token);
    expect(r2.status).toBe(200);
  });

  it("30日を超えて使わなければ切れる (最後のリフレッシュから 31日後は invalid_grant)", async () => {
    freezeDate(new Date(T0).toISOString());
    const { client, tokens } = await fullAuthorization(runner);
    at(20);
    const r1 = await refreshTokens(runner, client, tokens.refresh_token);
    expect(r1.status).toBe(200);
    const t1 = (await r1.json()) as { refresh_token: string };
    at(51);
    const r2 = await refreshTokens(runner, client, t1.refresh_token);
    expect(r2.status).toBe(400);
    expect(((await r2.json()) as { error: string }).error).toBe("invalid_grant");
  });

  // 15.8.2: clientRegistrationTTL は既定 (90日) のまま。ライブラリは /token の成功のときに、残りが半分 (45日) を切っていれば延ばす
  it("DCR で登録したクライアントの登録の期限は、既定の 90日 (7,776,000秒)", async () => {
    freezeDate(new Date(T0).toISOString());
    const client = await registerClient(runner);
    const record = (await env.OAUTH_KV.get(`client:${client.clientId}`, { type: "json" })) as { registrationExpiresAt?: number } | null;
    expect(record?.registrationExpiresAt).toBe(Math.floor(T0 / 1000) + 7_776_000);
  });

  it("登録してから一度も /token を使わなければ、91日後には消えていて同意画面を開けない", async () => {
    freezeDate(new Date(T0).toISOString());
    const client = await registerClient(runner);
    at(89);
    expect((await runner.call(new Request(authorizeUrl(client)))).status).toBe(200);
    at(91);
    const res = await runner.call(new Request(authorizeUrl(client)));
    expect(res.status).not.toBe(200);
    expect(await env.OAUTH_KV.get(`client:${client.clientId}`)).toBeNull();
  });

  it("途中で /token が成功すれば (46日目のリフレッシュ) 登録が延び、91日後も同意画面を開け、リフレッシュもできる", async () => {
    freezeDate(new Date(T0).toISOString());
    const { client, tokens } = await fullAuthorization(runner);
    at(25);
    const r1 = await refreshTokens(runner, client, tokens.refresh_token);
    expect(r1.status).toBe(200);
    const t1 = (await r1.json()) as { refresh_token: string };
    at(46);
    const r2 = await refreshTokens(runner, client, t1.refresh_token);
    expect(r2.status).toBe(200);
    const t2 = (await r2.json()) as { refresh_token: string };
    const record = (await env.OAUTH_KV.get(`client:${client.clientId}`, { type: "json" })) as { registrationExpiresAt?: number } | null;
    expect(record?.registrationExpiresAt).toBe(Math.floor((T0 + 46 * DAY) / 1000) + 7_776_000);
    at(70);
    const r3 = await refreshTokens(runner, client, t2.refresh_token);
    expect(r3.status).toBe(200);
    const t3 = (await r3.json()) as { refresh_token: string };
    at(91);
    expect((await runner.call(new Request(authorizeUrl(client)))).status).toBe(200);
    expect((await refreshTokens(runner, client, t3.refresh_token)).status).toBe(200);
  });
});

// -----------------------------------------------------------------------------
// 15.8 — grant の metadata.clientName (100字で切る)
// -----------------------------------------------------------------------------
describe("15.8 — grant の metadata.clientName", () => {
  it("連携した AI アプリの名前を metadata.clientName に入れる", async () => {
    const { tokens } = await fullAuthorization(runner, "Claude");
    expect((await grantOf(tokens.access_token))?.metadata).toEqual(expect.objectContaining({ clientName: "Claude" }));
  });

  it("100 字を超える名前は先頭 100 字 (コードポイント。100字目の絵文字を割らない) にする", async () => {
    const name100 = `${"a".repeat(99)}🏊`;
    const { tokens } = await fullAuthorization(runner, `${name100}${"超過".repeat(30)}`);
    const clientName = ((await grantOf(tokens.access_token))?.metadata as { clientName?: string } | undefined)?.clientName;
    expect(clientName).toBe(name100);
  });

  it("100 字ちょうどの名前はそのまま", async () => {
    const name100 = `${"スイム".repeat(33)}Z`;
    const { tokens } = await fullAuthorization(runner, name100);
    expect(((await grantOf(tokens.access_token))?.metadata as { clientName?: string } | undefined)?.clientName).toBe(name100);
  });
});
