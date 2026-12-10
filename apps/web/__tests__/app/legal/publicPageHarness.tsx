/**
 * 公開ページ (async Server Component) を locale ごとに描画するハーネス
 *
 * 使う側は、対象のページより前にこのファイルを import する ("./publicPageHarness")。
 * - next-intl/server をモックし、getLocale・getTranslations (引数の locale が無ければ描画中の locale) を
 *   本物の messages (5 言語) から返す
 * - @/i18n/navigation は自動モック (Link は href をそのまま持つ <a> になる)
 * - renderServerPage(Page, locale) は params と next-intl/server の両方に同じ locale を渡し、
 *   返った要素を NextIntlClientProvider (本物の messages) の下で描画する
 *
 * 使っているテスト: legalPagesAiSection.test.tsx・aiPage.test.tsx・supportPage.test.tsx
 */
import React from "react";
import { render } from "@testing-library/react";
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import { vi } from "vitest";
import jaMessages from "@apps/shared/messages/ja.json";
import enMessages from "@apps/shared/messages/en.json";
import koMessages from "@apps/shared/messages/ko.json";
import zhMessages from "@apps/shared/messages/zh.json";
import deMessages from "@apps/shared/messages/de.json";

export type Locale = "ja" | "en" | "ko" | "zh" | "de";
export const NON_JA_LOCALES = ["en", "ko", "zh", "de"] as const;

export const MESSAGES: Record<Locale, AbstractIntlMessages> = {
  ja: jaMessages as unknown as AbstractIntlMessages,
  en: enMessages as unknown as AbstractIntlMessages,
  ko: koMessages as unknown as AbstractIntlMessages,
  zh: zhMessages as unknown as AbstractIntlMessages,
  de: deMessages as unknown as AbstractIntlMessages,
};

/** 英語の本文に出てはいけない文字 (かな・漢字・ハングル) */
export const NON_ENGLISH_SCRIPT = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}\p{Script=Hangul}]/u;
export const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
export const JAPANESE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;

const current = vi.hoisted(() => ({ locale: "ja" as string }));

vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const all = {
    ja: (await import("@apps/shared/messages/ja.json")).default,
    en: (await import("@apps/shared/messages/en.json")).default,
    ko: (await import("@apps/shared/messages/ko.json")).default,
    zh: (await import("@apps/shared/messages/zh.json")).default,
    de: (await import("@apps/shared/messages/de.json")).default,
  } as Record<string, Record<string, unknown>>;
  return {
    getLocale: vi.fn(async () => current.locale),
    setRequestLocale: vi.fn(),
    getMessages: vi.fn(async () => all[current.locale]),
    getTranslations: vi.fn(async (arg?: string | { locale?: string; namespace?: string }) => {
      const locale = (typeof arg === "object" && arg?.locale) || current.locale;
      const namespace = typeof arg === "string" ? arg : arg?.namespace;
      return createTranslator({ locale, messages: all[locale], namespace: namespace as never });
    }),
  };
});
vi.mock("@/i18n/navigation");

type ServerPage = (props: { params: Promise<{ locale: string }> }) => Promise<React.ReactElement>;
type MetadataFn = (props: { params: Promise<{ locale: string }> }) => Promise<Record<string, unknown>>;

export async function renderServerPage(Page: unknown, locale: Locale) {
  current.locale = locale;
  const element = await (Page as ServerPage)({ params: Promise.resolve({ locale }) });
  return render(
    <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]}>
      {element}
    </NextIntlClientProvider>,
  );
}

export async function metadataFor(generateMetadata: unknown, locale: Locale) {
  current.locale = locale;
  return (generateMetadata as MetadataFn)({ params: Promise.resolve({ locale }) });
}
