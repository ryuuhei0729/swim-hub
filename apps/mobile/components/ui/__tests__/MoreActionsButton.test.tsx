/**
 * MoreActionsButton — 「…」の位置に小さなメニューを出し、編集・共有・削除を選ぶ (2026-12-04 ユーザー指定)
 *   - 画面の真ん中のシートではなく、「…」のすぐ下 (入らなければ上) に右端を揃えて出す
 *   - メニューの外を押すと閉じる
 */
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MoreActionsButton, type MoreAction } from "../MoreActionsButton";

function makeActions() {
  const edit = vi.fn();
  const share = vi.fn();
  const remove = vi.fn();
  const actions: MoreAction[] = [
    { key: "edit", label: "編集", icon: "edit-2", onPress: edit },
    { key: "share", label: "共有", icon: "share-2", onPress: share },
    { key: "delete", label: "削除", icon: "trash-2", destructive: true, onPress: remove },
  ];
  return { actions, edit, share, remove };
}

const moreButton = () =>
  document.querySelector<HTMLElement>('button[accessibilitylabel="その他の操作"]');
const menu = () => document.querySelector<HTMLElement>('[testid="more-actions-menu"]');

/** 「…」の位置を測れるようにする (テストの DOM には measureInWindow が無い) */
function withMeasure(x: number, y: number) {
  const proto = HTMLElement.prototype as unknown as { measureInWindow?: unknown };
  proto.measureInWindow = (cb: (x: number, y: number, w: number, h: number) => void) =>
    cb(x, y, 32, 32);
}

describe("MoreActionsButton", () => {
  afterEach(() => {
    delete (HTMLElement.prototype as unknown as { measureInWindow?: unknown }).measureInWindow;
  });

  it("「…」のすぐ下に、右端を揃えて 編集 → 共有 → 削除 のメニューを出し、選んだ操作を呼んで閉じる", () => {
    withMeasure(300, 100); // 画面は 390 × 844 (モック)
    const { actions, share } = makeActions();
    render(<MoreActionsButton actions={actions} />);
    expect(menu()).toBeNull();

    fireEvent.click(moreButton()!);
    expect(menu()!.style.top).toBe("136px"); // 100 + 32 + 4
    expect(menu()!.style.left).toBe("164px"); // 300 + 32 - 168
    expect(Array.from(menu()!.querySelectorAll("button")).map((b) => b.textContent)).toEqual([
      "編集",
      "共有",
      "削除",
    ]);

    fireEvent.click(screen.getByText("共有").closest("button")!);
    expect(share).toHaveBeenCalledTimes(1);
    expect(menu()).toBeNull();
  });

  it("下に入らないときは「…」の上に出す。メニューの外を押すと何も呼ばずに閉じる", () => {
    withMeasure(300, 780);
    const { actions, edit, share, remove } = makeActions();
    render(<MoreActionsButton actions={actions} />);
    fireEvent.click(moreButton()!);
    expect(menu()!.style.top).toBe(`${780 - 3 * 44 - 4}px`);

    fireEvent.click(document.querySelector('button[accessibilitylabel="キャンセル"]')!);
    expect(menu()).toBeNull();
    expect(edit).not.toHaveBeenCalled();
    expect(share).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it("操作が無ければ「…」も出さない", () => {
    render(<MoreActionsButton actions={[]} />);
    expect(moreButton()).toBeNull();
  });
});
