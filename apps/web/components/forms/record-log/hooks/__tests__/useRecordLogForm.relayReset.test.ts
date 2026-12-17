// @vitest-environment jsdom
/**
 * useRecordLogForm — 記録行の種目を、引き継ぎ (リレー) の無い種目に変えたら isRelaying を戻す (CMP-18 web)
 *
 * 回帰テストの NG: 50m 自由形でリレー (引き継ぎ) をオンにしてから 100m 背泳ぎに変えると、スイッチは消えるのに
 * isRelaying=true のまま保存され「R」が付いた。引き継ぎの可否は utils/swimStyle の canStyleRelay
 * (自由形 25〜200m、平泳ぎ・バタフライ 25〜100m。背泳ぎ・個人メドレーは無し)。
 */
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { StyleOption } from "@/components/forms/record-log/types";
import { useRecordLogForm } from "@/components/forms/record-log/hooks/useRecordLogForm";

// id は styles マスターと同じ (1-7 自由形, 8-11 平泳ぎ, 12-15 背泳ぎ, 16-19 バタフライ, 20-22 個人メドレー)
const styles: StyleOption[] = [
  { id: 2, nameJp: "50m自由形", distance: 50 },
  { id: 5, nameJp: "400m自由形", distance: 400 },
  { id: 9, nameJp: "50m平泳ぎ", distance: 50 },
  { id: 14, nameJp: "100m背泳ぎ", distance: 100 },
  { id: 19, nameJp: "200mバタフライ", distance: 200 },
  { id: 20, nameJp: "100m個人メドレー", distance: 100 },
];

function setupRelayOn() {
  const hook = renderHook(() => useRecordLogForm({ isOpen: true, editData: null, entryDataList: [], styles }));
  act(() => hook.result.current.handleStyleChange(0, "2"));
  act(() => hook.result.current.handleToggleRelaying(0, true));
  expect(hook.result.current.formDataList[0]!.isRelaying).toBe(true);
  return hook;
}

describe("useRecordLogForm — 引き継ぎの無い種目に変えたら isRelaying を戻す (CMP-18)", () => {
  it.each([
    ["14", "100m背泳ぎ"],
    ["20", "100m個人メドレー"],
    ["5", "400m自由形"],
    ["19", "200mバタフライ"],
  ])("50m 自由形でオン → %s (%s) に変えると false", (styleId) => {
    const { result } = setupRelayOn();
    act(() => result.current.handleStyleChange(0, styleId));
    expect(result.current.formDataList[0]!.styleId).toBe(styleId);
    expect(result.current.formDataList[0]!.isRelaying).toBe(false);
  });

  it("種目を未選択 ('') に戻したときも false", () => {
    const { result } = setupRelayOn();
    act(() => result.current.handleStyleChange(0, ""));
    expect(result.current.formDataList[0]!.isRelaying).toBe(false);
  });

  it("対照: 引き継ぎのある種目 (50m 平泳ぎ) に変えたときはオンのまま", () => {
    const { result } = setupRelayOn();
    act(() => result.current.handleStyleChange(0, "9"));
    expect(result.current.formDataList[0]!.isRelaying).toBe(true);
  });
});
