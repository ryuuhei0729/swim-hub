/**
 * サポート・FAQ /{locale}/support の本文の言語 (MCP PR3a の QA 指摘: en で FAQ が日本語のままだった)
 *
 * 仕様:
 *   - ja は日本語の FAQ。ja 以外の locale (en・ko・zh・de) は英語の FAQ (/ai と同じく ja と英語だけ)
 *   - 英語の FAQ は日本語の FAQ の訳で、カテゴリと質問の数・並びが同じ
 *   - FAQ の外の枠 (h1・説明・お問い合わせ) は messages で locale ごとに訳されるので、ここでは見ない
 *
 * 期待値は仕様 (locale ごとの文字種・件数の対応) から取り、FAQ の文面は写さない。
 */
import { screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { JAPANESE, KANA, NON_ENGLISH_SCRIPT, NON_JA_LOCALES, renderServerPage } from "./publicPageHarness";

import SupportPage from "@/app/[locale]/(unauthenticated)/support/page";

type Faq = { category: string; questions: { q: string; a: string }[] };

/** FAQ のカード (h3 の質問を持つもの) を、カテゴリ・質問・回答に読み戻す */
function readFaqs(): Faq[] {
  return screen
    .getAllByRole("heading", { level: 2 })
    .map((h2) => {
      let card: HTMLElement | null = h2.parentElement;
      // h2 を 1 つだけ含む範囲で h3 を探す (外側まで上がると、お問い合わせの h2 が FAQ を拾う)
      while (card && !card.querySelector("h3") && card.querySelectorAll("h2").length === 1) card = card.parentElement;
      if (!card || card.querySelectorAll("h2").length !== 1) return null;
      const questions = Array.from(card.querySelectorAll("h3")).map((h3) => ({
        q: h3.textContent?.trim() ?? "",
        a: h3.nextElementSibling?.textContent?.trim() ?? "",
      }));
      return { category: h2.textContent?.trim() ?? "", questions };
    })
    .filter((faq): faq is Faq => faq !== null);
}

function texts(faqs: Faq[]): string[] {
  return faqs.flatMap((f) => [f.category, ...f.questions.flatMap((x) => [x.q, x.a])]);
}

async function faqsFor(locale: "ja" | (typeof NON_JA_LOCALES)[number]): Promise<Faq[]> {
  document.body.innerHTML = "";
  await renderServerPage(SupportPage, locale);
  return readFaqs();
}

describe("ja: 日本語の FAQ", () => {
  it("カテゴリ・質問・回答がどれも日本語で、空のものが無い", async () => {
    const faqs = await faqsFor("ja");
    expect(faqs.length).toBeGreaterThan(0);
    for (const text of texts(faqs)) {
      expect(text.length).toBeGreaterThan(0);
      expect(text).toMatch(JAPANESE);
    }
    // 回答は文なので、かなを含む (漢字だけの見出しと区別する)
    for (const f of faqs) for (const x of f.questions) expect(x.a).toMatch(KANA);
  });
});

describe.each(NON_JA_LOCALES)("%s: 英語の FAQ", (locale) => {
  it("カテゴリ・質問・回答に日本語・中国語・韓国語の文字が無く、空のものが無い", async () => {
    const faqs = await faqsFor(locale);
    expect(faqs.length).toBeGreaterThan(0);
    for (const text of texts(faqs)) {
      expect(text.length).toBeGreaterThan(0);
      expect(text).not.toMatch(NON_ENGLISH_SCRIPT);
    }
  });

  it("en と同じ FAQ を出す", async () => {
    const en = await faqsFor("en");
    expect(await faqsFor(locale)).toEqual(en);
  });

  it("ja の FAQ とカテゴリ・質問の数と並びが対応する (訳が抜けていない)", async () => {
    const ja = await faqsFor("ja");
    const other = await faqsFor(locale);
    expect(other.map((f) => f.questions.length)).toEqual(ja.map((f) => f.questions.length));
    // 同じ質問が 2 回出ていない (コピーの取り違えの検出)
    const qs = other.flatMap((f) => f.questions.map((x) => x.q));
    expect(new Set(qs).size).toBe(qs.length);
  });
});

describe("お問い合わせへのリンクは locale によらず出る", () => {
  it.each(["ja", ...NON_JA_LOCALES] as const)("%s", async (locale) => {
    document.body.innerHTML = "";
    await renderServerPage(SupportPage, locale);
    const hrefs = screen.queryAllByRole("link").map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("/contact");
  });
});
