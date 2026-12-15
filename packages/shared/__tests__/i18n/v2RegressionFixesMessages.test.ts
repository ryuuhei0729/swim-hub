// =============================================================================
// Sprint Contract v2 追加分 (2026-12-14) で増える文言キー (5 言語)
//
// QA が Phase A で決めたキー名。Developer はこのキーで messages を作る:
//   D2 practiceLogTemplates.limitReached                         テンプレートは {limit} 件まで (上限の事前通知・DB の拒否の両方)
//      goals.milestoneCreate.templateSaveFailedButCreated         マイルストーンは作成済み、テンプレートだけ作れなかった
//   D4 competition.records.deleteClearedConfirm.title / message / andOthers
//        message は {names} (表示する名前) と {count} (削除される人数)、andOthers は {count} (「ほか N 名」)
//   D8 settings.accountDelete.paidSubscriptionNote                削除の確認文に足す有料契約の扱い
//      settings.accountDelete.appStoreActive.title / message / openSubscriptionSettings
//      settings.accountDelete.googlePlayActive.title / message / openSubscriptionSettings
//      settings.accountDelete.errors.cancelFailed                 解約に失敗したので削除を中断した
//   D9 errors.userFacing.<code>                                   USER_FACING_ERROR_CODES のすべて
// D7 の名前の文言は既存の onboarding.step2.validation.{nameRequired,nameEmailFormat,nameTooLong} を使ってよい
// (新規登録・プロフィール編集でも同じ文言にするなら共通の場所へ移してもよい。キーは固定しない)。
//
// 見ること: 5 言語にあり空でない / en に日本語が混ざっていない / プレースホルダが ja と同じ
// =============================================================================

import { describe, expect, it } from "vitest";
import jaMessages from "../../messages/ja.json";
import enMessages from "../../messages/en.json";
import deMessages from "../../messages/de.json";
import koMessages from "../../messages/ko.json";
import zhMessages from "../../messages/zh.json";
import { USER_FACING_ERROR_CODES } from "../../utils/userFacingError";

const LOCALES = { ja: jaMessages, en: enMessages, de: deMessages, ko: koMessages, zh: zhMessages } as const;
type LocaleName = keyof typeof LOCALES;
const LOCALE_NAMES = Object.keys(LOCALES) as LocaleName[];

function get(messages: Record<string, unknown>, dottedKey: string): unknown {
  let cur: unknown = messages;
  for (const part of dottedKey.split(".")) {
    if (cur === null || typeof cur !== "object" || !(part in (cur as Record<string, unknown>))) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

const placeholders = (value: string) => [...value.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort();
const JAPANESE_RE = /[぀-ゟ゠-ヿ一-鿿]/;

/** キー → ja に必ず入っているプレースホルダ */
const FIXED_KEYS: Record<string, string[]> = {
  "practiceLogTemplates.limitReached": ["limit"],
  "goals.milestoneCreate.templateSaveFailedButCreated": [],
  "competition.records.deleteClearedConfirm.title": [],
  "competition.records.deleteClearedConfirm.message": ["count", "names"],
  "competition.records.deleteClearedConfirm.andOthers": ["count"],
  "settings.accountDelete.paidSubscriptionNote": [],
  "settings.accountDelete.appStoreActive.title": [],
  "settings.accountDelete.appStoreActive.message": [],
  "settings.accountDelete.appStoreActive.openSubscriptionSettings": [],
  "settings.accountDelete.googlePlayActive.title": [],
  "settings.accountDelete.googlePlayActive.message": [],
  "settings.accountDelete.googlePlayActive.openSubscriptionSettings": [],
  "settings.accountDelete.errors.cancelFailed": [],
};

const USER_FACING_KEYS = [...USER_FACING_ERROR_CODES].map((code) => `errors.userFacing.${code}`);
const ALL_KEYS = [...Object.keys(FIXED_KEYS), ...USER_FACING_KEYS];

describe("v2 の新しい文言キー (5 言語)", () => {
  it("D9 のコードの一覧は空でない (空だと下の確認が素通りする)", () => {
    expect(USER_FACING_KEYS.length).toBeGreaterThanOrEqual(16);
  });

  it.each(LOCALE_NAMES)("%s: すべてのキーがあり、空でない文字列", (locale) => {
    const missing = ALL_KEYS.filter((key) => {
      const value = get(LOCALES[locale], key);
      return typeof value !== "string" || value.trim() === "";
    });
    expect(missing, `${locale} に無い/空のキー`).toEqual([]);
  });

  it("en の文言に日本語が混ざっていない", () => {
    const untranslated = ALL_KEYS.filter((key) => {
      const value = get(enMessages, key);
      return typeof value === "string" && JAPANESE_RE.test(value);
    });
    expect(untranslated).toEqual([]);
  });

  it("ja のプレースホルダは決めたとおり", () => {
    for (const [key, expected] of Object.entries(FIXED_KEYS)) {
      const value = get(jaMessages, key);
      expect(typeof value, key).toBe("string");
      expect(placeholders(value as string), key).toEqual(expected);
    }
  });

  it.each(LOCALE_NAMES.filter((l) => l !== "ja"))("%s: プレースホルダが ja と同じ", (locale) => {
    for (const key of ALL_KEYS) {
      const ja = get(jaMessages, key);
      const other = get(LOCALES[locale], key);
      if (typeof ja !== "string" || typeof other !== "string") continue; // 欠けは上の確認で落ちる
      expect(placeholders(other), `${locale} ${key}`).toEqual(placeholders(ja));
    }
  });

  it("D8 の確認文の追記は、App Store の解約の案内と別の文 (同じ文の使い回しではない)", () => {
    expect(get(jaMessages, "settings.accountDelete.paidSubscriptionNote")).not.toBe(
      get(jaMessages, "settings.accountDelete.appStoreActive.message"),
    );
  });
});
