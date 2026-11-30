// =============================================================================
// セグメントスイッチ (components/ui/SegmentedSwitch.tsx) を使う部品のテスト用ヘルパー
// =============================================================================
//
// 距離・種目・泳法のスイッチ (StyleChipSelector / StyleCategoryChips / DistanceChips) と
// SegmentedSwitch 自身のテストで共有する。各ファイルに同じ判定をコピーしないこと。
//
// RN モック (__mocks__/react-native.ts) の事情:
//   - Pressable / View の `testID` は DOM 属性 `testid` になる (data-testid ではない)。
//     TextInput だけは data-testid になる
//   - `accessibilityState` などオブジェクトの props は DOM 属性に出ない。モックは props を
//     そのまま DOM 要素へ spread しているので、React が要素に持たせている props から読む
//   - 共通モックの TextInput は DOM の change を onChangeText に渡さない。
//     入力は `changeRnText` で onChangeText を直接呼ぶ (react-native を vi.mock し直さない)
//
// トートロジー防止: 色は SegmentedSwitch.tsx の styles から読まず、リテラルで書く。

import { act } from "@testing-library/react";

/** 選択中 (primary = 距離・種目のスイッチ) の背景 #2563EB */
export const PRIMARY_SELECTED_BG = "rgb(37, 99, 235)";
/** 選択中 (raised = ランキング) の背景 #FFFFFF */
export const RAISED_SELECTED_BG = "rgb(255, 255, 255)";
/** 枠 (SwitchTrack) のグレー #F3F4F6 (web の bg-gray-100 と同じ) */
export const TRACK_BG = "rgb(243, 244, 246)";

/** testID (DOM 属性 testid) で引く */
export function getByTid(id: string, root: ParentNode = document): HTMLElement {
  const el = root.querySelector<HTMLElement>(`[testid="${id}"]`);
  if (!el) throw new Error(`testid="${id}" が見つからない`);
  return el;
}

/** React が DOM 要素に持たせている props (RN モックが spread した RN の props) */
export function rnPropsOf(el: Element): Record<string, unknown> {
  const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
  if (!key) throw new Error("React の props が見つからない (React の内部キー名が変わった?)");
  return (el as unknown as Record<string, Record<string, unknown>>)[key]!;
}

/** accessibilityState.selected (読み上げで「選択中」と伝わるか) */
export function a11ySelected(el: Element): boolean | undefined {
  const state = rnPropsOf(el).accessibilityState as { selected?: boolean } | undefined;
  return state?.selected;
}

/** 青地 (primary の選択中) か */
export const isPrimaryBlue = (el: HTMLElement) => el.style.backgroundColor === PRIMARY_SELECTED_BG;

/** グレーの枠 (SwitchTrack の View) か */
export const isSwitchTrack = (el: HTMLElement | null) => el?.style.backgroundColor === TRACK_BG;

/** 項目 (Pressable) を含むグレーの枠。直接の親が枠でなければ例外 */
export function trackOf(item: HTMLElement): HTMLElement {
  const parent = item.parentElement;
  if (!parent || !isSwitchTrack(parent)) {
    throw new Error(`項目 "${item.textContent}" の直接の親がグレーの枠 (SwitchTrack) でない`);
  }
  return parent;
}

/** 枠の中の項目 (Pressable = button) */
export const itemsIn = (track: HTMLElement) =>
  Array.from(track.children).filter((c): c is HTMLButtonElement => c.tagName === "BUTTON");

/** 項目の文字 (Text = span) の色 */
export const textColorOf = (item: HTMLElement) =>
  item.querySelector<HTMLElement>("span")?.style.color ?? "";

/** RN の TextInput (モックでは input) に文字を入れる */
export function changeRnText(input: Element, text: string) {
  const onChangeText = rnPropsOf(input).onChangeText as ((t: string) => void) | undefined;
  if (!onChangeText) throw new Error("onChangeText が渡っていない");
  act(() => onChangeText(text));
}
