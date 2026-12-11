// QA Phase B: チーム代理入力の保存補助ロジックの観点検証。
// 画面内インラインのリレー split の leg 変換を
// 同等の純粋関数として再現し、境界・曖昧性を明示的に検証する。
// 注: 実装コードをコピーした assertion (トートロジー) を避けるため、期待値は手計算で固定する。
import { describe, it, expect } from "vitest";
import { getRelayLegBoundaries } from "../teamRecordBulk/relayEvents";

// ---- リレー split の leg 変換 (TeamRecordBulkFormScreen handleSubmit より) ----
// relaySplitTimes(全体距離) を各 leg の保存用 split(leg内距離) に変換する。
function convertRelaySplitsForLeg(
  relayEventId: Parameters<typeof getRelayLegBoundaries>[0],
  legIdx: number,
  relaySplits: { distance: number; splitTime: number }[],
): { distance: number; splitTime: number }[] {
  const legBoundaries = getRelayLegBoundaries(relayEventId);
  const legLow = legIdx === 0 ? 0 : legBoundaries[legIdx - 1]!; // legBoundaries は呼び出し元で常に legIdx と対応する長さを持つ設計
  const legHigh = legBoundaries[legIdx]!; // 同上
  return relaySplits
    .filter((st) => st.distance > legLow && st.distance <= legHigh)
    .map((st) => ({ ...st, distance: legIdx === 0 ? st.distance : st.distance - legLow }));
}

describe("[saveLogic] リレー split → leg 変換", () => {
  const splits4x100 = [
    { distance: 100, splitTime: 57.0 }, // leg0
    { distance: 200, splitTime: 115.5 }, // leg1
    { distance: 300, splitTime: 173.0 }, // leg2
    { distance: 400, splitTime: 230.0 }, // leg3
  ];

  it("leg0: (0,100] の split を全体距離のまま保存 (offset 0)", () => {
    expect(convertRelaySplitsForLeg("relay_4x100_free", 0, splits4x100)).toEqual([
      { distance: 100, splitTime: 57.0 },
    ]);
  });

  it("leg1: (100,200] の split を leg内距離 (=100) に変換", () => {
    expect(convertRelaySplitsForLeg("relay_4x100_free", 1, splits4x100)).toEqual([
      { distance: 100, splitTime: 115.5 },
    ]);
  });

  it("leg3: (300,400] の split を leg内距離 (=100) に変換", () => {
    expect(convertRelaySplitsForLeg("relay_4x100_free", 3, splits4x100)).toEqual([
      { distance: 100, splitTime: 230.0 },
    ]);
  });

  it("leg境界の片側開区間: distance === legLow は除外、distance === legHigh は含む", () => {
    // leg1 の境界は (100, 200]。distance=100 は除外、distance=200 は含む。
    const boundary = [
      { distance: 100, splitTime: 57.0 },
      { distance: 200, splitTime: 115.5 },
    ];
    expect(convertRelaySplitsForLeg("relay_4x100_free", 1, boundary)).toEqual([
      { distance: 100, splitTime: 115.5 },
    ]);
  });

  it("4x200 leg2: (400,600] → leg内距離 (-400)", () => {
    const s = [{ distance: 425, splitTime: 250.0 }, { distance: 600, splitTime: 347.0 }];
    expect(convertRelaySplitsForLeg("relay_4x200_free", 2, s)).toEqual([
      { distance: 25, splitTime: 250.0 },
      { distance: 200, splitTime: 347.0 },
    ]);
  });
});

