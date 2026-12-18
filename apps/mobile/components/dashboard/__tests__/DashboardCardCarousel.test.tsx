/**
 * DashboardCardCarousel (ホームの「次の大会」「前回の練習」を横に並べるカルーセル) と、
 * カードの一番下の行 DashboardCardFooter。
 * ‹ ● › はカードの外 (カルーセルの下) に1つだけ置き、カードのフッターはその分の行を空けない
 * (2026-12-18 ユーザー指定。12-08 にカードの右下へ重ねたものを外へ戻した)。
 */

import React from "react";
import { createEvent, fireEvent, render } from "@testing-library/react";
import { beforeAll, describe, it, expect, vi } from "vitest";

// 共通の react-native モックには Dimensions が無いので、カルーセルが最初に使う画面幅だけ足す
vi.mock("react-native", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Dimensions: { get: () => ({ width: 390, height: 844 }) },
}));

import { Text, View } from "react-native";

import { DashboardCardCarousel } from "../DashboardCardCarousel";
import { DashboardCardFooter } from "../DashboardCardFooter";

// この DOM モックでは testID・accessibilityLabel が生の小文字の属性になる
function byTestId(container: ParentNode, testId: string): HTMLElement | null {
  return container.querySelector(`[testid="${testId}"]`);
}
function byA11yLabel(container: ParentNode, label: string): HTMLElement | null {
  return container.querySelector(`[accessibilitylabel="${label}"]`);
}

const Card: React.FC<{ label: string; more?: string }> = ({ label, more }) => (
  <View testID={`card-${label}`}>
    <Text>{label}</Text>
    <DashboardCardFooter>{more ? <Text testID={`more-${label}`}>{more}</Text> : null}</DashboardCardFooter>
  </View>
);

/** カードの一番下の行 (DashboardCardFooter) が描かれているか。カードの2つ目の子がフッター */
const hasFooter = (container: ParentNode, label: string) =>
  (byTestId(container, `card-${label}`)?.children.length ?? 0) > 1;

// モックの ScrollView は div になり、jsdom の要素には scrollTo が無い (カルーセルは幅が決まると今のカードへ移す)
beforeAll(() => {
  Element.prototype.scrollTo = vi.fn();
});

describe("DashboardCardCarousel", () => {
  it("カードが1枚ならカルーセルにせず ‹ ● › も出さない。フッターも中身が無ければ出さない", () => {
    const { container, getByText } = render(
      <DashboardCardCarousel>
        <Card key="a" label="A" />
      </DashboardCardCarousel>,
    );
    expect(getByText("A")).toBeTruthy();
    expect(hasFooter(container, "A")).toBe(false);
    expect(byTestId(container, "dashboard-card-carousel")).toBeNull();
    expect(byA11yLabel(container, "次のカード")).toBeNull();
  });

  it("2枚以上なら、‹ ● › をカードの外 (カルーセルの下) に1つだけ置く", () => {
    const { container } = render(
      <DashboardCardCarousel>
        <Card key="a" label="A" more="他 2 種目" />
        <Card key="b" label="B" />
      </DashboardCardCarousel>,
    );
    const carousel = byTestId(container, "dashboard-card-carousel");
    if (!carousel) throw new Error("カルーセルが見つかりません");
    const nav = byTestId(container, "dashboard-card-carousel-nav");
    if (!nav) throw new Error("‹ ● › が見つかりません");
    // カルーセルの直下は 横スクロールの領域 → ‹ ● › の順で、‹ ● › はどのカードの中にも無い
    expect(carousel.children).toHaveLength(2);
    expect(carousel.children[1]).toBe(nav);
    for (const label of ["A", "B"]) {
      expect(byTestId(container, `card-${label}`)?.contains(nav)).toBe(false);
    }
    expect(container.querySelectorAll('[testid="dashboard-card-carousel-nav"]')).toHaveLength(1);
    expect(byA11yLabel(nav, "1枚目を表示")).not.toBeNull();
    expect(byA11yLabel(nav, "2枚目を表示")).not.toBeNull();
    // 先頭のカードでは ‹ を押せず、› は押せる
    expect(byA11yLabel(nav, "前のカード")?.hasAttribute("disabled")).toBe(true);
    expect(byA11yLabel(nav, "次のカード")?.hasAttribute("disabled")).toBe(false);
    expect(byTestId(container, "more-A")?.textContent).toBe("他 2 種目");
    // 中身の無いカードは、カルーセルの中でもフッターの行を空けない (‹ ● › がカードの外に出たため)
    expect(hasFooter(container, "B")).toBe(false);
  });

  it("initialIndex のカードで開くと、‹ ● › もそのカードを示す", () => {
    const { container } = render(
      <DashboardCardCarousel initialIndex={1}>
        <Card key="a" label="A" />
        <Card key="b" label="B" />
      </DashboardCardCarousel>,
    );
    const nav = byTestId(container, "dashboard-card-carousel-nav");
    if (!nav) throw new Error("‹ ● › が見つかりません");
    expect(byA11yLabel(nav, "前のカード")?.hasAttribute("disabled")).toBe(false);
    expect(byA11yLabel(nav, "次のカード")?.hasAttribute("disabled")).toBe(true);
  });

  it("スワイプで2枚目に止まると、‹ ● › も2枚目を示す (開いたときの位置に固定しない)", () => {
    const { container } = render(
      <DashboardCardCarousel>
        <Card key="a" label="A" />
        <Card key="b" label="B" />
      </DashboardCardCarousel>,
    );
    const carousel = byTestId(container, "dashboard-card-carousel");
    const scroller = carousel?.children[0];
    const nav = byTestId(container, "dashboard-card-carousel-nav");
    if (!scroller || !nav) throw new Error("横スクロールの領域か ‹ ● › が見つかりません");
    // 画面幅 390・覗かせ幅 28・重ね 16 で、2枚目の止まる位置は x = 318 (2枚目を右端に揃えた位置)
    const scroll = createEvent.scroll(scroller);
    Object.defineProperty(scroll, "contentOffset", { value: { x: 318, y: 0 } });
    fireEvent(scroller, scroll);
    expect(byA11yLabel(nav, "前のカード")?.hasAttribute("disabled")).toBe(false);
    expect(byA11yLabel(nav, "次のカード")?.hasAttribute("disabled")).toBe(true);
  });
});
