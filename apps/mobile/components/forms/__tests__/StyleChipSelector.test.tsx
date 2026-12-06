/**
 * StyleChipSelector (mobile) — 距離 × 泳法のセグメントスイッチ
 *
 * 対象: apps/mobile/components/forms/StyleChipSelector.tsx
 * 画面のテスト (CompetitionTabFormScreen 等) はこの部品を mock しているので、
 * 見た目と選択の振る舞いはここで実物を描画して見る。
 *
 *   [SC-01] 距離・泳法の項目はそれぞれグレーの枠 (SwitchTrack) の直接の子
 *   [SC-02] 選択中の距離・泳法だけが青地 (#2563EB)。未選択は青を含まない
 *   [SC-03] accessibilityState.selected が見た目の青と一致する
 *   [SC-04] 押したときに渡る styleId (距離 → 同じ泳法 / 泳法 → 同じ距離)
 *   [SC-05] disabled: 枠ごと半透明で、押しても onChange しない
 *
 * 色の期待値はリテラル (__tests__/helpers/segmentedSwitch.ts)。
 */

import React from "react";
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { StyleChipSelector } from "@/components/forms/StyleChipSelector";
import type { Style } from "@apps/shared/types";
import {
  a11ySelected,
  getByTid,
  isPrimaryBlue,
  itemsIn,
  textColorOf,
  trackOf,
} from "@/__tests__/helpers/segmentedSwitch";

// components/besttime/styleOptions の id 帯: 1-7 Fr / 8-11 Br / 12-15 Ba / 16-19 Fly / 20-22 IM
const STYLES: Style[] = [
  [1, "Fr", 25],
  [2, "Fr", 50],
  [3, "Fr", 100],
  [4, "Fr", 200],
  [9, "Br", 50],
  [10, "Br", 100],
  [13, "Ba", 50],
  [17, "Fly", 50],
  [21, "IM", 200],
].map(([id, style, distance]) => ({
  id: id as number,
  name: `n-${id}`,
  name_jp: `nj-${id}`,
  style: style as Style["style"],
  distance: distance as number,
}));

const TID = "sel";

function renderSelector(props: Partial<React.ComponentProps<typeof StyleChipSelector>> = {}) {
  const onChange = vi.fn();
  const result = render(
    <StyleChipSelector styles={STYLES} value="2" onChange={onChange} testID={TID} {...props} />,
  );
  return { ...result, onChange };
}

const distanceItem = (d: number) => getByTid(`${TID}-distance-${d}`);
const strokeItem = (ck: string) => getByTid(`${TID}-stroke-${ck}`);
const distanceTrack = () => trackOf(distanceItem(25));
const strokeTrack = () => trackOf(strokeItem("Fr"));
const blueLabels = (track: HTMLElement) => itemsIn(track).filter(isPrimaryBlue).map((b) => b.textContent);

describe("StyleChipSelector (mobile) — セグメントスイッチ", () => {
  it("[SC-01] 距離の項目は1つのグレーの枠に、泳法の項目は別のグレーの枠に並ぶ", () => {
    renderSelector({ value: "2" }); // 50m → Fr / Br / Ba / Fly
    const dTrack = distanceTrack();
    for (const d of [25, 50, 100, 200]) expect(trackOf(distanceItem(d))).toBe(dTrack);
    expect(itemsIn(dTrack).map((b) => b.textContent)).toEqual(["25m", "50m", "100m", "200m"]);

    const sTrack = strokeTrack();
    expect(sTrack).not.toBe(dTrack);
    for (const ck of ["Fr", "Br", "Ba", "Fly"]) expect(trackOf(strokeItem(ck))).toBe(sTrack);
    expect(itemsIn(sTrack).map((b) => b.textContent)).toEqual([
      "自由形",
      "平泳ぎ",
      "背泳ぎ",
      "バタフライ",
    ]);
  });

  it("[SC-02] 青地なのは選択中の距離・泳法だけ (50m自由形)、文字は白", () => {
    renderSelector({ value: "2" });
    expect(blueLabels(distanceTrack())).toEqual(["50m"]);
    expect(blueLabels(strokeTrack())).toEqual(["自由形"]);
    expect(textColorOf(distanceItem(50))).toBe("rgb(255, 255, 255)");
    expect(textColorOf(strokeItem("Fr"))).toBe("rgb(255, 255, 255)");
  });

  it("[SC-02] 未選択の項目は青を含まない (背景なし・白文字でない)", () => {
    renderSelector({ value: "2" });
    for (const item of [...itemsIn(distanceTrack()), ...itemsIn(strokeTrack())]) {
      if (item === distanceItem(50) || item === strokeItem("Fr")) continue;
      expect(item.style.backgroundColor, item.textContent ?? "").toBe("");
      expect(textColorOf(item), item.textContent ?? "").not.toBe("rgb(255, 255, 255)");
    }
  });

  it("[SC-02] 別の種目 (100m平泳ぎ) を渡すと青が移る", () => {
    renderSelector({ value: "10" });
    expect(blueLabels(distanceTrack())).toEqual(["100m"]);
    // 100m で選べる泳法は Fr / Br
    expect(itemsIn(strokeTrack()).map((b) => b.textContent)).toEqual(["自由形", "平泳ぎ"]);
    expect(blueLabels(strokeTrack())).toEqual(["平泳ぎ"]);
  });

  it("[SC-02] 未選択 (value が styles に無い) なら青は1つも無く、泳法は全部出る", () => {
    renderSelector({ value: "" });
    expect(blueLabels(distanceTrack())).toEqual([]);
    expect(blueLabels(strokeTrack())).toEqual([]);
    expect(itemsIn(strokeTrack())).toHaveLength(5);
  });

  it("[SC-03] accessibilityState.selected は青い項目でだけ true", () => {
    renderSelector({ value: "2" });
    for (const item of [...itemsIn(distanceTrack()), ...itemsIn(strokeTrack())]) {
      expect(a11ySelected(item), item.textContent ?? "").toBe(isPrimaryBlue(item));
    }
  });

  it("[SC-04] 距離を押すと同じ泳法の別距離、泳法を押すと同じ距離の別泳法が渡る", () => {
    const { onChange } = renderSelector({ value: "2" }); // 50m自由形
    fireEvent.click(distanceItem(100));
    expect(onChange).toHaveBeenLastCalledWith("3"); // 100m自由形
    fireEvent.click(strokeItem("Ba"));
    expect(onChange).toHaveBeenLastCalledWith("13"); // 50m背泳ぎ
  });

  it("[SC-04] 今の泳法に無い距離を押すと、その距離で選べる先頭の泳法になる", () => {
    const { onChange } = renderSelector({ value: "13" }); // 50m背泳ぎ (200m 背泳ぎは無い)
    fireEvent.click(distanceItem(200));
    expect(onChange).toHaveBeenLastCalledWith("4"); // 200m自由形
  });

  it("[SC-05] disabled: 枠を包む行が半透明 (opacity 0.5) で、押しても onChange しない", () => {
    const { onChange } = renderSelector({ value: "2", disabled: true });
    for (const track of [distanceTrack(), strokeTrack()]) {
      let el: HTMLElement | null = track;
      let dimmed = false;
      while (el && el.getAttribute("testid") !== TID) {
        if (el.style.opacity === "0.5") dimmed = true;
        el = el.parentElement;
      }
      expect(dimmed, "disabled なのに半透明でない").toBe(true);
    }
    fireEvent.click(distanceItem(100));
    fireEvent.click(strokeItem("Ba"));
    expect(onChange).not.toHaveBeenCalled();
    // disabled でも選択中の青は見える (どれを選んでいたか分かる)
    expect(isPrimaryBlue(distanceItem(50))).toBe(true);
  });

  it("[SC-05] disabled でなければ半透明にしない", () => {
    renderSelector({ value: "2" });
    let el: HTMLElement | null = distanceTrack();
    while (el && el.getAttribute("testid") !== TID) {
      expect(el.style.opacity).not.toBe("0.5");
      el = el.parentElement;
    }
  });
});
