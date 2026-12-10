/**
 * プライバシーポリシー・利用規約: AI 連携の節と、locale ごとの本文の言語 (docs/specs/mcp-server.md 15章)
 *
 * 仕様:
 *   - A31: ポリシー・規約に AI 連携の節があり、更新日が新しい (2026-12-10)
 *   - 裁定 6: 本文は ja が日本語、それ以外の locale (en・ko・zh・de) は英語
 *     (審査員は英語で読む。韓国語・中国語・ドイツ語の本文はスコープ外で、英語を出す)
 *
 * ページ (async Server Component) を呼び、返った要素を本物の messages で描画して DOM を読む。
 * 本文の作り方 (ページに直書き・messages・locale 別のコンポーネント) には依存しない。
 * locale は params と next-intl/server (getLocale / getTranslations) の両方から同じ値を渡す (publicPageHarness.tsx)。
 *
 * トートロジー回避:
 *   - 「AI 連携の節」は h2 の見出しに単語の AI があることで見る。既存の見出しには AI が無い (2026-12-10 時点の
 *     ja の見出しはポリシー 10 個・規約 11 個で、どれも AI を含まない) ので、節を足さない限り赤のまま
 *   - 英語の本文は「見出しと節の本文に日本語・中国語・韓国語の文字が無い」ことと
 *     「ja と同じ数の見出しがある (一部だけの翻訳ではない)」こと、「ko・zh・de の見出しが en と一致する」ことで見る
 *   - 更新日は新しい日付があることに加え、古い日付 (2026-05-07) が残っていないことも見る
 */
import { screen } from "@testing-library/react";
import { createTranslator } from "next-intl";
import { describe, it, expect } from "vitest";
import {
  JAPANESE,
  KANA,
  MESSAGES,
  NON_ENGLISH_SCRIPT,
  NON_JA_LOCALES,
  renderServerPage as renderPage,
} from "./publicPageHarness";

import PrivacyPage from "@/app/[locale]/(unauthenticated)/privacy/page";
import TermsPage from "@/app/[locale]/(unauthenticated)/terms/page";

/** 単語としての AI (Email・MAIL などの一部に当たらない) */
const AI_WORD = /(^|[^A-Za-z])AI([^A-Za-z]|$)/;

/** 2026-12-10 を、各 locale の書き方のどれかで表したもの */
const NEW_DATE = /2026年12月10日|2026년 12월 10일|Dec(?:ember)?\.? 10, 2026|10 Dec(?:ember)? 2026|10\. Dezember 2026|2026-12-10|2026\/12\/10/;
/** 古い更新日 2026-05-07 */
const OLD_DATE = /2026年5月7日|2026年05月07日|2026년 5월 7일|May 7, 2026|7 May 2026|7\. Mai 2026|2026-05-07|2026\/0?5\/0?7/;

function headings(): HTMLElement[] {
  return screen.queryAllByRole("heading", { level: 2 });
}

/** 見出しを含む節 (見出しの親要素) の文字列 */
function sectionText(heading: HTMLElement): string {
  return heading.parentElement?.textContent ?? "";
}

/** 見出しに単語の AI を含む h2 と、その節の本文 (見出しを除く)。無ければ赤にする */
function aiSection(): { heading: string; body: string } {
  const heading = headings().find((h) => AI_WORD.test(h.textContent ?? ""));
  if (!heading) {
    throw new Error(`見出しに AI を含む h2 が無い (見出し: ${headings().map((h) => h.textContent).join(" / ")})`);
  }
  const title = heading.textContent ?? "";
  return { heading: title, body: sectionText(heading).replace(title, "") };
}

/** 2026-12-10 時点の ja の見出しの数 (AI 連携の節を足す前) */
const PAGES = [
  { name: "プライバシーポリシー", Page: PrivacyPage as unknown, jaHeadingsBefore: 10 },
  { name: "利用規約", Page: TermsPage as unknown, jaHeadingsBefore: 11 },
];

describe.each(PAGES)("$name", ({ Page, jaHeadingsBefore }) => {
  describe("ja: 日本語の本文に AI 連携の節がある", () => {
    it("見出しに AI を含む節があり、その節の本文が日本語で書かれている", async () => {
      await renderPage(Page, "ja");
      const { heading, body } = aiSection();
      expect(heading).toMatch(JAPANESE);
      expect(body).toMatch(KANA);
      expect(body.trim().length, "AI 連携の節の本文が短すぎる (見出しだけ)").toBeGreaterThan(40);
    });

    it("既存の節を消さずに足している (見出しが従来より増えている)", async () => {
      await renderPage(Page, "ja");
      expect(headings().length).toBeGreaterThanOrEqual(jaHeadingsBefore + 1);
    });

    it("更新日が 2026-12-10 で、古い更新日 (2026-05-07) が残っていない", async () => {
      const { container } = await renderPage(Page, "ja");
      expect(container.textContent).toMatch(/2026年12月10日/);
      expect(container.textContent).not.toMatch(OLD_DATE);
    });
  });

  describe.each(NON_JA_LOCALES)("%s: 英語の本文を出す (裁定 6)", (locale) => {
    it("どの節の見出し・本文にも日本語・中国語・韓国語の文字が無い", async () => {
      await renderPage(Page, locale);
      const hs = headings();
      expect(hs.length, "h2 の見出しが1つも無い").toBeGreaterThan(0);
      for (const h of hs) {
        expect(sectionText(h), `節「${h.textContent}」`).not.toMatch(NON_ENGLISH_SCRIPT);
      }
    });

    it("一部だけの翻訳ではない (見出しの数が ja と同じ)", async () => {
      await renderPage(Page, "ja");
      const jaCount = headings().length;
      document.body.innerHTML = "";
      await renderPage(Page, locale);
      expect(headings().length).toBe(jaCount);
    });

    it("AI 連携の節があり、本文が英語で書かれている", async () => {
      await renderPage(Page, locale);
      const { heading, body } = aiSection();
      expect(heading).not.toMatch(NON_ENGLISH_SCRIPT);
      expect(body).not.toMatch(NON_ENGLISH_SCRIPT);
      expect(body).toMatch(/[A-Za-z]{3,}/);
      expect(body.trim().length, "AI 連携の節の本文が短すぎる (見出しだけ)").toBeGreaterThan(40);
    });

    it("更新日が 2026-12-10 で、古い更新日 (2026-05-07) が残っていない", async () => {
      const { container } = await renderPage(Page, locale);
      expect(container.textContent).toMatch(NEW_DATE);
      expect(container.textContent).not.toMatch(OLD_DATE);
    });
  });

  it.each(["ko", "zh", "de"] as const)("%s の本文の見出しは en と同じ英語の見出し", async (locale) => {
    await renderPage(Page, "en");
    const en = headings().map((h) => h.textContent);
    document.body.innerHTML = "";
    await renderPage(Page, locale);
    expect(headings().map((h) => h.textContent)).toEqual(en);
  });
});

describe("前提の確認 (翻訳器と描画が本物の messages を通っている)", () => {
  it("h1 は locale の messages の legal.privacy.title (ko は韓国語の題名)", async () => {
    await renderPage(PrivacyPage as unknown, "ko");
    const t = createTranslator({ locale: "ko", messages: MESSAGES.ko, namespace: "legal.privacy" as never });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(t("title" as never));
  });
});
