/**
 * SelectChips 単体テスト
 *
 * Sprint Contract 検証観点:
 *   SelectChips が PracticeMenuItem.tsx から切り出され独立した export になったこと。
 *   props・aria-pressed・data-testid・role が元の実装と完全一致すること。
 *   見た目はセグメントスイッチ (グレーの枠の中、選択中だけ青地に白)。
 *   クラスの期待値は定義元 components/ui/segmentedSwitchStyles.ts の定数から作る
 *   (定義元を1つにする。要望そのもの = 青地に白・グレーの枠 は末尾の「仕様」テストで固定)。
 *
 * NOTE: PracticeMenuItem 内でプライベートだった SelectChips と chipClass を
 *       SelectChips.tsx として export したため、ここで単体検証できる。
 */

import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SelectChips, chipClass } from "../../../components/forms/practice-log/components/SelectChips";
import {
  SEGMENTED_SWITCH_TRACK,
  SEGMENTED_SWITCH_ITEM_BASE,
  SEGMENTED_SWITCH_ITEM_SELECTED,
  SEGMENTED_SWITCH_ITEM_UNSELECTED,
} from "../../../components/ui/segmentedSwitchStyles";

/** className を空白で割ったトークン ("flex" が "sm:flex-wrap" に当たる部分一致を避ける) */
const tokensOf = (cls: string | undefined | null) => (cls ?? "").split(/\s+/).filter(Boolean);

/** el のクラスに定数のトークンが全部入っているか */
function expectHasAll(cls: string | undefined | null, constant: string, label?: string) {
  const tokens = tokensOf(cls);
  for (const t of tokensOf(constant)) {
    expect(tokens, `${label ?? ""} "${t}" が無い`).toContain(t);
  }
}

/** el のクラスに定数のトークンが1つも入っていないか */
function expectHasNone(cls: string | undefined | null, constant: string, label?: string) {
  const tokens = tokensOf(cls);
  for (const t of tokensOf(constant)) {
    expect(tokens, `${label ?? ""} "${t}" が入っている`).not.toContain(t);
  }
}

const OPTIONS = [
  { value: "Fr", label: "自由形" },
  { value: "Ba", label: "背泳ぎ" },
  { value: "Br", label: "平泳ぎ" },
];

describe("SelectChips", () => {
  describe("レンダリング", () => {
    it("options を全件チップボタンとして描画すること", () => {
      render(
        <SelectChips
          options={OPTIONS}
          value="Fr"
          onChange={vi.fn()}
          testIdPrefix="test-chip"
        />,
      );

      expect(screen.getByText("自由形")).toBeInTheDocument();
      expect(screen.getByText("背泳ぎ")).toBeInTheDocument();
      expect(screen.getByText("平泳ぎ")).toBeInTheDocument();
    });

    it("role='group' のコンテナで包まれること", () => {
      const { container } = render(
        <SelectChips
          options={OPTIONS}
          value="Fr"
          onChange={vi.fn()}
          testIdPrefix="test-chip"
        />,
      );

      expect(container.querySelector('[role="group"]')).toBeInTheDocument();
    });

    it("選択値に aria-pressed=true が付くこと", () => {
      render(
        <SelectChips
          options={OPTIONS}
          value="Ba"
          onChange={vi.fn()}
          testIdPrefix="test-chip"
        />,
      );

      const baButton = screen.getByText("背泳ぎ").closest("button");
      expect(baButton).toHaveAttribute("aria-pressed", "true");
    });

    it("非選択値に aria-pressed=false が付くこと", () => {
      render(
        <SelectChips
          options={OPTIONS}
          value="Ba"
          onChange={vi.fn()}
          testIdPrefix="test-chip"
        />,
      );

      const frButton = screen.getByText("自由形").closest("button");
      const brButton = screen.getByText("平泳ぎ").closest("button");
      expect(frButton).toHaveAttribute("aria-pressed", "false");
      expect(brButton).toHaveAttribute("aria-pressed", "false");
    });

    it("選択チップだけが青 (SEGMENTED_SWITCH_ITEM_SELECTED) で、未選択の色を持たないこと", () => {
      render(
        <SelectChips
          options={OPTIONS}
          value="Fr"
          onChange={vi.fn()}
          testIdPrefix="test-chip"
        />,
      );

      const frButton = screen.getByText("自由形").closest("button");
      expectHasAll(frButton?.className, SEGMENTED_SWITCH_ITEM_SELECTED, "選択中:");
      expectHasNone(frButton?.className, SEGMENTED_SWITCH_ITEM_UNSELECTED, "選択中:");
    });

    it("未選択チップは青を含まず (bg-blue-600 / text-white 無し)、SEGMENTED_SWITCH_ITEM_UNSELECTED を持つこと", () => {
      render(
        <SelectChips
          options={OPTIONS}
          value="Fr"
          onChange={vi.fn()}
          testIdPrefix="test-chip"
        />,
      );

      for (const label of ["背泳ぎ", "平泳ぎ"]) {
        const btn = screen.getByText(label).closest("button");
        expectHasAll(btn?.className, SEGMENTED_SWITCH_ITEM_UNSELECTED, `${label}:`);
        expectHasNone(btn?.className, SEGMENTED_SWITCH_ITEM_SELECTED, `${label}:`);
        // 定数の中身に依らず「青を含まない」ことも直接見る
        expect(tokensOf(btn?.className), label).not.toContain("bg-blue-600");
        expect(tokensOf(btn?.className), label).not.toContain("text-white");
      }
    });

    it("選択が移ると青も移る (常に選択中の1つだけが青)", () => {
      const { rerender } = render(
        <SelectChips options={OPTIONS} value="Fr" onChange={vi.fn()} testIdPrefix="test-chip" />,
      );
      rerender(
        <SelectChips options={OPTIONS} value="Br" onChange={vi.fn()} testIdPrefix="test-chip" />,
      );
      const blue = screen
        .getAllByRole("button")
        .filter((b) => tokensOf(b.className).includes("bg-blue-600"))
        .map((b) => b.textContent);
      expect(blue).toEqual(["平泳ぎ"]);
    });

    it("チップは全部グレーの枠 (SEGMENTED_SWITCH_TRACK) の直接の子で、枠は role='group' の行の中にあること", () => {
      const { container } = render(
        <SelectChips
          options={OPTIONS}
          value="Fr"
          onChange={vi.fn()}
          testIdPrefix="test-chip"
        />,
      );

      const buttons = screen.getAllByRole("button");
      const track = buttons[0]!.parentElement!;
      for (const b of buttons) expect(b.parentElement).toBe(track);
      expectHasAll(track.className, SEGMENTED_SWITCH_TRACK, "枠:");
      const group = container.querySelector<HTMLElement>('[role="group"]')!;
      expect(group).not.toBe(track);
      expect(group.contains(track)).toBe(true);
    });

    it("data-testid が {testIdPrefix}-{value} の形式で付くこと", () => {
      render(
        <SelectChips
          options={OPTIONS}
          value="Fr"
          onChange={vi.fn()}
          testIdPrefix="practice-style"
        />,
      );

      expect(screen.getByTestId("practice-style-Fr")).toBeInTheDocument();
      expect(screen.getByTestId("practice-style-Ba")).toBeInTheDocument();
      expect(screen.getByTestId("practice-style-Br")).toBeInTheDocument();
    });

    it("各ボタンの type が 'button' であること（フォーム誤サブミット防止）", () => {
      render(
        <SelectChips
          options={OPTIONS}
          value="Fr"
          onChange={vi.fn()}
          testIdPrefix="test-chip"
        />,
      );

      const buttons = screen.getAllByRole("button");
      buttons.forEach((btn) => {
        expect(btn).toHaveAttribute("type", "button");
      });
    });
  });

  describe("操作", () => {
    it("チップをクリックすると onChange がその value を引数に呼ばれること", () => {
      const onChange = vi.fn();
      render(
        <SelectChips
          options={OPTIONS}
          value="Fr"
          onChange={onChange}
          testIdPrefix="test-chip"
        />,
      );

      fireEvent.click(screen.getByText("背泳ぎ"));
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith("Ba");
    });

    it("すでに選択中のチップをクリックしても onChange が呼ばれること", () => {
      const onChange = vi.fn();
      render(
        <SelectChips
          options={OPTIONS}
          value="Fr"
          onChange={onChange}
          testIdPrefix="test-chip"
        />,
      );

      fireEvent.click(screen.getByText("自由形"));
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith("Fr");
    });

    it("異なるチップを順番にクリックすると、それぞれの value で onChange が呼ばれること", () => {
      const onChange = vi.fn();
      render(
        <SelectChips
          options={OPTIONS}
          value="Fr"
          onChange={onChange}
          testIdPrefix="test-chip"
        />,
      );

      fireEvent.click(screen.getByText("背泳ぎ"));
      fireEvent.click(screen.getByText("平泳ぎ"));
      expect(onChange).toHaveBeenNthCalledWith(1, "Ba");
      expect(onChange).toHaveBeenNthCalledWith(2, "Br");
    });
  });

  describe("chipClass ヘルパー", () => {
    it("selected=true のとき 共通部分 + 選択中 (青地に白) のクラスを返すこと", () => {
      const cls = chipClass(true);
      expectHasAll(cls, SEGMENTED_SWITCH_ITEM_BASE);
      expectHasAll(cls, SEGMENTED_SWITCH_ITEM_SELECTED);
      expectHasNone(cls, SEGMENTED_SWITCH_ITEM_UNSELECTED);
    });

    it("selected=false のとき 共通部分 + 未選択のクラスを返し、青を含まないこと", () => {
      const cls = chipClass(false);
      expectHasAll(cls, SEGMENTED_SWITCH_ITEM_BASE);
      expectHasAll(cls, SEGMENTED_SWITCH_ITEM_UNSELECTED);
      expectHasNone(cls, SEGMENTED_SWITCH_ITEM_SELECTED);
    });

    it("高さの下限 h-8 sm:h-10 と px-3 / text-sm / rounded-md が選択状態によらず含まれること", () => {
      // h-8 sm:h-10 は距離の数値入力欄と高さを揃える前提 (DistanceInput 参照)。
      // 押せる高さの下限でもあるので、見た目の差し替えで落とさない
      for (const cls of [chipClass(true), chipClass(false)]) {
        const tokens = tokensOf(cls);
        for (const t of ["h-8", "sm:h-10", "px-3", "text-sm", "rounded-md"]) {
          expect(tokens, cls).toContain(t);
        }
      }
    });

    it("旧チップの枠線 (border / border-*) が残っていないこと (枠はグレーのトラックが持つ)", () => {
      for (const cls of [chipClass(true), chipClass(false)]) {
        expect(tokensOf(cls).filter((t) => t === "border" || t.startsWith("border-"))).toEqual([]);
      }
    });

    it("仕様: 選択中は青地に白、枠はグレー (segmentedSwitchStyles の定義そのものの固定)", () => {
      // ユーザー要望「選択中は青地に白」「ランキングのスイッチのようなグレーの枠」を
      // 定義元で固定する。ここを変えるときは要望の変更として扱う
      expect(tokensOf(SEGMENTED_SWITCH_ITEM_SELECTED)).toEqual(
        expect.arrayContaining(["bg-blue-600", "text-white"]),
      );
      expect(tokensOf(SEGMENTED_SWITCH_ITEM_UNSELECTED)).not.toContain("bg-blue-600");
      expect(tokensOf(SEGMENTED_SWITCH_ITEM_UNSELECTED)).not.toContain("text-white");
      expect(tokensOf(SEGMENTED_SWITCH_TRACK)).toEqual(
        expect.arrayContaining(["bg-gray-100", "rounded-lg", "p-1"]),
      );
    });
  });
});
