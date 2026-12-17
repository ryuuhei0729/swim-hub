/**
 * BulkRegisterCalendar (mobile) — 一括登録カレンダーの週の行 (2026-12-17、ユーザーの指示)
 *
 * 回帰テストのケース外で見つかった不具合: セルの幅を 100/7 % にして flexWrap で折り返していたため、端数で
 * 7 つ目が次の行に落ち、土曜の列が空になって曜日と日付がずれた。7 日ずつの週の行 (各セル flex: 1) に変え、
 * 最後の週は空セルで 7 つに揃え、曜日の見出しも flex: 1 にした。
 *
 * jsdom にはレイアウトが無いので、行・セルの数と並び (DOM の順序)、style の props (flex / flexDirection) で確かめる。
 * 期待する曜日は buildMonthCells を使わず、JavaScript の Date の getDay() から独立に求める。
 *
 * DOM の形: ルート > [ヘッダー, 曜日の行, 週の行の入れ物 (grid), 凡例]。週の行の子が 7 つのセル
 * (日付は Pressable = button、空セルは View = div)。
 */
import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { rnPropsOf } from "@/__tests__/helpers/segmentedSwitch";
import { BULK_COLORS } from "../bulkRegisterColors";
import { BulkRegisterCalendar } from "../BulkRegisterCalendar";
import type { CompetitionDraft, ExistingScheduleMap } from "../bulkRegisterUtils";

type Props = Partial<React.ComponentProps<typeof BulkRegisterCalendar>>;

function renderCalendar(month: Date, props: Props = {}) {
  const onPressDate = vi.fn();
  const utils = render(
    <BulkRegisterCalendar
      mode="practice"
      month={month}
      onPrevMonth={vi.fn()}
      onNextMonth={vi.fn()}
      existing={{}}
      selectedDates={[]}
      drafts={[]}
      onPressDate={onPressDate}
      {...props}
    />,
  );
  const root = utils.container.firstElementChild as HTMLElement;
  const weekdayRow = root.children[1] as HTMLElement;
  const grid = root.children[2] as HTMLElement;
  const weeks = () => Array.from(grid.children) as HTMLElement[];
  /** 日付 (1〜31) のセル (button)。日の数字の文字で引く */
  const dayCell = (d: number) =>
    Array.from(grid.querySelectorAll("button")).find((b) => b.textContent === String(d)) as HTMLElement;
  /** そのセルが週の行の何列目か (0 = 日曜) */
  const columnOf = (cell: HTMLElement) => Array.from(cell.parentElement!.children).indexOf(cell);
  return { ...utils, weekdayRow, grid, weeks, dayCell, columnOf, onPressDate };
}

/** その月の日数と 1 日の曜日から、週の数と最初の週の空セルの数を求める (実装の関数は使わない) */
function expectedLayout(year: number, monthIndex: number) {
  const firstWeekday = new Date(year, monthIndex, 1).getDay();
  const days = new Date(year, monthIndex + 1, 0).getDate();
  return { firstWeekday, days, weekCount: Math.ceil((firstWeekday + days) / 7) };
}

describe("BulkRegisterCalendar — 7 日ずつの週の行", () => {
  it.each([
    ["2026年2月 (4 週)", 2026, 1, 4],
    ["2026年12月 (5 週)", 2026, 11, 5],
    ["2026年8月 (6 週)", 2026, 7, 6],
    ["2027年1月", 2027, 0, 6],
    ["2026年11月", 2026, 10, 5],
  ])("%s: 行の数・各行のセルが 7 つ・最初の週の空セルの数が合う", (_label, year, monthIndex, weekCount) => {
    const { weeks, dayCell, columnOf } = renderCalendar(new Date(year, monthIndex, 1));
    const layout = expectedLayout(year, monthIndex);
    expect(layout.weekCount).toBe(weekCount);
    expect(weeks()).toHaveLength(weekCount);
    for (const week of weeks()) expect(week.children).toHaveLength(7);
    // 最初の週の空セル (日付でない) の数 = 1 日の曜日
    const firstWeek = Array.from(weeks()[0]!.children);
    expect(firstWeek.filter((c) => c.tagName !== "BUTTON")).toHaveLength(layout.firstWeekday);
    expect(columnOf(dayCell(1))).toBe(layout.firstWeekday);
    // 全部の日付があり、すべての日が自分の曜日の列にいる
    for (let d = 1; d <= layout.days; d++) {
      expect(columnOf(dayCell(d)), `${d}日`).toBe(new Date(year, monthIndex, d).getDay());
    }
  });

  it("2026年12月: 12/5 は土曜の列、12/13 は日曜の列、12/31 は木曜の列", () => {
    const { dayCell, columnOf } = renderCalendar(new Date(2026, 11, 1));
    expect(columnOf(dayCell(5))).toBe(6);
    expect(columnOf(dayCell(13))).toBe(0);
    expect(columnOf(dayCell(31))).toBe(4);
  });

  it("最後の週は空セルで 7 つに揃える (2026年12月: 31 日が木曜なので空セルが 2 つ)", () => {
    const { weeks } = renderCalendar(new Date(2026, 11, 1));
    const last = Array.from(weeks().at(-1)!.children);
    expect(last).toHaveLength(7);
    expect(last.filter((c) => c.tagName !== "BUTTON")).toHaveLength(2);
  });

  it("週の行は横並び (flexDirection: row) で、日付のセル・空セルとも flex: 1", () => {
    const { weeks } = renderCalendar(new Date(2026, 11, 1));
    for (const week of weeks()) {
      expect(week.style.flexDirection).toBe("row");
      for (const cell of Array.from(week.children) as HTMLElement[]) {
        expect(cell.style.flex === "1" || cell.style.flexGrow === "1", cell.textContent ?? "空").toBe(true);
        // 幅を % で決めない (端数で 7 つ目が次の行に落ちる作りに戻さない)
        expect(cell.style.width).toBe("");
      }
    }
  });

  it("曜日の見出しは 7 つで、それぞれ flex: 1 (日付の列と同じ幅)", () => {
    const { weekdayRow } = renderCalendar(new Date(2026, 11, 1), { onPressWeekday: vi.fn() });
    expect(weekdayRow.style.flexDirection).toBe("row");
    const cells = Array.from(weekdayRow.children) as HTMLElement[];
    expect(cells).toHaveLength(7);
    for (const cell of cells) expect(cell.style.flex === "1" || cell.style.flexGrow === "1").toBe(true);
  });
});

describe("BulkRegisterCalendar — 選択・ドット・大会の帯は変わらない", () => {
  it("練習: 選択中の日付は選択状態になり、押すと onPressDate にその日付を渡す", () => {
    const { dayCell, onPressDate } = renderCalendar(new Date(2026, 11, 1), {
      selectedDates: ["2026-12-05", "2026-12-13"],
    });
    expect((rnPropsOf(dayCell(5)).accessibilityState as { selected?: boolean }).selected).toBe(true);
    expect((rnPropsOf(dayCell(13)).accessibilityState as { selected?: boolean }).selected).toBe(true);
    expect((rnPropsOf(dayCell(6)).accessibilityState as { selected?: boolean }).selected).toBe(false);
    fireEvent.click(dayCell(19));
    expect(onPressDate).toHaveBeenCalledWith("2026-12-19");
  });

  it("登録済みの練習・大会がある日にはそれぞれの色のドットが出る", () => {
    const existing: ExistingScheduleMap = {
      "2026-12-05": { practice: true, competition: false },
      "2026-12-13": { practice: true, competition: true },
    };
    const { dayCell } = renderCalendar(new Date(2026, 11, 1), { existing });
    const dotColors = (d: number) =>
      Array.from(dayCell(d).querySelectorAll("div"))
        .map((el) => (el as HTMLElement).style.backgroundColor)
        .filter(Boolean);
    const rgb = (hex: string) => {
      const n = parseInt(hex.slice(1), 16);
      return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
    };
    expect(dotColors(5)).toEqual([rgb(BULK_COLORS.practice.dot)]);
    expect(dotColors(13)).toEqual([rgb(BULK_COLORS.practice.dot), rgb(BULK_COLORS.competition.dot)]);
    expect(dotColors(6)).toEqual([]);
  });

  it("大会: 追加予定の大会 (12/5〜12/7 の 3 日) の日付は選択状態で、帯の色になる。週をまたいでも続く", () => {
    const drafts: CompetitionDraft[] = [
      { id: "d1", date: "2026-12-05", days: 3, title: "", place: "", poolType: 0, note: "", noteOpen: false },
    ];
    const { dayCell, columnOf } = renderCalendar(new Date(2026, 11, 1), { mode: "competition", drafts });
    for (const d of [5, 6, 7]) {
      expect((rnPropsOf(dayCell(d)).accessibilityState as { selected?: boolean }).selected, `${d}日`).toBe(true);
    }
    expect((rnPropsOf(dayCell(8)).accessibilityState as { selected?: boolean }).selected).toBe(false);
    // 12/5 は土曜の列 (週の終わり)、12/6 は次の週の日曜の列
    expect(columnOf(dayCell(5))).toBe(6);
    expect(columnOf(dayCell(6))).toBe(0);
  });
});
