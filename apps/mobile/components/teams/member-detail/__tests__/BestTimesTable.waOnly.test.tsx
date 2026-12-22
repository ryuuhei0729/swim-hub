// ベストタイム表 (チームのメンバー詳細) の「点数化」は WAポイント固定
// (2026-12-22 ユーザー指定で、日本記録基準・区分記録基準の選択を廃止)。
// 期待値は独立に計算した値: 短水路・男子・100m自由形の WA 基準 44.84 に対し 54.97
//   → floor(1000×(44.84/54.97)³) = 542 (日本記録基準なら 594 だった)

import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import type { BestTime } from "@apps/shared/types/ui";
import { BestTimesTable } from "../BestTimesTable";

const bestTime = {
  id: "md-wa-only-1",
  time: 54.97,
  created_at: "2025-01-01T00:00:00.000Z",
  pool_type: 0,
  is_relaying: false,
  style: { name_jp: "100m自由形", distance: 100 },
} as BestTime;

describe("BestTimesTable (member-detail) — 点数化は WAポイント固定", () => {
  it("点数化を押すと WAポイントが出て、下に基準や年齢区分の選択肢は出ない", () => {
    const { container } = render(<BestTimesTable bestTimes={[bestTime]} gender={0} />);
    const toggle = container.querySelector('[testid="member-detail-best-times-wa-points-toggle"]');
    expect(toggle).not.toBeNull();
    fireEvent.click(toggle as HTMLElement);

    expect(screen.getByText("542")).toBeTruthy();
    expect(screen.queryByText("594")).toBeNull();
    expect(container.querySelector('[testid^="member-detail-best-times-compare-metric"]')).toBeNull();
    expect(container.querySelector('[testid^="member-detail-best-times-age-category"]')).toBeNull();
    expect(screen.queryByText("日本記録基準")).toBeNull();
  });
});
