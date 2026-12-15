/**
 * PlanLimitErrorMessageConfig — DB が上限で拒否したエラーを、画面の上限の文言に引き当てる (web のアプリ全体の登録)
 *
 * Sprint Contract v2 D2 (2026-12-14): 練習ログテンプレートの 10 件上限 (HINT template_limit) を足す。
 * 以前の登録は「練習タイムでなければスプリット」の 2 択だったので、新しい種類を足すと
 * テンプレートの上限がスプリットの文言で出てしまう。種類ごとに正しい文言になることを確かめる。
 * 文言は本物の messages を通し、期待値は ja.json から取る。
 */
import { afterEach, describe, expect, it } from "vitest";
import { renderWithI18n } from "@/__tests__/utils/render";
import ja from "@apps/shared/messages/ja.json";
import PlanLimitErrorMessageConfig from "@/components/PlanLimitErrorMessageConfig";
import { configurePlanLimitErrorMessage, toUserFacingMessage } from "@apps/shared/utils/userFacingError";

afterEach(() => {
  configurePlanLimitErrorMessage(null);
});

describe("PlanLimitErrorMessageConfig", () => {
  it("練習タイムの上限 (practice_time_limit) は練習タイムの文言 (回帰)", () => {
    renderWithI18n(<PlanLimitErrorMessageConfig />);
    expect(toUserFacingMessage({ hint: "practice_time_limit" }, "fallback")).toBe(
      ja.forms.premium.practiceTimeLimit.replace("{limit}", "18"),
    );
  });

  it("スプリットの上限 (split_time_limit) はスプリットの文言 (回帰)", () => {
    renderWithI18n(<PlanLimitErrorMessageConfig />);
    expect(toUserFacingMessage({ hint: "split_time_limit" }, "fallback")).toBe(
      ja.forms.premium.splitTimeLimit.replace("{limit}", "3"),
    );
  });

  it("(v2 D2) テンプレートの上限 (template_limit) はテンプレートの文言 (スプリットの文言にしない)", () => {
    renderWithI18n(<PlanLimitErrorMessageConfig />);
    const tpl = (ja as unknown as { practiceLogTemplates: Record<string, unknown> }).practiceLogTemplates.limitReached;
    expect(typeof tpl, "practiceLogTemplates.limitReached が ja.json に無い").toBe("string");
    const message = toUserFacingMessage({ code: "23514", message: "TEMPLATE_LIMIT", hint: "template_limit" }, "fallback");
    expect(message).toBe((tpl as string).replace("{limit}", "10"));
    expect(message).not.toBe(ja.forms.premium.splitTimeLimit.replace("{limit}", "3"));
  });
});
