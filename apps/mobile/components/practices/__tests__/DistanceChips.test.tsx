/**
 * DistanceChips (mobile) — 距離のセグメントスイッチ + 「その他」の数値入力
 *
 * 対象: apps/mobile/components/practices/DistanceChips.tsx
 * 画面のテスト (PracticeTabFormScreen / TeamPracticeLogBulkFormScreen) はこの部品を mock
 * しているので、見た目と「その他」の振る舞いはここで実物を描画して見る。
 *
 *   [DC-01] プリセット (25/50/100/200) と「その他」が1つのグレーの枠 (SwitchTrack) に並ぶ
 *   [DC-02] 青地 (#2563EB) なのは選択中の1項目だけ。accessibilityState.selected と一致する
 *   [DC-03] 「その他」を押すと その他 が選択状態になり、入力欄が枠の外 (下) に出る
 *   [DC-04] 「その他」をもう一度押しても入力した値が消えない
 *   [DC-05] プリセット外 (400) / 空 で開くと最初から「その他」が選択中で入力欄が出ている
 *   [DC-06] 「その他」からプリセットへ戻ると入力欄が消える
 *   [DC-07] disabled なら押しても変わらず、入力欄も編集不可
 *
 * 親 (画面) と同じく値を state で持ち、onChange を書き戻すハーネスで描画する。
 */

import React, { useState } from "react";
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { DistanceChips, DISTANCE_PRESETS } from "@/components/practices/DistanceChips";
import {
  a11ySelected,
  changeRnText,
  getByTid,
  isPrimaryBlue,
  itemsIn,
  rnPropsOf,
  trackOf,
} from "@/__tests__/helpers/segmentedSwitch";

const TID = "dist";

function Harness({
  initial,
  onChangeSpy,
  disabled,
}: {
  initial: number | "";
  onChangeSpy: (v: number | "") => void;
  disabled?: boolean;
}) {
  const [value, setValue] = useState<number | "">(initial);
  return (
    <DistanceChips
      value={value}
      onChange={(v) => {
        onChangeSpy(v);
        setValue(v);
      }}
      disabled={disabled}
      testID={TID}
    />
  );
}

function renderChips(initial: number | "", opts: { disabled?: boolean } = {}) {
  const onChange = vi.fn();
  render(<Harness initial={initial} onChangeSpy={onChange} disabled={opts.disabled} />);
  return { onChange };
}

const preset = (p: number) => getByTid(`${TID}-preset-${p}`);
const other = () => getByTid(`${TID}-other`);
const input = () => screen.queryByTestId(`${TID}-input`) as HTMLInputElement | null;
const track = () => trackOf(other());
const selectedLabels = () => itemsIn(track()).filter(isPrimaryBlue).map((b) => b.textContent);

describe("DistanceChips (mobile) — セグメントスイッチ", () => {
  it("[DC-01] プリセット 4 つと「その他」が、この順で1つのグレーの枠に並ぶ", () => {
    renderChips(100);
    expect(itemsIn(track()).map((b) => b.textContent)).toEqual([
      ...DISTANCE_PRESETS.map(String),
      "その他",
    ]);
    for (const p of DISTANCE_PRESETS) expect(trackOf(preset(p))).toBe(track());
  });

  it("[DC-02] 青地なのは選択中のプリセットだけで、accessibilityState.selected と一致する", () => {
    renderChips(100);
    expect(selectedLabels()).toEqual(["100"]);
    for (const b of itemsIn(track())) {
      expect(a11ySelected(b), b.textContent ?? "").toBe(isPrimaryBlue(b));
      if (!isPrimaryBlue(b)) expect(b.style.backgroundColor, b.textContent ?? "").toBe("");
    }
    expect(input()).toBeNull();
  });

  it("[DC-03] 「その他」を押すと その他 だけが選択状態になり、入力欄が枠の外に出る", () => {
    const { onChange } = renderChips(100);
    expect(a11ySelected(other())).toBe(false);

    fireEvent.click(other());

    expect(onChange).toHaveBeenLastCalledWith(""); // 空にして入力を促す
    expect(a11ySelected(other())).toBe(true);
    expect(isPrimaryBlue(other())).toBe(true);
    expect(selectedLabels()).toEqual(["その他"]);
    for (const p of DISTANCE_PRESETS) expect(a11ySelected(preset(p)), `${p}`).toBe(false);

    const field = input();
    expect(field).not.toBeNull();
    expect(track().contains(field), "入力欄が枠の中にある").toBe(false);
    // 枠の外・部品 (testID=dist) の中で、枠より後ろ (下) にある
    const root = getByTid(TID);
    expect(root.contains(field)).toBe(true);
    expect(
      track().compareDocumentPosition(field!) & Node.DOCUMENT_POSITION_FOLLOWING,
      "入力欄が枠より前にある",
    ).toBeTruthy();
  });

  it("[DC-04] 「その他」をもう一度押しても入力した値は消えない", () => {
    const { onChange } = renderChips(100);
    fireEvent.click(other());
    changeRnText(input()!, "400");
    expect(onChange).toHaveBeenLastCalledWith(400);
    expect(input()!.value).toBe("400");
    onChange.mockClear();

    fireEvent.click(other());

    expect(onChange).not.toHaveBeenCalled();
    expect(input()!.value).toBe("400");
    expect(a11ySelected(other())).toBe(true);
  });

  it("[DC-05] プリセット外 (400) で開くと、最初から「その他」が選択中で入力欄に 400 が入っている", () => {
    renderChips(400);
    expect(selectedLabels()).toEqual(["その他"]);
    expect(a11ySelected(other())).toBe(true);
    expect(input()!.value).toBe("400");
    expect(track().contains(input())).toBe(false);
  });

  it("[DC-05] 空で開くと「その他」が選択中で入力欄は空", () => {
    renderChips("");
    expect(selectedLabels()).toEqual(["その他"]);
    expect(input()!.value).toBe("");
  });

  it("[DC-06] 「その他」からプリセットを押すと入力欄が消え、そのプリセットだけが選択中になる", () => {
    const { onChange } = renderChips(400);
    fireEvent.click(preset(50));
    expect(onChange).toHaveBeenLastCalledWith(50);
    expect(input()).toBeNull();
    expect(selectedLabels()).toEqual(["50"]);
    expect(a11ySelected(other())).toBe(false);
  });

  it("[DC-07] disabled: プリセット・その他を押しても変わらず、入力欄は編集不可", () => {
    const { onChange } = renderChips(400, { disabled: true });
    fireEvent.click(preset(50));
    fireEvent.click(other());
    expect(onChange).not.toHaveBeenCalled();
    expect(selectedLabels()).toEqual(["その他"]);
    // RN の editable={false} (真偽値は DOM 属性に出ないので props から読む)
    expect(rnPropsOf(input()!).editable).toBe(false);
  });
});
