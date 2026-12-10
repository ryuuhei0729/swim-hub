/**
 * アカウント設定の「AI と連携」の Server Action — Worker の grants の API をサーバー側から呼ぶ (完了条件 A30・A32、PR3b)
 *
 * 仕様: docs/specs/mcp-server.md 15.2 の 2 (web はサーバー側 (Server Action) から呼ぶ)・15.8
 *   - Worker の URL は既存の MCP_CALLBACK_URL の origin (新しい環境変数を増やさない)。一覧は GET {origin}/grants、解除は DELETE {origin}/grants/:id
 *   - 認証は `Authorization: Bearer <本人の Supabase の access_token>`。access_token はブラウザに出さない
 *     (Server Action の戻り値・ログに含めない。クライアントのコンポーネントは access_token に触れない)
 *   - Worker の 401 は「ログインし直し」、404 は「見つからない」、それ以外の失敗は「失敗」
 *
 * 本物の lib/mcp/grants を通し、Worker への fetch と、サーバーのセッション (supabase-server-auth) だけを差し替える。
 * ★ 置き場所と名前は Developer の実装に合わせた: app/[locale]/(authenticated)/account/_actions/mcpGrants.ts の
 *   listMcpGrantsAction()・revokeMcpGrantAction(grantId)。戻り値は { ok: true, ... } | { ok: false, reason }
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getServerUser: vi.fn(),
  getSession: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase-server-auth", () => ({
  getServerUser: mocks.getServerUser,
  createAuthenticatedServerClient: vi.fn(async () => ({ auth: { getSession: mocks.getSession, getUser: vi.fn(async () => ({ data: { user: USER }, error: null })) } })),
}));

import {
  listMcpGrantsAction,
  revokeMcpGrantAction,
} from "@/app/[locale]/(authenticated)/account/_actions/mcpGrants";

const USER = { id: "8b0f1e2a-3c4d-4e5f-8a9b-0c1d2e3f4a5b", email: "swimmer@example.test" };
const ACCESS_TOKEN = "eyJhbGciOiJIUzI1NiJ9.QA_WEB_SESSION_ACCESS_TOKEN.sig_SECRET_123";
const CALLBACK_URL = "https://mcp.swim-hub.app/callback";
const GRANTS = [
  { id: "Kn5nq4c-RGQsnUNY", client_name: "ChatGPT", created_at: "2026-12-05T03:00:00.000Z" },
  { id: "VmXYnA_viusvZ7QT", client_name: null, created_at: "2026-12-01T03:00:00.000Z" },
];
const ORIGINAL_ENV = { ...process.env };
let consoleOutput: string[];

function respond(status: number, body?: unknown) {
  return new Response(body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: body === undefined ? {} : { "content-type": "application/json" },
  });
}

function fetchedUrls(): URL[] {
  return mocks.fetch.mock.calls.map(([input]) => new URL(input instanceof Request ? input.url : String(input)));
}

function fetchedInit(index = 0): { method: string; authorization: string | null } {
  const [input, init] = mocks.fetch.mock.calls[index] ?? [];
  const req = input instanceof Request ? input : new Request(String(input), init as RequestInit | undefined);
  return { method: req.method, authorization: req.headers.get("authorization") };
}

beforeEach(() => {
  process.env.MCP_CALLBACK_URL = CALLBACK_URL;
  mocks.getServerUser.mockResolvedValue(USER);
  mocks.getSession.mockResolvedValue({ data: { session: { access_token: ACCESS_TOKEN, user: USER } }, error: null });
  mocks.fetch.mockResolvedValue(respond(200, { grants: GRANTS }));
  vi.stubGlobal("fetch", mocks.fetch);
  consoleOutput = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      consoleOutput.push(args.map((a) => (a instanceof Error ? `${a.message} ${a.stack ?? ""}` : typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    });
  }
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function expectNoTokenLeak(result: unknown) {
  expect(JSON.stringify(result) ?? "").not.toContain(ACCESS_TOKEN);
  expect(consoleOutput.join("\n")).not.toContain(ACCESS_TOKEN);
}

// =============================================================================
// 一覧
// =============================================================================
describe("listMcpGrantsAction — 一覧", () => {
  it("MCP_CALLBACK_URL の origin の /grants を、本人の access_token の Bearer で GET する", async () => {
    const result = await listMcpGrantsAction();
    expect(fetchedUrls().map((u) => u.href)).toEqual(["https://mcp.swim-hub.app/grants"]);
    expect(fetchedInit()).toEqual({ method: "GET", authorization: `Bearer ${ACCESS_TOKEN}` });
    expect(result.ok).toBe(true);
    expectNoTokenLeak(result);
  });

  it("Worker が返した grant (id・アプリ名・連携した日) を、順序を変えずに返す", async () => {
    const result = await listMcpGrantsAction();
    if (!result.ok) throw new Error(`一覧が失敗した: ${JSON.stringify(result)}`);
    expect(result.grants.map((g) => g.id)).toEqual(GRANTS.map((g) => g.id));
    expect(JSON.stringify(result.grants)).toContain("ChatGPT");
    expect(JSON.stringify(result.grants)).toContain("2026-12-05T03:00:00.000Z");
  });

  it("MCP_CALLBACK_URL にパスや query があっても、origin だけを使う", async () => {
    process.env.MCP_CALLBACK_URL = "https://mcp-dev.swim-hub.app/some/callback?x=1#y";
    await listMcpGrantsAction();
    expect(fetchedUrls().map((u) => u.href)).toEqual(["https://mcp-dev.swim-hub.app/grants"]);
  });

  it("MCP_CALLBACK_URL が無ければ Worker を呼ばずに失敗を返す", async () => {
    delete process.env.MCP_CALLBACK_URL;
    const result = await listMcpGrantsAction();
    expect(result.ok).toBe(false);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("ログインしていなければ Worker を呼ばずに unauthorized", async () => {
    mocks.getServerUser.mockResolvedValue(null);
    mocks.getSession.mockResolvedValue({ data: { session: null }, error: null });
    const result = await listMcpGrantsAction();
    expect(result).toEqual(expect.objectContaining({ ok: false, reason: "unauthorized" }));
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("セッションが無ければ Worker を呼ばずに unauthorized", async () => {
    mocks.getSession.mockResolvedValue({ data: { session: null }, error: null });
    const result = await listMcpGrantsAction();
    expect(result).toEqual(expect.objectContaining({ ok: false, reason: "unauthorized" }));
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("Worker の 401 は unauthorized", async () => {
    mocks.fetch.mockResolvedValue(respond(401, { error: "invalid_token" }));
    const result = await listMcpGrantsAction();
    expect(result).toEqual(expect.objectContaining({ ok: false, reason: "unauthorized" }));
    expectNoTokenLeak(result);
  });

  it.each([
    ["503", () => respond(503, { error: "temporarily_unavailable" })],
    ["500", () => respond(500, "boom")],
    ["形の違う JSON", () => respond(200, { items: [] })],
    ["JSON でない本文", () => respond(200, "<html>")],
  ] as Array<[string, () => Response]>)("Worker の応答が %s なら失敗 (ok: false) で、例外にしない", async (_label, make) => {
    mocks.fetch.mockResolvedValue(make());
    const result = await listMcpGrantsAction();
    expect(result.ok).toBe(false);
    expectNoTokenLeak(result);
  });

  it("Worker に届かない (通信の例外) なら失敗で、ログに access_token を出さない", async () => {
    mocks.fetch.mockRejectedValue(new TypeError(`fetch failed: Authorization: Bearer ${ACCESS_TOKEN}`));
    const result = await listMcpGrantsAction();
    expect(result.ok).toBe(false);
    expectNoTokenLeak(result);
  });
});

// =============================================================================
// 解除
// =============================================================================
describe("revokeMcpGrantAction — 解除", () => {
  it("DELETE {origin}/grants/:id を本人の Bearer で送り、204 なら ok", async () => {
    mocks.fetch.mockResolvedValue(respond(204));
    const result = await revokeMcpGrantAction("Kn5nq4c-RGQsnUNY");
    expect(fetchedUrls().map((u) => u.href)).toEqual(["https://mcp.swim-hub.app/grants/Kn5nq4c-RGQsnUNY"]);
    expect(fetchedInit()).toEqual({ method: "DELETE", authorization: `Bearer ${ACCESS_TOKEN}` });
    expect(result).toEqual({ ok: true });
    expectNoTokenLeak(result);
  });

  // ライブラリの grant の id は A-Z a-z 0-9 - _ (16 文字)。web 側で弾くと解除できない連携が残る
  it.each(["Kn5nq4c-RGQsnUNY", "VmXYnA_viusvZ7QT", "-_-_-_-_-_-_-_-_"])("- や _ を含む id (%s) も Worker に送る", async (id) => {
    mocks.fetch.mockResolvedValue(respond(204));
    const result = await revokeMcpGrantAction(id);
    expect(fetchedUrls().map((u) => u.pathname)).toEqual([`/grants/${id}`]);
    expect(result).toEqual({ ok: true });
  });

  it("Worker の 404 は not_found", async () => {
    mocks.fetch.mockResolvedValue(respond(404, { error: "not_found" }));
    expect(await revokeMcpGrantAction("AbCdEfGhIjKlMnOp")).toEqual(expect.objectContaining({ ok: false, reason: "not_found" }));
  });

  it("Worker の 401 は unauthorized", async () => {
    mocks.fetch.mockResolvedValue(respond(401, { error: "invalid_token" }));
    expect(await revokeMcpGrantAction("AbCdEfGhIjKlMnOp")).toEqual(expect.objectContaining({ ok: false, reason: "unauthorized" }));
  });

  it.each([
    ["503", () => Promise.resolve(respond(503))],
    ["通信の例外", () => Promise.reject(new TypeError("fetch failed"))],
  ] as Array<[string, () => Promise<Response>]>)("Worker が %s なら失敗 (ok: false) で、例外にしない", async (_label, make) => {
    mocks.fetch.mockImplementation(make);
    const result = await revokeMcpGrantAction("AbCdEfGhIjKlMnOp");
    expect(result.ok).toBe(false);
    expectNoTokenLeak(result);
  });

  it("ログインしていなければ Worker を呼ばない", async () => {
    mocks.getServerUser.mockResolvedValue(null);
    mocks.getSession.mockResolvedValue({ data: { session: null }, error: null });
    const result = await revokeMcpGrantAction("AbCdEfGhIjKlMnOp");
    expect(result.ok).toBe(false);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  // Server Action の引数はブラウザから自由に送れる。id で Worker の別のパス (/mcp・/token など) に届かせない
  it.each(["../mcp", "..%2Fmcp", "a/b", "abc?x=1", "abc#frag", "", " ", "x".repeat(300), "../../token"])(
    "形の不正な id (%j) で、/grants/<1つの区切り> 以外のパスを呼ばない",
    async (id) => {
      mocks.fetch.mockResolvedValue(respond(404));
      const result = await revokeMcpGrantAction(id);
      expect(result.ok).toBe(false);
      for (const u of fetchedUrls()) {
        expect({ id, origin: u.origin, path: /^\/grants\/[^/]+$/.test(u.pathname), search: u.search }).toEqual({
          id,
          origin: "https://mcp.swim-hub.app",
          path: true,
          search: "",
        });
      }
    },
  );

  it.each([null, undefined, 123, { id: "x" }])("文字列でない id (%j) では Worker を呼ばない", async (id) => {
    const result = await revokeMcpGrantAction(id as unknown as string);
    expect(result.ok).toBe(false);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});

// =============================================================================
// access_token をブラウザに出さない (静的な確認)
// =============================================================================
describe("access_token をブラウザに出さない", () => {
  const WEB = path.resolve(__dirname, "../../..");
  const read = (rel: string) => readFileSync(path.join(WEB, rel), "utf8");

  it("Action のファイルは \"use server\" で始まる (サーバーでだけ動く)", () => {
    expect(read("app/[locale]/(authenticated)/account/_actions/mcpGrants.ts").trimStart().startsWith('"use server"')).toBe(true);
  });

  it("Worker を呼ぶ lib は server-only を import する", () => {
    expect(read("lib/mcp/grants.ts")).toMatch(/^import "server-only";/m);
  });

  it("画面のコンポーネントは access_token・セッション・MCP_CALLBACK_URL・Worker の URL に触れず、自分で fetch しない", () => {
    const text = read("components/settings/AiConnectionsSettings.tsx");
    for (const word of ["access_token", "accessToken", "getSession", "MCP_CALLBACK_URL", "mcp.swim-hub.app", "fetch("]) {
      expect({ word, used: text.includes(word) }).toEqual({ word, used: false });
    }
  });
});
