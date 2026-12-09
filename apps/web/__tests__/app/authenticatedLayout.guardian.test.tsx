// =============================================================================
// (authenticated)/layout.tsx — 保護者アカウントには中身を出さない
// =============================================================================
//
//   [GL-1] 保護者なら、どのページでも children も DashboardLayout も描かず、
//          「アプリでご利用ください」の案内 (GuardianAppOnlyNotice) だけを返す
//   [GL-2] 保護者はオンボーディング未完了でもオンボーディングへ送らない (書き込みになるため)
//   [GL-3] 保護者でなければ今まで通り DashboardLayout の中に children を出す
//   [GL-4] 保護者かどうかの判定に失敗したら、通常の画面を出す (書き込みは DB と API で拒否される)
//   [GL-5〜] オンボーディング未完了でオンボーディングへ送るとき、元のパス (x-current-path) を検証して
//          redirect_to に載せる (docs/specs/scanner-handoff.md §7.2-4。SwimHub Scanner の取り込み画面に戻すため)。
//          悪意あるパスは載せない。元のパスが無いときは従来どおり /{locale}/onboarding だけ
// =============================================================================

import React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  /** middleware が付ける x-current-path。null ならヘッダーなし */
  currentPath: "/ja/dashboard" as string | null,
  /** middleware が付けるそれ以外のヘッダー (MCP の state の受け渡しの検証で、実物の middleware の出力を流し込む) */
  forwarded: {} as Record<string, string>,
  /** middleware (実物の updateSession) のログイン判定に使う claims の sub。null なら未ログイン */
  sub: "user-1" as string | null,
  profile: { onboarding_completed: true } as { onboarding_completed: boolean } | null,
  redirect: vi.fn((path: string) => {
    throw new Error(`REDIRECT:${path}`);
  }),
}));

vi.mock("next/headers", () => ({
  headers: async () =>
    new Headers({ ...mocks.forwarded, ...(mocks.currentPath === null ? {} : { "x-current-path": mocks.currentPath }) }),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn(() => ({
    auth: {
      getClaims: async () => ({ data: mocks.sub ? { claims: { sub: mocks.sub } } : null, error: null }),
      getUser: async () => ({ data: { user: mocks.sub ? { id: mocks.sub } : null }, error: null }),
    },
  })),
}));

vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
}));

vi.mock("@/lib/supabase-server-auth", () => ({
  getServerUser: vi.fn(async () => ({ id: "user-1" })),
  getServerUserProfile: vi.fn(async () => mocks.profile),
  getServerSubscription: vi.fn(async () => null),
}));

vi.mock("@/components/layout/DashboardLayout", () => ({
  default: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="dashboard-layout">{children}</div>
  ),
}));

vi.mock("@/components/auth/SubscriptionHydrator", () => ({
  SubscriptionHydrator: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/components/auth/GuardianAppOnlyNotice", () => ({
  GuardianAppOnlyNotice: () => <div data-testid="guardian-notice">アプリでご利用ください</div>,
}));

// @/lib/guardian-guard は vitest.setup.ts で「保護者ではない」にモック済み
import { isGuardianUser } from "@/lib/guardian-guard";
import AuthenticatedGroupLayout from "@/app/[locale]/(authenticated)/layout";

async function renderLayout() {
  const element = await AuthenticatedGroupLayout({
    children: <div data-testid="page-content">チームの記録</div>,
    params: Promise.resolve({ locale: "ja" }),
  });
  return render(element);
}

beforeEach(() => {
  mocks.currentPath = "/ja/dashboard";
  mocks.forwarded = {};
  mocks.sub = "user-1";
  mocks.profile = { onboarding_completed: true };
  mocks.redirect.mockClear();
  vi.mocked(isGuardianUser).mockResolvedValue(false);
});

describe("(authenticated)/layout — 保護者アカウント", () => {
  it("[GL-1] 保護者には案内だけを出し、ページの中身も DashboardLayout も描かない", async () => {
    vi.mocked(isGuardianUser).mockResolvedValue(true);

    await renderLayout();

    expect(screen.getByTestId("guardian-notice")).toBeInTheDocument();
    expect(screen.queryByTestId("page-content")).toBeNull();
    expect(screen.queryByTestId("dashboard-layout")).toBeNull();
    expect(isGuardianUser).toHaveBeenCalledWith("user-1");
  });

  it("[GL-2] 保護者はオンボーディング未完了でもオンボーディングへ送らない", async () => {
    vi.mocked(isGuardianUser).mockResolvedValue(true);
    mocks.profile = { onboarding_completed: false };

    await renderLayout();

    expect(mocks.redirect).not.toHaveBeenCalled();
    expect(screen.getByTestId("guardian-notice")).toBeInTheDocument();
  });

  it("[GL-3] 保護者でなければ DashboardLayout の中にページを出す", async () => {
    await renderLayout();

    expect(screen.getByTestId("dashboard-layout")).toBeInTheDocument();
    expect(screen.getByTestId("page-content")).toBeInTheDocument();
    expect(screen.queryByTestId("guardian-notice")).toBeNull();
  });

  it("[GL-4] 判定に失敗したら通常の画面を出す", async () => {
    vi.mocked(isGuardianUser).mockRejectedValue(new Error("db down"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    await renderLayout();

    expect(screen.getByTestId("page-content")).toBeInTheDocument();
    expect(screen.queryByTestId("guardian-notice")).toBeNull();
  });

  it("保護者でなく、オンボーディング未完了なら従来どおりオンボーディングへ送る (元のパスが無いとき)", async () => {
    // §7.2-4 で元のパスを redirect_to に載せるようになったので、「従来どおり」は元のパスが無いときに見る
    mocks.currentPath = null;
    mocks.profile = { onboarding_completed: false };

    await expect(renderLayout()).rejects.toThrow(/^REDIRECT:\/ja\/onboarding$/);
  });
});

// =============================================================================
// オンボーディングへ送るときの redirect_to (docs/specs/scanner-handoff.md §7.2-4 / W10、成功条件 43 / 44)
// =============================================================================
describe("(authenticated)/layout — オンボーディング未完了のときの redirect_to", () => {
  const ID = "8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab";

  /** redirect に渡った URL (例外のメッセージから取り出す) */
  async function redirectedTo(): Promise<URL> {
    const error = await renderLayout().then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(error?.message, "オンボーディングへ送っていない").toMatch(/^REDIRECT:/);
    return new URL(error!.message.slice("REDIRECT:".length), "http://localhost");
  }

  beforeEach(() => {
    mocks.profile = { onboarding_completed: false };
  });

  it("[GL-5] 取り込み画面から来たら /ja/onboarding?redirect_to=/ja/scanner-import/{id} へ送る", async () => {
    mocks.currentPath = `/ja/scanner-import/${ID}`;

    const url = await redirectedTo();
    expect(url.origin).toBe("http://localhost");
    expect(url.pathname).toBe("/ja/onboarding");
    expect(url.searchParams.get("redirect_to")).toBe(`/ja/scanner-import/${ID}`);
  });

  it("[GL-6] locale は元のパスのものを保つ (en)", async () => {
    mocks.currentPath = `/en/scanner-import/${ID}`;
    const element = AuthenticatedGroupLayout({
      children: <div />,
      params: Promise.resolve({ locale: "en" }),
    });
    const error = await element.then(
      () => null,
      (e: unknown) => e as Error,
    );
    const url = new URL(error!.message.slice("REDIRECT:".length), "http://localhost");
    expect(url.pathname).toBe("/en/onboarding");
    expect(url.searchParams.get("redirect_to")).toBe(`/en/scanner-import/${ID}`);
  });

  it.each([
    ["//evil.com"],
    ["/ja//evil.com"],
    ["/\\evil.com"],
    ["/ja/%2F%2Fevil.com"],
    ["/ja/../../evil.com"],
    ["/ja/scanner-import/%2e%2e/%2e%2e/evil.com"],
  ])("[GL-7] 悪意あるパス (%s) は redirect_to に載せない", async (bad) => {
    mocks.currentPath = bad;

    const url = await redirectedTo();
    expect(url.origin).toBe("http://localhost");
    expect(url.pathname).toBe("/ja/onboarding");
    expect(url.searchParams.get("redirect_to")).toBeNull();
    expect(url.toString()).not.toContain("evil.com");
  });

  it("[GL-8] 元のパスが空なら従来どおり /ja/onboarding だけ", async () => {
    mocks.currentPath = "";

    await expect(renderLayout()).rejects.toThrow(/^REDIRECT:\/ja\/onboarding$/);
  });

  it("[GL-9] オンボーディングの画面そのものでは送らない (無限リダイレクトにしない)", async () => {
    mocks.currentPath = "/ja/onboarding";

    await renderLayout();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("[GL-10] オンボーディング完了済みなら送らない (redirect_to も付けない)", async () => {
    mocks.currentPath = `/ja/scanner-import/${ID}`;
    mocks.profile = { onboarding_completed: true };

    await renderLayout();
    expect(mocks.redirect).not.toHaveBeenCalled();
    expect(screen.getByTestId("page-content")).toBeInTheDocument();
  });
});

// =============================================================================
// MCP の本人確認 (/mcp/authorize?state=...) をオンボーディング前に開いたとき (docs/specs/mcp-server.md 12章 R3)
//   実物の middleware (updateSession) をログイン済みで通し、レスポンスに付けた x-current-* のヘッダーをそのまま
//   layout に渡す (middleware と layout の間の受け渡し方 = ヘッダー名に依存しない)。
//   オンボーディングを終えた後に state ごと戻れないと、認可を最初からやり直しになる
// =============================================================================
describe("(authenticated)/layout — MCP の本人確認の state をオンボーディングの後まで残す (R3)", () => {
  const JSDOM_HEADERS = globalThis.Headers;
  const ORIGINAL_ENV = { ...process.env };

  async function forwardFromMiddleware(path: string) {
    const { NextRequest } = await import("next/server");
    const UNDICI_HEADERS = new NextRequest("http://localhost/", { headers: new JSDOM_HEADERS() }).headers
      .constructor as typeof Headers;
    globalThis.Headers = UNDICI_HEADERS;
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key-for-test";
    try {
      const { updateSession } = await import("@/lib/supabase-auth/middleware");
      const res = await updateSession(new NextRequest(`http://localhost${path}`, { method: "GET", headers: new Headers() }));
      expect(res.headers.get("location"), "ログイン済みなのにリダイレクトされた").toBeNull();
      const forwarded: Record<string, string> = {};
      res.headers.forEach((value, key) => {
        if (key.startsWith("x-current-") && key !== "x-current-path") forwarded[key] = value;
      });
      mocks.forwarded = forwarded;
      mocks.currentPath = res.headers.get("x-current-path");
    } finally {
      globalThis.Headers = JSDOM_HEADERS;
      process.env = { ...ORIGINAL_ENV };
    }
  }

  async function onboardingRedirect(): Promise<URL> {
    const error = await renderLayout().then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(error?.message, "オンボーディングへ送っていない").toMatch(/^REDIRECT:/);
    return new URL(error!.message.slice("REDIRECT:".length), "http://localhost");
  }

  beforeEach(() => {
    mocks.profile = { onboarding_completed: false };
  });

  it("/ja/mcp/authorize?state=... からは /ja/onboarding?redirect_to=/ja/mcp/authorize?state=... へ送る", async () => {
    await forwardFromMiddleware("/ja/mcp/authorize?state=st_abc123");
    const url = await onboardingRedirect();
    expect(url.pathname).toBe("/ja/onboarding");
    expect(url.searchParams.get("redirect_to")).toBe("/ja/mcp/authorize?state=st_abc123");
  });

  it("記号を含む state も元のまま戻せる", async () => {
    await forwardFromMiddleware("/ja/mcp/authorize?state=a%2Bb%2Fc%3D%26x");
    const url = await onboardingRedirect();
    const back = new URL(url.searchParams.get("redirect_to") ?? "", "http://localhost");
    expect(back.pathname).toBe("/ja/mcp/authorize");
    expect(back.searchParams.get("state")).toBe("a+b/c=&x");
  });

  it("/mcp 以外 (SwimHub Scanner の取り込み画面) は従来どおりパスだけ (query を載せない)", async () => {
    await forwardFromMiddleware("/ja/scanner-import/8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab?utm=scanner");
    const url = await onboardingRedirect();
    expect(url.searchParams.get("redirect_to")).toBe("/ja/scanner-import/8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab");
  });

  it("query に外部の URL を混ぜても、戻り先は同じオリジンの /ja/mcp/authorize のまま", async () => {
    await forwardFromMiddleware("/ja/mcp/authorize?state=x&redirect_to=https%3A%2F%2Fevil.example%2F");
    const url = await onboardingRedirect();
    expect(url.origin).toBe("http://localhost");
    const back = new URL(url.searchParams.get("redirect_to") ?? "", "http://localhost");
    expect(back.origin).toBe("http://localhost");
    expect(back.pathname).toBe("/ja/mcp/authorize");
  });
});
