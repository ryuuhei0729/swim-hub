/**
 * 「AI と連携」タブの文言 — 完了条件 A30 の「5 言語のキーが揃う」(PR3b)
 *
 * 仕様: docs/specs/mcp-server.md 15.8 の「web の画面」: タブ ai (ja「AI と連携」・en "AI connections"、5言語)。
 *   解除の確認にアプリ名と「登録済みの記録は消えない」を書く (15.3)
 *
 * ★ 名前空間は Developer の実装に合わせた: account.web.rows.ai・account.web.sections.ai・settings.aiConnections
 * 文言は web (next-intl の ICU) で実際に組み立て、{name}・{date} が埋まることを確かめる (ICU の ' で {name} が壊れる事故がある)。
 */
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import ja from "@apps/shared/messages/ja.json";
import en from "@apps/shared/messages/en.json";
import ko from "@apps/shared/messages/ko.json";
import zh from "@apps/shared/messages/zh.json";
import de from "@apps/shared/messages/de.json";

const LOCALES = { ja, en, ko, zh, de } as const;
type Messages = Record<string, unknown>;

function at(messages: Messages, dotted: string): unknown {
  return dotted.split(".").reduce<unknown>((node, key) => (node && typeof node === "object" ? (node as Messages)[key] : undefined), messages);
}

function leafPaths(node: unknown, prefix: string): string[] {
  if (typeof node !== "object" || node === null) return [prefix];
  return Object.entries(node as Messages).flatMap(([k, v]) => leafPaths(v, `${prefix}.${k}`));
}

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("「AI と連携」の文言", () => {
  it("タブの名前は ja「AI と連携」・en \"AI connections\"", () => {
    expect(ja.account.web.rows.ai).toBe("AI と連携");
    expect(en.account.web.rows.ai).toBe("AI connections");
  });

  it.each(Object.keys(LOCALES))("%s: タブの名前 (rows.ai) と説明 (sections.ai) が空でない文字列", (locale) => {
    const m = LOCALES[locale as keyof typeof LOCALES] as unknown as Messages;
    for (const key of ["account.web.rows.ai", "account.web.sections.ai"]) {
      const value = at(m, key);
      expect({ key, ok: typeof value === "string" && value.trim().length > 0 }).toEqual({ key, ok: true });
    }
  });

  it("settings.aiConnections のキーが 5 言語で同じ", () => {
    const jaKeys = leafPaths(at(ja as unknown as Messages, "settings.aiConnections"), "settings.aiConnections").sort();
    expect(jaKeys.length).toBeGreaterThan(0);
    for (const [locale, m] of Object.entries(LOCALES)) {
      const keys = leafPaths(at(m as unknown as Messages, "settings.aiConnections"), "settings.aiConnections").sort();
      expect({ locale, keys }).toEqual({ locale, keys: jaKeys });
    }
  });

  it("各言語の値は空でない文字列で、{name}・{date} などの差し込みが ja と同じ", () => {
    const jaLeaves = leafPaths(at(ja as unknown as Messages, "settings.aiConnections"), "settings.aiConnections");
    for (const [locale, m] of Object.entries(LOCALES)) {
      for (const key of jaLeaves) {
        const value = at(m as unknown as Messages, key);
        const jaValue = at(ja as unknown as Messages, key) as string;
        expect({ locale, key, ok: typeof value === "string" && value.trim().length > 0 }).toEqual({ locale, key, ok: true });
        expect({ locale, key, vars: placeholders(String(value)) }).toEqual({ locale, key, vars: placeholders(jaValue) });
      }
    }
  });

  it("各言語で、web (ICU) で組み立てると {name}・{date} が実際に埋まる", () => {
    const jaLeaves = leafPaths(at(ja as unknown as Messages, "settings.aiConnections"), "settings.aiConnections");
    for (const [locale, m] of Object.entries(LOCALES)) {
      const t = createTranslator({ locale, messages: m });
      for (const key of jaLeaves) {
        const vars = placeholders(at(ja as unknown as Messages, key) as string);
        const out = t(key as never, { name: "QaAppName", date: "QA-DATE" } as never) as string;
        if (vars.includes("name")) expect({ locale, key, filled: out.includes("QaAppName") }).toEqual({ locale, key, filled: true });
        if (vars.includes("date")) expect({ locale, key, filled: out.includes("QA-DATE") }).toEqual({ locale, key, filled: true });
        expect({ locale, key, raw: /\{\w+\}/.test(out) }).toEqual({ locale, key, raw: false });
      }
    }
  });

  it("解除の確認 (ja) は、アプリ名と「登録済みの記録は消えない」ことを書く", () => {
    const t = createTranslator({ locale: "ja", messages: ja, namespace: "settings.aiConnections" });
    const message = t("confirm.message", { name: "Claude" });
    expect(message).toContain("Claude");
    expect(message).toContain("登録済みの記録は消えません");
  });

  it("解除の確認 (en) も、記録が消えないことを書く", () => {
    const t = createTranslator({ locale: "en", messages: en, namespace: "settings.aiConnections" });
    expect(t("confirm.message", { name: "Claude" })).toMatch(/not (be )?deleted/i);
  });
});
