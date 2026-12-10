/**
 * Worker の grants の API (GET /grants・DELETE /grants/:id) — 完了条件 A23・A24・A27・A32 (PR3b)
 *
 * 仕様: docs/specs/mcp-server.md 15.2 の 2・3、15.4 の A23・A24・A27・A32、15.8 の `GET /grants`・`DELETE /grants/:id`・その他のメソッド
 *   - 認証は `Authorization: Bearer <Supabase の access_token>` (web・mobile のログインのセッション)。Worker は getUser で確かめ、
 *     無い・失効・改ざんは 401、通信の一時失敗は 503
 *   - userId は確かめた JWT からだけ取る (query・header・body から取らない)
 *   - GET は本人の grant をすべて (ページ送りを最後まで) 読み、`{ grants: [{ id, client_name, created_at }] }` を連携した日の新しい順で返す。
 *     client_name は metadata.clientName → lookupClient の clientName → null。created_at は ISO 8601
 *   - DELETE は本人の grant なら revokeGrant して 204。他人の id・無い id・形の不正な id は 404
 *   - /grants への GET・DELETE 以外は 405。CORS のヘッダは付けない
 *
 * worker.oauth.test.ts と同じく Worker の fetch をプロセスの中で直接呼び、本物の @cloudflare/workers-oauth-provider と supabase-js を通す。
 * 差し替えは KV (fixtures/memoryKv.ts) と Supabase の HTTP (fixtures/supabaseHttp.ts) だけ。
 * grant は本物の認可の流れ (fixtures/oauthClient.ts の fullAuthorization) で作る。
 *
 * ★ QA が決めた (Contract に書かれていない) こと:
 *   - DELETE の成功は本文なしの 204
 *   - 405 の判定は認証の前後どちらでもよいので、405 のテストは有効なトークンを付けて送る
 *   - 401・404 の本文に grant の id・トークンを出さない
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import worker from "../src/index";
import {
  fullAuthorization,
  makeEnv,
  makeRunner,
  mcpRequest,
  ORIGIN,
  refreshTokens,
  type Env,
  type Runner,
  type Tokens,
} from "./fixtures/oauthClient";
import { createSupabaseHttp, OTHER_USER_ID, type SupabaseHttp, TEST_USER_ID } from "./fixtures/supabaseHttp";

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

function freezeDate(iso: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(iso));
}

type Connected = { tokens: Tokens; grantId: string; clientId: string; client: Awaited<ReturnType<typeof fullAuthorization>>["client"] };

/** userId の利用者として、clientName の AI アプリを本物の流れで連携する。MCP のトークンは `${userId}:${grantId}:...` */
async function connect(userId: string, clientName: string): Promise<Connected> {
  const before = http.behavior.userId;
  http.behavior.userId = userId;
  try {
    const { tokens, client } = await fullAuthorization(runner, clientName);
    const [tokenUser, grantId] = tokens.access_token.split(":");
    expect(tokenUser).toBe(userId);
    return { tokens, grantId: grantId ?? "", clientId: client.clientId, client };
  } finally {
    http.behavior.userId = before;
  }
}

function getGrants(bearer: string | null, init: { url?: string; headers?: Record<string, string>; method?: string; body?: string } = {}) {
  const headers: Record<string, string> = { ...(init.headers ?? {}) };
  if (bearer !== null) headers.authorization = `Bearer ${bearer}`;
  return runner.call(new Request(init.url ?? `${ORIGIN}/grants`, { method: init.method ?? "GET", headers, body: init.body }));
}

function deleteGrant(bearer: string | null, grantId: string, query = "") {
  const headers: Record<string, string> = {};
  if (bearer !== null) headers.authorization = `Bearer ${bearer}`;
  return runner.call(new Request(`${ORIGIN}/grants/${grantId}${query}`, { method: "DELETE", headers }));
}

type GrantJson = { id: string; client_name: string | null; created_at: string };

async function grantsOf(res: Response): Promise<GrantJson[]> {
  expect(res.status).toBe(200);
  const body = (await res.clone().json()) as { grants?: GrantJson[] };
  expect(Array.isArray(body.grants)).toBe(true);
  return body.grants ?? [];
}

async function grantRecord(userId: string, grantId: string): Promise<Record<string, unknown> | null> {
  return (await env.OAUTH_KV.get(`grant:${userId}:${grantId}`, { type: "json" })) as Record<string, unknown> | null;
}

const ISO_8601 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

// =============================================================================
// A23: GET /grants
// =============================================================================
describe("A23 — GET /grants は本人の grant だけを返す", () => {
  async function twoUsers() {
    freezeDate("2026-12-01T03:00:00.000Z");
    const claude = await connect(TEST_USER_ID, "Claude");
    freezeDate("2026-12-05T03:00:00.000Z");
    const chatgpt = await connect(TEST_USER_ID, "ChatGPT");
    freezeDate("2026-12-07T03:00:00.000Z");
    const others = await connect(OTHER_USER_ID, "Claude");
    vi.useRealTimers();
    return { claude, chatgpt, others, meWeb: http.issueWebSession(TEST_USER_ID), otherWeb: http.issueWebSession(OTHER_USER_ID) };
  }

  it("本人の grant を、連携した日の新しい順に { id, client_name, created_at } だけで返す (他人の grant は入らない)", async () => {
    const { claude, chatgpt, meWeb } = await twoUsers();
    const res = await getGrants(meWeb);
    expect(res.headers.get("content-type") ?? "").toMatch(/application\/json/);
    const grants = await grantsOf(res);
    expect(grants.map((g) => g.id)).toEqual([chatgpt.grantId, claude.grantId]);
    expect(grants.map((g) => g.client_name)).toEqual(["ChatGPT", "Claude"]);
    for (const g of grants) {
      expect(Object.keys(g).sort()).toEqual(["client_name", "created_at", "id"]);
      expect(g.created_at).toMatch(ISO_8601);
    }
    expect(Date.parse(grants[0]?.created_at ?? "")).toBe(Date.parse("2026-12-05T03:00:00.000Z"));
    expect(Date.parse(grants[1]?.created_at ?? "")).toBe(Date.parse("2026-12-01T03:00:00.000Z"));
  });

  it("他人のトークンでは、他人の grant だけが返る", async () => {
    const { others, otherWeb } = await twoUsers();
    const grants = await grantsOf(await getGrants(otherWeb));
    expect(grants.map((g) => g.id)).toEqual([others.grantId]);
  });

  it("連携が1つも無ければ { grants: [] }", async () => {
    const web = http.issueWebSession(TEST_USER_ID);
    const res = await getGrants(web);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ grants: [] });
  });

  // 変異の設計: userId を query・header・body から取る実装はここで赤になる (他人の grant が返る)
  it.each([
    ["query の user_id", { url: `${ORIGIN}/grants?user_id=${OTHER_USER_ID}` }],
    ["query の userId", { url: `${ORIGIN}/grants?userId=${OTHER_USER_ID}` }],
    ["header の x-user-id", { headers: { "x-user-id": OTHER_USER_ID } }],
  ] as Array<[string, { url?: string; headers?: Record<string, string> }]>)(
    "他人の userId を %s で渡しても、本人の grant だけが返る",
    async (_label, init) => {
      const { claude, chatgpt, others, meWeb } = await twoUsers();
      const grants = await grantsOf(await getGrants(meWeb, init));
      expect(grants.map((g) => g.id).sort()).toEqual([claude.grantId, chatgpt.grantId].sort());
      expect(grants.map((g) => g.id)).not.toContain(others.grantId);
    },
  );

  it("ページ送りを最後まで読む (KV の list が1件ずつしか返さなくても、3件すべてを返す)", async () => {
    const a = await connect(TEST_USER_ID, "App A");
    const b = await connect(TEST_USER_ID, "App B");
    const c = await connect(TEST_USER_ID, "App C");
    const web = http.issueWebSession(TEST_USER_ID);
    env.OAUTH_KV.listPageCap = 1;
    const grants = await grantsOf(await getGrants(web));
    expect(grants.map((g) => g.id).sort()).toEqual([a.grantId, b.grantId, c.grantId].sort());
  });

  describe("client_name の出どころ (metadata.clientName → lookupClient → null)", () => {
    async function patchMetadata(userId: string, grantId: string, metadata: unknown) {
      const record = await grantRecord(userId, grantId);
      if (!record) throw new Error("grant が KV に無い");
      await env.OAUTH_KV.put(`grant:${userId}:${grantId}`, JSON.stringify({ ...record, metadata }));
    }

    it("metadata.clientName があればそれを使う (登録したクライアント名より優先)", async () => {
      const c = await connect(TEST_USER_ID, "From Client");
      await patchMetadata(TEST_USER_ID, c.grantId, { clientName: "From Metadata" });
      const grants = await grantsOf(await getGrants(http.issueWebSession(TEST_USER_ID)));
      expect(grants).toEqual([expect.objectContaining({ id: c.grantId, client_name: "From Metadata" })]);
    });

    it("metadata に clientName が無い古い grant は、lookupClient のクライアント名を使う", async () => {
      const c = await connect(TEST_USER_ID, "Legacy Client");
      await patchMetadata(TEST_USER_ID, c.grantId, {});
      const grants = await grantsOf(await getGrants(http.issueWebSession(TEST_USER_ID)));
      expect(grants).toEqual([expect.objectContaining({ id: c.grantId, client_name: "Legacy Client" })]);
    });

    it("metadata にも無く、クライアントも消えていれば null (500 にしない)", async () => {
      const c = await connect(TEST_USER_ID, "Gone Client");
      await patchMetadata(TEST_USER_ID, c.grantId, {});
      await env.OAUTH_KV.delete(`client:${c.clientId}`);
      const grants = await grantsOf(await getGrants(http.issueWebSession(TEST_USER_ID)));
      expect(grants).toEqual([expect.objectContaining({ id: c.grantId, client_name: null })]);
    });
  });
});

// =============================================================================
// A23: 認証 (401・503)
// =============================================================================
describe("A23 — GET /grants の認証", () => {
  async function withGrant() {
    const c = await connect(TEST_USER_ID, "Claude");
    return c;
  }

  it("Authorization が無ければ 401", async () => {
    const c = await withGrant();
    const res = await getGrants(null);
    expect(res.status).toBe(401);
    expect(await res.text()).not.toContain(c.grantId);
  });

  it.each([
    ["Bearer の後が空", "Bearer "],
    ["Basic 認証", `Basic ${Buffer.from("a:b").toString("base64")}`],
    ["JWT でない文字列", "Bearer not-a-jwt"],
  ])("%s なら 401", async (_label, authorization) => {
    const c = await withGrant();
    const res = await getGrants(null, { headers: { authorization } });
    expect(res.status).toBe(401);
    expect(await res.text()).not.toContain(c.grantId);
  });

  it("失効した (ログアウトした) セッションの JWT は 401", async () => {
    const c = await withGrant();
    const web = http.issueWebSession(TEST_USER_ID);
    http.expireAccessToken(web);
    const res = await getGrants(web);
    expect(res.status).toBe(401);
    expect(await res.text()).not.toContain(c.grantId);
  });

  it("改ざんした JWT (署名の1文字を変える) は 401", async () => {
    const c = await withGrant();
    const web = http.issueWebSession(TEST_USER_ID);
    const tampered = `${web.slice(0, -1)}${web.endsWith("z") ? "Z" : "z"}`;
    const res = await getGrants(tampered);
    expect(res.status).toBe(401);
    expect(await res.text()).not.toContain(c.grantId);
  });

  it("MCP のアクセストークン (Supabase の JWT ではない) は 401", async () => {
    const c = await withGrant();
    const res = await getGrants(c.tokens.access_token);
    expect(res.status).toBe(401);
    expect(await res.text()).not.toContain(c.grantId);
  });

  it("getUser は渡された Bearer をそのまま Supabase に確かめさせる", async () => {
    await withGrant();
    const web = http.issueWebSession(TEST_USER_ID);
    const before = http.count("/auth/v1/user");
    await getGrants(web);
    const calls = http.calls.filter((c) => c.path === "/auth/v1/user").slice(before);
    expect(calls.length).toBeGreaterThanOrEqual(1);
    expect(calls.at(-1)?.headers.authorization).toBe(`Bearer ${web}`);
  });

  it.each(["network", "502", "503"] as const)("getUser が %s なら 503 (401 にしない)", async (b) => {
    const c = await withGrant();
    const web = http.issueWebSession(TEST_USER_ID);
    http.behavior.getUser = b;
    const res = await getGrants(web);
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain(c.grantId);
  });
});

// =============================================================================
// A24: DELETE /grants/:id
// =============================================================================
describe("A24 — DELETE /grants/:id", () => {
  it("本人の grant を消すと 204 で、一覧から外れ、KV からも消える", async () => {
    const keep = await connect(TEST_USER_ID, "ChatGPT");
    const gone = await connect(TEST_USER_ID, "Claude");
    const web = http.issueWebSession(TEST_USER_ID);
    const res = await deleteGrant(web, gone.grantId);
    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
    expect(await grantRecord(TEST_USER_ID, gone.grantId)).toBeNull();
    const grants = await grantsOf(await getGrants(web));
    expect(grants.map((g) => g.id)).toEqual([keep.grantId]);
  });

  // ライブラリの grant の id は A-Z a-z 0-9 - _ の 64 文字から作る (generateRandomString)。16 文字なら約 4 割が - か _ を含む
  it("id に - や _ を含む grant も消せる (204)", async () => {
    let target: Connected | null = null;
    for (let i = 0; i < 40 && !target; i++) {
      const c = await connect(TEST_USER_ID, `App ${i}`);
      if (/[-_]/.test(c.grantId)) target = c;
    }
    if (!target) throw new Error("40 回連携しても - か _ を含む id が出なかった");
    const res = await deleteGrant(http.issueWebSession(TEST_USER_ID), target.grantId);
    expect({ id: target.grantId, status: res.status }).toEqual({ id: target.grantId, status: 204 });
    expect(await grantRecord(TEST_USER_ID, target.grantId)).toBeNull();
  });

  // 15.8.2: 解除の存在の確認は grant:{userId}:{id} を直接読む。KV の list は拠点への反映が遅れることがある
  it("一覧 (KV の list) にまだ出ていない本人の grant でも、キーがあれば消せる (204)", async () => {
    const mine = await connect(TEST_USER_ID, "Claude");
    const web = http.issueWebSession(TEST_USER_ID);
    env.OAUTH_KV.listHidden.add(`grant:${TEST_USER_ID}:${mine.grantId}`);
    expect(await grantsOf(await getGrants(web))).toEqual([]);
    const res = await deleteGrant(web, mine.grantId);
    expect(res.status).toBe(204);
    env.OAUTH_KV.listHidden.clear();
    expect(await grantRecord(TEST_USER_ID, mine.grantId)).toBeNull();
    expect((await mcpRequest(runner, mine.tokens.access_token, "tools/list")).status).toBe(401);
  });

  it("消した grant のアクセストークンは /mcp で 401", async () => {
    const gone = await connect(TEST_USER_ID, "Claude");
    expect((await mcpRequest(runner, gone.tokens.access_token, "tools/list")).status).toBe(200);
    await deleteGrant(http.issueWebSession(TEST_USER_ID), gone.grantId);
    const res = await mcpRequest(runner, gone.tokens.access_token, "tools/list");
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate") ?? "").toContain('error="invalid_token"');
  });

  it("消した grant のリフレッシュトークンは /token で invalid_grant", async () => {
    const gone = await connect(TEST_USER_ID, "Claude");
    await deleteGrant(http.issueWebSession(TEST_USER_ID), gone.grantId);
    const res = await refreshTokens(runner, gone.client, gone.tokens.refresh_token);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_grant");
  });

  it("本人の別の grant は消えず、使い続けられる", async () => {
    const keep = await connect(TEST_USER_ID, "ChatGPT");
    const gone = await connect(TEST_USER_ID, "Claude");
    await deleteGrant(http.issueWebSession(TEST_USER_ID), gone.grantId);
    expect((await mcpRequest(runner, keep.tokens.access_token, "tools/list")).status).toBe(200);
    expect(await grantRecord(TEST_USER_ID, keep.grantId)).not.toBeNull();
  });

  it("他人の grant の id は 404 で、他人の grant は消えず、他人のトークンは使える", async () => {
    const others = await connect(OTHER_USER_ID, "Claude");
    await connect(TEST_USER_ID, "Claude");
    const res = await deleteGrant(http.issueWebSession(TEST_USER_ID), others.grantId);
    expect(res.status).toBe(404);
    expect(await grantRecord(OTHER_USER_ID, others.grantId)).not.toBeNull();
    expect((await mcpRequest(runner, others.tokens.access_token, "tools/list")).status).toBe(200);
  });

  // 変異の設計: userId を query から取る実装は、他人の grant を消して 204 になる
  it.each([`?user_id=${OTHER_USER_ID}`, `?userId=${OTHER_USER_ID}`])(
    "他人の userId を query (%s) で渡しても、他人の grant は消せない (404)",
    async (query) => {
      const others = await connect(OTHER_USER_ID, "Claude");
      const res = await deleteGrant(http.issueWebSession(TEST_USER_ID), others.grantId, query);
      expect(res.status).toBe(404);
      expect(await grantRecord(OTHER_USER_ID, others.grantId)).not.toBeNull();
    },
  );

  it("無い id は 404", async () => {
    await connect(TEST_USER_ID, "Claude");
    const res = await deleteGrant(http.issueWebSession(TEST_USER_ID), "AbCdEfGhIjKlMnOp");
    expect(res.status).toBe(404);
  });

  it("自分の grant の id の先頭だけ (前方一致) は 404 で、grant は消えない", async () => {
    const mine = await connect(TEST_USER_ID, "Claude");
    const res = await deleteGrant(http.issueWebSession(TEST_USER_ID), mine.grantId.slice(0, 8));
    expect(res.status).toBe(404);
    expect(await grantRecord(TEST_USER_ID, mine.grantId)).not.toBeNull();
  });

  it.each([
    ["コロンを含む", "abc:def"],
    ["エンコードした ../", "..%2F..%2Fgrants"],
    ["NUL", "%00"],
    ["300 字", "a".repeat(300)],
    ["空白", "%20"],
  ])("形の不正な id (%s) は 404 (500 にしない)", async (_label, id) => {
    const mine = await connect(TEST_USER_ID, "Claude");
    const res = await deleteGrant(http.issueWebSession(TEST_USER_ID), id);
    expect(res.status).toBe(404);
    expect(await grantRecord(TEST_USER_ID, mine.grantId)).not.toBeNull();
  });

  it("同じ id を2回消すと、2回目は 404", async () => {
    const mine = await connect(TEST_USER_ID, "Claude");
    const web = http.issueWebSession(TEST_USER_ID);
    expect((await deleteGrant(web, mine.grantId)).status).toBe(204);
    expect((await deleteGrant(web, mine.grantId)).status).toBe(404);
  });

  it("Authorization が無ければ 401 で、grant は消えない", async () => {
    const mine = await connect(TEST_USER_ID, "Claude");
    const res = await deleteGrant(null, mine.grantId);
    expect(res.status).toBe(401);
    expect(await grantRecord(TEST_USER_ID, mine.grantId)).not.toBeNull();
  });

  it("MCP のアクセストークンでは消せない (401)", async () => {
    const mine = await connect(TEST_USER_ID, "Claude");
    const res = await deleteGrant(mine.tokens.access_token, mine.grantId);
    expect(res.status).toBe(401);
    expect(await grantRecord(TEST_USER_ID, mine.grantId)).not.toBeNull();
  });

  it("getUser に届かなければ 503 で、grant は消えない", async () => {
    const mine = await connect(TEST_USER_ID, "Claude");
    const web = http.issueWebSession(TEST_USER_ID);
    http.behavior.getUser = "network";
    const res = await deleteGrant(web, mine.grantId);
    expect(res.status).toBe(503);
    expect(await grantRecord(TEST_USER_ID, mine.grantId)).not.toBeNull();
  });
});

// =============================================================================
// その他のメソッド・CORS (15.8)
// =============================================================================
describe("15.8 — /grants の他のメソッドと CORS", () => {
  it.each([
    ["POST", "/grants"],
    ["PUT", "/grants"],
    ["PATCH", "/grants"],
    ["PUT", "/grants/GRANT"],
    ["PATCH", "/grants/GRANT"],
    ["POST", "/grants/GRANT"],
    // 15.8.1 の 5・15.8.2: 一覧に DELETE、1件に GET、id の無い /grants/ はどのメソッドでも 405
    ["DELETE", "/grants"],
    ["GET", "/grants/GRANT"],
    ["GET", "/grants/"],
    ["DELETE", "/grants/"],
  ])("%s %s は 405 で、grant は消えない", async (method, path) => {
    const mine = await connect(TEST_USER_ID, "Claude");
    const web = http.issueWebSession(TEST_USER_ID);
    const res = await runner.call(
      new Request(`${ORIGIN}${path.replace("GRANT", mine.grantId)}`, {
        method,
        headers: { authorization: `Bearer ${web}`, "content-type": "application/json" },
        body: method === "GET" ? undefined : "{}",
      }),
    );
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toMatch(/^(GET|DELETE)$/);
    expect(await grantRecord(TEST_USER_ID, mine.grantId)).not.toBeNull();
  });

  it("OPTIONS (プリフライト) は 405 で、CORS のヘッダを付けない", async () => {
    const res = await runner.call(
      new Request(`${ORIGIN}/grants`, {
        method: "OPTIONS",
        headers: { origin: "https://evil.example", "access-control-request-method": "GET", "access-control-request-headers": "authorization" },
      }),
    );
    expect(res.status).toBe(405);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(res.headers.get("access-control-allow-headers")).toBeNull();
  });

  it("GET・DELETE の応答にも CORS のヘッダを付けない (Origin を付けて送っても)", async () => {
    const mine = await connect(TEST_USER_ID, "Claude");
    const web = http.issueWebSession(TEST_USER_ID);
    const list = await getGrants(web, { headers: { origin: "https://evil.example" } });
    expect(list.status).toBe(200);
    expect(list.headers.get("access-control-allow-origin")).toBeNull();
    const del = await runner.call(
      new Request(`${ORIGIN}/grants/${mine.grantId}`, { method: "DELETE", headers: { authorization: `Bearer ${web}`, origin: "https://evil.example" } }),
    );
    expect(del.status).toBe(204);
    expect(del.headers.get("access-control-allow-origin")).toBeNull();
  });
});

// =============================================================================
// A27: 保護者アカウントは従来どおり断られ、一覧は空
// =============================================================================
describe("A27 — 保護者アカウント", () => {
  it("保護者は連携できず (grant が作られず)、GET /grants は { grants: [] }", async () => {
    http.behavior.isGuardian = true;
    await expect(connect(TEST_USER_ID, "Claude")).rejects.toThrow(/callback/);
    http.behavior.isGuardian = false;
    const res = await getGrants(http.issueWebSession(TEST_USER_ID));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ grants: [] });
  });
});

// =============================================================================
// A32 (A15 の維持): ログ・応答にトークンを出さない
// =============================================================================
describe("A32 — grants の API はトークンを漏らさない", () => {
  it("一覧・解除・失敗 (401・404・503) を通して、ログと /grants の応答に Supabase の JWT・MCP のトークンが出ない", async () => {
    const mine = await connect(TEST_USER_ID, "Claude");
    const others = await connect(OTHER_USER_ID, "ChatGPT");
    const web = http.issueWebSession(TEST_USER_ID);
    await getGrants(web);
    await deleteGrant(web, others.grantId);
    await deleteGrant(web, "nope");
    await getGrants(`${web.slice(0, -1)}Q`);
    await getGrants(mine.tokens.access_token);
    http.behavior.getUser = "503";
    await getGrants(web);
    http.behavior.getUser = "ok";
    await deleteGrant(web, mine.grantId);
    await runner.drain();

    const secrets = [...http.issued, web, mine.tokens.access_token, mine.tokens.refresh_token, others.tokens.access_token, others.tokens.refresh_token];
    const logs = consoleOutput.join("\n");
    const grantResponses = runner.seen.filter((s) => new URL(s.url).pathname.startsWith("/grants")).map((s) => `${JSON.stringify(s.headers)}\n${s.body}`).join("\n");
    expect(grantResponses.length).toBeGreaterThan(0);
    for (const s of secrets) {
      expect({ secret: s.slice(0, 24), inLogs: logs.includes(s), inResponses: grantResponses.includes(s) }).toEqual({
        secret: s.slice(0, 24),
        inLogs: false,
        inResponses: false,
      });
    }
  });
});
