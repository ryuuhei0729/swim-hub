/**
 * CalendarGrid (web) — 引き継ぎ (リレー) の記録があるセルに「R」を付ける (HOME-20)
 *
 * calendar_view の record 項目の metadata.has_relaying_record (本人のその大会の記録に is_relaying があるか) が
 * true のときだけ「R」を出す。狭い幅 (sm 未満) と広い幅の両方の表示に出る。
 * 予定の行は truncate (末尾を省略) なので、「R」は題名の前 (先頭) に置く。末尾に置くと題名と一緒に切れて見えない。
 */
import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CalendarItem } from "@apps/shared/types/ui";
import { getDefaultColorForType } from "@apps/shared/utils/calendarColorResolver";
import { renderWithI18n } from "@/__tests__/utils/render";
import CalendarGrid from "../CalendarGrid";

const DAY = new Date(2025, 0, 15);

function recordItem(metadata: Record<string, unknown>, extra: Partial<CalendarItem> = {}): CalendarItem {
  return {
    id: "comp-1",
    type: "record",
    date: "2025-01-15",
    title: "冬季記録会",
    metadata,
    ...extra,
  } as CalendarItem;
}

function renderGrid(items: CalendarItem[]) {
  renderWithI18n(
    <CalendarGrid
      calendarDays={[DAY]}
      currentDate={DAY}
      entriesByDate={new Map([["2025-01-15", items]])}
      isLoading={false}
      onDateClick={vi.fn()}
      onAddClick={vi.fn()}
      getItemColor={(item) => getDefaultColorForType(item.type)}
    />,
  );
}

const relayMarks = () => screen.queryAllByText((_c, el) => el?.tagName === "SPAN" && el.textContent === "R");

describe("CalendarGrid — 引き継ぎの記録の「R」(HOME-20)", () => {
  it("metadata.has_relaying_record が true の記録に「R」が付く (広い幅・狭い幅の両方)", () => {
    renderGrid([recordItem({ has_relaying_record: true })]);
    expect(relayMarks()).toHaveLength(2);
  });

  it("「R」は題名より前 (先頭) に出る (広い幅・狭い幅の両方)。末尾の省略で切れない", () => {
    renderGrid([recordItem({ has_relaying_record: true })]);
    for (const mark of relayMarks()) {
      const label = mark.parentElement!;
      // 「R」がその表示の最初の子で、題名はその後ろ
      expect(label.firstElementChild).toBe(mark);
      expect(label.textContent?.startsWith("R")).toBe(true);
      expect(label.textContent).toContain("冬季記録会");
      expect(label.textContent?.endsWith("R")).toBe(false);
    }
    // 省略 (truncate) は行の側にかかっていて、「R」そのものには付けていない
    for (const mark of relayMarks()) {
      expect(mark.className).not.toContain("truncate");
      expect(mark.closest(".truncate")).not.toBeNull();
    }
  });

  it("false なら付かない", () => {
    renderGrid([recordItem({ has_relaying_record: false })]);
    expect(screen.getAllByText(/冬季記録会/).length).toBeGreaterThan(0);
    expect(relayMarks()).toHaveLength(0);
  });

  it("has_relaying_record が無い (古い calendar_view) なら付かない", () => {
    renderGrid([recordItem({})]);
    expect(relayMarks()).toHaveLength(0);
  });

  it("記録以外 (大会) には has_relaying_record があっても付かない", () => {
    renderGrid([recordItem({ has_relaying_record: true }, { type: "competition", id: "c-2", title: "大会A" })]);
    expect(relayMarks()).toHaveLength(0);
  });
});
