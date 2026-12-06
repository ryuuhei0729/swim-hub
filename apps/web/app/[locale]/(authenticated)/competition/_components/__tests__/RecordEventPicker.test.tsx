/**
 * RecordEventChips テスト
 *
 * web は mobile (4 つ固定) と違い、種目のボタンを幅に収まるだけ並べる (2026-12-06 ユーザー指定)。
 * jsdom は幅を持たないので、clientWidth / offsetWidth を差し替えて幅を与える。
 * - ボタンは 1 つ 80px、「その他」は 70px、間隔 8px とする
 */
import React from "react";
import { screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithI18n } from "@/__tests__/utils/render";
import type { EventOption } from "@apps/shared/utils/recordList";
import type { Style } from "@apps/shared/types";
import { RecordEventChips, countFittingChips } from "../RecordEventPicker";

const CHIP_WIDTH = 80;
const MORE_WIDTH = 70;

const event = (id: number, distance: number, code: Style["style"], count: number): EventOption => ({
  styleId: id,
  style: { id, name: `${distance}${code}`, name_jp: `${distance}m`, distance, style: code } as Style,
  count,
  relayCount: 0,
});

// 回数の多い順 (rankEventsByCount の結果と同じ並び)
const EVENTS: EventOption[] = [
  event(1, 50, "Fr", 9),
  event(2, 100, "Fr", 8),
  event(3, 50, "Ba", 7),
  event(4, 50, "Br", 6),
  event(5, 50, "Fly", 5),
  event(6, 100, "IM", 4),
  event(7, 200, "Fr", 3),
];

let barWidth = 0;
let originalClientWidth: PropertyDescriptor | undefined;
let originalOffsetWidth: PropertyDescriptor | undefined;

beforeEach(() => {
  originalClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
  originalOffsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth");
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get() {
      return barWidth;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get(this: HTMLElement) {
      if (this.dataset.styleId) return CHIP_WIDTH;
      return MORE_WIDTH;
    },
  });
});

afterEach(() => {
  if (originalClientWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", originalClientWidth);
  if (originalOffsetWidth) Object.defineProperty(HTMLElement.prototype, "offsetWidth", originalOffsetWidth);
  barWidth = 0;
});

function renderChips(width: number, selectedStyleId: number | null = null) {
  barWidth = width;
  return renderWithI18n(
    <RecordEventChips
      events={EVENTS}
      selectedStyleId={selectedStyleId}
      onSelect={vi.fn()}
      onOpenMore={vi.fn()}
    />,
  );
}

const shownChipIds = () =>
  screen
    .getAllByTestId(/^record-event-chip-\d+$/)
    .map((element) => Number(element.dataset.testid?.replace("record-event-chip-", "")));

describe("countFittingChips", () => {
  it("間隔を挟んで、幅に収まる数を先頭から数える", () => {
    expect(countFittingChips([80, 80, 80], 256, 8)).toBe(3);
    expect(countFittingChips([80, 80, 80], 255, 8)).toBe(2);
    expect(countFittingChips([80], 79, 8)).toBe(0);
    expect(countFittingChips([], 100, 8)).toBe(0);
  });
});

describe("RecordEventChips (幅に収まるだけ並べる)", () => {
  it("広い画面では 5 つ以上並べ、収まらない分だけ「その他」に回す", () => {
    // 「その他」(70) と間隔 (8) を除いた 700 - 78 = 622px に 80px のボタンは 7 個 (80*7+8*6=608) 入るが、
    // 全 7 個は 700px に収まるので「その他」は出ない
    renderChips(700);
    expect(shownChipIds()).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(screen.queryByTestId("record-event-chip-more")).not.toBeInTheDocument();
  });

  it("全部は入らないとき、「その他」の分を空けて入るだけ並べる", () => {
    // 500 - 78 = 422px → 80*4+8*3=344 は入り、5 個目 (432) は入らない
    renderChips(500);
    expect(shownChipIds()).toEqual([1, 2, 3, 4]);
    expect(screen.getByTestId("record-event-chip-more")).toBeInTheDocument();
  });

  it("幅が広がると並ぶ数が増える", () => {
    // 600 - 78 = 522px → 5 個 (432) は入り、6 個目 (520) も入る
    renderChips(600);
    expect(shownChipIds()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("並んでいる種目を選んでも並び順は変わらない", () => {
    renderChips(500, 3);
    expect(shownChipIds()).toEqual([1, 2, 3, 4]);
    expect(screen.getByTestId("record-event-chip-3")).toHaveAttribute("aria-pressed", "true");
  });

  it("並んでいない種目を「その他」から選んだら、先頭に出して幅に収まる分だけ並べる", () => {
    renderChips(500, 7);
    expect(shownChipIds()).toEqual([7, 1, 2, 3]);
    expect(screen.getByTestId("record-event-chip-7")).toHaveAttribute("aria-pressed", "true");
  });

  it("幅が測れないとき (0) は mobile と同じく 4 つ +「その他」", () => {
    renderChips(0);
    expect(shownChipIds()).toEqual([1, 2, 3, 4]);
    expect(screen.getByTestId("record-event-chip-more")).toBeInTheDocument();
  });
});
