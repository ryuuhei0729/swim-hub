/**
 * ItemTabs の + ボタンの文言 (addLabel)。
 * web の ItemTabs と同じく「+ メニューを追加」のように、+ の右に文言を出す。
 */
import React from "react";
import { render, fireEvent, configure } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { Text } from "react-native";
import { ItemTabs } from "../ItemTabs";

configure({ testIdAttribute: "testID" });

function renderTabs(props: { onAdd?: () => void; addLabel?: string }) {
  return render(
    <ItemTabs
      count={1}
      activeIndex={0}
      onSelect={() => {}}
      onAdd={props.onAdd}
      addLabel={props.addLabel}
      label={(i) => `メニュー ${i + 1}`}
    >
      <Text>content</Text>
    </ItemTabs>,
  );
}

describe("ItemTabs の追加ボタンの文言", () => {
  it("addLabel を渡すと + の右に文言を出し、読み上げ名にも使う。押すと onAdd が呼ばれる", () => {
    const onAdd = vi.fn();
    const utils = renderTabs({ onAdd, addLabel: "メニューを追加" });

    const button = utils.getByTestId("item-tab-add");
    expect(button.textContent).toBe("メニューを追加");
    expect(button.getAttribute("accessibilityLabel")).toBe("メニューを追加");

    fireEvent.click(button);
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it("addLabel を渡さなければ従来どおり + だけで、読み上げ名は add item", () => {
    const utils = renderTabs({ onAdd: () => {} });

    const button = utils.getByTestId("item-tab-add");
    expect(button.textContent).toBe("");
    expect(button.getAttribute("accessibilityLabel")).toBe("add item");
  });

  it("onAdd が無ければ addLabel があっても追加ボタン自体を出さない", () => {
    const utils = renderTabs({ addLabel: "メニューを追加" });

    expect(utils.queryByTestId("item-tab-add")).toBeNull();
    expect(utils.queryByText("メニューを追加")).toBeNull();
  });
});
