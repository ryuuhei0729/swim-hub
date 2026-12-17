// =============================================================================
// practiceTimeFormScreenHarness.tsx
// PracticeTimeFormScreen (練習のタイム入力画面) を render するテストの共通モック。
// QA (Evaluator) が所有するテスト支援コード。
// =============================================================================
//
// このファイルを import するだけで、下記モジュールが vi.mock される。
// 画面ごとに差し替えたい値は `harness` のプロパティを書き換える。
//
//   react-native                Platform を iOS に固定し、InputAccessoryView (iOS のアクセサリバー) を
//                               子をそのまま描画するものにする。TextInput は WiredTextInput
//                               (onChangeText / onKeyPress / onFocus / onBlur を DOM のイベントに結線)
//   @react-navigation/native    useRoute (harness.params) / useNavigation (harness.navigation。参照は固定) /
//                               usePreventRemove (harness.preventRemove に最新の値を残す)
//   @/contexts/AuthProvider     useAuth → { subscription: harness.subscription } (null = Free)
//   @/stores/practiceTimeStore  setTimes = harness.saveTimes (保存でストアに渡したタイム)、currentMenuId = "menu-1"
//   @/hooks/useSafeInsets       すべて 0
//
// 🚨 テストファイル側で上記モジュールを vi.mock し直してはいけない (ハーネスの import 時に上書きされ、
//    黙って無効になる)。挙動を変えたいときは harness にプロパティを足す。
//
// このファイルは `import { PracticeTimeFormScreen } from "../PracticeTimeFormScreen"` より前に import し、
// 各ファイルの beforeEach で resetPracticeTimeFormHarness() を呼ぶ。

import React from "react";
import { vi } from "vitest";

const harness = vi.hoisted(() => {
  const goBack = vi.fn();
  const dispatch = vi.fn();
  const setOptions = vi.fn();
  return {
    /** useRoute().params (setCount / repCount / initialTimes など) */
    params: {} as Record<string, unknown>,
    /** useAuth().subscription。null で Free */
    subscription: null as unknown,
    /** 保存で practiceTimeStore.setTimes(menuId, times) に渡した値 */
    saveTimes: vi.fn(),
    goBack,
    dispatch,
    setOptions,
    navigation: { goBack, dispatch, setOptions },
    preventRemove: null as null | {
      prevent: boolean;
      callback: (e: { data: { action: unknown } }) => void;
    },
  };
});

vi.mock("react-native", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const { WiredTextInput } = await import("@/__tests__/helpers/wiredTextInput");
  return {
    ...actual,
    Platform: { OS: "ios", select: (obj: { ios?: unknown; default?: unknown }) => obj.ios ?? obj.default },
    InputAccessoryView: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    TextInput: WiredTextInput,
  };
});

vi.mock("@react-navigation/native", () => ({
  useRoute: () => ({ params: harness.params }),
  useNavigation: () => harness.navigation,
  usePreventRemove: (prevent: boolean, callback: (e: { data: { action: unknown } }) => void) => {
    harness.preventRemove = { prevent, callback };
  },
}));

vi.mock("@/contexts/AuthProvider", () => ({
  useAuth: () => ({ subscription: harness.subscription }),
}));

vi.mock("@/stores/practiceTimeStore", () => ({
  usePracticeTimeStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({ setTimes: harness.saveTimes, currentMenuId: "menu-1" }),
}));

vi.mock("@/hooks/useSafeInsets", () => ({
  useSafeInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

export { harness };

export function resetPracticeTimeFormHarness() {
  harness.params = {};
  harness.subscription = null;
  harness.preventRemove = null;
}
