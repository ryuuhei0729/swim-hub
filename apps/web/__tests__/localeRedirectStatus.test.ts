/**
 * locale プレフィックス無しの URL のリダイレクトが恒久的 (308) であること
 *
 * middleware.i18n.test.ts は next-intl をモックしているため、next-intl が実際に何を返すかは
 * 確かめられない (以前のモックは 308 を返していたが、本番の実際の応答は 307 だった)。
 * ここでは next-intl を本物のまま通す。
 */

import { describe, it, expect, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

vi.mock("@/lib/supabase-auth/middleware", () => ({
  updateSession: vi.fn(async () => NextResponse.next()),
}));

async function request(pathname: string) {
  const { middleware } = await import("../middleware");
  return middleware(new NextRequest(`http://localhost${pathname}`, { method: "GET" }));
}

describe("locale プレフィックス無しの URL のリダイレクト", () => {
  it("next-intl 自体は 307 を返す (308 に直す理由の前提)", async () => {
    const createMiddleware = (await import("next-intl/middleware")).default;
    const { routing } = await import("@/i18n/routing");

    const res = createMiddleware(routing)(new NextRequest("http://localhost/pricing"));

    expect(res.status).toBe(307);
  });

  it("/pricing は 308 で /ja/pricing へ送る", async () => {
    const res = await request("/pricing");

    expect(res.status).toBe(308);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/ja/pricing");
    expect(res.headers.get("Content-Security-Policy")).not.toBeNull();
  });

  it("クエリは残したまま 308 で送る", async () => {
    const res = await request("/contact?app=timer");

    expect(res.status).toBe(308);
    const location = new URL(res.headers.get("location")!);
    expect(location.pathname).toBe("/ja/contact");
    expect(location.search).toBe("?app=timer");
  });

  it("/ だけは 307 のまま /ja へ送る", async () => {
    const res = await request("/");

    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/ja");
  });

  it("locale 付きの URL はリダイレクトしない", async () => {
    const res = await request("/ja/pricing");

    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
  });

  // v2 D9 (2026-12-14): サーバーアクションの要求 (URL のロケール付きの POST) でも、本物の next-intl が判定した
  // ロケールが updateSession に渡る要求の X-NEXT-INTL-LOCALE に載る (getLocale() がそれを読む)
  it.each([
    ["/en/account", "en"],
    ["/ja/account", "ja"],
    ["/de/teams", "de"],
  ])("サーバーアクションの POST %s では、updateSession に渡る要求の X-NEXT-INTL-LOCALE が %s", async (pathname, locale) => {
    const { updateSession } = await import("@/lib/supabase-auth/middleware");
    const mockUpdateSession = vi.mocked(updateSession);
    mockUpdateSession.mockClear();
    const { middleware } = await import("../middleware");

    await middleware(
      new NextRequest(`http://localhost${pathname}`, {
        method: "POST",
        headers: { "Next-Action": "0123456789abcdef", "Content-Type": "text/plain;charset=UTF-8" },
      }),
    );

    expect(mockUpdateSession).toHaveBeenCalledOnce();
    const passed = mockUpdateSession.mock.calls[0]![0] as NextRequest;
    expect(passed.headers.get("X-NEXT-INTL-LOCALE")).toBe(locale);
  });
});

