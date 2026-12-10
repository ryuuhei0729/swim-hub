/**
 * updateSession: 存在しない URL は、未ログインでもログインへ送らずに 404 にする
 *
 * 背景:
 *   以前は「公開ルートでも保護ルートでもない URL」を全てログインへ送っていた。
 *   /ja/月・/ja/blog のような存在しない URL も 307 でログインに飛ぶため、
 *   検索エンジンには「リダイレクトがあるページ」として溜まっていた (2026-11 の Search Console)。
 *
 * 404 の判定は「どの一覧にも載っていない」ことで行うので、実在するページを一覧に
 * 載せ忘れると未ログインには 404 になる。app/[locale] 配下のページを実際に列挙して、
 * どれも 404 にならないことを確かめる。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";

const auth = vi.hoisted(() => ({
  getClaims: vi.fn(),
  getUser: vi.fn(),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn(() => ({ auth })),
}));

const ORIGINAL_ENV = { ...process.env };

// middlewareAuthCheck.test.ts と同じ理由で、Headers を NextRequest 側の実体に合わせる
const JSDOM_HEADERS = globalThis.Headers;
const UNDICI_HEADERS = new NextRequest("http://localhost/", { headers: new JSDOM_HEADERS() })
  .headers.constructor as typeof Headers;

const LOGGED_OUT = { data: null, error: null };
const LOGGED_IN = { data: { claims: { sub: "user-1" }, header: {}, signature: new Uint8Array() }, error: null };

beforeEach(() => {
  globalThis.Headers = UNDICI_HEADERS;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key-for-test";
  auth.getClaims.mockReset();
  auth.getUser.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  globalThis.Headers = JSDOM_HEADERS;
  process.env = { ...ORIGINAL_ENV };
  vi.restoreAllMocks();
});

type Outcome =
  | { kind: "redirect"; to: string; redirectTo: string | null }
  | { kind: "notFound" }
  | { kind: "pass" };

async function run(pathname: string): Promise<Outcome> {
  const { updateSession } = await import("@/lib/supabase-auth/middleware");
  const res = await updateSession(
    new NextRequest(`http://localhost${pathname}`, { method: "GET", headers: new Headers() }),
  );
  const location = res.headers.get("location");
  if (location) {
    const url = new URL(location, "http://localhost");
    return { kind: "redirect", to: url.pathname, redirectTo: url.searchParams.get("redirect_to") };
  }
  const rewrite = res.headers.get("x-middleware-rewrite");
  if (rewrite && new URL(rewrite).pathname.endsWith("/_not-found")) return { kind: "notFound" };
  return { kind: "pass" };
}

/** app/[locale] 配下で page.tsx を持つルートを、route group を除いたパスで列挙する */
function listLocalePageRoutes(): string[] {
  const root = path.resolve(__dirname, "../../app/[locale]");
  const routes: string[] = [];
  const walk = (dir: string, segments: string[]) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) {
        if (entry.name === "page.tsx") routes.push("/" + segments.join("/"));
        continue;
      }
      if (entry.name.startsWith("_")) continue; // private folder (ルートにならない)
      const isGroup = entry.name.startsWith("(") && entry.name.endsWith(")");
      // 動的セグメントは実在しそうな値に置き換える
      const segment = entry.name.startsWith("[") ? "sample-id" : entry.name;
      walk(path.join(dir, entry.name), isGroup ? segments : [...segments, segment]);
    }
  };
  walk(root, []);
  return routes.map((r) => (r === "/" ? "" : r));
}

describe("updateSession: 存在しない URL は 404 にする", () => {
  it("未ログインで存在しない URL を開くと、ログインへ送らずに 404 にする", async () => {
    auth.getClaims.mockResolvedValue(LOGGED_OUT);

    // 2026-11 の Search Console で「クロール済み - インデックス未登録」「リダイレクト」に溜まっていた URL
    for (const pathname of ["/ja/月", "/ja/blog", "/en/Jahr", "/ja/guide", "/ko/no-such-page/deep"]) {
      expect(await run(encodeURI(pathname)), pathname).toEqual({ kind: "notFound" });
    }
    // 保護ルートと同じ文字列で始まるだけの URL も、保護ルートとは扱わない
    for (const pathname of ["/ja/practice-menu", "/ja/goalsetting", "/ja/teamsxyz", "/ja/settings-old"]) {
      expect(await run(encodeURI(pathname)), pathname).toEqual({ kind: "notFound" });
    }
  });

  it("404 の書き換え先は同じ locale の、ページを持たないパスにする", async () => {
    auth.getClaims.mockResolvedValue(LOGGED_OUT);
    const { updateSession } = await import("@/lib/supabase-auth/middleware");

    const res = await updateSession(
      new NextRequest("http://localhost/en/blog", { method: "GET", headers: new Headers() }),
    );

    expect(new URL(res.headers.get("x-middleware-rewrite")!).pathname).toBe("/en/_not-found");
  });

  it("書き換え先の /<locale>/_not-found に当たるページが無い (locale 直下に動的セグメントを置くと当たってしまう)", () => {
    const localeDir = path.resolve(__dirname, "../../app/[locale]");
    const dirsDirectlyUnderLocale = fs
      .readdirSync(localeDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .flatMap((e) =>
        e.name.startsWith("(")
          ? fs
              .readdirSync(path.join(localeDir, e.name), { withFileTypes: true })
              .filter((c) => c.isDirectory())
              .map((c) => c.name)
          : [e.name],
      );

    expect(dirsDirectlyUnderLocale).toContain("pricing"); // 列挙が空振りしていないこと
    expect(dirsDirectlyUnderLocale).not.toContain("_not-found");
    expect(dirsDirectlyUnderLocale.filter((name) => name.startsWith("["))).toEqual([]);
  });

  it("ログイン済みで存在しない URL を開いたときは、そのまま通す (Next.js が 404 を返す)", async () => {
    auth.getClaims.mockResolvedValue(LOGGED_IN);

    expect(await run("/ja/blog")).toEqual({ kind: "pass" });
  });

  it("/update-password は未ログインなら redirect_to 無しでログインへ送る (404 にしない)", async () => {
    auth.getClaims.mockResolvedValue(LOGGED_OUT);

    expect(await run("/ja/update-password")).toEqual({ kind: "redirect", to: "/ja/login", redirectTo: null });
  });

  it("保護ルートは従来どおり redirect_to 付きでログインへ送る", async () => {
    auth.getClaims.mockResolvedValue(LOGGED_OUT);

    expect(await run("/ja/teams/abc")).toEqual({ kind: "redirect", to: "/ja/login", redirectTo: "/ja/teams/abc" });
    expect(await run("/ja/settings")).toEqual({ kind: "redirect", to: "/ja/login", redirectTo: "/ja/settings" });
  });

  it("app/[locale] 配下の実在するページは、未ログインでも 404 にならない", async () => {
    auth.getClaims.mockResolvedValue(LOGGED_OUT);
    const routes = listLocalePageRoutes();

    // 列挙が空振りしていないこと (公開・保護の両方のページが拾えている)
    expect(routes).toEqual(expect.arrayContaining(["", "/pricing", "/login/email", "/dashboard", "/teams/sample-id"]));

    for (const route of routes) {
      expect((await run(`/ja${route}`)).kind, `/ja${route}`).not.toBe("notFound");
    }
  });

  // SwimHub Scanner の取り込み画面 (docs/specs/scanner-handoff.md W7 / W10、成功条件 27)
  it("scanner-import のページがあり、未ログインでは 404 ではなく redirect_to 付きでログインへ送る", async () => {
    auth.getClaims.mockResolvedValue(LOGGED_OUT);

    expect(listLocalePageRoutes()).toContain("/scanner-import/sample-id");
    expect(await run("/ja/scanner-import/8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab")).toEqual({
      kind: "redirect",
      to: "/ja/login",
      redirectTo: "/ja/scanner-import/8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab",
    });
  });

  it("scanner-import に似た存在しない URL は 404 のまま (境界)", async () => {
    auth.getClaims.mockResolvedValue(LOGGED_OUT);

    expect(await run("/ja/scanner-imports")).toEqual({ kind: "notFound" });
  });
});

// 公開ドキュメント /{locale}/ai (docs/specs/mcp-server.md 15章 裁定 5・A31)。
// /mcp (同意の後の本人確認) はログインが要るまま。
describe("updateSession: 公開ドキュメント /ai はログイン無しで開ける", () => {
  const LOCALES = ["ja", "en", "zh", "ko", "de"];

  it("未ログインで /{locale}/ai を開くと、ログインへ送らず 404 にもせずにそのまま通す (5 言語)", async () => {
    auth.getClaims.mockResolvedValue(LOGGED_OUT);

    for (const locale of LOCALES) {
      expect(await run(`/${locale}/ai`), `/${locale}/ai`).toEqual({ kind: "pass" });
    }
  });

  it("ログイン済みで /ja/ai を開いても、ダッシュボードへ送らずにそのまま通す", async () => {
    auth.getClaims.mockResolvedValue(LOGGED_IN);
    auth.getUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });

    expect(await run("/ja/ai")).toEqual({ kind: "pass" });
  });

  it("/ai に似た存在しない URL は 404 のまま (境界。/ai を前方一致だけで公開にしない)", async () => {
    auth.getClaims.mockResolvedValue(LOGGED_OUT);

    for (const pathname of ["/ja/aix", "/ja/ai-docs", "/en/aiko"]) {
      expect(await run(pathname), pathname).toEqual({ kind: "notFound" });
    }
  });

  it("/mcp/authorize は従来どおり、未ログインなら redirect_to 付きでログインへ送る (退行の確認)", async () => {
    auth.getClaims.mockResolvedValue(LOGGED_OUT);

    expect(await run("/ja/mcp/authorize")).toEqual({ kind: "redirect", to: "/ja/login", redirectTo: "/ja/mcp/authorize" });
    expect(await run("/en/mcp/authorize?state=st_1")).toEqual({
      kind: "redirect",
      to: "/en/login",
      redirectTo: "/en/mcp/authorize?state=st_1",
    });
  });

  it("/ai のページが app/[locale] の下にあり、未ログインで 404 にならない一覧に入る", () => {
    expect(listLocalePageRoutes()).toContain("/ai");
  });
});
