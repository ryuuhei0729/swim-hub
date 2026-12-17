/**
 * PracticeMenuItem 回帰テスト (V-08)
 *
 * Sprint Contract 検証観点:
 *   SelectChips を PracticeMenuItem.tsx から SelectChips.tsx に切り出し、
 *   かつ DISTANCE_PRESETS を types.ts に移動した後、
 *   本体の練習ログ入力フォーム（PracticeMenuItem）で
 *   種目・カテゴリ・距離選択が従来通り動作すること。
 *
 * NOTE: PracticeMenuItem は useTranslations を使うため renderWithI18n を使用。
 *       TagInput の Supabase 依存は vi.mock で分離。
 */

import React from "react";
import { describe, it, expect, vi } from "vitest";
import { renderWithI18n as render, screen, fireEvent } from "../../utils/render";
import PracticeMenuItem from "../../../components/forms/practice-log/components/PracticeMenuItem";
import type { PracticeMenu, Tag } from "../../../components/forms/practice-log/types";

// TagInput は Supabase 接続を持つためモック
vi.mock("../../../components/forms/TagInput", () => ({
  default: () => <div data-testid="tag-input-mock" />,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const DEFAULT_MENU: PracticeMenu = {
  id: "test-menu-1",
  style: "Fr",
  swimCategory: "Swim",
  distance: 100,
  reps: 4,
  sets: 1,
  circleMin: 1,
  circleSec: 30,
  note: "",
  tags: [],
  times: [],
};

const DEFAULT_PROPS = {
  menu: DEFAULT_MENU,
  menuIndex: 0,
  canRemove: false,
  availableTags: [] as Tag[],
  isLoading: false,
  onRemove: vi.fn(),
  onUpdate: vi.fn(),
  onTagsChange: vi.fn(),
  onAvailableTagsUpdate: vi.fn(),
  onOpenTimeModal: vi.fn(),
};

describe("PracticeMenuItem - SelectChips 切り出し + DISTANCE_PRESETS 移動後の回帰 (V-08)", () => {
  describe("種目チップ (SWIM_STYLES)", () => {
    it("Fr/Ba/Br/Fly/IM の 5 種のチップが表示されること", () => {
      render(<PracticeMenuItem {...DEFAULT_PROPS} />);

      expect(screen.getByTestId("practice-style-Fr")).toBeInTheDocument();
      expect(screen.getByTestId("practice-style-Ba")).toBeInTheDocument();
      expect(screen.getByTestId("practice-style-Br")).toBeInTheDocument();
      expect(screen.getByTestId("practice-style-Fly")).toBeInTheDocument();
      expect(screen.getByTestId("practice-style-IM")).toBeInTheDocument();
    });

    it("デフォルト(Fr)チップが aria-pressed=true（選択状態）であること", () => {
      render(<PracticeMenuItem {...DEFAULT_PROPS} />);

      expect(screen.getByTestId("practice-style-Fr")).toHaveAttribute("aria-pressed", "true");
    });

    it("非選択チップが aria-pressed=false であること", () => {
      render(<PracticeMenuItem {...DEFAULT_PROPS} />);

      expect(screen.getByTestId("practice-style-Ba")).toHaveAttribute("aria-pressed", "false");
      expect(screen.getByTestId("practice-style-Br")).toHaveAttribute("aria-pressed", "false");
      expect(screen.getByTestId("practice-style-Fly")).toHaveAttribute("aria-pressed", "false");
      expect(screen.getByTestId("practice-style-IM")).toHaveAttribute("aria-pressed", "false");
    });

    it("Ba チップをクリックすると onUpdate('style', 'Ba') が呼ばれること", () => {
      const onUpdate = vi.fn();
      render(<PracticeMenuItem {...DEFAULT_PROPS} onUpdate={onUpdate} />);

      fireEvent.click(screen.getByTestId("practice-style-Ba"));
      expect(onUpdate).toHaveBeenCalledWith("style", "Ba");
    });

    it("Fly チップをクリックすると onUpdate('style', 'Fly') が呼ばれること", () => {
      const onUpdate = vi.fn();
      render(<PracticeMenuItem {...DEFAULT_PROPS} onUpdate={onUpdate} />);

      fireEvent.click(screen.getByTestId("practice-style-Fly"));
      expect(onUpdate).toHaveBeenCalledWith("style", "Fly");
    });

    it("menu.style='Ba' のとき Ba チップが選択状態（aria-pressed=true）であること", () => {
      render(
        <PracticeMenuItem
          {...DEFAULT_PROPS}
          menu={{ ...DEFAULT_MENU, style: "Ba" }}
        />,
      );

      expect(screen.getByTestId("practice-style-Ba")).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByTestId("practice-style-Fr")).toHaveAttribute("aria-pressed", "false");
    });
  });

  describe("カテゴリチップ (SWIM_CATEGORIES)", () => {
    it("Swim/Pull/Kick の 3 種のチップが表示されること", () => {
      render(<PracticeMenuItem {...DEFAULT_PROPS} />);

      expect(screen.getByTestId("practice-swim-category-Swim")).toBeInTheDocument();
      expect(screen.getByTestId("practice-swim-category-Pull")).toBeInTheDocument();
      expect(screen.getByTestId("practice-swim-category-Kick")).toBeInTheDocument();
    });

    it("デフォルト(Swim)チップが aria-pressed=true（選択状態）であること", () => {
      render(<PracticeMenuItem {...DEFAULT_PROPS} />);

      expect(screen.getByTestId("practice-swim-category-Swim")).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    });

    it("Kick チップをクリックすると onUpdate('swimCategory', 'Kick') が呼ばれること", () => {
      const onUpdate = vi.fn();
      render(<PracticeMenuItem {...DEFAULT_PROPS} onUpdate={onUpdate} />);

      fireEvent.click(screen.getByTestId("practice-swim-category-Kick"));
      expect(onUpdate).toHaveBeenCalledWith("swimCategory", "Kick");
    });

    it("menu.swimCategory='Pull' のとき Pull チップが選択状態であること", () => {
      render(
        <PracticeMenuItem
          {...DEFAULT_PROPS}
          menu={{ ...DEFAULT_MENU, swimCategory: "Pull" }}
        />,
      );

      expect(screen.getByTestId("practice-swim-category-Pull")).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(screen.getByTestId("practice-swim-category-Swim")).toHaveAttribute(
        "aria-pressed",
        "false",
      );
    });
  });

  describe("距離プリセット (DISTANCE_PRESETS from types.ts)", () => {
    it("25/50/100/200 の 4 つのプリセットチップが表示されること", () => {
      render(<PracticeMenuItem {...DEFAULT_PROPS} />);

      expect(screen.getByTestId("practice-distance-preset-25")).toBeInTheDocument();
      expect(screen.getByTestId("practice-distance-preset-50")).toBeInTheDocument();
      expect(screen.getByTestId("practice-distance-preset-100")).toBeInTheDocument();
      expect(screen.getByTestId("practice-distance-preset-200")).toBeInTheDocument();
    });

    it("menu.distance=100 のとき 100 チップが選択状態（aria-pressed=true）であること", () => {
      render(<PracticeMenuItem {...DEFAULT_PROPS} menu={{ ...DEFAULT_MENU, distance: 100 }} />);

      expect(screen.getByTestId("practice-distance-preset-100")).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    });

    it("「その他」ボタンが表示されること", () => {
      render(<PracticeMenuItem {...DEFAULT_PROPS} />);

      expect(screen.getByTestId("practice-distance-other")).toBeInTheDocument();
    });

    it("距離がプリセット外(400)のとき showCustomDistance=true で input が初期表示されること", () => {
      render(
        <PracticeMenuItem
          {...DEFAULT_PROPS}
          menu={{ ...DEFAULT_MENU, distance: 400 }}
        />,
      );

      expect(screen.getByTestId("practice-distance")).toHaveValue(400);
      // 「その他」はスイッチの1項目として残り、選択中になる (旧: input に置き換わって消えた)
      expect(screen.getByTestId("practice-distance-other")).toHaveAttribute("aria-pressed", "true");
      for (const p of [25, 50, 100, 200]) {
        expect(screen.getByTestId(`practice-distance-preset-${p}`)).toHaveAttribute(
          "aria-pressed",
          "false",
        );
      }
    });

    it("距離が空文字のとき showCustomDistance=true で input が初期表示されること", () => {
      render(
        <PracticeMenuItem
          {...DEFAULT_PROPS}
          menu={{ ...DEFAULT_MENU, distance: "" }}
        />,
      );

      expect(screen.getByTestId("practice-distance")).toBeInTheDocument();
    });

    it("「その他」ボタンをクリックすると input が出て、「その他」が選択状態になること", () => {
      const onUpdate = vi.fn();
      render(<PracticeMenuItem {...DEFAULT_PROPS} onUpdate={onUpdate} />);
      expect(screen.queryByTestId("practice-distance")).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId("practice-distance-other"));

      expect(screen.getByTestId("practice-distance")).toBeInTheDocument();
      // 「その他」は消えずに残り、選択中になる。距離は空にして入力を促す
      expect(screen.getByTestId("practice-distance-other")).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByTestId("practice-distance-preset-100")).toHaveAttribute(
        "aria-pressed",
        "false",
      );
      expect(onUpdate).toHaveBeenCalledWith("distance", "");
    });

    it("プリセットチップをクリックすると onUpdate('distance', '100') が呼ばれること", () => {
      const onUpdate = vi.fn();
      render(<PracticeMenuItem {...DEFAULT_PROPS} onUpdate={onUpdate} />);

      fireEvent.click(screen.getByTestId("practice-distance-preset-50"));
      expect(onUpdate).toHaveBeenCalledWith("distance", "50");
    });
  });

  describe("SelectChips の role='group' コンテナ", () => {
    it("種目とカテゴリそれぞれに role='group' コンテナが存在すること", () => {
      const { container } = render(<PracticeMenuItem {...DEFAULT_PROPS} />);

      const groups = container.querySelectorAll('[role="group"]');
      expect(groups.length).toBeGreaterThanOrEqual(2);
    });
  });
});

// ---------------------------------------------------------------------------
// PRA-32 (回帰テストの NG): 本数・セットを減らしたあと、範囲外 (セット数 × 本数の外) のタイムは
// 「N件登録済み」・セット平均・全体平均・全体最速に入れず、表にも出さない
// ---------------------------------------------------------------------------
describe("PracticeMenuItem - 範囲外のタイムを件数・平均・最速に入れない (PRA-32)", () => {
  /** 4 本 × 2 セットぶん: 1セット目 30〜33、2セット目 20〜23 (2セット目の方が速い) */
  const fourByTwo = [
    ...[1, 2, 3, 4].map((rep) => ({ setNumber: 1, repNumber: rep, time: 29 + rep })),
    ...[1, 2, 3, 4].map((rep) => ({ setNumber: 2, repNumber: rep, time: 19 + rep })),
  ];
  const renderWith = (reps: number, sets: number) =>
    render(<PracticeMenuItem {...DEFAULT_PROPS} menu={{ ...DEFAULT_MENU, reps, sets, times: fourByTwo }} />);
  const text = () => document.body.textContent ?? "";

  it("4本×2セットのまま: 8件登録済み、全体最速は 2 セット目の 20.00", () => {
    renderWith(4, 2);
    expect(screen.getByTestId("time-input-button").textContent).toContain("8件登録済み");
    expect(text()).toContain("20.00");
  });

  it("2本×1セットに減らすと「2件登録済み」になり、範囲外 (2セット目の 20.00〜、3・4本目の 32.00・33.00) は出ない", () => {
    renderWith(2, 1);
    expect(screen.getByTestId("time-input-button").textContent).toContain("2件登録済み");
    for (const hidden of ["20.00", "21.00", "32.00", "33.00"]) expect(text()).not.toContain(hidden);
    expect(text()).toContain("30.00");
    expect(text()).toContain("31.00");
  });

  it("2本×1セットに減らすと、セット平均・全体平均は (30 + 31) / 2 = 30.50、全体最速は 30.00", () => {
    renderWith(2, 1);
    // セット平均の行と全体平均の両方に 30.50 が出る
    expect(screen.getAllByText("30.50").length).toBeGreaterThanOrEqual(2);
    // 範囲外を含めた平均 ((30+31+32+33+20+21+22+23)/8 = 26.50) や、範囲外の最速 20.00 は出ない
    expect(text()).not.toContain("26.50");
    expect(text()).not.toContain("20.00");
  });

  it("範囲内のタイムが無くなったら「N件登録済み」ではなく「タイムを追加」の表示になり、表も出ない", () => {
    render(
      <PracticeMenuItem
        {...DEFAULT_PROPS}
        menu={{ ...DEFAULT_MENU, reps: 1, sets: 1, times: [{ setNumber: 2, repNumber: 3, time: 40 }] }}
      />,
    );
    expect(screen.getByTestId("time-input-button").textContent).not.toContain("件登録済み");
    expect(text()).not.toContain("40.00");
    expect(text()).not.toContain("全体平均");
  });
});
