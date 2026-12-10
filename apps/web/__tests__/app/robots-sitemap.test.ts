/**
 * robots.txt の Disallow が実際の URL (locale 付き) に当たり、sitemap の公開ページを塞がないこと
 *
 * 以前は Disallow が /dashboard のように locale 無しで書かれていて、
 * 実際の URL (/ja/dashboard) にはどれも当たっていなかった。
 */

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { routing } from "@/i18n/routing";

/** robots.txt の Disallow (前方一致) に当たるか。ワイルドカードは使っていないので前方一致だけを見る */
function isDisallowed(pathname: string): boolean {
  const rules = robots().rules;
  const rule = Array.isArray(rules) ? rules[0] : rules;
  if (!rule) throw new Error("robots() にルールがありません");
  const disallow = rule.disallow ?? [];
  return (Array.isArray(disallow) ? disallow : [disallow]).some((d) => pathname.startsWith(d));
}

describe("robots.txt", () => {
  it("全 locale のログインが要るページ (app/[locale]/(authenticated) の直下) を塞ぐ", () => {
    const authenticatedPaths = fs
      .readdirSync(path.resolve(__dirname, "../../app/[locale]/(authenticated)"), { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith("_"))
      .map((e) => `/${e.name}`);
    expect(authenticatedPaths).toEqual(expect.arrayContaining(["/dashboard", "/teams", "/onboarding"]));

    for (const locale of routing.locales) {
      for (const p of [...authenticatedPaths, "/teams/abc", "/teams-admin/abc"]) {
        expect(isDisallowed(`/${locale}${p}`), `/${locale}${p}`).toBe(true);
      }
    }
  });

  it("locale 無しのリダイレクト元も塞ぐ", () => {
    expect(isDisallowed("/dashboard")).toBe(true);
  });

  it("sitemap に載せた公開ページはどれも塞がない", () => {
    const urls = sitemap().map((entry) => new URL(entry.url).pathname);

    expect(urls.length).toBeGreaterThan(0);
    for (const pathname of urls) {
      expect(isDisallowed(pathname), pathname).toBe(false);
    }
  });
});

// 公開ドキュメント /{locale}/ai (docs/specs/mcp-server.md 15章 A31): 他の公開ページと同じ扱い。
// /mcp (ログインが要る本人確認) は塞いだままで、sitemap にも載せない。
describe("公開ドキュメント /ai と /mcp の扱い", () => {
  const sitemapPathnames = () => sitemap().map((entry) => new URL(entry.url).pathname);

  it("sitemap に全 locale の /{locale}/ai が載り、hreflang で全 locale を相互参照する", () => {
    const entries = sitemap();
    for (const locale of routing.locales) {
      const entry = entries.find((e) => new URL(e.url).pathname === `/${locale}/ai`);
      expect(entry, `/${locale}/ai`).toBeDefined();
      const languages = entry?.alternates?.languages ?? {};
      for (const other of routing.locales) {
        expect(new URL(String(languages[other as keyof typeof languages])).pathname, `${locale} → ${other}`).toBe(
          `/${other}/ai`,
        );
      }
    }
  });

  it("robots.txt は /{locale}/ai を塞がない", () => {
    for (const locale of routing.locales) {
      expect(isDisallowed(`/${locale}/ai`), `/${locale}/ai`).toBe(false);
    }
  });

  it("/mcp は従来どおり全 locale で塞ぎ、sitemap に載せない (退行の確認)", () => {
    for (const locale of routing.locales) {
      expect(isDisallowed(`/${locale}/mcp/authorize`), `/${locale}/mcp/authorize`).toBe(true);
    }
    expect(isDisallowed("/mcp/authorize")).toBe(true);
    expect(sitemapPathnames().filter((p) => /^\/[a-z]{2}\/mcp(\/|$)/.test(p))).toEqual([]);
  });
});
