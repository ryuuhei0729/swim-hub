// =============================================================================
// BestTimesTable.pointsInfoIcon.test.tsx (apps/mobile/components/teams/member-detail)
// =============================================================================
// 「点数化」の横の info アイコン (`member-detail-best-times-wa-info`) をタップすると、
// WAポイントの説明 (`teams.waPointsCompare.infoAriaLabel` / `infoTooltip`。WaPointsInfoTooltip の既定) が出る。
// 点数は WAポイント固定 (2026-12-22 に日本記録基準・区分記録基準の選択を廃止) なので、
// 基準を問わない一般的な説明 (旧 pointsInfo) はやめて WA の説明に戻した。
// react-i18next は `apps/mobile/vitest.setup.ts` のグローバルモックが実際の ja.json を解決する。
// =============================================================================

import React from "react";
import { render, fireEvent } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import type { BestTime } from "@apps/shared/types/ui";
import { BestTimesTable } from "../BestTimesTable";
import jaMessages from "@apps/shared/messages/ja.json";

const EXPECTED_ARIA_LABEL = jaMessages.teams.waPointsCompare.infoAriaLabel;
const EXPECTED_TOOLTIP_TEXT = jaMessages.teams.waPointsCompare.infoTooltip;

function getByRawTestId(container: HTMLElement, testId: string): HTMLElement {
  const el = container.querySelector(`[testid="${testId}"]`);
  if (!el) throw new Error(`testid="${testId}" の要素が見つかりません`);
  return el as HTMLElement;
}

// `WaPointsInfoTooltip` (mobile) はタップで開く `CenterModal` の中に
// `<Text>{ariaLabel}</Text>` → `<Text>{tooltipText}</Text>` の順で描画する
// (`components/ui/__tests__/WaPointsInfoTooltip.test.tsx` の [V-TOOLTIP-06] と同じ手法)。
// ただし本ファイルはテーブル全体 (タブ「ALL」等、他にも多数の span を含む) を描画するため、
// `WaPointsInfoTooltip.test.tsx` のようにコンテナ全体から span を拾うと無関係な要素を
// 誤取得する。`CenterModal` の `<Modal animationType="none">` はこのリポジトリの DOM モックでは
// `animationtype="none"` 属性としてそのまま転記される (`transparent`/`statusBarTranslucent` は
// 値が boolean のため非標準属性として黙って落とされ、DOM 上には現れない)。これを目印に
// モーダルの subtree だけに絞り込む。
function getTitleAndBodySpans(container: HTMLElement): { titleEl?: Element; bodyEl?: Element } {
  const modal = container.querySelector('[animationtype="none"]');
  if (!modal) return {};
  const contentSpans = Array.from(modal.querySelectorAll("span")).filter(
    (el) => !el.hasAttribute("data-testid"),
  );
  return { titleEl: contentSpans[0], bodyEl: contentSpans[1] };
}

let idCounter = 0;
const buildBestTime = (overrides: Partial<BestTime> & { style: BestTime["style"] }): BestTime => {
  idCounter += 1;
  return {
    id: `pi-rec-${idCounter}`,
    time: 30.0,
    created_at: "2025-01-01T00:00:00.000Z",
    pool_type: 0,
    is_relaying: false,
    ...overrides,
  } as BestTime;
};

const FR100 = { name_jp: "100m自由形", distance: 100 };

describe("BestTimesTable (member-detail) - WAポイントトグル横の info アイコン", () => {
  it("[V-PI-01/02] info アイコンをタップすると、ポップアップのタイトル/本文が WAポイントの説明 (teams.waPointsCompare) になる", () => {
    const bestTimes = [buildBestTime({ time: 54.97, style: FR100 })];
    const { container } = render(<BestTimesTable bestTimes={bestTimes} gender={0} />);

    fireEvent.click(getByRawTestId(container, "member-detail-best-times-wa-info"));

    const { titleEl, bodyEl } = getTitleAndBodySpans(container);
    expect(titleEl).toBeTruthy();
    expect(bodyEl).toBeTruthy();

    expect(titleEl!.textContent).toBe(EXPECTED_ARIA_LABEL);
    expect(bodyEl!.textContent).toBe(EXPECTED_TOOLTIP_TEXT);

    expect(bodyEl!.textContent).toContain("World Aquatics");
  });
});
