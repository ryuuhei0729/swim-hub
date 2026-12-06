/**
 * OcrScanModal — SwimHub Scanner から受け取った解析結果を開く (initialResult)
 *
 * 仕様: docs/specs/scanner-handoff.md §2 W8、成功条件 29 / 48
 *   initialResult?: TimesheetScanResult を追加。ある間は最初から results 段階で、autoAssignMembers で割り当て済み。
 *   「もう一度読み取る」(teamsAdmin.ocr.results.retryButton) は出さない。
 *   resetModal / handleClose が upload に戻さない (閉じて開き直しても解析結果が出る)。AI は呼ばない
 * 通常の開き方 (initialResult なし) は OcrScanModal.errorFallback / cancelQuota のテストが見る。
 */

import React from "react";
import { renderWithI18n as render, screen, waitFor, fireEvent } from "../../utils/render";
import { describe, it, expect, vi, beforeEach } from "vitest";
import ja from "@apps/shared/messages/ja.json";
import { buildAuthContext } from "../../utils/authContext";

vi.mock("@/contexts/AuthProvider");

import { useAuth } from "@/contexts/AuthProvider";
import OcrScanModal from "@/components/team/OcrScanModal";

const invoke = vi.fn();

const members = [
  { id: "u-taro", user_id: "u-taro", role: "user", users: { id: "u-taro", name: "山田太郎" } },
  { id: "u-hana", user_id: "u-hana", role: "user", users: { id: "u-hana", name: "佐藤花子" } },
];

const SCAN = {
  menu: { distance: 50, repCount: 2, setCount: 1, circle: 60, description: "2 x 50" },
  swimmers: [
    { no: 1, name: "山田", style: "Fr", times: [30.1, 30.5] },
    { no: 2, name: "", style: "Fr", times: [32.0, null] },
  ],
};

type ModalProps = React.ComponentProps<typeof OcrScanModal> & { initialResult?: typeof SCAN };

function renderModal(isOpen = true) {
  const onApply = vi.fn();
  const onClose = vi.fn();
  const props = (open: boolean): ModalProps => ({
    isOpen: open,
    onClose,
    onApply,
    members,
    presentUserIds: [],
    initialResult: SCAN,
  });
  const Modal = OcrScanModal as unknown as React.FC<ModalProps>;
  const utils = render(<Modal {...props(isOpen)} />);
  return {
    onApply,
    onClose,
    reopen: (open: boolean) => utils.rerender(<Modal {...props(open)} />),
  };
}

const memberSelects = () => screen.getAllByRole("combobox") as unknown as HTMLSelectElement[];

beforeEach(() => {
  vi.mocked(useAuth).mockReturnValue(buildAuthContext({ supabase: { functions: { invoke } } }));
});

describe("OcrScanModal — initialResult (SwimHub Scanner の解析結果)", () => {
  it("最初から解析結果の段階で開き、名前から選手がメンバーに割り当たっている", async () => {
    renderModal();
    await waitFor(() => expect(memberSelects()).toHaveLength(2));
    expect(memberSelects()[0]!.value).toBe("u-taro");
    expect(memberSelects()[1]!.value).toBe("");
    expect(screen.getByRole("button", { name: ja.teamsAdmin.ocr.results.applyButton })).toBeInTheDocument();
    expect(screen.queryByText(ja.teamsAdmin.ocr.upload.dropzoneText)).not.toBeInTheDocument();
  });

  it("「もう一度読み取る」(やり直す) を出さない", async () => {
    renderModal();
    await waitFor(() => expect(memberSelects()).toHaveLength(2));
    expect(screen.queryByRole("button", { name: new RegExp(ja.teamsAdmin.ocr.results.retryButton) })).not.toBeInTheDocument();
  });

  it("反映すると解析結果のメニューを渡し、AI (scan-timesheet) は呼ばない", async () => {
    const { onApply } = renderModal();
    await waitFor(() => expect(memberSelects()).toHaveLength(2));
    fireEvent.change(memberSelects()[1]!, { target: { value: "u-hana" } });
    fireEvent.click(screen.getByRole("button", { name: ja.teamsAdmin.ocr.results.applyButton }));

    expect(onApply).toHaveBeenCalledTimes(1);
    const menus = onApply.mock.calls[0]![0] as Array<{ distance: number; reps: number; sets: number; targetUserIds: string[] }>;
    expect(menus).toHaveLength(1);
    expect(menus[0]).toEqual(expect.objectContaining({ distance: 50, reps: 2, sets: 1 }));
    expect(menus[0]!.targetUserIds).toEqual(expect.arrayContaining(["u-taro", "u-hana"]));
    expect(invoke).not.toHaveBeenCalled();
  });

  it("閉じて開き直しても、画像の選択に戻らず解析結果が出る", async () => {
    const { onClose, reopen } = renderModal();
    await waitFor(() => expect(memberSelects()).toHaveLength(2));
    fireEvent.click(screen.getByRole("button", { name: ja.teamsAdmin.ocr.results.cancelButton }));
    expect(onClose).toHaveBeenCalled();

    reopen(false);
    reopen(true);
    await waitFor(() => expect(memberSelects()).toHaveLength(2));
    expect(memberSelects()[0]!.value).toBe("u-taro");
    expect(screen.queryByText(ja.teamsAdmin.ocr.upload.dropzoneText)).not.toBeInTheDocument();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("閉じた状態で渡されていても、開いた時点で解析結果の段階になる", async () => {
    const { reopen } = renderModal(false);
    reopen(true);
    await waitFor(() => expect(memberSelects()).toHaveLength(2));
    expect(screen.queryByText(ja.teamsAdmin.ocr.upload.dropzoneText)).not.toBeInTheDocument();
  });
});
