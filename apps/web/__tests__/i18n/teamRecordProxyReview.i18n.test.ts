/**
 * 代理入力・マスク入力まわりの文言 (総点検 2026-11-28 の指摘への対応)
 *
 *   - 種目一覧の件数は web 用の新しいキー (ICU の複数形) を使う。en で「1 swimmers」
 *     「1 teams」「(1 entries)」と出ていた。mobile (i18next) は ICU の複数形を解釈しないので、
 *     mobile が使う既存のキー (filledCountIndividual 等) は変えない
 *   - forms.timeInput.helpBody は mobile (マスク入力の無い一括入力・代理入力の画面) の実際の
 *     動き (「3-2」形式で十の位を引き継ぐ) の説明に戻し、web のマスク入力の説明は
 *     helpBodyMask に分ける
 */
import { describe, expect, it } from "vitest";
import { createTranslator } from "next-intl";
import ja from "@apps/shared/messages/ja.json";
import en from "@apps/shared/messages/en.json";
import de from "@apps/shared/messages/de.json";
import ko from "@apps/shared/messages/ko.json";
import zh from "@apps/shared/messages/zh.json";

const ALL = { ja, en, de, ko, zh } as const;

describe("種目一覧の件数 (web)", () => {
  const t = createTranslator({ locale: "en", messages: en, namespace: "teams.recordList" });

  it("en は単数形と複数形を出し分ける", () => {
    expect(t("filledSwimmers", { n: 1 })).toBe("1 swimmer");
    expect(t("filledSwimmers", { n: 3 })).toBe("3 swimmers");
    expect(t("filledTeams", { n: 1 })).toBe("1 team");
    expect(t("filledTeams", { n: 2 })).toBe("2 teams");
    expect(t("entryCount", { n: 1 })).toBe("(1 entry)");
    expect(t("entryCount", { n: 4 })).toBe("(4 entries)");
  });

  it.each(Object.keys(ALL) as Array<keyof typeof ALL>)("%s: 新しいキーが全部あり、数が入る", (locale) => {
    const tl = createTranslator({ locale, messages: ALL[locale], namespace: "teams.recordList" });
    for (const key of ["filledSwimmers", "filledTeams", "entryCount"] as const) {
      expect(tl(key, { n: 2 })).toContain("2");
    }
  });

  it.each(Object.keys(ALL) as Array<keyof typeof ALL>)(
    "%s: mobile が使う既存のキーは ICU の複数形を使わない (i18next がそのまま出してしまう)",
    (locale) => {
      const recordList = ALL[locale].teams.recordList as Record<string, string>;
      for (const key of ["filledCountIndividual", "filledCountRelay", "entryCountLabel"]) {
        expect(recordList[key]).toBeDefined();
        expect(recordList[key]).not.toMatch(/plural,/);
      }
    },
  );
});

describe("代理入力の新しい文言", () => {
  it.each(Object.keys(ALL) as Array<keyof typeof ALL>)("%s: 5言語すべてにある", (locale) => {
    const tl = createTranslator({ locale, messages: ALL[locale] });
    expect(tl("teams.record.readOnlyHeader")).not.toBe("");
    expect(tl("teams.record.readOnlyNotice")).not.toBe("");
    expect(tl("teams.record.savedButton")).not.toBe("");
    expect(tl("teams.record.savedReturning")).not.toBe("");
    expect(tl("teams.record.deleteAllConfirmTitle")).not.toBe("");
    expect(tl("teams.record.deleteAllConfirmMessage", { n: 3 })).toContain("3");
    expect(tl("teams.record.deleteAllConfirmButton")).not.toBe("");
    const rt = tl("competition.records.validation.reactionTimeOutOfRange", { min: -1, max: 2 });
    expect(rt).toContain("-1");
    expect(rt).toContain("2");
    expect(tl("dashboard.mobile.deleteRecordConfirmTitle")).not.toBe("");
  });
});

describe("タイム入力のヘルプ文", () => {
  it.each(Object.keys(ALL) as Array<keyof typeof ALL>)(
    "%s: helpBody (mobile) と helpBodyMask (web) は別の文言で、helpBody はマスク入力 (先に入っている数字) を説明しない",
    (locale) => {
      const timeInput = ALL[locale].forms.timeInput as Record<string, string>;
      expect(timeInput.helpBodyMask).toBeDefined();
      expect(timeInput.helpBody).not.toBe(timeInput.helpBodyMask);
      expect(timeInput.helpBodyMask).toContain("1.05.3");
      expect(timeInput.helpBody).not.toContain("1.05.3");
    },
  );

  it("ja: helpBody は「3-2」形式の引き継ぎ、helpBodyMask は先に入る数字と全桁入力を説明する", () => {
    expect(ja.forms.timeInput.helpBody).toContain("「3-2」と入力するだけで「33.2」に自動補完");
    expect(ja.forms.timeInput.helpBodyMask).toContain("先に入っています");
    expect(ja.forms.timeInput.helpBodyMask).toContain("打ったとおりの値になります");
  });
});
