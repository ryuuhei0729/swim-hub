/**
 * PracticeTimeFormScreen — Free の「1メニュー18件」の判定を、マスの位置ではなく入力済みの件数で行う。
 *
 * 修正前は「先頭から18マス目までしか入力できない」(位置で判定) だったため、web (件数で判定) と
 * 結果が食い違っていた。例: 5本×4セット (20マス) で1〜2本目を空けて19〜20本目を入れる → web は
 * 保存でき、mobile は19・20マス目に入力できない。
 *
 * 入力できないマスは placeholder が「Premium 限定」の文言になる (editable=false と同時に切り替わる)。
 */

import React from "react";
import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  params: {} as Record<string, unknown>,
  subscription: null as unknown,
}));

vi.mock("@react-navigation/native", () => ({
  useRoute: () => ({ params: h.params }),
  useNavigation: () => ({ goBack: vi.fn(), dispatch: vi.fn(), setOptions: vi.fn() }),
  usePreventRemove: vi.fn(),
}));

vi.mock("@/contexts/AuthProvider", () => ({
  useAuth: () => ({ subscription: h.subscription }),
}));

vi.mock("@/stores/practiceTimeStore", () => ({
  usePracticeTimeStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({ setTimes: vi.fn(), currentMenuId: "menu-1" }),
}));

vi.mock("@/hooks/useSafeInsets", () => ({
  useSafeInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

import { PracticeTimeFormScreen } from "@/screens/PracticeTimeFormScreen";

// practice.form.premiumLimited (テストの i18n は ja.json の値を返す)
const LIMITED = "Premium限定";

type Entry = { setNumber: number; repNumber: number; time: number };
/** 5本×4セットのうち、指定した 0 始まりのマスにタイムを入れた initialTimes を作る */
function timesAt(indices: number[], repCount = 5): Entry[] {
  return indices.map((i) => ({
    setNumber: Math.floor(i / repCount) + 1,
    repNumber: (i % repCount) + 1,
    time: 30 + i / 10,
  }));
}

function inputs(container: HTMLElement): HTMLInputElement[] {
  return Array.from(container.querySelectorAll("input"));
}

function limitedIndices(container: HTMLElement): number[] {
  return inputs(container).flatMap((input, i) =>
    input.getAttribute("placeholder")?.includes(LIMITED) ? [i] : [],
  );
}

describe("PracticeTimeFormScreen の Free の件数上限", () => {
  beforeEach(() => {
    h.subscription = null; // Free
  });

  it("入力済みが17件なら、19・20マス目を含めて空のマスにはまだ入力できる (位置では判定しない)", () => {
    // 1〜2本目と最後の1マスを空けて 17 件
    const filled = Array.from({ length: 20 }, (_, i) => i).filter((i) => ![0, 1, 19].includes(i));
    h.params = { setCount: 4, repCount: 5, initialTimes: timesAt(filled) };

    const { container } = render(<PracticeTimeFormScreen />);

    expect(inputs(container)).toHaveLength(20);
    expect(limitedIndices(container)).toEqual([]);
  });

  it("入力済みが18件に達したら、空のマスだけが入力できなくなる (入力済みのマスは直せる)", () => {
    const filled = Array.from({ length: 20 }, (_, i) => i).filter((i) => ![0, 1].includes(i)); // 18 件
    h.params = { setCount: 4, repCount: 5, initialTimes: timesAt(filled) };

    const { container } = render(<PracticeTimeFormScreen />);

    expect(limitedIndices(container)).toEqual([0, 1]);
  });

  it("Premium の期間に上限を超えて保存したメニューは、保存済みの件数まではそのまま (増やすのは不可)", () => {
    const filled = Array.from({ length: 19 }, (_, i) => i); // 19 件保存済み、20マス目だけ空
    h.params = { setCount: 4, repCount: 5, initialTimes: timesAt(filled) };

    const { container } = render(<PracticeTimeFormScreen />);

    // 19 件のマスは編集できる。20マス目 (空) に足して 20 件にはできない
    expect(limitedIndices(container)).toEqual([19]);
  });

  it("上限に達したら、後ろに入力できるマスが無いマスのキーは「完了」になる (入力できないマスへ進もうとしてキーボードが閉じられなくなるのを防ぐ)", () => {
    // 先頭から 18 件入れて、19・20マス目は空 (入力できない)
    h.params = { setCount: 4, repCount: 5, initialTimes: timesAt(Array.from({ length: 18 }, (_, i) => i)) };

    const { container } = render(<PracticeTimeFormScreen />);

    const keys = inputs(container).map((input) => input.getAttribute("returnKeyType"));
    expect(keys[16]).toBe("next");
    expect(keys[17]).toBe("done");
  });

  it("Premium は件数に関係なく全部入力できる", () => {
    h.subscription = { plan: "premium", status: "active", premiumExpiresAt: null };
    h.params = { setCount: 4, repCount: 5, initialTimes: timesAt(Array.from({ length: 19 }, (_, i) => i)) };

    const { container } = render(<PracticeTimeFormScreen />);

    expect(limitedIndices(container)).toEqual([]);
  });
});
