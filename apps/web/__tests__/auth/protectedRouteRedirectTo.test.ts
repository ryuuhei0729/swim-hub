/**
 * updateSession: 未認証時のログインリダイレクトに redirect_to が付くことの回帰テスト
 *
 * 背景:
 *   middleware には認証ガードが 2 系統ある。
 *     (a) protectedRoutes に載っているパス → redirect_to 付きでログインへ
 *     (b) それ以外の非 public パス → default-deny フォールバックでログインへ (redirect_to 無し)
 *   認証自体はどちらでも守られるため、(a) への登録漏れは**静かに**起きる。
 *   漏れたルートはログイン後に元 URL へ戻れず dashboard 送りになる。
 *   チーム詳細や大会記録の URL はメンバー間で共有されるため実害が大きい。
 *
 * 検証方針:
 *   実物の updateSession を未認証ユーザーで呼び、Location を読む。
 *   protectedRoutes から該当ルートを外すと [V-02] が赤になる。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn(() => ({
    auth: { getClaims: async () => ({ data: null, error: null }) },
  })),
}));

const ORIGINAL_ENV = { ...process.env };

// jsdom は独自実装の Headers を global に置くが、NextRequest が生成する headers は
// undici 由来。両者は別クラスなので instanceof が成立せず、updateSession 内の
// NextResponse.next({ request }) が "request.headers must be an instance of Headers"
// で throw する。Next 実装が参照する global を NextRequest 側の実体に合わせる。
const JSDOM_HEADERS = globalThis.Headers;
const UNDICI_HEADERS = new NextRequest("http://localhost/", { headers: new JSDOM_HEADERS() })
  .headers.constructor as typeof Headers;

beforeEach(() => {
  globalThis.Headers = UNDICI_HEADERS;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key-for-test";
});

afterEach(() => {
  globalThis.Headers = JSDOM_HEADERS;
  process.env = { ...ORIGINAL_ENV };
});

/** NextRequest は headers が Headers インスタンスであることを要求する */
function makeRequest(path: string): NextRequest {
  return new NextRequest(`http://localhost${path}`, { method: "GET", headers: new Headers() });
}

/** 未認証で path にアクセスしたときの Location を返す */
async function locationFor(path: string): Promise<URL> {
  const { updateSession } = await import("@/lib/supabase-auth/middleware");
  const res = await updateSession(makeRequest(path));
  const location = res.headers.get("location");
  if (!location) throw new Error(`no redirect for ${path} (status ${res.status})`);
  return new URL(location, "http://localhost");
}

/**
 * ログイン後に元 URL へ戻す必要があるルート。
 * 共有され得る URL (チーム詳細・大会記録・エントリー) を必ず含めること。
 */
const ROUTES_NEEDING_RETURN = [
  "/ja/dashboard",
  "/ja/practice",
  "/ja/competition",
  "/ja/account",
  "/ja/mypage",
  "/ja/settings",
  "/ja/goals",
  "/ja/bulk-besttime",
  "/ja/teams",
  "/ja/teams/team-abc",
  "/ja/teams/team-abc/competitions/comp-1/entries",
  "/ja/teams/team-abc/competitions/comp-1/records",
  "/ja/teams-admin",
  "/ja/teams-admin/team-abc",
  "/ja/teams-admin/team-abc/practices/p-1/logs",
  // SwimHub Scanner の解析結果の取り込み (docs/specs/scanner-handoff.md W10、成功条件 27)
  "/ja/scanner-import/8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab",
];

describe("updateSession: 未認証リダイレクトの redirect_to", () => {
  it("[V-01-control] 未認証アクセスはログインへ送られる", async () => {
    for (const path of ROUTES_NEEDING_RETURN) {
      const url = await locationFor(path);
      expect(url.pathname, path).toBe("/ja/login");
    }
  });

  it("[V-02] ログイン後に戻れるよう redirect_to に元 URL が入る", async () => {
    for (const path of ROUTES_NEEDING_RETURN) {
      const url = await locationFor(path);
      expect(url.searchParams.get("redirect_to"), path).toBe(path);
    }
  });

  it("[V-03] locale は元 URL のものが保たれる (ja に固定されない)", async () => {
    const url = await locationFor("/en/teams/team-abc");
    expect(url.pathname).toBe("/en/login");
    expect(url.searchParams.get("redirect_to")).toBe("/en/teams/team-abc");
  });

  it("[V-04-control] 公開ページは未認証でもリダイレクトされない", async () => {
    const { updateSession } = await import("@/lib/supabase-auth/middleware");
    for (const path of ["/ja/time-level", "/ja/terms", "/ja/pricing"]) {
      const res = await updateSession(makeRequest(path));
      expect(res.headers.get("location"), path).toBeNull();
    }
  });
});

describe("updateSession: SwimHub Scanner の取り込み画面 (docs/specs/scanner-handoff.md 成功条件 27)", () => {
  it("未ログインで /ja/scanner-import/{id} を開くと /ja/login?redirect_to=/ja/scanner-import/{id} に送る (パスだけ。クエリは付けない)", async () => {
    const url = await locationFor("/ja/scanner-import/8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab?utm=scanner");
    expect(url.pathname).toBe("/ja/login");
    expect(url.searchParams.get("redirect_to")).toBe("/ja/scanner-import/8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab");
  });

  it("/en/scanner-import/{id} は /en/login?redirect_to=/en/scanner-import/{id} に送る (locale を保つ。V-03 と同じ)", async () => {
    const url = await locationFor("/en/scanner-import/8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab");
    expect(url.pathname).toBe("/en/login");
    expect(url.searchParams.get("redirect_to")).toBe("/en/scanner-import/8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab");
  });
});

describe("updateSession: MCP の本人確認 (/mcp/authorize) は state を残す (docs/specs/mcp-server.md 3章・12章)", () => {
  // /mcp/authorize は query の state でどの認可の要求かを束縛する。ログインの後も state が無いと認可をやり直しになる。
  // middleware がパスだけを redirect_to に載せる実装に戻すと、ここが赤になる (Reviewer の指摘: middleware.ts の pathname)
  it("未ログインで /ja/mcp/authorize?state=... を開くと、redirect_to に query ごと載せる", async () => {
    const url = await locationFor("/ja/mcp/authorize?state=st_abc123");
    expect(url.pathname).toBe("/ja/login");
    expect(url.searchParams.get("redirect_to")).toBe("/ja/mcp/authorize?state=st_abc123");
  });

  it("locale を保つ (en)", async () => {
    const url = await locationFor("/en/mcp/authorize?state=st_abc123");
    expect(url.pathname).toBe("/en/login");
    expect(url.searchParams.get("redirect_to")).toBe("/en/mcp/authorize?state=st_abc123");
  });

  it("記号を含む state も、元の query のまま載せる (redirect_to の値として正しく符号化される)", async () => {
    const url = await locationFor("/ja/mcp/authorize?state=a%2Bb%2Fc%3D%26x");
    const back = new URL(url.searchParams.get("redirect_to") ?? "", "http://localhost");
    expect(back.pathname).toBe("/ja/mcp/authorize");
    expect(back.searchParams.get("state")).toBe("a+b/c=&x");
  });

  it("/mcp 以外の保護ルートは従来どおりパスだけ (query を載せない)", async () => {
    const url = await locationFor("/ja/dashboard?tab=goals");
    expect(url.searchParams.get("redirect_to")).toBe("/ja/dashboard");
  });
});
