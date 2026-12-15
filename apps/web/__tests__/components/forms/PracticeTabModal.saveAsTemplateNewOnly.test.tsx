/**
 * PracticeTabModal — 「テンプレートとして保存」は新規作成のときだけ出す
 *
 * swimhub-tasks#118: 練習一覧から既存の練習を編集するときは logEditData が null のため、
 * 以前は練習ログタブにチェックボックスが出ていた。mobile PracticeTabFormScreen の
 * 「新規作成のときだけ」に揃える。
 */

import React from "react";
import { renderWithI18n as render, screen, waitFor, fireEvent, act } from "../../utils/render";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { configurePlanLimitErrorMessage } from "@apps/shared/utils/userFacingError";
import ja from "@apps/shared/messages/ja.json";

const PRACTICE_ID = "11111111-1111-4111-8111-111111111111";

function buildSupabaseMock() {
  const builder: Record<string, unknown> = {};
  builder.select = () => builder;
  builder.eq = () => builder;
  builder.order = () => Promise.resolve({ data: [], error: null });
  return { from: () => builder };
}

const supabaseMock = buildSupabaseMock();

vi.mock("@apps/shared/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@apps/shared/api")>();
  return {
    ...actual,
    PracticeAPI: vi.fn().mockImplementation(function () {
      return { getUniquePlaces: () => Promise.resolve([]) };
    }),
  };
});

import { harness } from "./practiceTabModalHarness";
import PracticeTabModal from "@/components/forms/PracticeTabModal";

harness.supabase = supabaseMock;

function renderModal(editing: boolean, onSave: (...args: unknown[]) => unknown = vi.fn()) {
  return render(
    <PracticeTabModal
      isOpen={true}
      onClose={vi.fn()}
      onSave={onSave as never}
      selectedDate={new Date("2026-11-20")}
      editingData={
        editing ? ({ id: PRACTICE_ID, type: "practice", date: "2026-11-20" } as never) : null
      }
      editingPracticeId={editing ? PRACTICE_ID : null}
      availableTags={[]}
      setAvailableTags={vi.fn()}
      isLoading={false}
      initialTab="practiceLog"
    />,
  );
}

/** 開いているモーダルで「テンプレートとして保存する」を選び、名前を入れて保存する */
async function submitWithTemplate() {
  await waitFor(() => expect(screen.getByTestId("practice-tab-modal")).toBeInTheDocument());
  fireEvent.click(screen.getByLabelText("テンプレートとして保存する"));
  await act(async () => {
    fireEvent.click(screen.getByTestId("practice-tab-modal-save"));
  });
  const input = screen.queryByPlaceholderText(ja.forms.practiceLog.templateNamePlaceholder);
  if (input) {
    fireEvent.change(input, { target: { value: "100m × 4" } });
    const saveButtons = screen.getAllByRole("button", { name: ja.forms.practiceLog.save });
    await act(async () => {
      fireEvent.click(saveButtons[saveButtons.length - 1]!);
    });
  }
}

describe("PracticeTabModal 「テンプレートとして保存」", () => {
  it("新規作成では練習ログタブに出す", async () => {
    renderModal(false);
    await waitFor(() => expect(screen.getByTestId("practice-tab-modal")).toBeInTheDocument());
    expect(screen.getByLabelText("テンプレートとして保存する")).toBeInTheDocument();
  });

  it("既存の練習の編集では出さない", async () => {
    renderModal(true);
    await waitFor(() => expect(screen.getByTestId("practice-tab-modal")).toBeInTheDocument());
    expect(screen.queryByLabelText("テンプレートとして保存する")).not.toBeInTheDocument();
  });
});

// =============================================================================
// Sprint Contract v2 D2 (2026-12-14): テンプレートは全員 10 件まで
//   - 10 件あるときは「テンプレートとして保存する」を選んだ時点で上限を知らせる (practiceLogTemplates.limitReached)
//   - テンプレートが作れなくても練習ログは保存する (onSave を呼ぶ)。失敗を黙らずに知らせる
//     (以前の web は console.error だけで、画面には何も出ず、練習も保存されなかった)
// =============================================================================
describe("PracticeTabModal テンプレートの 10 件上限 (v2 D2)", () => {
  const limitMessage = () => {
    const tpl = (ja as unknown as { practiceLogTemplates: Record<string, unknown> }).practiceLogTemplates.limitReached;
    expect(typeof tpl, "practiceLogTemplates.limitReached が ja.json に無い").toBe("string");
    return (tpl as string).replace("{limit}", "10");
  };

  beforeEach(() => {
    harness.createTemplate.mockReset().mockResolvedValue({ id: "tpl-new" });
    harness.templateCount = 0;
    vi.spyOn(console, "error").mockImplementation(() => {});
    // アプリ (PlanLimitErrorMessageConfig) と同じく、DB の上限のエラーを上限の文言に引き当てる登録
    configurePlanLimitErrorMessage((kind) =>
      String(kind) === "practice_log_templates" &&
      typeof (ja as unknown as { practiceLogTemplates: Record<string, unknown> }).practiceLogTemplates.limitReached === "string"
        ? limitMessage()
        : null,
    );
  });
  afterEach(() => {
    configurePlanLimitErrorMessage(null);
  });

  async function saveWithTemplate(onSave: (...args: unknown[]) => unknown) {
    renderModal(false, onSave);
    await submitWithTemplate();
  }

  it("10 件あるとき、「テンプレートとして保存する」を選ぶと上限を知らせる", async () => {
    harness.templateCount = 10;
    renderModal(false);
    await waitFor(() => expect(screen.getByTestId("practice-tab-modal")).toBeInTheDocument());
    fireEvent.click(screen.getByLabelText("テンプレートとして保存する"));
    expect(await screen.findByText(limitMessage(), { exact: false })).toBeInTheDocument();
  });

  it("対照: テンプレートを作れたら練習も保存する", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    await saveWithTemplate(onSave);
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(harness.createTemplate).toHaveBeenCalledTimes(1);
  });
});

// =============================================================================
// Reviewer 指摘 [Medium] (2026-12-15): テンプレートを作れなかったときの知らせ
//   - 練習の保存に成功するとモーダルは閉じる (親の usePracticeTabSave が closePracticeTabModal を
//     呼んでから resolve する)。知らせはモーダルの中に出すと見えないので、閉じた後も見える形
//     (開発者の実装: window.alert) で出す
//   - 練習の保存が失敗したら「練習は保存しました」と言わない
//   - 開き直したとき、前回の知らせ (上限の文言・失敗の文言) が残っていない
// 以前のテストは isOpen を true に固定していて、閉じる流れを再現できていなかった。
// ここでは親と同じく isOpen を state で持つホストで開閉させる。
// =============================================================================
describe("PracticeTabModal テンプレートの失敗の知らせ (モーダルの開閉を通す)", () => {
  const limitMessage = () =>
    (ja as unknown as { practiceLogTemplates: { limitReached: string } }).practiceLogTemplates.limitReached.replace(
      "{limit}",
      "10",
    );
  const savedButTemplateFailed = () =>
    (ja as unknown as { forms: { practiceLog: { templateSaveFailedButSaved: string } } }).forms.practiceLog
      .templateSaveFailedButSaved;
  const limitError = { code: "23514", message: "TEMPLATE_LIMIT", hint: "template_limit" };

  let alertSpy: MockInstance<(message?: unknown) => void>;

  beforeEach(() => {
    harness.createTemplate.mockReset().mockResolvedValue({ id: "tpl-new" });
    harness.templateCount = 9;
    vi.spyOn(console, "error").mockImplementation(() => {});
    alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    configurePlanLimitErrorMessage((kind) => (String(kind) === "practice_log_templates" ? limitMessage() : null));
  });
  afterEach(() => {
    configurePlanLimitErrorMessage(null);
    alertSpy.mockRestore();
  });

  /** 親 (usePracticeTabSave) と同じく、保存に成功したらモーダルを閉じてから resolve する */
  function Host({ saveImpl }: { saveImpl: (...args: unknown[]) => Promise<unknown> }) {
    const [isOpen, setIsOpen] = React.useState(true);
    return (
      <>
        <button type="button" data-testid="host-reopen" onClick={() => setIsOpen(true)}>
          reopen
        </button>
        <PracticeTabModal
          isOpen={isOpen}
          onClose={() => setIsOpen(false)}
          onSave={
            (async (...args: unknown[]) => {
              await saveImpl(...args);
              setIsOpen(false);
            }) as never
          }
          selectedDate={new Date("2026-11-20")}
          editingData={null}
          editingPracticeId={null}
          availableTags={[]}
          setAvailableTags={vi.fn()}
          isLoading={false}
          initialTab="practiceLog"
        />
      </>
    );
  }

  const alertTexts = () => alertSpy.mock.calls.map((c) => String(c[0]));

  it("上限で作れず、練習の保存は成功 → モーダルが閉じた後に、失敗と上限の知らせが出る", async () => {
    harness.createTemplate.mockRejectedValue(limitError);
    const saveImpl = vi.fn().mockResolvedValue(undefined);
    render(<Host saveImpl={saveImpl} />);
    await submitWithTemplate();

    await waitFor(() => expect(saveImpl).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByTestId("practice-tab-modal")).not.toBeInTheDocument());
    await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
    expect(alertTexts()[0]).toContain(savedButTemplateFailed());
    expect(alertTexts()[0]).toContain(limitMessage());
  });

  it("上限以外の理由で作れなかったときも、閉じた後に「練習は保存しました」の知らせが出る (上限の文言は付けない)", async () => {
    harness.createTemplate.mockRejectedValue(new Error("network"));
    const saveImpl = vi.fn().mockResolvedValue(undefined);
    render(<Host saveImpl={saveImpl} />);
    await submitWithTemplate();

    await waitFor(() => expect(screen.queryByTestId("practice-tab-modal")).not.toBeInTheDocument());
    await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
    expect(alertTexts()[0]).toContain(savedButTemplateFailed());
    expect(alertTexts()[0]).not.toContain(limitMessage());
  });

  it("テンプレートも練習の保存も失敗 → 「練習は保存しました」と出さない", async () => {
    harness.createTemplate.mockRejectedValue(limitError);
    const saveImpl = vi.fn().mockRejectedValue(new Error("save failed"));
    render(<Host saveImpl={saveImpl} />);
    await submitWithTemplate();

    await waitFor(() => expect(saveImpl).toHaveBeenCalledTimes(1));
    // 保存に失敗したのでモーダルは開いたまま
    expect(screen.getByTestId("practice-tab-modal")).toBeInTheDocument();
    for (const text of alertTexts()) expect(text).not.toContain(savedButTemplateFailed());
    expect(screen.queryByText(savedButTemplateFailed(), { exact: false })).not.toBeInTheDocument();
  });

  it("テンプレートの経路で練習の保存に失敗したら、通常の保存と同じくエラーを画面に出す", async () => {
    // 通常の保存 (handleSave) は失敗を setBasicValidationError で出す。テンプレートの経路だけ
    // 何も出ないと、保存されたのかどうかが分からない
    harness.createTemplate.mockRejectedValue(limitError);
    const saveImpl = vi.fn().mockRejectedValue(new Error("save failed"));
    render(<Host saveImpl={saveImpl} />);
    await submitWithTemplate();

    await waitFor(() => expect(saveImpl).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(ja.common.error, { exact: false })).toBeInTheDocument();
  });

  it("テンプレートは作れたが練習の保存に失敗 → もう一度保存しても、テンプレートを作り直さない", async () => {
    // 1 回目は練習の保存が失敗、2 回目は成功する
    const saveImpl = vi.fn().mockRejectedValueOnce(new Error("save failed")).mockResolvedValueOnce(undefined);
    render(<Host saveImpl={saveImpl} />);
    await submitWithTemplate();
    await waitFor(() => expect(saveImpl).toHaveBeenCalledTimes(1));
    expect(harness.createTemplate).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("practice-tab-modal")).toBeInTheDocument();

    // もう一度「保存」を押す。名前の入力が出る実装なら、利用者と同じく名前を入れて保存する
    await act(async () => {
      fireEvent.click(screen.getByTestId("practice-tab-modal-save"));
    });
    const input = screen.queryByPlaceholderText(ja.forms.practiceLog.templateNamePlaceholder);
    if (input) {
      fireEvent.change(input, { target: { value: "100m × 4" } });
      const saveButtons = screen.getAllByRole("button", { name: ja.forms.practiceLog.save });
      await act(async () => {
        fireEvent.click(saveButtons[saveButtons.length - 1]!);
      });
    }

    await waitFor(() => expect(saveImpl).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByTestId("practice-tab-modal")).not.toBeInTheDocument());
    expect(harness.createTemplate).toHaveBeenCalledTimes(1);
    // テンプレートは作れていたので、失敗の知らせも出さない
    for (const text of alertTexts()) expect(text).not.toContain(savedButTemplateFailed());
  });

  it("対照: テンプレートを作れたら知らせは出さない", async () => {
    const saveImpl = vi.fn().mockResolvedValue(undefined);
    render(<Host saveImpl={saveImpl} />);
    await submitWithTemplate();

    await waitFor(() => expect(screen.queryByTestId("practice-tab-modal")).not.toBeInTheDocument());
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it("10 件で上限を知らせたあと閉じて開き直すと、前回の知らせは残っていない", async () => {
    harness.templateCount = 10;
    render(<Host saveImpl={vi.fn().mockResolvedValue(undefined)} />);
    await waitFor(() => expect(screen.getByTestId("practice-tab-modal")).toBeInTheDocument());
    fireEvent.click(screen.getByLabelText("テンプレートとして保存する"));
    expect(await screen.findByText(limitMessage(), { exact: false })).toBeInTheDocument();

    // 上限のときは名前を求めずに練習だけ保存して閉じる
    await act(async () => {
      fireEvent.click(screen.getByTestId("practice-tab-modal-save"));
    });
    await waitFor(() => expect(screen.queryByTestId("practice-tab-modal")).not.toBeInTheDocument());

    fireEvent.click(screen.getByTestId("host-reopen"));
    await waitFor(() => expect(screen.getByTestId("practice-tab-modal")).toBeInTheDocument());
    expect(screen.queryByText(limitMessage(), { exact: false })).not.toBeInTheDocument();
    expect(screen.queryByText(savedButTemplateFailed(), { exact: false })).not.toBeInTheDocument();
    expect(screen.getByLabelText("テンプレートとして保存する")).not.toBeChecked();
  });

  it("失敗の知らせを出したあと開き直しても、知らせを出し直さず、画面にも残っていない", async () => {
    harness.createTemplate.mockRejectedValue(limitError);
    render(<Host saveImpl={vi.fn().mockResolvedValue(undefined)} />);
    await submitWithTemplate();
    await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByTestId("host-reopen"));
    await waitFor(() => expect(screen.getByTestId("practice-tab-modal")).toBeInTheDocument());
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(limitMessage(), { exact: false })).not.toBeInTheDocument();
    expect(screen.queryByText(savedButTemplateFailed(), { exact: false })).not.toBeInTheDocument();
    expect(screen.getByLabelText("テンプレートとして保存する")).not.toBeChecked();
  });
});

