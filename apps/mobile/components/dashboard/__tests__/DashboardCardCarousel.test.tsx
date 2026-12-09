/**
 * DashboardCardCarousel (ホームの「次の大会」「前回の練習」を横に並べるカルーセル) と、
 * カードの一番下の行 DashboardCardFooter。
 * ‹ ● › はカードの外の段ではなく各カードの右下に重ね、カードはフッターでその分の行を空ける (web と同じ)。
 */

import React from "react";
import { render } from "@testing-library/react";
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

  it("2枚以上なら、今のカードの右下に ‹ ● › を重ね、カードの外にドットの段を出さない", () => {
    const { container } = render(
      <DashboardCardCarousel>
        <Card key="a" label="A" more="他 2 種目" />
        <Card key="b" label="B" />
      </DashboardCardCarousel>,
    );
    const carousel = byTestId(container, "dashboard-card-carousel");
    expect(carousel).not.toBeNull();
    // ‹ ● › は各カード (ページ) の中にあり、カルーセルの直下には横スクロールの領域しか無い
    expect(carousel?.children).toHaveLength(1);
    const nav = byTestId(container, "dashboard-card-carousel-nav");
    if (!nav) throw new Error("今のカードの ‹ ● › が見つかりません");
    expect(byA11yLabel(nav, "1枚目を表示")).not.toBeNull();
    expect(byA11yLabel(nav, "2枚目を表示")).not.toBeNull();
    // 先頭のカードでは ‹ を押せず、› は押せる
    expect(byA11yLabel(nav, "前のカード")?.hasAttribute("disabled")).toBe(true);
    expect(byA11yLabel(nav, "次のカード")?.hasAttribute("disabled")).toBe(false);
    expect(byTestId(container, "more-A")?.textContent).toBe("他 2 種目");
    // 中身の無いカードでも、カルーセルの中では右下の ‹ ● › の分の行を空けておく
    expect(hasFooter(container, "B")).toBe(true);
    // ナビは今のカード (先頭) の分だけを示し、隣のカードのナビは隠す
    expect(container.querySelectorAll('[testid="dashboard-card-carousel-nav"]')).toHaveLength(1);
  });
});
