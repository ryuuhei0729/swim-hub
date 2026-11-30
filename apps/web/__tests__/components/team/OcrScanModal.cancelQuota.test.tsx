/**
 * OcrScanModal — 解析中のキャンセル (#66)
 *
 * scan-timesheet はクライアントが中断しても最後まで処理し、成功すれば無料プランの1日の枠を使う。
 * 無料プランでは「キャンセルしても今日の枠は使われる」と確認してから中断する。Premium は確認なし。
 * mobile の TimesheetScanModal と同じ仕様。
 */

import React from "react";
import { renderWithI18n as render, screen } from "../../utils/render";
import { act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ja from "@apps/shared/messages/ja.json";

const state = vi.hoisted(() => ({
  invoke: vi.fn(),
  subscription: null as null | { plan: string; status: string | null },
}));

vi.mock("@/contexts/AuthProvider", () => ({
  useAuth: () => ({
    supabase: { functions: { invoke: state.invoke } },
    subscription: state.subscription,
  }),
}));

import OcrScanModal from "@/components/team/OcrScanModal";

const ocr = ja.teamsAdmin.ocr;

async function startAnalyzing(user: ReturnType<typeof userEvent.setup>) {
  render(
    <OcrScanModal isOpen onClose={vi.fn()} onApply={vi.fn()} members={[]} presentUserIds={[]} />,
  );
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  await user.upload(input, new File(["fake"], "scan.png", { type: "image/png" }));
  await user.click(screen.getByRole("button", { name: "解析する" }));
  expect(await screen.findByText(ocr.analyzing.message)).toBeInTheDocument();
}

beforeEach(() => {
  state.subscription = null;
  // 解析が終わらないあいだにキャンセルする
  state.invoke.mockReset();
  state.invoke.mockImplementation(() => new Promise(() => {}));
  vi.stubGlobal("URL", {
    ...URL,
    createObjectURL: vi.fn(() => "blob:mock-preview-url"),
    revokeObjectURL: vi.fn(),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("OcrScanModal — 解析中のキャンセル", () => {
  it("無料プランでは、今日の枠が使われることを確認してから中断する", async () => {
    const user = userEvent.setup();
    await startAnalyzing(user);

    await user.click(screen.getByRole("button", { name: ocr.analyzing.cancelButton }));

    expect(screen.getByText(ocr.analyzing.cancelConfirmMessage)).toBeInTheDocument();
    // 「解析を続ける」なら解析中のまま
    await user.click(screen.getByRole("button", { name: ocr.analyzing.continueButton }));
    expect(screen.getByText(ocr.analyzing.message)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: ocr.analyzing.cancelButton }));
    await user.click(screen.getByRole("button", { name: ocr.analyzing.cancelConfirmButton }));
    expect(screen.queryByText(ocr.analyzing.message)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "解析する" })).toBeInTheDocument();
  });

  it("確認中に解析が終わっても、次の解析で押していない確認ダイアログを出さない", async () => {
    let rejectInvoke: (v: { data: null; error: { message: string } }) => void = () => {};
    state.invoke.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          rejectInvoke = resolve;
        }),
    );
    const user = userEvent.setup();
    await startAnalyzing(user);
    await user.click(screen.getByRole("button", { name: ocr.analyzing.cancelButton }));
    expect(screen.getByText(ocr.analyzing.cancelConfirmMessage)).toBeInTheDocument();

    // 確認中に解析が (失敗で) 終わり、画像の選択に戻った
    await act(async () => {
      rejectInvoke({ data: null, error: { message: "failed" } });
    });
    expect(await screen.findByRole("button", { name: "解析する" })).toBeInTheDocument();

    // もう一度解析する。キャンセルは押していないので確認は出ない
    await user.click(screen.getByRole("button", { name: "解析する" }));
    expect(await screen.findByText(ocr.analyzing.message)).toBeInTheDocument();
    expect(screen.queryByText(ocr.analyzing.cancelConfirmMessage)).not.toBeInTheDocument();
  });

  it("Premium では確認なしで中断する", async () => {
    state.subscription = { plan: "premium", status: "active" };
    const user = userEvent.setup();
    await startAnalyzing(user);

    await user.click(screen.getByRole("button", { name: ocr.analyzing.cancelButton }));

    expect(screen.queryByText(ocr.analyzing.cancelConfirmMessage)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "解析する" })).toBeInTheDocument();
  });
});
