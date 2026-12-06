/**
 * ActionMenu (「⋯」などで開く小さなメニュー) の振る舞い。
 * 予定カード (role="button" のカード全体が押せる) の中に置いた形で確かめる:
 *   - 開く / 行を選ぶ / Esc / 外側クリックで、カードの onOpen (詳細を開く) が呼ばれない
 *   - 開いたら先頭の行にフォーカス、↑↓ で巡回、選ぶか Esc で閉じて開くボタンへフォーカスを戻す
 *   - マウスで開いたあとフォーカスが開くボタンにあっても Esc で閉じる
 */
import React from "react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderWithI18n as render, screen } from "@/__tests__/helpers/teamQueryTestUtils";
import ScheduleCard from "@/components/team/schedule/ScheduleCard";

function setup() {
  const onOpen = vi.fn();
  const onEdit = vi.fn();
  const onDelete = vi.fn();
  render(
    <div>
      <ScheduleCard
        kind="practice"
        date="2099-03-05"
        title="朝練"
        onOpen={onOpen}
        ariaLabel="card"
        testId="card"
        menuTestId="menu"
        menuItems={[
          { key: "e", label: "編集", onSelect: onEdit, testId: "edit" },
          { key: "d", label: "削除", onSelect: onDelete, testId: "del", tone: "danger" },
        ]}
      />
      <button type="button">outside</button>
    </div>,
  );
  return { onOpen, onEdit, onDelete };
}

describe("ActionMenu (予定カードの「⋯」)", () => {
  it("開くボタン・行を押してもカードの詳細は開かない。選んだ行の onSelect だけが呼ばれ、閉じてフォーカスが戻る", async () => {
    const user = userEvent.setup();
    const { onOpen, onEdit, onDelete } = setup();
    const trigger = screen.getByTestId("menu");
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    await user.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["編集", "削除"]);
    expect(screen.getByTestId("edit")).toHaveFocus();
    expect(onOpen).not.toHaveBeenCalled();

    await user.click(screen.getByTestId("edit"));
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onDelete).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it("キーボード: Enter / Space で開いてもカードは開かない。↑↓ で巡回し、Esc で閉じて開くボタンへ戻る", async () => {
    const user = userEvent.setup();
    const { onOpen, onDelete } = setup();
    const trigger = screen.getByTestId("menu");

    trigger.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(onOpen).not.toHaveBeenCalled();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByTestId("del")).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByTestId("edit")).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(screen.getByTestId("del")).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(trigger).toHaveFocus();
    expect(onDelete).not.toHaveBeenCalled();

    await user.keyboard(" ");
    expect(screen.getByRole("menu")).toBeInTheDocument();
    await user.keyboard("{ArrowDown}");
    await user.keyboard("{Enter}");
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("マウスで開いたあとフォーカスが開くボタンにあっても Esc で閉じる", async () => {
    const user = userEvent.setup();
    setup();
    const trigger = screen.getByTestId("menu");
    await user.click(trigger);
    trigger.focus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it("外側を押すと閉じる (カードは開かない)", async () => {
    const user = userEvent.setup();
    const { onOpen } = setup();
    await user.click(screen.getByTestId("menu"));
    await user.click(screen.getByText("outside"));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("対照: カード自体を Enter / クリックすると詳細を開く", async () => {
    const user = userEvent.setup();
    const { onOpen } = setup();
    screen.getByTestId("card").focus();
    await user.keyboard("{Enter}");
    await user.click(screen.getByText("朝練"));
    expect(onOpen).toHaveBeenCalledTimes(2);
  });
});
