/**
 * 公開ドキュメント /{locale}/ai (docs/specs/mcp-server.md 15章 裁定 5・A31)
 *
 * 仕様:
 *   - ログイン不要の公開ページ。本文は日本語と英語だけ (ja は日本語、それ以外の locale は英語)。
 *     ログインが要る本人確認の画面 /mcp とは混ぜない
 *   - robots・sitemap・メタデータの扱いは他の公開ページと同じ (middleware・robots・sitemap は
 *     unknownRouteNotFound.test.ts・robots-sitemap.test.ts が見る。ここはページとメタデータ)
 *   - 中身の最低限 (QA の解釈。PM の確認待ち): Claude と ChatGPT からつなぐ先の URL
 *     (https://mcp.swim-hub.app/mcp。Worker の apiRoute) が書かれ、プライバシーポリシーと利用規約へリンクする
 *
 * 期待値は仕様 (URL・locale ごとの文字種・他の公開ページのメタデータ) から取り、ページの文面は写さない。
 */
import { screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import {
  KANA,
  NON_ENGLISH_SCRIPT,
  NON_JA_LOCALES,
  metadataFor,
  renderServerPage,
  type Locale,
} from "./publicPageHarness";

import AiPage, { generateMetadata } from "@/app/[locale]/(unauthenticated)/ai/page";
import { generateMetadata as privacyMetadata } from "@/app/[locale]/(unauthenticated)/privacy/page";
import { SITE_URL } from "@/lib/constants";

const MCP_URL = "https://mcp.swim-hub.app/mcp";
const ALL_LOCALES: Locale[] = ["ja", ...NON_JA_LOCALES];
/** messages のキーがそのまま出たもの (legal.ai.title など) */
const RAW_KEY = /^[a-z][A-Za-z]*(\.[A-Za-z]+)+$/;

/** 本文の見出しと本文の要素 (h1・戻るボタンなど、messages で locale ごとに訳される枠は除く) */
function bodyBlocks(): string[] {
  return Array.from(document.body.querySelectorAll("h2, h3, h4, p, li, td, th, pre, dd, dt"))
    .map((el) => el.textContent?.trim() ?? "")
    .filter((text) => text.length > 0);
}

function headingTexts(): string[] {
  return screen.queryAllByRole("heading").filter((h) => h.tagName !== "H1").map((h) => h.textContent ?? "");
}

function linkHrefs(): string[] {
  return screen.queryAllByRole("link").map((a) => a.getAttribute("href") ?? "");
}

describe("/ai のページを描画できる (ログイン無しの公開ページ)", () => {
  it.each(ALL_LOCALES)("%s: h1 の題名が出る (messages のキーのままではない)", async (locale) => {
    await renderServerPage(AiPage, locale);
    const h1 = screen.getByRole("heading", { level: 1 }).textContent ?? "";
    expect(h1.trim().length).toBeGreaterThan(0);
    expect(h1).not.toMatch(RAW_KEY);
  });
});

describe("ja: 日本語の本文", () => {
  it("本文が日本語で書かれている", async () => {
    await renderServerPage(AiPage, "ja");
    const blocks = bodyBlocks();
    expect(blocks.length, "本文の要素が無い").toBeGreaterThan(3);
    expect(blocks.join("\n")).toMatch(KANA);
  });

  it("つなぐ先の URL と、Claude・ChatGPT の名前が書かれている", async () => {
    const { container } = await renderServerPage(AiPage, "ja");
    expect(container.textContent).toContain(MCP_URL);
    expect(container.textContent).toContain("Claude");
    expect(container.textContent).toContain("ChatGPT");
  });

  it("プライバシーポリシーと利用規約へリンクする", async () => {
    await renderServerPage(AiPage, "ja");
    const hrefs = linkHrefs();
    expect(hrefs.some((h) => /(^|\/)privacy$/.test(h)), hrefs.join(", ")).toBe(true);
    expect(hrefs.some((h) => /(^|\/)terms$/.test(h)), hrefs.join(", ")).toBe(true);
  });
});

describe.each(NON_JA_LOCALES)("%s: 英語の本文 (裁定 5)", (locale) => {
  it("本文に日本語・中国語・韓国語の文字が無い", async () => {
    await renderServerPage(AiPage, locale);
    const blocks = bodyBlocks();
    expect(blocks.length, "本文の要素が無い").toBeGreaterThan(3);
    for (const text of blocks) {
      expect(text).not.toMatch(NON_ENGLISH_SCRIPT);
    }
  });

  it("つなぐ先の URL と、Claude・ChatGPT の名前が書かれている", async () => {
    const { container } = await renderServerPage(AiPage, locale);
    expect(container.textContent).toContain(MCP_URL);
    expect(container.textContent).toContain("Claude");
    expect(container.textContent).toContain("ChatGPT");
  });

  it("プライバシーポリシーと利用規約へリンクする", async () => {
    await renderServerPage(AiPage, locale);
    const hrefs = linkHrefs();
    expect(hrefs.some((h) => /(^|\/)privacy$/.test(h)), hrefs.join(", ")).toBe(true);
    expect(hrefs.some((h) => /(^|\/)terms$/.test(h)), hrefs.join(", ")).toBe(true);
  });
});

describe("そのほかの AI アプリ向けの依頼の文 (利用者がそのまま貼り付ける)", () => {
  it.each(ALL_LOCALES)("%s: 枠の中に接続先の URL がそのまま1つ入っている", async (locale) => {
    await renderServerPage(AiPage, locale);
    const prompt = screen.getByTestId("ai-other-prompt").textContent ?? "";
    expect(prompt.split(MCP_URL).length - 1).toBe(1);
    expect(prompt).not.toMatch(/[「」“”"]/);
  });
});

describe("ko・zh・de は en と同じ英語の本文 (ja と英語だけ)", () => {
  it.each(["ko", "zh", "de"] as const)("%s の見出しと本文は en と一致する", async (locale) => {
    await renderServerPage(AiPage, "en");
    const en = { headings: headingTexts(), blocks: bodyBlocks() };
    document.body.innerHTML = "";
    await renderServerPage(AiPage, locale);
    expect(headingTexts()).toEqual(en.headings);
    expect(bodyBlocks()).toEqual(en.blocks);
  });

  it("ja の本文は en と違う (英語を ja に出していない)", async () => {
    await renderServerPage(AiPage, "en");
    const en = bodyBlocks();
    document.body.innerHTML = "";
    await renderServerPage(AiPage, "ja");
    expect(bodyBlocks()).not.toEqual(en);
  });
});

describe("メタデータは他の公開ページ (プライバシーポリシー) と同じ扱い", () => {
  it.each(ALL_LOCALES)("%s: canonical が /{locale}/ai を指す", async (locale) => {
    const metadata = await metadataFor(generateMetadata, locale);
    const alternates = metadata.alternates as { canonical?: unknown } | undefined;
    expect(alternates?.canonical).toBe(`${SITE_URL}/${locale}/ai`);
  });

  it.each(ALL_LOCALES)("%s: title・description があり、messages のキーのままではない", async (locale) => {
    const metadata = await metadataFor(generateMetadata, locale);
    expect(typeof metadata.title).toBe("string");
    expect(String(metadata.title)).not.toMatch(RAW_KEY);
    expect(String(metadata.title)).toContain("SwimHub");
    expect(typeof metadata.description).toBe("string");
    expect(String(metadata.description)).not.toMatch(RAW_KEY);
  });

  it.each(ALL_LOCALES)("%s: robots の指定がプライバシーポリシーと同じ (noindex にしない)", async (locale) => {
    const ai = await metadataFor(generateMetadata, locale);
    const privacy = await metadataFor(privacyMetadata, locale);
    expect(ai.robots).toEqual(privacy.robots);
  });
});
