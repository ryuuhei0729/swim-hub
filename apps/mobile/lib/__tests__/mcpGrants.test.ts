/**
 * mobile の「AI と連携」— Worker の grants の API を本人の access_token で直接呼ぶ (完了条件 A30・A32、PR3c)
 *
 * 仕様: docs/specs/mcp-server.md 15.2 の 2 (mobile は直接 Worker を呼ぶ)・15.8 の「PR3c (mobile)」「GET /grants」「DELETE /grants/:id」・15.8.1 の 6
 *   - Worker の URL は EXPO_PUBLIC_MCP_SERVER_URL (既定 https://mcp.swim-hub.app)。一覧は GET {url}/grants、解除は DELETE {url}/grants/:id
 *   - 認証は `Authorization: Bearer <本人の Supabase の access_token>`。userId はリクエストに載せない (Worker が JWT から取る)
 *   - Worker の 401 は「ログインし直し」、404 は「見つからない」(画面は一覧から外す)、それ以外の失敗は「失敗」
 *   - grant の id はライブラリが作る 16 文字の A-Z a-z 0-9 - _。形の違う id は Worker に送らない
 *   - access_token をログ・戻り値に出さない (A32)
 *
 * 手本: apps/web/__tests__/app/account/mcpGrantsActions.test.ts (web は Server Action 経由、mobile は直接)
 * ★ 名前は Developer の実装に合わせた: lib/mcpGrants.ts の listMcpGrants(accessToken)・revokeMcpGrant(accessToken, grantId)。
 *   戻り値は { ok: true, ... } | { ok: false, reason }
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 開発機のシェルに EXPO_PUBLIC_MCP_SERVER_URL があっても、既定の URL で動かす
vi.hoisted(() => {
  delete process.env.EXPO_PUBLIC_MCP_SERVER_URL;
});

import { listMcpGrants, revokeMcpGrant } from "@/lib/mcpGrants";

const ACCESS_TOKEN = "eyJhbGciOiJIUzI1NiJ9.QA_MOBILE_ACCESS_TOKEN.sig_SECRET_456";
const DEFAULT_ORIGIN = "https://mcp.swim-hub.app";
const GRANTS = [
  { id: "Kn5nq4c-RGQsnUNY", client_name: "ChatGPT", created_at: "2026-12-05T03:00:00.000Z" },
  { id: "VmXYnA_viusvZ7QT", client_name: null, created_at: "2026-12-01T03:00:00.000Z" },
];

const fetchMock = vi.fn();
let consoleOutput: string[];

function respond(status: number, body?: unknown) {
  return new Response(body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: body === undefined ? {} : { "content-type": "application/json" },
  });
}

function fetchedUrls(): URL[] {
  return fetchMock.mock.calls.map(([input]) => new URL(input instanceof Request ? input.url : String(input)));
}

function fetchedInit(index = 0): { method: string; authorization: string | null } {
  const [input, init] = fetchMock.mock.calls[index] ?? [];
  const req = input instanceof Request ? input : new Request(String(input), init as RequestInit | undefined);
  return { method: req.method, authorization: req.headers.get("authorization") };
}

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(respond(200, { grants: GRANTS }));
  vi.stubGlobal("fetch", fetchMock);
  consoleOutput = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      consoleOutput.push(
        args.map((a) => (a instanceof Error ? `${a.message} ${a.stack ?? ""}` : typeof a === "string" ? a : JSON.stringify(a))).join(" "),
      );
    });
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function expectNoTokenLeak(result: unknown) {
  expect(JSON.stringify(result) ?? "").not.toContain(ACCESS_TOKEN);
  expect(consoleOutput.join("\n")).not.toContain(ACCESS_TOKEN);
}

// =============================================================================
// 一覧
// =============================================================================
describe("listMcpGrants — 一覧", () => {
  it("既定の Worker (https://mcp.swim-hub.app) の /grants を、本人の access_token の Bearer で GET する。userId などの query は付けない", async () => {
    const result = await listMcpGrants(ACCESS_TOKEN);
    expect(fetchedUrls().map((u) => u.href)).toEqual([`${DEFAULT_ORIGIN}/grants`]);
    expect(fetchedInit()).toEqual({ method: "GET", authorization: `Bearer ${ACCESS_TOKEN}` });
    expect(result.ok).toBe(true);
    expectNoTokenLeak(result);
  });

  it("Worker が返した grant (id・アプリ名・連携した日) を、順序を変えずに返す", async () => {
    const result = await listMcpGrants(ACCESS_TOKEN);
    if (!result.ok) throw new Error(`一覧が失敗した: ${JSON.stringify(result)}`);
    expect(result.grants).toEqual(GRANTS);
  });

  it("連携が無ければ空の配列で ok", async () => {
    fetchMock.mockResolvedValue(respond(200, { grants: [] }));
    expect(await listMcpGrants(ACCESS_TOKEN)).toEqual({ ok: true, grants: [] });
  });

  it("Worker の 401 は unauthorized", async () => {
    fetchMock.mockResolvedValue(respond(401, { error: "invalid_token" }));
    const result = await listMcpGrants(ACCESS_TOKEN);
    expect(result).toEqual(expect.objectContaining({ ok: false, reason: "unauthorized" }));
    expectNoTokenLeak(result);
  });

  it.each([
    ["503", () => respond(503, { error: "temporarily_unavailable" })],
    ["500", () => respond(500, "boom")],
    ["形の違う JSON", () => respond(200, { items: [] })],
    ["grants の要素の形が違う (id が無い)", () => respond(200, { grants: [{ client_name: "Claude", created_at: "2026-12-05T03:00:00.000Z" }] })],
    ["JSON でない本文", () => respond(200, "<html>")],
  ] as Array<[string, () => Response]>)("Worker の応答が %s なら失敗 (ok: false) で、例外にしない", async (_label, make) => {
    fetchMock.mockResolvedValue(make());
    const result = await listMcpGrants(ACCESS_TOKEN);
    expect(result.ok).toBe(false);
    expectNoTokenLeak(result);
  });

  it("Worker に届かない (通信の例外) なら失敗で、ログに access_token を出さない", async () => {
    fetchMock.mockRejectedValue(new TypeError(`Network request failed: Authorization: Bearer ${ACCESS_TOKEN}`));
    const result = await listMcpGrants(ACCESS_TOKEN);
    expect(result.ok).toBe(false);
    expectNoTokenLeak(result);
  });
});

// =============================================================================
// 解除
// =============================================================================
describe("revokeMcpGrant — 解除", () => {
  it("DELETE {既定の Worker}/grants/:id を本人の Bearer で送り、204 なら ok", async () => {
    fetchMock.mockResolvedValue(respond(204));
    const result = await revokeMcpGrant(ACCESS_TOKEN, "Kn5nq4c-RGQsnUNY");
    expect(fetchedUrls().map((u) => u.href)).toEqual([`${DEFAULT_ORIGIN}/grants/Kn5nq4c-RGQsnUNY`]);
    expect(fetchedInit()).toEqual({ method: "DELETE", authorization: `Bearer ${ACCESS_TOKEN}` });
    expect(result).toEqual({ ok: true });
    expectNoTokenLeak(result);
  });

  // 15.8.1 の Critical: grant の id は約4割が - か _ を含む。mobile 側で弾くと解除できない連携が残る
  it.each(["Kn5nq4c-RGQsnUNY", "VmXYnA_viusvZ7QT", "-_-_-_-_-_-_-_-_", "AbCdEfGhIjKlMnOp", "0123456789abcdef"])(
    "- や _ を含む 16 文字の id (%s) も Worker に送る",
    async (id) => {
      fetchMock.mockResolvedValue(respond(204));
      const result = await revokeMcpGrant(ACCESS_TOKEN, id);
      expect(fetchedUrls().map((u) => u.pathname)).toEqual([`/grants/${id}`]);
      expect(result).toEqual({ ok: true });
    },
  );

  it("Worker の 404 は not_found (画面は一覧から外す。15.8.1 の 6)", async () => {
    fetchMock.mockResolvedValue(respond(404, { error: "not_found" }));
    expect(await revokeMcpGrant(ACCESS_TOKEN, "AbCdEfGhIjKlMnOp")).toEqual(expect.objectContaining({ ok: false, reason: "not_found" }));
  });

  it("Worker の 401 は unauthorized", async () => {
    fetchMock.mockResolvedValue(respond(401, { error: "invalid_token" }));
    expect(await revokeMcpGrant(ACCESS_TOKEN, "AbCdEfGhIjKlMnOp")).toEqual(expect.objectContaining({ ok: false, reason: "unauthorized" }));
  });

  it.each([
    ["200 (204 でない成功)", () => Promise.resolve(respond(200, {}))],
    ["503", () => Promise.resolve(respond(503))],
    ["500", () => Promise.resolve(respond(500, "boom"))],
    ["通信の例外", () => Promise.reject(new TypeError(`Network request failed: Bearer ${ACCESS_TOKEN}`))],
  ] as Array<[string, () => Promise<Response>]>)("Worker が %s なら失敗 (ok: false かつ not_found でない) で、例外にしない", async (_label, make) => {
    fetchMock.mockImplementation(make);
    const result = await revokeMcpGrant(ACCESS_TOKEN, "AbCdEfGhIjKlMnOp");
    expect(result.ok).toBe(false);
    // not_found にすると画面が一覧から外してしまう (失敗は残してエラー)
    expect(result).not.toEqual(expect.objectContaining({ reason: "not_found" }));
    expectNoTokenLeak(result);
  });

  // 一覧の応答 (Worker) や、将来の呼び出し元から来た id で、Worker の別のパス (/mcp・/token など) に届かせない
  it.each([
    "../mcp",
    "..%2Fmcp",
    "../../token",
    "a/b",
    "abc?x=1",
    "abc#frag",
    "",
    " ",
    "short",
    "AbCdEfGhIjKlMnO", // 15 文字
    "AbCdEfGhIjKlMnOpQ", // 17 文字
    "AbCdEfGh IjKlMnO", // 空白を含む 16 文字
    "AbCdEfGh.IjKlMnO", // . を含む 16 文字
    "AbCdEfGh%IjKlMnO", // % を含む 16 文字
    "ＡbCdEfGhIjKlMnOp", // 全角を含む 16 文字
    "x".repeat(300),
  ])("形の不正な id (%j) は Worker に送らず失敗を返す", async (id) => {
    fetchMock.mockResolvedValue(respond(204));
    const result = await revokeMcpGrant(ACCESS_TOKEN, id);
    expect(result.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([null, undefined, 123, { id: "AbCdEfGhIjKlMnOp" }, ["AbCdEfGhIjKlMnOp"]])("文字列でない id (%j) では Worker を呼ばない", async (id) => {
    const result = await revokeMcpGrant(ACCESS_TOKEN, id as unknown as string);
    expect(result.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// =============================================================================
// Worker の URL (EXPO_PUBLIC_MCP_SERVER_URL)
// =============================================================================
describe("Worker の URL — EXPO_PUBLIC_MCP_SERVER_URL", () => {
  async function freshLib(url: string | undefined) {
    vi.resetModules();
    if (url === undefined) delete process.env.EXPO_PUBLIC_MCP_SERVER_URL;
    else vi.stubEnv("EXPO_PUBLIC_MCP_SERVER_URL", url);
    const [{ env }, lib] = await Promise.all([import("@/lib/env"), import("@/lib/mcpGrants")]);
    return { env, lib };
  }

  it("未設定なら env.mcpServerUrl は https://mcp.swim-hub.app", async () => {
    const { env } = await freshLib(undefined);
    expect(env.mcpServerUrl).toBe(DEFAULT_ORIGIN);
  });

  it("空文字なら既定の https://mcp.swim-hub.app を使う", async () => {
    const { env, lib } = await freshLib("");
    expect(env.mcpServerUrl).toBe(DEFAULT_ORIGIN);
    await lib.listMcpGrants(ACCESS_TOKEN);
    expect(fetchedUrls().map((u) => u.href)).toEqual([`${DEFAULT_ORIGIN}/grants`]);
  });

  it("設定されていれば、一覧も解除もその Worker を呼ぶ (既定の URL を直書きしない)", async () => {
    const { env, lib } = await freshLib("https://mcp-dev.example.test");
    expect(env.mcpServerUrl).toBe("https://mcp-dev.example.test");
    await lib.listMcpGrants(ACCESS_TOKEN);
    fetchMock.mockResolvedValue(respond(204));
    await lib.revokeMcpGrant(ACCESS_TOKEN, "Kn5nq4c-RGQsnUNY");
    expect(fetchedUrls().map((u) => u.href)).toEqual([
      "https://mcp-dev.example.test/grants",
      "https://mcp-dev.example.test/grants/Kn5nq4c-RGQsnUNY",
    ]);
  });

  it("末尾に / が付いていても (1つでも複数でも)、//grants にせず /grants を呼ぶ", async () => {
    for (const url of ["https://mcp-dev.example.test/", "https://mcp-dev.example.test//"]) {
      fetchMock.mockClear();
      const { lib } = await freshLib(url);
      fetchMock.mockResolvedValue(respond(200, { grants: [] }));
      await lib.listMcpGrants(ACCESS_TOKEN);
      fetchMock.mockResolvedValue(respond(204));
      await lib.revokeMcpGrant(ACCESS_TOKEN, "Kn5nq4c-RGQsnUNY");
      expect(fetchedUrls().map((u) => u.href)).toEqual([
        "https://mcp-dev.example.test/grants",
        "https://mcp-dev.example.test/grants/Kn5nq4c-RGQsnUNY",
      ]);
    }
  });
});
