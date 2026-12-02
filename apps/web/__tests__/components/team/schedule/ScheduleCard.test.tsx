/**
 * 予定カード (ScheduleCard) の日付ブロック: 日の数字と曜日、土曜=青 / 日曜=赤。
 * 種類 (練習 / 大会) は左端の色帯の色で分ける。
 */
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { renderWithI18n as render, screen, within } from "@/__tests__/helpers/teamQueryTestUtils";
import ScheduleCard from "@/components/team/schedule/ScheduleCard";

function renderCard(date: string, kind: "practice" | "competition" = "practice") {
  render(
    <ScheduleCard kind={kind} date={date} title="T" onOpen={vi.fn()} ariaLabel="card" testId="card" />,
  );
  return screen.getByTestId("card");
}

describe("ScheduleCard の日付ブロック", () => {
  it.each([
    ["2099-03-07", "7", "土", "text-blue-500"],
    ["2099-03-08", "8", "日", "text-red-500"],
    ["2099-03-09", "9", "月", "text-gray-500"],
  ])("%s は %s日・%s (%s)", (date, day, weekday, colorClass) => {
    const card = renderCard(date);
    expect(within(card).getByText(day)).toBeInTheDocument();
    expect(within(card).getByText(weekday).className).toContain(colorClass);
  });

  it("日付が不正でも落ちず「-」を出す", () => {
    const card = renderCard("not-a-date");
    expect(within(card).getByText("-")).toBeInTheDocument();
  });

  it("練習は緑・大会は青の色帯", () => {
    expect(renderCard("2099-03-09", "practice").className).toContain("border-l-emerald-500");
  });

  it("大会は青の色帯", () => {
    expect(renderCard("2099-03-09", "competition").className).toContain("border-l-blue-500");
  });
});
