/**
 * ベストタイム表の点数は WAポイント固定 (2026-12-22 ユーザー指定で、日本記録基準・区分記録基準の選択を廃止)。
 * マイページ版とメンバー詳細版は同じ契約なので describe.each で両方に通す。
 *
 * 期待値は 1000×(基準タイム÷記録)³ を独立に計算した値: 短水路・男子・100m自由形の
 * WA 基準 44.84 に対し 60.00 → floor(1000×(44.84/60)³) = 417
 */
import React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import { describe, expect, it } from "vitest";

import ProfileBestTimesTable, { type BestTime } from "../../components/profile/BestTimesTable";
import { BestTimesTable as MemberDetailBestTimesTable } from "../../components/member-detail/BestTimesTable";
import jaMessages from "@apps/shared/messages/ja.json";

type TableComponent = (props: { bestTimes: BestTime[]; gender?: number }) => React.ReactElement | null;

const VARIANTS = [
  {
    screen: "profile (マイページ)",
    Table: ProfileBestTimesTable as TableComponent,
    prefix: "best-times",
  },
  {
    screen: "member-detail (メンバー詳細)",
    // member-detail 版の BestTime 型は profile 版と別定義だが、テーブルが読むフィールドは同じ
    Table: MemberDetailBestTimesTable as unknown as TableComponent,
    prefix: "member-detail-best-times",
  },
];

const bestTime: BestTime = {
  id: "record-1",
  time: 60.0,
  created_at: "2020-01-01T00:00:00.000Z",
  pool_type: 0,
  is_relaying: false,
  style: { name_jp: "100m自由形", distance: 100 },
  competition: { title: "テスト大会", date: "2020-01-01" },
};

describe.each(VARIANTS)("BestTimesTable $screen — 点数は WAポイント固定", ({ Table, prefix }) => {
  it("点数化を押すと WAポイントが出て、基準や年齢区分を選ぶ欄は出ない", async () => {
    render(
      <NextIntlClientProvider locale="ja" messages={jaMessages as unknown as AbstractIntlMessages}>
        <Table bestTimes={[bestTime]} gender={0} />
      </NextIntlClientProvider>,
    );
    await userEvent.click(screen.getByTestId(`${prefix}-wa-points-toggle`));

    expect(screen.getByTestId(`${prefix}-cell-Fr-100`)).toHaveTextContent("417");
    expect(screen.queryByTestId(`${prefix}-compare-metric-select`)).toBeNull();
    expect(screen.queryByTestId(`${prefix}-age-category-select`)).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByText("日本記録基準")).toBeNull();
  });
});
