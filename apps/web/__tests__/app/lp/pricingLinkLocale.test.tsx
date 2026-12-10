/**
 * LP 料金セクション: リンクが現在の locale を保つことの回帰テスト
 *
 * 背景:
 *   LpPricing の 3 本のリンク (無料プラン CTA / 有料プラン CTA / 料金詳細) は
 *   `https://swim-hub.app/ja/...` と絶対 URL でハードコードされていた。
 *   localePrefix: "always" のため、en/zh/ko/de で LP を見ている閲覧者が
 *   サインアップしようとすると ja に飛ばされていた。
 *
 * 検証方針:
 *   ja 以外の locale で描画し、href を実際に読んで locale が保たれることを見る。
 *   ハードコードに戻すと [V-02] が赤になる。
 *
 * 2026-12-10 (docs/specs/auth-entry.md 3): ログインと新規登録の入口を /login にまとめたので、
 * CTA の行き先は /signup から /login に変わった (文言は変えない)。
 */

import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import LpPricing from "@/app/[locale]/_components/lp/LpPricing";

const t = {
  label: "PRICING",
  h2: "料金",
  lead: "lead",
  detailLink: "料金の詳細",
  free: { name: "Free", price: "¥0", note: "note", items: ["a"], cta: "無料ではじめる" },
  premium: {
    name: "Premium",
    price: "¥500",
    badge: "badge",
    annualNote: "annual",
    items: ["b"],
    cta: "プレミアムにする",
  },
};

function hrefsFor(locale: string): string[] {
  const { container } = render(<LpPricing locale={locale} t={t} />);
  return Array.from(container.querySelectorAll("a")).map((a) => a.getAttribute("href") ?? "");
}

describe("LpPricing: リンクの locale 保持", () => {
  it("[V-01-control] リンクは 3 本あり、行き先は入口 (login) 2 本と pricing 1 本。/signup は無い", () => {
    const hrefs = hrefsFor("ja");
    expect(hrefs).toHaveLength(3);
    expect(hrefs.filter((h) => h.endsWith("/login"))).toHaveLength(2);
    expect(hrefs.filter((h) => h.endsWith("/pricing"))).toHaveLength(1);
    expect(hrefs.filter((h) => h.includes("/signup"))).toEqual([]);
  });

  it("[V-02] ja 以外の locale でも自分の locale に留まる (ja へ強制送還されない)", () => {
    for (const locale of ["en", "zh", "ko", "de"]) {
      const hrefs = hrefsFor(locale);
      expect(hrefs).toEqual([`/${locale}/login`, `/${locale}/login`, `/${locale}/pricing`]);
    }
  });

  it("[V-03] href は絶対 URL でなく locale プレフィックス付きの相対パス", () => {
    for (const href of hrefsFor("en")) {
      expect(href.startsWith("/en/")).toBe(true);
      expect(href).not.toContain("swim-hub.app");
    }
  });

  it("[V-04b] CTA の文言は変えない (無料プラン・有料プランの CTA が入口へのリンクに乗っている)", () => {
    render(<LpPricing locale="ja" t={t} />);
    expect(screen.getByText("無料ではじめる").closest("a")?.getAttribute("href")).toBe("/ja/login");
    expect(screen.getByText("プレミアムにする").closest("a")?.getAttribute("href")).toBe("/ja/login");
  });

  it("[V-04] detailLink のテキストが料金詳細リンクに乗っている", () => {
    render(<LpPricing locale="de" t={t} />);
    expect(screen.getByText("料金の詳細").getAttribute("href")).toBe("/de/pricing");
  });
});
