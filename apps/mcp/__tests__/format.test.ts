/**
 * apps/mcp/src/format/ — 種目ラベルと水路ラベル (完了条件 A2 の表示規約)
 *
 * 仕様: docs/specs/mcp-server.md 4章「種目は `100m Br`、タイムは formatTime の形式 (`1:02.34`・`31.20`)」
 * PM 指定: apps/mcp/src/format/ に種目ラベル・水路ラベル (`短水路`/`長水路`)。タイムは shared の formatTime を使う。
 *
 * 前提にする API (★ QA が決めた名前。Developer と合わせる):
 *   ★ formatEventLabel(style: string, distance: number): string   … 公式略称 (Fr/Br/Ba/Fly/IM) と距離
 *   ★ formatPoolLabel(poolType: number): string                   … 0 = 短水路、1 = 長水路
 *   どちらも apps/mcp/src/format/index.ts から export する
 * 文字列は厳密一致で見る (部分一致だと "100m Br" が "1100m Br" の中でも通る)。
 */
import { describe, expect, it } from "vitest";

import { formatEventLabel, formatPoolLabel } from "../src/format";

describe("formatEventLabel", () => {
  it.each([
    ["Fr", 50, "50m Fr"],
    ["Br", 100, "100m Br"],
    ["Ba", 25, "25m Ba"],
    ["Fly", 200, "200m Fly"],
    ["IM", 400, "400m IM"],
    ["Fr", 1500, "1500m Fr"],
  ])("%s × %i → %s", (style, distance, expected) => {
    expect(formatEventLabel(style, distance)).toBe(expected);
  });

  it("旧データの小文字の種目コード (fr) も公式略称で出す (toStyleCode で正規化)", () => {
    expect(formatEventLabel("fr", 100)).toBe("100m Fr");
    expect(formatEventLabel("im", 200)).toBe("200m IM");
  });
});

describe("formatPoolLabel", () => {
  it("0 は短水路、1 は長水路", () => {
    expect(formatPoolLabel(0)).toBe("短水路");
    expect(formatPoolLabel(1)).toBe("長水路");
  });
});
