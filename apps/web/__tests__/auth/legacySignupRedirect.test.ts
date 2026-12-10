/**
 * 旧 URL /signup・/signup/email の恒久リダイレクト (S web)
 *
 * 仕様: docs/specs/auth-entry.md 3 (S web の古い URL)・成功条件 15
 *   [R-01] /{locale}/signup は /{locale}/login へ、クエリを保って恒久リダイレクト (308) する (5ロケール)
 *   [R-02] /{locale}/signup/email は /{locale}/login/email?mode=signup へ、クエリを保って恒久リダイレクトする
 *          (mode は必ず signup。redirect_to などほかのクエリは残す)
 *   [R-03] 境界: /signup で始まるだけの別のパス (/signups・/signup-x) は /login へ送らない
 *   [R-04] ログイン済みで /signup に来ても、404 にならず入口かダッシュボードへ送られる
 *
 * リダイレクトは middleware (middleware.ts か lib/supabase-auth/middleware.ts の updateSession) で返す。
 * next.config の redirects() はここでは見えない (Next の本体が処理する) ので使わない。
 * Supabase の認証だけを差し替え (@supabase/ssr)、middleware の本体と next-intl は本物を通す。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { routing } from "@/i18n/routing";

const auth = vi.hoisted(() => ({
  getClaims: vi.fn(async () => ({ data: null, error: null }) as unknown),
  getUser: vi.fn(async () => ({ data: { user: null }, error: null }) as unknown),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn(() => ({ auth })),
}));

const ORIGINAL_ENV = { ...process.env };

// protectedRouteRedirectTo.test.ts と同じ理由で、Headers を NextRequest 側の実体に合わせる
const JSDOM_HEADERS = globalThis.Headers;
const UNDICI_HEADERS = new NextRequest("http://localhost/", { headers: new JSDOM_HEADERS() })
  .headers.constructor as typeof Headers;

beforeEach(() => {
  globalThis.Headers = UNDICI_HEADERS;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key-for-test";
  auth.getClaims.mockResolvedValue({ data: null, error: null });
  auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
});

afterEach(() => {
  globalThis.Headers = JSDOM_HEADERS;
  process.env = { ...ORIGINAL_ENV };
});

async function request(pathWithQuery: string) {
  const { middleware } = await import("../../middleware");
  return middleware(new NextRequest(`http://localhost${pathWithQuery}`, { method: "GET", headers: new Headers() }));
}

function locationOf(res: Response): URL {
  const location = res.headers.get("location");
  if (!location) throw new Error(`リダイレクトしていない (status ${res.status})`);
  return new URL(location, "http://localhost");
}

describe.each(routing.locales)("[R-01] /%s/signup", (locale) => {
  it(`308 で /${locale}/login へ送る`, async () => {
    const res = await request(`/${locale}/signup`);
    expect(res.status).toBe(308);
    const to = locationOf(res);
    expect(to.pathname).toBe(`/${locale}/login`);
    expect(to.search).toBe("");
  });

  it("クエリ (redirect_to など) を保つ", async () => {
    const res = await request(`/${locale}/signup?redirect_to=${encodeURIComponent(`/${locale}/dashboard`)}&utm_source=lp`);
    expect(res.status).toBe(308);
    const to = locationOf(res);
    expect(to.pathname).toBe(`/${locale}/login`);
    expect(to.searchParams.get("redirect_to")).toBe(`/${locale}/dashboard`);
    expect(to.searchParams.get("utm_source")).toBe("lp");
    // 入口はメール画面ではないので mode を付けない
    expect(to.searchParams.get("mode")).toBeNull();
  });
});

describe.each(routing.locales)("[R-02] /%s/signup/email", (locale) => {
  it(`308 で /${locale}/login/email?mode=signup へ送る`, async () => {
    const res = await request(`/${locale}/signup/email`);
    expect(res.status).toBe(308);
    const to = locationOf(res);
    expect(to.pathname).toBe(`/${locale}/login/email`);
    expect(to.searchParams.get("mode")).toBe("signup");
    expect([...to.searchParams.keys()]).toEqual(["mode"]);
  });

  it("redirect_to を保ち、mode=signup を足す", async () => {
    const rt = `/${locale}/scanner-import/abc`;
    const res = await request(`/${locale}/signup/email?redirect_to=${encodeURIComponent(rt)}`);
    expect(res.status).toBe(308);
    const to = locationOf(res);
    expect(to.pathname).toBe(`/${locale}/login/email`);
    expect(to.searchParams.get("redirect_to")).toBe(rt);
    expect(to.searchParams.get("mode")).toBe("signup");
  });

  it("元の URL に別の mode があっても signup にする (1つだけ)", async () => {
    const res = await request(`/${locale}/signup/email?mode=login`);
    const to = locationOf(res);
    expect(to.searchParams.getAll("mode")).toEqual(["signup"]);
  });
});

describe("[R-03] 境界", () => {
  // 前方一致にすると、/ja/signups は「/signup で始まる」と見なされて書き換えに失敗し、
  // 自分自身へ 308 で送り返す (無限リダイレクト) 壊れ方になる。行き先ではなく「リダイレクトしない」ことを見る。
  // (未ログインで実在しないパスは、middleware が 404 のページへ rewrite する。Location は付かない)
  it.each(["/ja/signups", "/ja/signup-x", "/ja/signupemail", "/ja/signup/emailx", "/ja/signup/email/x", "/ja/signup/other", "/ja/about/ja/signup", "/ja/about/ja/signup/email"])(
    "%s はリダイレクトしない (旧 URL ではない)",
    async (path) => {
      const res = await request(path);
      expect(res.status, path).not.toBe(308);
      expect(res.headers.get("location"), path).toBeNull();
    },
  );

  it("/ja/login と /ja/login/email はリダイレクトしない (未ログイン)", async () => {
    expect((await request("/ja/login")).headers.get("location")).toBeNull();
    expect((await request("/ja/login/email?mode=signup")).headers.get("location")).toBeNull();
  });

  it("locale 無しの /signup も、locale を付ける 308 の先で /login へ向かう", async () => {
    const first = await request("/signup?redirect_to=%2Fja%2Fdashboard");
    expect(first.status).toBe(308);
    const to = locationOf(first);
    if (to.pathname === "/ja/signup") {
      const second = await request(`${to.pathname}${to.search}`);
      expect(second.status).toBe(308);
      const final = locationOf(second);
      expect(final.pathname).toBe("/ja/login");
      expect(final.searchParams.get("redirect_to")).toBe("/ja/dashboard");
    } else {
      expect(to.pathname).toBe("/ja/login");
      expect(to.searchParams.get("redirect_to")).toBe("/ja/dashboard");
    }
  });
});

describe("[R-04] ログイン済みで旧 URL に来たとき", () => {
  it("/ja/signup は 404 にならず、入口かダッシュボードへ送られる", async () => {
    auth.getClaims.mockResolvedValue({
      data: { claims: { sub: "user-1" }, header: {}, signature: new Uint8Array() },
      error: null,
    });
    auth.getUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });

    const res = await request("/ja/signup");
    expect(res.status).toBeGreaterThanOrEqual(300);
    expect(res.status).toBeLessThan(400);
    expect(["/ja/login", "/ja/dashboard"]).toContain(locationOf(res).pathname);
  });
});
