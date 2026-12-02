/**
 * PracticeMenuItem / SelectChips — チップ行カルーセル化の構造テスト (jsdom / QA Phase B 改訂版)
 *
 * Sprint Contract「スマホ幅 Web UI 改善」の Deliverable:
 *   - SelectChips.tsx:26 — コンテナを ChipScrollRow に。role="group" を必ず維持
 *   - PracticeMenuItem.tsx:146 — 距離チップ行を ChipScrollRow に
 *
 * ■ Phase B 改訂点
 *   - 容器 testid を `chiprow-` 名前空間に統一 (PM 裁定)
 *   - クラス判定をトークン完全一致に変更 ("flex" が "sm:flex-wrap" に当たる問題)
 *   - 距離行のチップ数を `DISTANCE_PRESETS.length + 1` の**厳密一致**に変更。
 *     `toBeGreaterThanOrEqual(2)` ではプリセットが1個に減っても気づけなかった。
 *   - 内側ラッパー追加に耐えるよう、チップの親は実測で辿る
 *
 * ■ セグメントスイッチ化 (距離・種目を「グレーの枠 + 選択中だけ青地に白」に)
 *   - チップの直接の親は行ではなく枠 (SEGMENTED_SWITCH_TRACK)。scrollerOf はその枠を返す
 *   - 距離の「その他」はスイッチの1項目として残り、数値入力は枠の外に出る ([M-10] / DistanceInput)
 *   - 見た目のクラスは components/ui/segmentedSwitchStyles.ts の定数と比べる (定義元を1つに)
 *
 * ■ 既存の PracticeMenuItemRegression.test.tsx は「チップが動くか」を見ている。
 *   本ファイルは「行コンテナの構造と a11y が維持されているか」だけを追加で見る。
 */

import React, { useState } from "react";
import { describe, it, expect, vi } from "vitest";
import { renderWithI18n as render, screen, fireEvent, within } from "../../utils/render";
import PracticeMenuItem from "../../../components/forms/practice-log/components/PracticeMenuItem";
import { SelectChips, chipClass } from "../../../components/forms/practice-log/components/SelectChips";
import DistanceInput from "../../../components/forms/practice-log/components/DistanceInput";
import { DISTANCE_PRESETS } from "../../../components/forms/practice-log/types";
import {
  SEGMENTED_SWITCH_TRACK,
  SEGMENTED_SWITCH_ITEM_BASE,
  SEGMENTED_SWITCH_ITEM_SELECTED,
  SEGMENTED_SWITCH_ITEM_UNSELECTED,
} from "../../../components/ui/segmentedSwitchStyles";
import type { PracticeMenu, Tag } from "../../../components/forms/practice-log/types";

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

const STYLE_ROW = "chiprow-practice-style";
const CATEGORY_ROW = "chiprow-practice-swim-category";
const DISTANCE_ROW = "chiprow-practice-distance-preset";

const classTokens = (el: HTMLElement) => el.className.split(/\s+/).filter(Boolean);
const splitTokens = (cls: string) => cls.split(/\s+/).filter(Boolean);
/** cls に定数 constant のトークンが全部入っている */
const hasAll = (cls: string, constant: string) =>
  splitTokens(constant).every((t) => splitTokens(cls).includes(t));
/** 選択中の青 (SEGMENTED_SWITCH_ITEM_SELECTED) を持つ */
const isBlue = (el: HTMLElement) => hasAll(el.className, SEGMENTED_SWITCH_ITEM_SELECTED);

/** チップの直接の親 = flex / スクロール容器 (内側ラッパーの有無に依存しない) */
function scrollerOf(row: HTMLElement): HTMLElement {
  const chips = within(row).queryAllByRole("button");
  expect(chips.length, "行にチップが1つも無い").toBeGreaterThan(0);
  const parent = chips[0]!.parentElement!;
  for (const c of chips) {
    expect(c.parentElement, "チップごとにラッパーが挟まっている").toBe(parent);
  }
  expect(row.contains(parent), "スクロール容器が行コンテナの外にある").toBe(true);
  return parent;
}

// 現在は row 自身がスクロール容器なので同じトークンが 2 回並ぶ (恒等写像)。
// 内側ラッパーが増えても壊れないようにするための冗長化。
const rowTokens = (row: HTMLElement) => [...classTokens(row), ...classTokens(scrollerOf(row))];

describe("SelectChips — ChipScrollRow 置換後の契約", () => {
  const OPTIONS = [
    { value: "Fr", label: "自由形" },
    { value: "Ba", label: "背泳ぎ" },
  ];

  it("[M-01] role='group' がコンテナに残る (既存 a11y 契約)", () => {
    const { container } = render(
      <SelectChips options={OPTIONS} value="Fr" onChange={vi.fn()} testIdPrefix="m-chip" />,
    );
    const group = container.querySelector<HTMLElement>('[role="group"]');
    expect(group).not.toBeNull();
    // 行 testid と role="group" が同じ要素に乗っていること
    expect(group).toBe(screen.getByTestId("chiprow-m-chip"));
    // チップは単一のスクロール容器にぶら下がる
    expect(screen.getByTestId("m-chip-Fr").parentElement).toBe(scrollerOf(group!));
  });

  it("[M-02] 行コンテナが display:flex + 横スクロールのクラスを持つ", () => {
    render(<SelectChips options={OPTIONS} value="Fr" onChange={vi.fn()} testIdPrefix="m-chip" />);
    const tokens = rowTokens(screen.getByTestId("chiprow-m-chip"));
    expect(tokens, "display:flex が無い (チップが縦積みになる)").toContain("flex");
    expect(tokens).toContain("overflow-x-auto");
    expect(tokens).toContain("[&>*]:shrink-0");
    expect(tokens).toContain("sm:flex-wrap");
  });

  it("[M-03] chipClass はセグメントスイッチの共通クラスから作られ、高さ h-8 sm:h-10 を保つ", () => {
    // 旧: 文字列の golden pin (枠線つきチップ)。見た目をスイッチに変えたので、
    // 「定義元 segmentedSwitchStyles.ts の定数を読んでいる」+「高さの下限を落としていない」に置き換える
    for (const selected of [true, false]) {
      const cls = chipClass(selected);
      expect(hasAll(cls, SEGMENTED_SWITCH_ITEM_BASE), `base (selected=${selected})`).toBe(true);
      expect(
        hasAll(cls, selected ? SEGMENTED_SWITCH_ITEM_SELECTED : SEGMENTED_SWITCH_ITEM_UNSELECTED),
        `state (selected=${selected})`,
      ).toBe(true);
      expect(splitTokens(cls)).toEqual(expect.arrayContaining(["h-8", "sm:h-10"]));
    }
    expect(hasAll(chipClass(false), SEGMENTED_SWITCH_ITEM_SELECTED), "未選択に青が入っている").toBe(
      false,
    );
  });

  it("[M-04] onChange がこれまで通り発火する", () => {
    const onChange = vi.fn();
    render(<SelectChips options={OPTIONS} value="Fr" onChange={onChange} testIdPrefix="m-chip" />);
    fireEvent.click(screen.getByTestId("m-chip-Ba"));
    expect(onChange).toHaveBeenCalledWith("Ba");
  });
});

describe("PracticeMenuItem — チップ行のカルーセル化", () => {
  it("[M-05] role='group' が 種目行 + カテゴリ行 の 2 個ちょうど残る", () => {
    // SelectChips は種目行とカテゴリ行の 2 箇所だけで使われる (距離行は素の ChipScrollRow)。
    // 「2 個以上」だと片方が消えて別の場所に増えても気づけないので厳密一致 + 内訳を見る。
    const { container } = render(<PracticeMenuItem {...DEFAULT_PROPS} />);
    const groups = Array.from(container.querySelectorAll<HTMLElement>('[role="group"]'));
    expect(groups).toHaveLength(2);
    expect(groups.map((g) => g.getAttribute("data-testid")).sort()).toEqual(
      [CATEGORY_ROW, STYLE_ROW].sort(),
    );
  });

  it("[M-06] 種目行 / カテゴリ行 / 距離行それぞれに行 testid がある", () => {
    render(<PracticeMenuItem {...DEFAULT_PROPS} />);
    expect(screen.getByTestId(STYLE_ROW)).toBeInTheDocument();
    expect(screen.getByTestId(CATEGORY_ROW)).toBeInTheDocument();
    expect(screen.getByTestId(DISTANCE_ROW)).toBeInTheDocument();
  });

  it("[M-07] 5 種目チップが単一のスクロール容器にぶら下がる", () => {
    render(<PracticeMenuItem {...DEFAULT_PROPS} />);
    const row = screen.getByTestId(STYLE_ROW);
    const scroller = scrollerOf(row);
    for (const ck of ["Fr", "Ba", "Br", "Fly", "IM"]) {
      expect(screen.getByTestId(`practice-style-${ck}`).parentElement).toBe(scroller);
    }
    expect(within(row).getAllByRole("button")).toHaveLength(5);
  });

  it("[M-08] 距離行のチップ数が プリセット数 + 「その他」 の厳密一致", () => {
    // 緩い >= 2 だとプリセットが 1 個に減っても気づけないため厳密一致にする。
    render(<PracticeMenuItem {...DEFAULT_PROPS} />);
    const row = screen.getByTestId(DISTANCE_ROW);
    expect(DISTANCE_PRESETS.length, "fixture 前提: プリセットが複数ある").toBeGreaterThan(1);
    expect(within(row).getAllByRole("button")).toHaveLength(DISTANCE_PRESETS.length + 1);

    const scroller = scrollerOf(row);
    for (const preset of DISTANCE_PRESETS) {
      expect(screen.getByTestId(`practice-distance-preset-${preset}`).parentElement).toBe(scroller);
    }
    expect(screen.getByTestId("practice-distance-other").parentElement).toBe(scroller);
  });

  it("[M-09] 3 行すべてが display:flex + 横スクロール + sm 折り返し復帰", () => {
    render(<PracticeMenuItem {...DEFAULT_PROPS} />);
    for (const id of [STYLE_ROW, CATEGORY_ROW, DISTANCE_ROW]) {
      const tokens = rowTokens(screen.getByTestId(id));
      expect(tokens, `${id}: display:flex が無い (チップが縦積みになる)`).toContain("flex");
      expect(tokens, id).toContain("overflow-x-auto");
      expect(tokens, id).toContain("[&>*]:shrink-0");
      expect(tokens, id).toContain("sm:flex-wrap");
      expect(tokens, id).toContain("scrollbar-hide");
    }
  });

  it("[M-10] 「その他」を押すと数値入力が出るが、入力欄は距離行 (枠) の外に置かれ、行の構造は保たれる", () => {
    // 旧: 「その他」がその場で入力欄に置き換わり、入力欄が行の中に入る前提だった。
    // 新: 「その他」はスイッチの1項目として残り (選択中)、入力欄は枠の外 (隣の div)。
    render(<PracticeMenuItem {...DEFAULT_PROPS} />);
    const row = screen.getByTestId(DISTANCE_ROW);
    const scroller = scrollerOf(row);
    const otherButton = screen.getByTestId("practice-distance-other");
    expect(otherButton.parentElement, "「その他」ボタンが距離行の中に無い").toBe(scroller);

    fireEvent.click(otherButton);

    const input = screen.getByTestId("practice-distance");
    expect(row.contains(input), "数値入力が距離行 (横スクロールの中) に入っている").toBe(false);
    // 「その他」は消えずに同じ枠の中に残る (行のボタン数も変わらない)
    expect(screen.getByTestId("practice-distance-other").parentElement).toBe(scrollerOf(row));
    expect(within(row).getAllByRole("button")).toHaveLength(DISTANCE_PRESETS.length + 1);
  });

});

// ---------------------------------------------------------------------------
// 距離・種目のセグメントスイッチ化 (選択中だけ青地に白、グレーの枠の中、「その他」も1項目)
// ---------------------------------------------------------------------------
describe("PracticeMenuItem — 距離・種目・カテゴリのセグメントスイッチ", () => {
  it("[SW-01] 3行とも項目はグレーの枠 (SEGMENTED_SWITCH_TRACK) の直接の子で、枠は行の中にある", () => {
    render(<PracticeMenuItem {...DEFAULT_PROPS} />);
    for (const id of [STYLE_ROW, CATEGORY_ROW, DISTANCE_ROW]) {
      const row = screen.getByTestId(id);
      const track = scrollerOf(row);
      expect(track, `${id}: 枠が行そのものになっている (枠が無い)`).not.toBe(row);
      expect(hasAll(track.className, SEGMENTED_SWITCH_TRACK), `${id}: 枠のクラスが無い`).toBe(true);
    }
  });

  it("[SW-02] 各行で青いのは選択中の1項目だけ (種目 Fr / カテゴリ Swim / 距離 100)", () => {
    render(<PracticeMenuItem {...DEFAULT_PROPS} />);
    const blueOf = (id: string) =>
      within(screen.getByTestId(id))
        .getAllByRole("button")
        .filter(isBlue)
        .map((b) => b.getAttribute("data-testid"));
    expect(blueOf(STYLE_ROW)).toEqual(["practice-style-Fr"]);
    expect(blueOf(CATEGORY_ROW)).toEqual(["practice-swim-category-Swim"]);
    expect(blueOf(DISTANCE_ROW)).toEqual(["practice-distance-preset-100"]);
    // 青いものは aria-pressed=true と一致する
    for (const id of [STYLE_ROW, CATEGORY_ROW, DISTANCE_ROW]) {
      for (const b of within(screen.getByTestId(id)).getAllByRole("button")) {
        expect(isBlue(b), `${b.getAttribute("data-testid")}`).toBe(
          b.getAttribute("aria-pressed") === "true",
        );
      }
    }
  });

  it("[SW-03] 未選択の項目は青を含まない (bg-blue-600 / text-white が無い)", () => {
    render(<PracticeMenuItem {...DEFAULT_PROPS} />);
    for (const id of [STYLE_ROW, CATEGORY_ROW, DISTANCE_ROW]) {
      for (const b of within(screen.getByTestId(id)).getAllByRole("button")) {
        if (b.getAttribute("aria-pressed") === "true") continue;
        expect(classTokens(b), `${b.getAttribute("data-testid")}`).not.toContain("bg-blue-600");
        expect(classTokens(b), `${b.getAttribute("data-testid")}`).not.toContain("text-white");
      }
    }
  });
});

/** 親と同じく値を持ち、onChange を書き戻す (PracticeMenuItem の onUpdate → menu.distance と同じ往復) */
function StatefulDistanceInput({
  initial,
  onChangeSpy,
}: {
  initial: number | "";
  onChangeSpy?: (v: string) => void;
}) {
  const [value, setValue] = useState<number | "">(initial);
  return (
    <DistanceInput
      value={value}
      onChange={(v) => {
        onChangeSpy?.(v);
        setValue(v === "" ? "" : Number(v));
      }}
      label="距離"
      otherLabel="その他"
      testIdPrefix="d"
      autoFocusCustomInput={false}
    />
  );
}

describe("DistanceInput — 「その他」もスイッチの1項目", () => {
  const ROW = "chiprow-d-preset";

  it("[DI-01] 初期 (プリセット 100) では「その他」は未選択 (aria-pressed=false・青でない) で、入力欄は無い", () => {
    render(<StatefulDistanceInput initial={100} />);
    const other = screen.getByTestId("d-other");
    expect(other).toHaveAttribute("aria-pressed", "false");
    expect(isBlue(other)).toBe(false);
    expect(screen.queryByTestId("d")).toBeNull();
  });

  it("[DI-02] 「その他」を押すとその他が選択状態 (aria-pressed=true・青) になり、プリセットは全部外れる", () => {
    render(<StatefulDistanceInput initial={100} />);
    fireEvent.click(screen.getByTestId("d-other"));

    const other = screen.getByTestId("d-other");
    expect(other).toHaveAttribute("aria-pressed", "true");
    expect(isBlue(other)).toBe(true);
    for (const p of DISTANCE_PRESETS) {
      const chip = screen.getByTestId(`d-preset-${p}`);
      expect(chip, `${p}`).toHaveAttribute("aria-pressed", "false");
      expect(isBlue(chip), `${p}`).toBe(false);
    }
  });

  it("[DI-03] 入力欄は枠 (SEGMENTED_SWITCH_TRACK) の外・距離行の外に出る", () => {
    render(<StatefulDistanceInput initial={100} />);
    fireEvent.click(screen.getByTestId("d-other"));

    const row = screen.getByTestId(ROW);
    const track = screen.getByTestId("d-other").parentElement!;
    expect(hasAll(track.className, SEGMENTED_SWITCH_TRACK)).toBe(true);
    const input = screen.getByTestId("d");
    expect(track.contains(input), "入力欄が枠の中にある").toBe(false);
    expect(row.contains(input), "入力欄が横スクロールの行の中にある").toBe(false);
    // 入力欄自体はスイッチ項目の見た目 (青地) を持たない
    expect(classTokens(input)).not.toContain("bg-blue-600");
  });

  it("[DI-04] 「その他」をもう一度押しても入力した値は消えない (onChange('') が呼ばれない)", () => {
    const spy = vi.fn();
    render(<StatefulDistanceInput initial={100} onChangeSpy={spy} />);
    fireEvent.click(screen.getByTestId("d-other"));
    expect(spy).toHaveBeenLastCalledWith(""); // 1回目は空にして入力を促す (従来どおり)

    fireEvent.change(screen.getByTestId("d"), { target: { value: "400" } });
    expect(screen.getByTestId("d")).toHaveValue(400);
    spy.mockClear();

    fireEvent.click(screen.getByTestId("d-other"));

    expect(spy).not.toHaveBeenCalled();
    expect(screen.getByTestId("d")).toHaveValue(400);
    expect(screen.getByTestId("d-other")).toHaveAttribute("aria-pressed", "true");
  });

  it("[DI-05] プリセット外 (400) で開くと、最初から「その他」が選択中で入力欄に 400 が入っている", () => {
    render(<StatefulDistanceInput initial={400} />);
    expect(screen.getByTestId("d-other")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("d")).toHaveValue(400);
    for (const p of DISTANCE_PRESETS) {
      expect(screen.getByTestId(`d-preset-${p}`)).toHaveAttribute("aria-pressed", "false");
    }
  });

  it("[DI-06] 「その他」からプリセットを押すと入力欄が消え、そのプリセットだけが選択中になる", () => {
    const spy = vi.fn();
    render(<StatefulDistanceInput initial={400} onChangeSpy={spy} />);
    fireEvent.click(screen.getByTestId("d-preset-50"));

    expect(spy).toHaveBeenLastCalledWith("50");
    expect(screen.queryByTestId("d")).toBeNull();
    expect(screen.getByTestId("d-other")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("d-preset-50")).toHaveAttribute("aria-pressed", "true");
  });

  it("[DI-07] 入力欄の高さは枠の外形 (項目 h-8 sm:h-10 + 枠 p-1) に合わせた h-10 sm:h-12", () => {
    render(<StatefulDistanceInput initial="" />);
    const tokens = classTokens(screen.getByTestId("d"));
    expect(tokens).toEqual(expect.arrayContaining(["h-10", "sm:h-12"]));
    // 前提: 枠は p-1 (上下 4px ずつ)
    expect(splitTokens(SEGMENTED_SWITCH_TRACK)).toContain("p-1");
  });
});
