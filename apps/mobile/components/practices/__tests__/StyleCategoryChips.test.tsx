/**
 * StyleCategoryChips (mobile) — 泳法 / カテゴリ (Swim・Pull・Kick) のセグメントスイッチ
 *
 * 対象: apps/mobile/components/practices/StyleCategoryChips.tsx
 * 画面のテスト (PracticeTabFormScreen.styleCategoryChipsExtraction 等) はこの部品を mock
 * しているので、見た目と押下はここで実物を描画して見る。
 *
 *   [CC-01] 泳法 5 項目・カテゴリ 3 項目が、それぞれ別のグレーの枠 (SwitchTrack) の直接の子
 *   [CC-02] 各枠で青地 (#2563EB) なのは選択中の1項目だけ。未選択は青を含まない
 *   [CC-03] 押すと泳法は onChangeStyle、カテゴリは onChangeCategory に渡る (軸を取り違えない)
 *   [CC-04] disabled なら押しても呼ばれない
 *   [CC-05] 読み上げで選択中が分かる (accessibilityState.selected が青の項目と一致する)
 *
 * この部品の項目には testID が無いので、文言で引く。
 */

import React from "react";
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { StyleCategoryChips, type SwimCategory } from "@/components/practices/StyleCategoryChips";
import {
  a11ySelected,
  isPrimaryBlue,
  itemsIn,
  textColorOf,
  trackOf,
} from "@/__tests__/helpers/segmentedSwitch";

function renderChips(
  props: Partial<React.ComponentProps<typeof StyleCategoryChips>> = {},
) {
  const onChangeStyle = vi.fn();
  const onChangeCategory = vi.fn();
  render(
    <StyleCategoryChips
      style="Fr"
      swimCategory={"Swim" as SwimCategory}
      onChangeStyle={onChangeStyle}
      onChangeCategory={onChangeCategory}
      {...props}
    />,
  );
  return { onChangeStyle, onChangeCategory };
}

/** 文言の Text (span) を包む Pressable (button) */
const item = (label: string) => {
  const el = screen.getByText(label).closest("button");
  if (!el) throw new Error(`「${label}」の項目が無い`);
  return el as HTMLElement;
};
const styleTrack = () => trackOf(item("自由形"));
const categoryTrack = () => trackOf(item("Swim"));
const blueLabels = (track: HTMLElement) =>
  itemsIn(track).filter(isPrimaryBlue).map((b) => b.textContent);

describe("StyleCategoryChips (mobile) — セグメントスイッチ", () => {
  it("[CC-01] 泳法 5 項目とカテゴリ 3 項目が、それぞれ別のグレーの枠に並ぶ", () => {
    renderChips();
    expect(itemsIn(styleTrack()).map((b) => b.textContent)).toEqual([
      "自由形",
      "背泳ぎ",
      "平泳ぎ",
      "バタフライ",
      "個人メドレー",
    ]);
    expect(itemsIn(categoryTrack()).map((b) => b.textContent)).toEqual(["Swim", "Pull", "Kick"]);
    expect(styleTrack()).not.toBe(categoryTrack());
  });

  it("[CC-02] 青地なのは選択中の泳法・カテゴリだけ、文字は白", () => {
    renderChips({ style: "Br", swimCategory: "Kick" });
    expect(blueLabels(styleTrack())).toEqual(["平泳ぎ"]);
    expect(blueLabels(categoryTrack())).toEqual(["Kick"]);
    expect(textColorOf(item("平泳ぎ"))).toBe("rgb(255, 255, 255)");
    expect(textColorOf(item("Kick"))).toBe("rgb(255, 255, 255)");
  });

  it("[CC-02] 未選択の項目は青を含まない (背景なし・白文字でない)", () => {
    renderChips({ style: "Br", swimCategory: "Kick" });
    for (const b of [...itemsIn(styleTrack()), ...itemsIn(categoryTrack())]) {
      if (b.textContent === "平泳ぎ" || b.textContent === "Kick") continue;
      expect(b.style.backgroundColor, b.textContent ?? "").toBe("");
      expect(textColorOf(b), b.textContent ?? "").not.toBe("rgb(255, 255, 255)");
    }
  });

  it("[CC-03] 泳法を押すと onChangeStyle、カテゴリを押すと onChangeCategory だけが呼ばれる", () => {
    const { onChangeStyle, onChangeCategory } = renderChips();
    fireEvent.click(item("バタフライ"));
    expect(onChangeStyle).toHaveBeenCalledWith("Fly");
    expect(onChangeCategory).not.toHaveBeenCalled();

    onChangeStyle.mockClear();
    fireEvent.click(item("Pull"));
    expect(onChangeCategory).toHaveBeenCalledWith("Pull");
    expect(onChangeStyle).not.toHaveBeenCalled();
  });

  it("[CC-04] disabled なら押しても呼ばれない", () => {
    const { onChangeStyle, onChangeCategory } = renderChips({ disabled: true });
    fireEvent.click(item("背泳ぎ"));
    fireEvent.click(item("Kick"));
    expect(onChangeStyle).not.toHaveBeenCalled();
    expect(onChangeCategory).not.toHaveBeenCalled();
  });

  it("[CC-05] 読み上げで選択中が分かる: accessibilityState.selected が青の項目とだけ一致する", () => {
    renderChips({ style: "Br", swimCategory: "Kick" as SwimCategory });
    for (const track of [styleTrack(), categoryTrack()]) {
      for (const button of itemsIn(track)) {
        expect(a11ySelected(button), button.textContent ?? "").toBe(isPrimaryBlue(button));
      }
    }
    expect(a11ySelected(item("平泳ぎ"))).toBe(true);
    expect(a11ySelected(item("Kick"))).toBe(true);
    expect(a11ySelected(item("自由形"))).toBe(false);
  });
});
