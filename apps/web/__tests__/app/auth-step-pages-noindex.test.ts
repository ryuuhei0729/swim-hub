/**
 * ログイン・新規登録の手順の途中のページは noindex にし、入口 (/login・/signup) は検索結果に残す
 */

import { describe, it, expect, vi } from "vitest";

vi.mock("next-intl/server", () => ({
  getTranslations: vi.fn(async () => (key: string) => key),
}));

const params = Promise.resolve({ locale: "ja" });

describe("認証まわりのページの robots メタ", () => {
  it.each([
    ["login/email", () => import("@/app/[locale]/(unauthenticated)/login/email/layout")],
    ["signup/email", () => import("@/app/[locale]/(unauthenticated)/signup/email/layout")],
    ["reset-password", () => import("@/app/[locale]/(unauthenticated)/reset-password/layout")],
    ["update-password", () => import("@/app/[locale]/(unauthenticated)/update-password/layout")],
  ])("%s は noindex (リンクはたどらせる)", async (_name, load) => {
    const { generateMetadata } = await load();
    const metadata = await generateMetadata({ params });

    expect(metadata.robots).toEqual({ index: false, follow: true });
  });

  it.each([
    ["login", () => import("@/app/[locale]/(unauthenticated)/login/layout")],
    ["signup", () => import("@/app/[locale]/(unauthenticated)/signup/layout")],
  ])("入口の %s は noindex にしない (sitemap に載せている)", async (_name, load) => {
    const { generateMetadata } = await load();
    const metadata = await generateMetadata({ params });

    expect(metadata.robots).toBeUndefined();
  });
});
