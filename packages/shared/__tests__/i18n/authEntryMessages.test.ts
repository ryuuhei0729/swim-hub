// =============================================================================
// authEntryMessages.test.ts — ログインと新規登録の入口を1画面にまとめる (i18n)
// =============================================================================
//
// 仕様: docs/specs/auth-entry.md「4. i18n」「5. 成功条件 19」
//   - 5ロケール (ja・en・zh・ko・de) に、3リポで同じ名前のキーを足す
//       auth.entry.title・withApple・withGoogle・withEmail・crossAppNotice
//       auth.emailAuth.title・tabLogin・tabSignup・submitLogin・submitSignup・backToLogin
//   - 「直近で利用」は今のキー (auth.signin.lastUsed) をそのまま使う
//   - タイトルは変数を使わず、アプリごとに文字列を書く
//   - ja の文言は Contract の 2-1・2-2 に書かれたとおり
//
// messages-coverage.test.ts は「ja と他ロケールのキー構造が一致する」ことしか見ないので、
// 5ロケール全部から同時に欠けても緑のまま通る。ここでキーそのものの存在を見る。
//
// 使わなくなったキー (Contract 4 の最後の項目) は、全ての参照を外した後に5ロケールから消す。
// 消したキーの一覧は ../helpers/authEntryMessages.ts の REMOVED_AUTH_KEYS (2026-12-11 の PM の裁定)。
// =============================================================================

import { describe, expect, it } from "vitest";

import de from "../../messages/de.json";
import en from "../../messages/en.json";
import ja from "../../messages/ja.json";
import ko from "../../messages/ko.json";
import zh from "../../messages/zh.json";
import { REMOVED_AUTH_KEYS } from "../helpers/authEntryMessages";

const LOCALES = { ja, en, zh, ko, de } as const;
type Locale = keyof typeof LOCALES;

function at(messages: unknown, dotted: string): unknown {
  return dotted
    .split(".")
    .reduce<unknown>(
      (node, key) => (node && typeof node === "object" ? (node as Record<string, unknown>)[key] : undefined),
      messages,
    );
}

/** Contract 2-1・2-2 の ja の文言 (この表は実装から写さず、Contract から書く) */
const JA_WORDING: Record<string, string> = {
  "auth.entry.title": "SwimHub", // 入口のタイトルはアプリ名だけ (2026-12-11 に「へようこそ」を外した)
  "auth.entry.withApple": "Appleで続ける",
  "auth.entry.withGoogle": "Googleで続ける",
  "auth.entry.withEmail": "メールアドレスで続ける",
  "auth.entry.crossAppNotice": "1つのアカウントで、SwimHub・Scanner・Timer すべてのアプリをご利用いただけます",
  "auth.emailAuth.title": "メールアドレスで続ける",
  "auth.emailAuth.tabLogin": "ログイン",
  "auth.emailAuth.tabSignup": "新規登録",
  "auth.emailAuth.submitLogin": "ログイン",
  "auth.emailAuth.submitSignup": "アカウントを作成",
  "auth.emailAuth.backToLogin": "ログインに戻る",
};

const NEW_KEYS = Object.keys(JA_WORDING);

describe("入口・メール画面のキー (auth.entry.* / auth.emailAuth.*)", () => {
  it("足すキーはちょうど 11 個 (Contract 4 の一覧)", () => {
    expect(NEW_KEYS).toHaveLength(11);
    const entryKeys = Object.keys((at(ja, "auth.entry") ?? {}) as Record<string, unknown>).sort();
    const emailAuthKeys = Object.keys((at(ja, "auth.emailAuth") ?? {}) as Record<string, unknown>).sort();
    expect(entryKeys).toEqual(["crossAppNotice", "title", "withApple", "withEmail", "withGoogle"]);
    expect(emailAuthKeys).toEqual(["backToLogin", "submitLogin", "submitSignup", "tabLogin", "tabSignup", "title"]);
  });

  it.each(NEW_KEYS)("ja の %s は Contract の文言どおり", (key) => {
    expect(at(ja, key)).toBe(JA_WORDING[key]);
  });

  describe.each(Object.keys(LOCALES) as Locale[])("%s", (locale) => {
    it.each(NEW_KEYS)("%s が空でない文字列で、補間の変数を持たない", (key) => {
      const value = at(LOCALES[locale], key);
      expect(typeof value, `${locale}: ${key}`).toBe("string");
      expect((value as string).trim().length, `${locale}: ${key}`).toBeGreaterThan(0);
      expect(value as string, `${locale}: ${key}`).not.toMatch(/[{}]/);
    });

    it("「直近で利用」は今のキー auth.signin.lastUsed を使う (残っている)", () => {
      const value = at(LOCALES[locale], "auth.signin.lastUsed");
      expect(typeof value).toBe("string");
      expect((value as string).length).toBeGreaterThan(0);
    });
  });

  // 訳し忘れ (ja をそのまま写した) を弾く。ja 以外が ja と同じ文字列なら訳されていない
  describe.each(["en", "zh", "ko", "de"] as const)("%s は ja の写しではない", (locale) => {
    // auth.entry.title はアプリ名 (ブランド名) なので訳さず全ロケールで同じ
    it.each(NEW_KEYS.filter((key) => key !== "auth.entry.title"))("%s", (key) => {
      expect(at(LOCALES[locale], key), `${locale}: ${key}`).not.toBe(at(ja, key));
    });
  });

  it("en に日本語 (ひらがな・カタカナ) が残っていない", () => {
    for (const key of NEW_KEYS) {
      expect(at(en, key) as string, key).not.toMatch(/[ぁ-んァ-ン]/);
    }
  });

  it("入口のタイトルはアプリの正式名 (common.appName) そのもの (5ロケール)", () => {
    for (const locale of Object.keys(LOCALES) as Locale[]) {
      const appName = at(LOCALES[locale], "common.appName") as string;
      expect(at(LOCALES[locale], "auth.entry.title") as string, locale).toBe(appName);
    }
  });
});

describe("使わなくなったキーを5ロケールから消す (Contract 4・成功条件 19)", () => {
  it("一覧は 25 キー (auth.signup.* 9・auth.crossLink.* 4・auth.signin.* 6・switchToSignup/Signin・googleSignup・appleSignup・orSeparator・backToLogin)", () => {
    expect(REMOVED_AUTH_KEYS).toHaveLength(25);
    expect(new Set(REMOVED_AUTH_KEYS).size).toBe(25);
  });

  describe.each(Object.keys(LOCALES) as Locale[])("%s", (locale) => {
    it.each([...REMOVED_AUTH_KEYS])("%s が無い", (key) => {
      expect(at(LOCALES[locale], key), `${locale}: ${key}`).toBeUndefined();
    });

    it("auth.crossLink は名前空間ごと無い (空のオブジェクトを残さない)", () => {
      expect(at(LOCALES[locale], "auth.crossLink")).toBeUndefined();
    });

    it("消すキーと同じ名前空間の、残すキーは残っている (消しすぎていない)", () => {
      for (const key of [
        "auth.signin.title",
        "auth.signin.emailMethodTitle",
        "auth.signin.emailPageTitle",
        "auth.signin.lastUsed",
        "auth.googleSignin",
        "auth.appleSignin",
        "auth.emailAuth.backToLogin",
        "auth.updatePassword.backToLogin",
        "auth.forgotPassword",
      ]) {
        expect(typeof at(LOCALES[locale], key), `${locale}: ${key}`).toBe("string");
      }
    });
  });
});
