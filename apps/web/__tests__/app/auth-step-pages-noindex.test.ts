/**
 * ログイン・新規登録の手順の途中のページは noindex にし、入口 (/login) は検索結果に残す
 *
 * 2026-12-10 (docs/specs/auth-entry.md 3): 入口を /login の1画面にまとめ、/signup・/signup/email の
 * ページ本体を消した (middleware が /login・/login/email?mode=signup へ恒久リダイレクトする。
 * auth/legacySignupRedirect.test.ts)。メール画面 /login/email は新規登録側も持つが noindex のまま。
 */

import { existsSync } from "node:fs";
import path from "node:path";
import { describe, it, expect, vi } from "vitest";

vi.mock("next-intl/server", () => ({
  getTranslations: vi.fn(async () => (key: string) => key),
}));

const params = Promise.resolve({ locale: "ja" });

describe("認証まわりのページの robots メタ", () => {
  it.each([
    ["login/email", () => import("@/app/[locale]/(unauthenticated)/login/email/layout")],
    ["reset-password", () => import("@/app/[locale]/(unauthenticated)/reset-password/layout")],
    ["update-password", () => import("@/app/[locale]/(unauthenticated)/update-password/layout")],
  ])("%s は noindex (リンクはたどらせる)", async (_name, load) => {
    const { generateMetadata } = await load();
    const metadata = await generateMetadata({ params });

    expect(metadata.robots).toEqual({ index: false, follow: true });
  });

  it("入口の login は noindex にしない (sitemap に載せている)", async () => {
    const { generateMetadata } = await import("@/app/[locale]/(unauthenticated)/login/layout");
    const metadata = await generateMetadata({ params });

    expect(metadata.robots).toBeUndefined();
  });

  it("/login/email の canonical は /{locale}/login/email のまま (mode などのクエリを含めない)", async () => {
    const { generateMetadata } = await import("@/app/[locale]/(unauthenticated)/login/email/layout");
    const metadata = await generateMetadata({ params });

    expect(metadata.alternates?.canonical).toBe("/ja/login/email");
  });

  it("旧 /signup・/signup/email のページ本体は無い (古い URL は middleware が恒久リダイレクトする)", () => {
    const unauthenticated = path.resolve(__dirname, "../../app/[locale]/(unauthenticated)");
    expect(existsSync(path.join(unauthenticated, "signup/page.tsx"))).toBe(false);
    expect(existsSync(path.join(unauthenticated, "signup/email/page.tsx"))).toBe(false);
  });
});
