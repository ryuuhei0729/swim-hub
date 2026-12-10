/**
 * mobile の認証まわりの文言キー — docs/specs/auth-entry.md「4. i18n」「5. 成功条件 19」
 *
 *   - 入口 (WelcomeScreen) とメール画面 (EmailAuthScreen) が auth.entry.* / auth.emailAuth.* を使う
 *   - mobile のコードが t("auth.…") で使うキーが、5 言語すべてにある。
 *     使わなくなったキーを messages から消したときに、参照の消し忘れがあればここで落ちる
 *     (react-i18next は欠けたキーをキー名のまま描くので、画面のテストだけでは ja 以外の欠けに気づけない)
 *
 * 5 言語のキーの揃いと ja の文言は packages/shared/__tests__/i18n/authEntryMessages.test.ts が見る。
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import de from "@apps/shared/messages/de.json";
import en from "@apps/shared/messages/en.json";
import ja from "@apps/shared/messages/ja.json";
import ko from "@apps/shared/messages/ko.json";
import zh from "@apps/shared/messages/zh.json";

const LOCALES = { ja, en, zh, ko, de } as const;

function at(messages: unknown, dotted: string): unknown {
  return dotted
    .split(".")
    .reduce<unknown>(
      (node, key) => (node && typeof node === "object" ? (node as Record<string, unknown>)[key] : undefined),
      messages,
    );
}

const APP_ROOT = path.resolve(__dirname, "../..");
const EXCLUDED = new Set(["node_modules", ".expo", "ios", "android", "dist", "web-build", "__tests__", "__mocks__"]);

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (!EXCLUDED.has(entry)) out.push(...sourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry) && !/\.(test|spec)\.tsx?$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

/** t("auth.…") の第1引数が文字列リテラルのもの */
function authKeysIn(source: string): string[] {
  return [...source.matchAll(/\bt\(\s*["'`](auth\.[\w.]+)["'`]/g)].map((m) => m[1]!);
}

const ENTRY = path.join(APP_ROOT, "screens/WelcomeScreen.tsx");
const EMAIL_AUTH = path.join(APP_ROOT, "screens/EmailAuthScreen.tsx");

describe("入口・メール画面が新しいキーを使う", () => {
  it("メール画面 screens/EmailAuthScreen.tsx がある", () => {
    expect(existsSync(EMAIL_AUTH)).toBe(true);
  });

  it("入口は auth.entry.title・withApple・withGoogle・withEmail・crossAppNotice を使う", () => {
    const keys = new Set(authKeysIn(readFileSync(ENTRY, "utf8")));
    for (const key of ["title", "withApple", "withGoogle", "withEmail", "crossAppNotice"]) {
      expect(keys.has(`auth.entry.${key}`), `auth.entry.${key}`).toBe(true);
    }
  });

  it("メール画面とその部品は auth.emailAuth.* の6つを使う", () => {
    const files = [EMAIL_AUTH, ...sourceFiles(path.join(APP_ROOT, "components/auth"))].filter(existsSync);
    const keys = new Set(files.flatMap((f) => authKeysIn(readFileSync(f, "utf8"))));
    for (const key of ["title", "tabLogin", "tabSignup", "submitLogin", "submitSignup", "backToLogin"]) {
      expect(keys.has(`auth.emailAuth.${key}`), `auth.emailAuth.${key}`).toBe(true);
    }
  });
});

describe("mobile が使う auth.* のキーが 5 言語すべてにある (消したキーへの参照が残っていない)", () => {
  const used = [...new Set(sourceFiles(APP_ROOT).flatMap((f) => authKeysIn(readFileSync(f, "utf8"))))].sort();

  it("走査が空振りしていない (auth.* のキーを拾えている)", () => {
    expect(used.length).toBeGreaterThan(20);
    expect(used).toContain("auth.forgotPassword");
  });

  it.each(Object.keys(LOCALES) as (keyof typeof LOCALES)[])("%s", (locale) => {
    const missing = used.filter((key) => typeof at(LOCALES[locale], key) !== "string");
    expect(missing).toEqual([]);
  });
});
