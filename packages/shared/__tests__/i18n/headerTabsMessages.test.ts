// =============================================================================
// headerTabsMessages.test.ts — mobile 共通ヘッダー + 5タブ (2026-12-18 Sprint Contract v1) の文言
// =============================================================================
// 対象: packages/shared/messages/{ja,en,de,ko,zh}.json
//
// messages-coverage.test.ts は ja / en のキー構造と en の日本語混入を見るだけで、
// 「新しく使うキーが5言語すべてにあるか」はキーが ja にも無ければ素通しする。ここで新しいキーを名指しで固定する。
//
//   [M-01] タブのラベル navigation.mobile.tabs.{home,practices,competitions,teams,goals} が5言語にあり、ja はモックどおり
//   [M-02] ヘッダーの3ボタン navigation.mobile.header.{notifications,todo,account,todoBadgeAria,notificationsUnreadAria} が5言語にある。
//          ja の notifications / todo / account は承認済みモックの aria-label どおり「お知らせ」「ToDo」「アカウント」
//   [M-03] todoBadgeAria は件数 ({count}) を読み上げる
//   [M-04] push で開く画面のタイトル navigation.mobile.titles.{notifications,todo} と account.mobile.pageTitle が5言語にある
//   [M-05] お知らせ画面 (notifications.screen.*) と ToDo 画面 (todo.screen.*) の文言は5言語で同じキーがそろい、空でなく、
//          {変数} が ja と同じ
//   [M-06] 2つの画面の文言は空の名前空間ではない (キーを1つ以上持つ)
//
// キーの名前は planner の i18n 案 (詳細仕様の「新設」) による。名前を変えるときは QA に相談。
// =============================================================================

import { describe, expect, it } from "vitest";

import jaMessages from "../../messages/ja.json";
import enMessages from "../../messages/en.json";
import deMessages from "../../messages/de.json";
import koMessages from "../../messages/ko.json";
import zhMessages from "../../messages/zh.json";

const LOCALES: Record<string, Record<string, unknown>> = {
  ja: jaMessages as Record<string, unknown>,
  en: enMessages as Record<string, unknown>,
  de: deMessages as Record<string, unknown>,
  ko: koMessages as Record<string, unknown>,
  zh: zhMessages as Record<string, unknown>,
};
const LOCALE_NAMES = Object.keys(LOCALES);

function get(locale: string, key: string): unknown {
  let cur: unknown = LOCALES[locale];
  for (const part of key.split(".")) {
    if (!cur || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function flatten(obj: unknown, prefix = ""): string[] {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return [];
  return Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) => {
    const key = prefix ? `${prefix}.${k}` : k;
    return v !== null && typeof v === "object" && !Array.isArray(v) ? flatten(v, key) : [key];
  });
}

/** 文言中の {var} (ICU の plural の引数も含む) の変数名 */
function vars(value: string): string[] {
  const pattern = /\{(\w+)(?:\}|\s*,\s*(?:plural|select|selectordinal)\s*,)/g;
  return [...new Set([...value.matchAll(pattern)].map((m) => m[1] as string))].sort();
}

const TAB_KEYS = ["home", "practices", "competitions", "teams", "goals"].map((k) => `navigation.mobile.tabs.${k}`);
const HEADER_KEYS = ["notifications", "todo", "account", "todoBadgeAria", "notificationsUnreadAria"].map(
  (k) => `navigation.mobile.header.${k}`,
);
const TITLE_KEYS = ["navigation.mobile.titles.notifications", "navigation.mobile.titles.todo", "account.mobile.pageTitle"];

const cases = (keys: string[]) => keys.flatMap((key) => LOCALE_NAMES.map((locale) => [key, locale] as const));

describe("[M-01] タブのラベル", () => {
  it.each(cases(TAB_KEYS))("%s が %s にあり、空でない", (key, locale) => {
    const value = get(locale, key);
    expect(typeof value, `${locale}: ${key}`).toBe("string");
    expect((value as string).trim()).not.toBe("");
  });

  it("ja はモックどおり ホーム・練習・大会・チーム・目標", () => {
    expect(TAB_KEYS.map((k) => get("ja", k))).toEqual(["ホーム", "練習", "大会", "チーム", "目標"]);
  });
});

describe("[M-02][M-03] ヘッダーの3ボタン", () => {
  it.each(cases(HEADER_KEYS))("%s が %s にあり、空でない", (key, locale) => {
    const value = get(locale, key);
    expect(typeof value, `${locale}: ${key}`).toBe("string");
    expect((value as string).trim()).not.toBe("");
  });

  it("ja の3ボタンの名前は承認済みモックどおり", () => {
    expect(get("ja", "navigation.mobile.header.notifications")).toBe("お知らせ");
    expect(get("ja", "navigation.mobile.header.todo")).toBe("ToDo");
    expect(get("ja", "navigation.mobile.header.account")).toBe("アカウント");
  });

  it.each(LOCALE_NAMES)("%s: todoBadgeAria は件数 {count} を含む", (locale) => {
    const value = get(locale, "navigation.mobile.header.todoBadgeAria");
    expect(typeof value).toBe("string");
    expect(vars(value as string)).toContain("count");
  });
});

describe("[M-04] push で開く画面のタイトル", () => {
  it.each(cases(TITLE_KEYS))("%s が %s にあり、空でない", (key, locale) => {
    const value = get(locale, key);
    expect(typeof value, `${locale}: ${key}`).toBe("string");
    expect((value as string).trim()).not.toBe("");
  });
});

describe.each(["notifications.screen", "todo.screen"])("[M-05][M-06] %s", (namespace) => {
  const jaKeys = flatten(get("ja", namespace));

  it("ja にキーが1つ以上ある", () => {
    expect(jaKeys.length).toBeGreaterThan(0);
  });

  it.each(LOCALE_NAMES.filter((l) => l !== "ja"))("%s のキーが ja と同じ", (locale) => {
    expect(flatten(get(locale, namespace)).sort()).toEqual([...jaKeys].sort());
  });

  it.each(LOCALE_NAMES)("%s: 値は空でない文字列で、{変数} が ja と同じ", (locale) => {
    for (const key of jaKeys) {
      const value = get(locale, `${namespace}.${key}`);
      expect(typeof value, `${locale}: ${namespace}.${key}`).toBe("string");
      expect((value as string).trim(), `${locale}: ${namespace}.${key}`).not.toBe("");
      expect(vars(value as string), `${locale}: ${namespace}.${key}`).toEqual(vars(get("ja", `${namespace}.${key}`) as string));
    }
  });
});
