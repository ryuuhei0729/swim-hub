/**
 * mobile の「AI と連携」の文言 — 完了条件 A30 の「5 言語のキーが揃う」(MCP PR3c)
 *
 * 仕様: docs/specs/mcp-server.md 15.8 の「PR3c (mobile)」(アカウント設定に「AI と連携」の行と画面、見た目と状態は web と同じ)・
 *   15.8 の「web の画面」(ja「AI と連携」・en "AI connections"、5言語)
 *
 * settings.aiConnections の 5 言語のキーの揃いは web の apps/web/__tests__/i18n/messages-ai-connections.test.ts が見る。
 * ここでは mobile だけの分を見る:
 *   - 行の名前 account.mobile.rows.ai が 5 言語にあり、web のタブ (account.web.rows.ai) と同じ
 *   - mobile のコードが t("…") で使う AI と連携のキーが、5 言語すべてにある (欠けると ja 以外で ja かキー名が出る)
 *   - mobile の本物の i18next の設定 (@/i18n、{name} の単一波括弧) で、5 言語とも {name}・{date} が埋まる
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import ja from "@apps/shared/messages/ja.json";
import en from "@apps/shared/messages/en.json";
import ko from "@apps/shared/messages/ko.json";
import zh from "@apps/shared/messages/zh.json";
import de from "@apps/shared/messages/de.json";

// vitest.setup.ts の i18next のモック (ja だけを引く) を外し、アプリの本物の初期化 (@/i18n) を通す
vi.unmock("i18next");
vi.unmock("react-i18next");

import i18next from "@/i18n";

const LOCALES = { ja, en, ko, zh, de } as const;
type Messages = Record<string, unknown>;

function at(messages: unknown, dotted: string): unknown {
  return dotted.split(".").reduce<unknown>((node, key) => (node && typeof node === "object" ? (node as Messages)[key] : undefined), messages);
}

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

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

/** mobile のコードが t("settings.aiConnections.…") / t("account.mobile.rows.ai") で使うキー */
const usedKeys = [
  ...new Set(
    sourceFiles(APP_ROOT).flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(/\bt\(\s*["'`]((?:settings\.aiConnections\.[\w.]+)|account\.mobile\.rows\.ai)["'`]/g)].map((m) => m[1]!),
    ),
  ),
].sort();

describe("mobile の「AI と連携」の文言", () => {
  it("行の名前は ja「AI と連携」・en \"AI connections\" で、web のタブの名前と同じ", () => {
    expect(ja.account.mobile.rows.ai).toBe("AI と連携");
    expect(en.account.mobile.rows.ai).toBe("AI connections");
    for (const [locale, m] of Object.entries(LOCALES)) {
      expect({ locale, mobile: at(m, "account.mobile.rows.ai") }).toEqual({ locale, mobile: at(m, "account.web.rows.ai") });
    }
  });

  it.each(Object.keys(LOCALES))("%s: 行の名前 (account.mobile.rows.ai) が空でない文字列", (locale) => {
    const value = at(LOCALES[locale as keyof typeof LOCALES], "account.mobile.rows.ai");
    expect(typeof value === "string" && value.trim().length > 0).toBe(true);
  });

  it("mobile のコードが AI と連携のキーを使っている (走査が空で緑にならない)", () => {
    expect(usedKeys).toEqual(
      expect.arrayContaining([
        "account.mobile.rows.ai",
        "settings.aiConnections.disconnectAria",
        "settings.aiConnections.confirm.message",
        "settings.aiConnections.loadError",
      ]),
    );
  });

  it("mobile のコードが使うキーは、5 言語すべてに空でない文字列であり、差し込みが ja と同じ", () => {
    for (const key of usedKeys) {
      const jaValue = at(ja, key);
      expect({ key, jaIsString: typeof jaValue === "string" }).toEqual({ key, jaIsString: true });
      for (const [locale, m] of Object.entries(LOCALES)) {
        const value = at(m, key);
        expect({ locale, key, ok: typeof value === "string" && value.trim().length > 0 }).toEqual({ locale, key, ok: true });
        expect({ locale, key, vars: placeholders(String(value)) }).toEqual({ locale, key, vars: placeholders(String(jaValue)) });
      }
    }
  });

  it("mobile の i18next (本物の設定) で組み立てると、5 言語とも {name}・{date} が実際に埋まる", () => {
    for (const locale of Object.keys(LOCALES)) {
      const t = i18next.getFixedT(locale);
      for (const key of usedKeys) {
        const vars = placeholders(String(at(ja, key)));
        const out = t(key, { name: "QaAppName", date: "QA-DATE" });
        expect({ locale, key, raw: out === key || /\{\w+\}/.test(out) }).toEqual({ locale, key, raw: false });
        if (vars.includes("name")) expect({ locale, key, filled: out.includes("QaAppName") }).toEqual({ locale, key, filled: true });
        if (vars.includes("date")) expect({ locale, key, filled: out.includes("QA-DATE") }).toEqual({ locale, key, filled: true });
      }
    }
  });

  it("解除の確認 (ja・en) は、アプリ名と「登録済みの記録は消えない」ことを書く", () => {
    const jaMsg = i18next.getFixedT("ja")("settings.aiConnections.confirm.message", { name: "Claude" });
    expect(jaMsg).toContain("Claude");
    expect(jaMsg).toContain("登録済みの記録は消えません");
    expect(i18next.getFixedT("en")("settings.aiConnections.confirm.message", { name: "Claude" })).toMatch(/not (be )?deleted/i);
  });
});
