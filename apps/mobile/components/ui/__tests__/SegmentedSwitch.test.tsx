/**
 * SegmentedSwitch (mobile) — 見た目の切り替え (appearance) と枠 (SwitchTrack)
 *
 * 対象: apps/mobile/components/ui/SegmentedSwitch.tsx
 *   (旧 components/teams/rankings/SegmentedSwitch.tsx を共通部品に移したもの)
 *
 *   [SS-01] appearance="raised" (既定): 選択中は白地に濃い文字 (ランキング)
 *   [SS-02] appearance="primary": 選択中は青地 #2563EB に白文字 (距離・種目のスイッチ)
 *   [SS-03] 未選択は appearance によらず背景なし (枠のグレーが透ける) で、青を含まない
 *   [SS-04] SwitchTrack: グレーの枠の中に項目を並べる。scrollable でも枠は1つ
 *   [SS-05] SegmentedSwitch の単一選択 (選択中を押しても onSelect しない)
 *
 * ランキングが raised のままであることは RankingFilterBar.test.tsx の [FB-RAISED] で見る。
 * 色はリテラル (__tests__/helpers/segmentedSwitch.ts) で書き、styles から読まない。
 */

import React from "react";
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import {
  StyleSheet,
  Pressable,
  Text,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import {
  SegmentedSwitch,
  SwitchTrack,
  getSwitchItemStyles,
  type SwitchOption,
} from "@/components/ui/SegmentedSwitch";
import {
  RAISED_SELECTED_BG,
  getByTid,
  isPrimaryBlue,
  isSwitchTrack,
  itemsIn,
  textColorOf,
  trackOf,
} from "@/__tests__/helpers/segmentedSwitch";

type Flat = { backgroundColor?: string; color?: string; fontWeight?: string };
const flat = (style: unknown) =>
  StyleSheet.flatten(
    (style as StyleProp<ViewStyle | TextStyle>[]).filter(Boolean),
  ) as unknown as Flat;

const OPTIONS: SwitchOption<string>[] = [
  { value: "a", label: "A" },
  { value: "b", label: "B" },
  { value: "c", label: "C" },
];

describe("getSwitchItemStyles", () => {
  it("[SS-01] raised (既定) の選択中は白地 #FFFFFF に濃い文字で、青ではない", () => {
    for (const s of [getSwitchItemStyles(true), getSwitchItemStyles(true, "raised")]) {
      expect(flat(s.item).backgroundColor).toBe("#FFFFFF");
      expect(flat(s.text).color).toBe("#111827");
      expect(flat(s.item).backgroundColor).not.toBe("#2563EB");
    }
  });

  it("[SS-02] primary の選択中は青地 #2563EB に白文字", () => {
    const s = getSwitchItemStyles(true, "primary");
    expect(flat(s.item).backgroundColor).toBe("#2563EB");
    expect(flat(s.text).color).toBe("#FFFFFF");
    expect(flat(s.text).fontWeight).toBe("700");
  });

  it("[SS-03] 未選択は raised / primary とも背景を持たず (枠のグレーが透ける)、青も白文字も無い", () => {
    for (const appearance of ["raised", "primary"] as const) {
      const s = getSwitchItemStyles(false, appearance);
      expect(flat(s.item).backgroundColor, appearance).toBeUndefined();
      expect(flat(s.text).color, appearance).toBe("#4B5563");
    }
    // 未選択の見た目は appearance で変わらない
    expect(flat(getSwitchItemStyles(false, "primary").item)).toEqual(
      flat(getSwitchItemStyles(false, "raised").item),
    );
  });
});

describe("SegmentedSwitch (描画)", () => {
  it("[SS-01] appearance 未指定 (= raised): 選択中だけ白地、どの項目も青でない", () => {
    render(
      <SegmentedSwitch
        accessibilityLabel="軸"
        options={OPTIONS}
        selectedValue="b"
        onSelect={() => {}}
        testID="sw"
      />,
    );
    const items = ["a", "b", "c"].map((v) => getByTid(`sw-option-${v}`));
    expect(items.map((i) => i.style.backgroundColor)).toEqual(["", RAISED_SELECTED_BG, ""]);
    expect(items.some(isPrimaryBlue)).toBe(false);
  });

  it("[SS-02] appearance=primary: 選択中だけ青地に白文字、未選択は青を含まない", () => {
    render(
      <SegmentedSwitch
        accessibilityLabel="軸"
        options={OPTIONS}
        selectedValue="b"
        onSelect={() => {}}
        appearance="primary"
        testID="sw"
      />,
    );
    const items = ["a", "b", "c"].map((v) => getByTid(`sw-option-${v}`));
    expect(items.map(isPrimaryBlue)).toEqual([false, true, false]);
    expect(textColorOf(items[1]!)).toBe("rgb(255, 255, 255)");
    for (const i of [items[0]!, items[2]!]) {
      expect(i.style.backgroundColor).toBe("");
      expect(textColorOf(i)).not.toBe("rgb(255, 255, 255)");
    }
  });

  it("[SS-04] 項目は全部グレーの枠 (radiogroup) の直接の子", () => {
    render(
      <SegmentedSwitch
        accessibilityLabel="軸"
        options={OPTIONS}
        selectedValue="a"
        onSelect={() => {}}
        appearance="primary"
        scrollable
        testID="sw"
      />,
    );
    const track = getByTid("sw");
    expect(isSwitchTrack(track)).toBe(true);
    expect(track.getAttribute("accessibilityrole")).toBe("radiogroup");
    for (const v of ["a", "b", "c"]) {
      expect(trackOf(getByTid(`sw-option-${v}`))).toBe(track);
    }
  });

  it("[SS-05] 未選択を押すとその値で1回 onSelect、選択中を押しても呼ばない (appearance によらない)", () => {
    for (const appearance of ["raised", "primary"] as const) {
      const onSelect = vi.fn();
      const { unmount } = render(
        <SegmentedSwitch
          accessibilityLabel="軸"
          options={OPTIONS}
          selectedValue="a"
          onSelect={onSelect}
          appearance={appearance}
          testID="sw"
        />,
      );
      fireEvent.click(getByTid("sw-option-a"));
      expect(onSelect, appearance).not.toHaveBeenCalled();
      fireEvent.click(getByTid("sw-option-c"));
      expect(onSelect, appearance).toHaveBeenCalledTimes(1);
      expect(onSelect, appearance).toHaveBeenCalledWith("c");
      unmount();
    }
  });
});

describe("SwitchTrack", () => {
  const Items = ({ selected }: { selected: string }) => (
    <>
      {["x", "y"].map((v) => (
        <Pressable key={v} style={getSwitchItemStyles(v === selected, "primary").item} testID={`it-${v}`}>
          <Text style={getSwitchItemStyles(v === selected, "primary").text}>{v}</Text>
        </Pressable>
      ))}
    </>
  );

  it("[SS-04] 呼び出し側の項目をグレーの枠の直接の子として並べる (scrollable なし)", () => {
    render(
      <SwitchTrack testID="tr">
        <Items selected="y" />
      </SwitchTrack>,
    );
    const track = getByTid("tr");
    expect(isSwitchTrack(track)).toBe(true);
    expect(itemsIn(track)).toHaveLength(2);
    expect(trackOf(getByTid("it-x"))).toBe(track);
    expect(isPrimaryBlue(getByTid("it-y"))).toBe(true);
    expect(isPrimaryBlue(getByTid("it-x"))).toBe(false);
  });

  it("[SS-04] scrollable でも枠は1つで、項目はその直接の子 (スクロールで枠が割れない)", () => {
    const { container } = render(
      <SwitchTrack scrollable testID="tr">
        <Items selected="x" />
      </SwitchTrack>,
    );
    const tracks = Array.from(container.querySelectorAll<HTMLElement>("div")).filter(isSwitchTrack);
    expect(tracks).toHaveLength(1);
    expect(trackOf(getByTid("it-x"))).toBe(tracks[0]);
    expect(trackOf(getByTid("it-y"))).toBe(tracks[0]);
  });

  it("accessibilityRole / accessibilityLabel を枠に渡す", () => {
    render(
      <SwitchTrack testID="tr" accessibilityRole="radiogroup" accessibilityLabel="距離">
        <Items selected="x" />
      </SwitchTrack>,
    );
    const track = getByTid("tr");
    expect(track.getAttribute("accessibilityrole")).toBe("radiogroup");
    expect(track.getAttribute("accessibilitylabel")).toBe("距離");
  });
});

