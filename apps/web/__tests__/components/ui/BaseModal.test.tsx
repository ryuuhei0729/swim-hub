/**
 * BaseModal — ダイアログとしての扱い (ベストタイム詳細ほか、BaseModal を使う全モーダル共通)
 *
 * 修正前は role="dialog"・Esc で閉じる処理・開いたときのフォーカス移動が無く、キーボードで
 * 開くとフォーカスが裏のボタンに残っていた。背景の div も onClick だけだった (CLAUDE.md ルール4)。
 */
import React, { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithI18n as render } from "../../utils/render";
import BaseModal from "@/components/ui/BaseModal";

function Harness({ onClose = vi.fn(), nested = false }: { onClose?: () => void; nested?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        開く
      </button>
      <BaseModal
        isOpen={open}
        onClose={() => {
          onClose();
          setOpen(false);
        }}
        title="200m 自由形"
      >
        <p>中身</p>
        {nested && (
          <div role="dialog" aria-label="入れ子">
            <button type="button">入れ子のボタン</button>
          </div>
        )}
      </BaseModal>
    </>
  );
}

describe("BaseModal", () => {
  it("role=dialog / aria-modal で、見出しがダイアログの名前になる", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "開く" }));

    const dialog = screen.getByRole("dialog", { name: "200m 自由形" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
  });

  it("開くとフォーカスがダイアログの中へ移り、閉じると開いたボタンへ戻る", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "開く" });
    await user.click(opener);

    const dialog = screen.getByRole("dialog", { name: "200m 自由形" });
    expect(dialog.contains(document.activeElement)).toBe(true);

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it("Esc で閉じる (onClose が呼ばれる)", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    await user.click(screen.getByRole("button", { name: "開く" }));

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("入れ子のダイアログの中で押した Esc では閉じない", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<Harness onClose={onClose} nested />);
    await user.click(screen.getByRole("button", { name: "開く" }));

    fireEvent.keyDown(screen.getByRole("button", { name: "入れ子のボタン" }), { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("背景は role=button・tabIndex=0・aria-label を持ち、Enter でも閉じる", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const { container } = render(<Harness onClose={onClose} />);
    await user.click(screen.getByRole("button", { name: "開く" }));

    const overlay = container.ownerDocument.querySelector(".bg-black\\/40") as HTMLElement;
    expect(overlay).toHaveAttribute("role", "button");
    expect(overlay).toHaveAttribute("tabindex", "0");
    expect(overlay).toHaveAttribute("aria-label");
    fireEvent.keyDown(overlay, { key: "Enter" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("日本語入力の変換中の Esc では閉じない (変換の取り消しで入力が消えないように)", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    await user.click(screen.getByRole("button", { name: "開く" }));
    const dialog = screen.getByRole("dialog", { name: "200m 自由形" });

    fireEvent.keyDown(dialog, { key: "Escape", isComposing: true });
    // isComposing が立たないブラウザでは keyCode 229 が来る
    fireEvent.keyDown(dialog, { key: "Escape", keyCode: 229 });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    // 変換を確定した後の Esc では閉じる
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
