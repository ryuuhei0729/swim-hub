// =============================================================================
// RecordFormScreen.longCourseStyleOptions.test.tsx
// =============================================================================
//
// 長水路の既定の種目 (2026-12-17): 一括入力の記録の編集画面 (RecordFormScreen) では、長水路の記録
// (record.pool_type = 1) の種目の選択肢から、長水路で行わない種目 (25m 種目・100m 個人メドレー) を外す。
// 今選んでいる種目は (古いデータで長水路の 25m などでも) 選択肢に残す。短水路の記録はすべて出す。
//
// 種目のドロップダウンはボタンの位置を measureInWindow で測ってから開く。jsdom の要素には
// measureInWindow が無いので、このファイルでだけ HTMLElement に足す。

import { fireEvent, render, waitFor } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { useRecordStore } from "@/stores/recordStore";
import { createWrapper, harness, resetRecordFormHarness } from "./recordFormScreenHarness";
import { RecordFormScreen } from "../RecordFormScreen";

// id は styles マスターと同じ (1 = 25m 自由形、2 = 50m 自由形、20 = 100m 個人メドレー、21 = 200m 個人メドレー)
const FR25 = { id: 1, name_jp: "25m自由形", name: "25m Freestyle", style: "Fr", distance: 25 };
const FR50 = { id: 2, name_jp: "50m自由形", name: "50m Freestyle", style: "Fr", distance: 50 };
const IM100 = { id: 20, name_jp: "100m個人メドレー", name: "100m IM", style: "IM", distance: 100 };
const IM200 = { id: 21, name_jp: "200m個人メドレー", name: "200m IM", style: "IM", distance: 200 };
const STYLES = [FR25, FR50, IM100, IM200];

function bulkRecord(styleId: number, poolType: number) {
  const style = STYLES.find((s) => s.id === styleId)!; // STYLES にある id だけを渡す
  return {
    id: "record-1",
    user_id: "user-1",
    competition_id: null,
    style_id: styleId,
    time: 30.5,
    note: null,
    is_relaying: false,
    reaction_time: null,
    pool_type: poolType,
    created_at: "2026-07-01T00:00:00Z",
    updated_at: "2026-07-01T00:00:00Z",
    competition: null,
    style,
    split_times: [],
  };
}

type Measurable = { measureInWindow?: (cb: (x: number, y: number, w: number, h: number) => void) => void };
const proto = HTMLElement.prototype as unknown as Measurable;

beforeAll(() => {
  proto.measureInWindow = (cb) => cb(0, 100, 300, 40);
});
afterAll(() => {
  delete proto.measureInWindow;
});

/**
 * 開いているドロップダウン (Modal) の選択肢の種目名。共有モックの Modal は visible のときだけ
 * props をそのまま持つ div を描くので、animationType の属性で見つける (閉じている大会の Modal は描かれない)
 */
function optionLabels(): string[] {
  const modals = Array.from(document.querySelectorAll('[animationtype="none"]'));
  return modals.flatMap((m) =>
    Array.from(m.querySelectorAll("button"))
      // 背面を押して閉じる Pressable (選択肢を包む外側の button) は数えない
      .filter((b) => b.querySelector("button") === null)
      .map((b) => (b.textContent ?? "").trim())
      .filter((label) => /^\d+m/.test(label)),
  );
}

async function openPicker(record: ReturnType<typeof bulkRecord>) {
  harness.records = [record];
  render(<RecordFormScreen />, { wrapper: createWrapper() });
  // 読み込み完了 (今の種目名がボタンに出る) を待ってから開く
  const before = await waitFor(() => {
    const labels = Array.from(document.querySelectorAll("button"))
      .map((b) => (b.textContent ?? "").trim())
      .filter((l) => /\d+m/.test(l));
    expect(labels.length).toBeGreaterThan(0);
    return labels;
  });
  const pickerButton = Array.from(document.querySelectorAll("button")).find(
    (b) => (b.textContent ?? "").trim() === before[0],
  )!; // 直前の waitFor で 1 つ以上あることを確かめた
  fireEvent.click(pickerButton);
  return before[0]!; // 同上
}

describe("RecordFormScreen — 長水路の記録の種目の選択肢 (長水路の既定の種目)", () => {
  beforeEach(() => {
    useRecordStore.getState().reset();
    resetRecordFormHarness();
    harness.competitions = [];
    harness.routeParams.recordId = "record-1";
    harness.getStyles.mockResolvedValue(STYLES);
  });

  it("短水路の記録では、すべての種目が選択肢に出る", async () => {
    await openPicker(bulkRecord(FR50.id, 0));
    await waitFor(() => expect(optionLabels()).toHaveLength(STYLES.length));
  });

  it("長水路の記録では、25m 種目と 100m 個人メドレーが選択肢から外れる (50m 自由形・200m 個人メドレーは残る)", async () => {
    await openPicker(bulkRecord(FR50.id, 1));
    // 選択肢は 2 つ (50m 自由形・200m 個人メドレー)
    await waitFor(() => expect(optionLabels()).toHaveLength(2));
    const labels = optionLabels();
    expect(labels.some((l) => l.startsWith("25m"))).toBe(false);
    expect(labels.some((l) => l.startsWith("100m"))).toBe(false);
    expect(labels.some((l) => l.startsWith("50m"))).toBe(true);
    expect(labels.some((l) => l.startsWith("200m"))).toBe(true);
  });

  it("長水路の記録で今選んでいる種目が 25m 自由形 (古いデータ) なら、その種目は選択肢に残る (100m 個人メドレーは外れる)", async () => {
    await openPicker(bulkRecord(FR25.id, 1));
    // 選択肢は 3 つ (今の 25m 自由形・50m 自由形・200m 個人メドレー)
    await waitFor(() => expect(optionLabels()).toHaveLength(3));
    const labels = optionLabels();
    expect(labels.filter((l) => l.startsWith("25m"))).toHaveLength(1);
    expect(labels.some((l) => l.startsWith("100m"))).toBe(false);
  });
});
