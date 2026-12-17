/**
 * CalendarDay (mobile) — 引き継ぎ (リレー) の記録があるセルに「R」を付ける (HOME-20)
 *
 * 回帰テストの NG:
 *   1. 引き継ぎの記録があっても「R」が付かなかった。画面は metadata.record.is_relaying を見ていたが、
 *      calendar_view の record 項目の metadata に record は無い → has_relaying_record を見る
 *   2. 「R」を題名と同じ Text の末尾に置いていたため、狭いセルで題名と一緒に省略されて見えなかった
 *      → 先頭に縮まない (flexShrink: 0) 「R」を置き、題名の Text だけを縮めて (flexShrink: 1) 1 行で省略する
 * has_relaying_record が無い・false の記録は今までと同じ描画 (行のレイアウトのスタイルを当てない)。
 *
 * jsdom にはレイアウトが無いので、並び順は DOM の順序、縮み方・省略は RN に渡した style / numberOfLines で見る。
 * 共有モックの Text は numberOfLines を捨てるので、このファイルでは data-number-of-lines に出す Text に差し替える。
 */
import React from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CalendarItem } from "@apps/shared/types/ui";

vi.mock("react-native", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const OriginalText = original.Text as React.FC<Record<string, unknown>>;
  return {
    ...original,
    Text: ({ numberOfLines, ...props }: { numberOfLines?: number } & Record<string, unknown>) =>
      React.createElement(
        "span",
        {
          "data-rn-text-wrapper": "",
          "data-number-of-lines": numberOfLines === undefined ? undefined : String(numberOfLines),
        },
        React.createElement(OriginalText, props),
      ),
  };
});

import { CalendarDay } from "../CalendarDay";

const colorSettings = { personal: { practice_color: null, competition_color: null }, byTeam: {} };
const TITLE = "冬季記録会 (辰巳国際水泳場)";

function recordItem(metadata: Record<string, unknown>): CalendarItem {
  return {
    id: "comp-1",
    type: "record",
    date: "2025-01-15",
    title: TITLE,
    metadata,
  } as CalendarItem;
}

function renderDay(entries: CalendarItem[]) {
  render(
    <CalendarDay
      date={new Date(2025, 0, 15)}
      currentDate={new Date(2025, 0, 15)}
      entries={entries}
      onPress={vi.fn()}
      colorSettings={colorSettings}
    />,
  );
}

/** 「R」の印 (Text の中身が R だけのもの) */
const relayMarks = () =>
  screen.queryAllByText((_c, el) => el?.tagName === "SPAN" && !el.hasAttribute("data-rn-text-wrapper") && el.textContent === "R");
/** 題名の Text (中身の span) */
const titleEl = () =>
  screen.getByText((_c, el) => el?.tagName === "SPAN" && !el.hasAttribute("data-rn-text-wrapper") && el.textContent === TITLE);
/** Text に渡した numberOfLines (差し替えた Text の外側の span の属性) */
const linesOf = (el: Element) => el.parentElement?.getAttribute("data-number-of-lines") ?? null;
/** 予定 1 件の行 (View)。Text の外側の span の親 */
const rowOf = (el: Element) => el.parentElement!.parentElement as HTMLElement;

describe("CalendarDay — 引き継ぎの記録の「R」(HOME-20)", () => {
  it("metadata.has_relaying_record が true の記録に「R」が 1 つ付く", () => {
    renderDay([recordItem({ has_relaying_record: true })]);
    expect(relayMarks()).toHaveLength(1);
  });

  it("「R」は題名より前 (先頭) に出る。題名と同じ Text の中ではない", () => {
    renderDay([recordItem({ has_relaying_record: true })]);
    const mark = relayMarks()[0]!;
    const title = titleEl();
    expect(title.contains(mark)).toBe(false);
    expect(mark.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // 同じ行 (View) に並ぶ
    expect(rowOf(mark)).toBe(rowOf(title));
  });

  it("行は横並びで、「R」は縮まない (flexShrink: 0)", () => {
    renderDay([recordItem({ has_relaying_record: true })]);
    const mark = relayMarks()[0]!;
    expect(rowOf(mark).style.flexDirection).toBe("row");
    expect(mark.style.flexShrink).toBe("0");
  });

  it("省略されるのは題名側だけ (題名は flexShrink: 1・1 行。「R」には numberOfLines を付けない)", () => {
    renderDay([recordItem({ has_relaying_record: true })]);
    const title = titleEl();
    expect(title.style.flexShrink).toBe("1");
    expect(linesOf(title)).toBe("1");
    expect(linesOf(relayMarks()[0]!)).toBeNull();
  });

  it("false なら「R」は付かず、行のレイアウトのスタイルも当てない (今までと同じ描画)", () => {
    renderDay([recordItem({ has_relaying_record: false })]);
    expect(relayMarks()).toHaveLength(0);
    const title = titleEl();
    expect(linesOf(title)).toBe("1");
    expect(title.style.flexShrink).toBe("");
    expect(rowOf(title).style.flexDirection).toBe("");
  });

  it("has_relaying_record が無い (古い calendar_view) なら付かない", () => {
    renderDay([recordItem({})]);
    expect(relayMarks()).toHaveLength(0);
    expect(rowOf(titleEl()).style.flexDirection).toBe("");
  });

  it("記録以外 (大会・エントリー) には has_relaying_record があっても付かない", () => {
    renderDay([
      { ...recordItem({ has_relaying_record: true }), id: "c-2", type: "competition", title: "大会A" } as CalendarItem,
      { ...recordItem({ has_relaying_record: true }), id: "e-2", type: "entry", title: "エントリーB" } as CalendarItem,
    ]);
    expect(relayMarks()).toHaveLength(0);
  });
});
