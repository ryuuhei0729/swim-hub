/**
 * PracticeShareCard (web) — 総距離・総セット数 (PRA-44)
 *
 * 回帰テストの NG: 練習の共有カードに「総距離」「総セット数」が出ていなかった。
 * practice.modal.totalDistance / totalSets の文言 (ja・en) と、渡された totalDistance・totalSets の値が出る。
 */
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import ja from "@apps/shared/messages/ja.json";
import en from "@apps/shared/messages/en.json";
import { renderWithI18n } from "../../utils/render";
import { PracticeShareCard } from "@/components/share/PracticeShareCard";
import type { PracticeShareData } from "@/components/share/types";

const data = (overrides: Partial<PracticeShareData> = {}): PracticeShareData => ({
  date: "2026年12月1日(火)",
  title: "朝練",
  menuItems: [{ style: "Fr", category: "Swim", distance: 100, repCount: 4, setCount: 2, circle: 90 }],
  totalDistance: 2350,
  totalSets: 7,
  userName: "山田太郎",
  ...overrides,
});

describe("PracticeShareCard (web) — 総距離・総セット数 (PRA-44)", () => {
  it.each([
    ["ja", ja],
    ["en", en],
  ] as const)("%s: 「総距離」に totalDistance (m 付き)、「総セット数」に totalSets が出る", (locale, messages) => {
    renderWithI18n(<PracticeShareCard data={data()} />, { locale });
    expect(screen.getByText(messages.practice.modal.totalDistance)).toBeTruthy();
    expect(screen.getByText(messages.practice.modal.totalSets)).toBeTruthy();
    expect(screen.getByText("2350m")).toBeTruthy();
    expect(screen.getByText("7")).toBeTruthy();
  });

  it("総距離 0 でも 0m と出る", () => {
    renderWithI18n(<PracticeShareCard data={data({ totalDistance: 0, totalSets: 0, menuItems: [] })} />);
    expect(screen.getByText("0m")).toBeTruthy();
  });
});
