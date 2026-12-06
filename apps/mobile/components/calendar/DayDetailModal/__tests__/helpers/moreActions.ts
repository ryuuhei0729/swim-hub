/**
 * 詳細モーダルの編集・共有・削除は「…」のメニューにまとめた (2026-12-04)。
 * テストでは Platform.OS が "web" なので、「…」を押すとボタンの下にメニューが開く。
 * ここでは画面の「…」をすべて開いてから、メニューの中のアイコン (icon-edit-2 など) を探す。
 * 「…」が無い (= その操作をそもそも出さない) 場合は何も開かないので、query は null になる。
 */
import { fireEvent, screen } from "@testing-library/react";

/** 開いていない「…」をすべて開く (もう開いているものは押さない = 閉じない) */
export function openMoreMenus(): void {
  document
    .querySelectorAll<HTMLElement>('button[accessibilitylabel="その他の操作"]')
    .forEach((button) => {
      // 「…」は位置を測るための View に包んでいるので、メニューは 1 つ外側にある
      const isOpen = button.parentElement?.parentElement?.querySelector(
        '[testid="more-actions-menu"]',
      );
      if (!isOpen) fireEvent.click(button);
    });
}

const id = (name: string) => `icon-${name}`;

export const getMenuIcon = (name: string) => {
  openMoreMenus();
  return screen.getByTestId(id(name));
};
export const getAllMenuIcons = (name: string) => {
  openMoreMenus();
  return screen.getAllByTestId(id(name));
};
export const queryMenuIcon = (name: string) => {
  openMoreMenus();
  return screen.queryByTestId(id(name));
};
export const queryAllMenuIcons = (name: string) => {
  openMoreMenus();
  return screen.queryAllByTestId(id(name));
};
