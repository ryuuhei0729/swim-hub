/**
 * transformScanResultToMenus — AI 読み取り結果を web の代理入力フォームの形にする
 * (種目ごとのまとめ方・直したタイムの反映は shared の buildScanMenuDrafts と同じ)
 */
import { describe, expect, it } from "vitest";
import { transformScanResultToMenus, type GeminiScanResult } from "@/utils/ocrTransform";

const scan: GeminiScanResult = {
  menu: { distance: 100, repCount: 2, setCount: 2, circle: 90, description: "メイン" },
  swimmers: [
    { no: 1, name: "田中", style: "Fr", times: [61.2, null, 62.0, 0] },
    { no: 2, name: "鈴木", style: "Ba", times: [70, 71, 72, 73] },
    { no: 3, name: "未割当", style: "Fr", times: [60, 60, 60, 60] },
  ],
};
const members = [
  { id: "m-1", user_id: "u-1", users: { id: "u-1", name: "田中" } },
  { id: "m-2", user_id: "u-2", users: { id: "u-2", name: "鈴木" } },
];

describe("transformScanResultToMenus", () => {
  it("種目ごとにまとめ、割り当てたメンバーのタイムをセット×本数に並べる (直したタイムを優先、空欄・0 は除く)", () => {
    const menus = transformScanResultToMenus(scan, { 1: "u-1", 2: "u-2" }, members, { "1-1": 61.5 });

    expect(menus.map((m) => m.style)).toEqual(["Fr", "Ba"]);
    const fr = menus[0]!;
    expect(fr).toMatchObject({ distance: 100, reps: 2, sets: 2, circleMin: 1, circleSec: 30, note: "メイン" });
    expect(fr.targetUserIds).toEqual(["u-1"]);
    expect(fr.times).toEqual([
      {
        memberId: "m-1",
        times: [
          { setNumber: 1, repNumber: 1, time: 61.2, displayValue: expect.any(String) },
          { setNumber: 1, repNumber: 2, time: 61.5, displayValue: expect.any(String) },
          { setNumber: 2, repNumber: 1, time: 62.0, displayValue: expect.any(String) },
        ],
      },
    ]);
    expect(menus[1]!.times[0]!.times).toHaveLength(4);
  });

  it("サークルが読めなければ空欄", () => {
    const [menu] = transformScanResultToMenus({ ...scan, menu: { ...scan.menu, circle: null } }, {}, members, {});
    expect(menu).toMatchObject({ circleMin: "", circleSec: "", targetUserIds: [], times: [] });
  });
});
