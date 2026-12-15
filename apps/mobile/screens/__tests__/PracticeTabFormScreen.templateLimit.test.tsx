/**
 * PracticeTabFormScreen — 「テンプレートとして保存する」と、テンプレートの 10 件上限
 * (Sprint Contract v2 D2、2026-12-14)
 *
 *   [TL-1] テンプレートが既に 10 件あるとき、「テンプレートとして保存する」を選ぶと上限を前もって知らせる
 *          (文言は practiceLogTemplates.limitReached、{limit} = 10)
 *   [TL-2] テンプレートの作成が上限 (DB の HINT template_limit) で失敗しても、練習ログは保存する。
 *          上限の文言を出す
 *   [TL-3] 対照: 9 件のときはテンプレートも練習ログも保存する
 *
 * モックは practiceTabFormScreenHarness (harness.templates / harness.createTemplate) が持つ。
 */
import {
  harness,
  renderPracticeTabFormScreen,
  resetPracticeTabFormHarness,
  saveButton,
} from "./practiceTabFormScreenHarness";
import { act, fireEvent, screen } from "@testing-library/react";
import { Alert } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ja from "@apps/shared/messages/ja.json";
import { configurePlanLimitErrorMessage } from "@apps/shared/utils/userFacingError";

/**
 * アプリ (mobile App.tsx / web PlanLimitErrorMessageConfig) と同じく、DB の上限のエラーを上限の文言に引き当てる登録。
 * 画面が上限の文言を直接出しても、toUserFacingMessage 経由で出しても通るようにする
 */
function registerTemplateLimitMessage(text: () => string | null) {
  configurePlanLimitErrorMessage((kind) => (String(kind) === "practice_log_templates" ? text() : null));
}

function limitMessage(): string {
  const tpl = (ja as unknown as { practiceLogTemplates: Record<string, unknown> }).practiceLogTemplates.limitReached;
  expect(typeof tpl, "practiceLogTemplates.limitReached が ja.json に無い").toBe("string");
  return (tpl as string).replace("{limit}", "10");
}

function noticesText(): string {
  return JSON.stringify([
    ...vi.mocked(Alert.alert).mock.calls.map((c) => c.slice(0, 2)),
    ...harness.toast.error.mock.calls,
    ...harness.toast.show.mock.calls,
    ...harness.toast.success.mock.calls,
  ]) + document.body.textContent;
}

const templates = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `tpl-${i}`, name: `t${i}` }));

function checkSaveAsTemplate() {
  fireEvent.click(screen.getByText(ja.forms.practiceLog.saveAsTemplate));
}

/** 保存 → テンプレート名のモーダルで名前を入れて保存 */
async function saveWithTemplateName(name: string) {
  await act(async () => {
    fireEvent.click(saveButton());
    await new Promise((r) => setTimeout(r, 50));
  });
  const input = screen.queryByPlaceholderText(ja.forms.practiceLog.templateNamePlaceholder);
  if (!input) return; // 上限で名前の入力に進まない実装もありうる (そのときは練習ログの保存だけを見る)
  fireEvent.change(input, { target: { value: name } });
  const saveButtons = screen.getAllByText(ja.forms.practiceLog.save);
  await act(async () => {
    fireEvent.click(saveButtons[saveButtons.length - 1]!);
    await new Promise((r) => setTimeout(r, 300));
  });
}

beforeEach(() => {
  resetPracticeTabFormHarness();
  vi.mocked(Alert.alert).mockReset();
  harness.routeParams = { date: "2026-12-10", initialTab: "log" }; // チェックは新規作成時の「ログ」タブにだけ出る
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  registerTemplateLimitMessage(() => (typeof (ja as unknown as { practiceLogTemplates: Record<string, unknown> }).practiceLogTemplates.limitReached === "string" ? limitMessage() : null));
});

afterEach(() => {
  configurePlanLimitErrorMessage(null);
});

describe("テンプレートの 10 件上限 (v2 D2)", () => {
  it("[TL-1] 10 件あるとき、「テンプレートとして保存する」を選ぶと上限を前もって知らせる", async () => {
    harness.templates = templates(10);
    await renderPracticeTabFormScreen();
    checkSaveAsTemplate();
    expect(noticesText()).toContain(limitMessage());
  });

  it("[TL-2] テンプレートの作成が上限で失敗しても、練習 (と練習ログ) は保存し、上限の文言を出す", async () => {
    harness.templates = templates(9); // 画面の件数は 9 でも、別の端末で 10 件目が作られていた
    harness.createTemplate.mockRejectedValue({
      code: "23514",
      message: "TEMPLATE_LIMIT: practice_log_templates",
      hint: "template_limit",
    });
    await renderPracticeTabFormScreen();
    // 触っていない既定のメニュー (100m × 4) は練習ログとして保存しない仕様 (PM 裁定で変えない)。
    // 練習ログが保存されることを見るため、本数を 4 → 5 に変えてから保存する
    fireEvent.change(screen.getAllByPlaceholderText("4")[0]!, { target: { value: "5" } });
    checkSaveAsTemplate();
    await saveWithTemplateName("100m × 5");

    expect(harness.createPractice).toHaveBeenCalledTimes(1);
    expect(harness.createLog).toHaveBeenCalled();
    expect(noticesText()).toContain(limitMessage());
  });

  it("[TL-3] 対照: 9 件ならテンプレートと練習ログを保存する", async () => {
    harness.templates = templates(9);
    await renderPracticeTabFormScreen();
    checkSaveAsTemplate();
    await saveWithTemplateName("100m × 4");

    expect(harness.createTemplate).toHaveBeenCalledTimes(1);
    expect(harness.createPractice).toHaveBeenCalledTimes(1);
  });
});

// =============================================================================
// Reviewer 指摘 [Low] (2026-12-15): テンプレートの失敗の知らせは、練習の保存が成功した後にだけ出す。
// 練習の保存も失敗したら「練習は保存しました」と言わない
// =============================================================================
describe("テンプレートの失敗の知らせは、練習の保存が成功した後にだけ出す", () => {
  const savedButTemplateFailed = () =>
    (ja as unknown as { forms: { practiceLog: { templateSaveFailedButSaved: string } } }).forms.practiceLog
      .templateSaveFailedButSaved;
  const limitError = { code: "23514", message: "TEMPLATE_LIMIT: practice_log_templates", hint: "template_limit" };

  async function changeRepsAndSaveWithTemplate() {
    await renderPracticeTabFormScreen();
    fireEvent.change(screen.getAllByPlaceholderText("4")[0]!, { target: { value: "5" } });
    checkSaveAsTemplate();
    await saveWithTemplateName("100m × 5");
  }

  it("[TL-4] テンプレートは失敗・練習の保存は成功 → 練習を保存した後に「練習は保存しました」と上限を知らせる", async () => {
    harness.templates = templates(9);
    harness.createTemplate.mockRejectedValue(limitError);
    const order: string[] = [];
    harness.createPractice.mockImplementation(async (input: { id?: string }) => {
      order.push("createPractice");
      return { id: input.id ?? "practice-new" };
    });
    vi.mocked(Alert.alert).mockImplementation((title, message) => {
      order.push(`alert:${String(message ?? title)}`);
    });
    await changeRepsAndSaveWithTemplate();

    const noticeIndex = order.findIndex((o) => o.includes(savedButTemplateFailed()));
    expect(noticeIndex, `知らせが出ていない: ${JSON.stringify(order)}`).toBeGreaterThan(-1);
    expect(order.indexOf("createPractice")).toBeGreaterThan(-1);
    expect(noticeIndex).toBeGreaterThan(order.indexOf("createPractice"));
    expect(order[noticeIndex]).toContain(limitMessage());
  });

  it("[TL-5] テンプレートも練習の保存も失敗 → 「練習は保存しました」と出さない", async () => {
    harness.templates = templates(9);
    harness.createTemplate.mockRejectedValue(limitError);
    harness.createPractice.mockRejectedValue(new Error("network down"));
    await changeRepsAndSaveWithTemplate();

    expect(harness.createPractice).toHaveBeenCalled();
    expect(noticesText()).not.toContain(savedButTemplateFailed());
  });

  it("[TL-6] 対照: テンプレートが作れたら、練習を保存しても失敗の知らせは出さない", async () => {
    harness.templates = templates(9);
    await changeRepsAndSaveWithTemplate();

    expect(harness.createPractice).toHaveBeenCalledTimes(1);
    expect(noticesText()).not.toContain(savedButTemplateFailed());
  });
});
