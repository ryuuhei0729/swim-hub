// =============================================================================
// wiredTextInput.tsx
// 文字入力を再現するための TextInput。QA (Evaluator) が所有するテスト支援コード。
// =============================================================================
//
// 共有モック (__mocks__/react-native.ts) の TextInput は onChangeText / onBlur / onFocus を
// DOM のイベントに結線していないので、fireEvent.change で入力しても画面の state が変わらない。
// これまでは各テストファイルが同じ結線を毎回コピーしていた。新しく書くテストはこれを使う。
//
//   vi.mock("react-native", async () => {
//     const actual = await vi.importActual<Record<string, unknown>>("react-native");
//     const { WiredTextInput } = await import("@/__tests__/helpers/wiredTextInput");
//     return { ...actual, TextInput: WiredTextInput };
//   });
//
// 渡した props:
//   - onChangeText ← fireEvent.change(input, { target: { value } })
//   - onBlur / onFocus ← fireEvent.blur / fireEvent.focus
//   - onSelectionChange ← fireEvent.select(input) (input.setSelectionRange の後)
//   - onKeyPress ← fireEvent.keyDown(input, { key }) ({ nativeEvent: { key } } に変換)
//   - testID → data-testid、accessibilityLabel → aria-label、editable={false} → readOnly
//   - それ以外の props (placeholder・keyboardType・returnKeyType・maxLength など) は、共有モックと同じく
//     そのまま input に渡す (getAttribute("returnKeyType") などで読める)。RN の props は rnPropsOf でも読める
//   - ref は DOM の input に付く (focus() を呼ぶ実装がそのまま動く)

import React from "react";

type WiredTextInputProps = {
  onChangeText?: (text: string) => void;
  onBlur?: () => void;
  onFocus?: () => void;
  onKeyPress?: (e: { nativeEvent: { key: string } }) => void;
  onSelectionChange?: (e: { nativeEvent: { selection: { start: number; end: number } } }) => void;
  value?: string;
  testID?: string;
  accessibilityLabel?: string;
  editable?: boolean;
  ref?: React.Ref<HTMLInputElement>;
} & Record<string, unknown>;

export const WiredTextInput = ({
  onChangeText,
  onBlur,
  onFocus,
  onKeyPress,
  onSelectionChange,
  value,
  testID,
  accessibilityLabel,
  editable,
  ref,
  ...rest
}: WiredTextInputProps) =>
  React.createElement("input", {
    type: "text",
    ...rest,
    ref,
    value: value ?? "",
    "aria-label": accessibilityLabel,
    readOnly: editable === false,
    ...(typeof testID === "string" ? { "data-testid": testID } : {}),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChangeText?.(e.target.value),
    onBlur: () => onBlur?.(),
    onFocus: () => onFocus?.(),
    onSelect: (e: React.SyntheticEvent<HTMLInputElement>) =>
      onSelectionChange?.({
        nativeEvent: {
          selection: { start: e.currentTarget.selectionStart ?? 0, end: e.currentTarget.selectionEnd ?? 0 },
        },
      }),
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => onKeyPress?.({ nativeEvent: { key: e.key } }),
  });
