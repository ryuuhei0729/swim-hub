import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  type KeyboardAvoidingViewProps,
  type LayoutChangeEvent,
  type View,
  type ViewInstance,
} from "react-native";
import { KeyboardAvoidingView as KeyboardControllerAvoidingView } from "react-native-keyboard-controller";
import { useKeyboardAvoidingBehavior } from "@/hooks/useKeyboardAvoidingBehavior";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useSafeInsets } from "@/hooks/useSafeInsets";

export interface FormKeyboardAvoidingViewProps
  extends Omit<KeyboardAvoidingViewProps, "behavior" | "keyboardVerticalOffset"> {
  /**
   * この KeyboardAvoidingView がネイティブヘッダー (react-navigation の
   * `headerShown: true`) を持つ画面の直下にあるか。既定 true (フォーム画面は全て該当)。
   *
   * `<Modal>` 配下 (CenterModal/SlideUpModal 等) はネイティブヘッダーを持たない独立した
   * ウィンドウのため false を渡すこと。詳細は `useKeyboardAvoidingBehavior` を参照。
   */
  hasNativeHeader?: boolean;
}

/** 画面遷移のアニメーションが落ち着いてから測り直すまでの時間 (Android) */
const ANDROID_REMEASURE_DELAY_MS = 500;

/**
 * フォーム画面・モーダルで使う KeyboardAvoidingView の唯一の定義元。
 * `behavior`/`keyboardVerticalOffset` の判定ロジックは `useKeyboardAvoidingBehavior` に集約し、
 * 個々の画面・コンポーネントには一切コピペしない。
 *
 * - iOS: RN の KeyboardAvoidingView (ヘッダー高さの offset は useKeyboardAvoidingBehavior が計算)
 * - Android: react-native-keyboard-controller の KeyboardAvoidingView。RN 標準は Android で
 *   キーボードの高さを表示/非表示の切り替わりで 1 回だけ通知するため、タイミングで低い値のまま
 *   固まり、画面下のボタンがキーボードに隠れることがあった (AI テスターで確認)。
 *   keyboard-controller は表示中も高さを追いかけ、edge-to-edge ではナビゲーションバー込みの
 *   本当の高さを使う。
 *   `keyboardVerticalOffset` (親の上端の画面上の位置 = ヘッダー・ステータスバー) は機種で変わるため、
 *   「画面上の位置 − 親基準の位置」を実測して渡す。Android の measureInWindow はステータスバーの下を
 *   0 とする座標 (RN の window 座標) で返すため、画面上の位置にするにはステータスバーの高さ
 *   (insets.top) を足す (足さないと offset がステータスバー分小さく、画面下が隠れていた。
 *   AI テスターの計測: 画面 914dp / RN window 838dp = 914 − ステータスバー 52 − ナビゲーションバー 24)。
 */
export const FormKeyboardAvoidingView: React.FC<FormKeyboardAvoidingViewProps> = ({
  hasNativeHeader = true,
  children,
  onLayout,
  ...rest
}) => {
  const { behavior, keyboardVerticalOffset } = useKeyboardAvoidingBehavior(hasNativeHeader);
  const statusBarHeight = useSafeInsets().top;
  // Duo (閉じた状態) は右端に縦のステータスバー・戻るボタンが出て、右の safe area が 0 より大きい。
  // ネイティブヘッダーのある画面 (フォーム) の入力欄・カードがその下まで伸びないよう、左右の safe area の内側に収める
  // (左右が 0 の端末では今までと同じ)。モーダル (hasNativeHeader=false) は呼び出し側が余白を持つ
  const sideInsets = useSafeAreaInsets();
  const { style: rootStyle, ...restWithoutStyle } = rest;
  const sideStyle = hasNativeHeader
    ? [rootStyle, { paddingLeft: sideInsets.left, paddingRight: sideInsets.right }]
    : rootStyle;
  const androidViewRef = useRef<ViewInstance>(null);
  const [androidOffset, setAndroidOffset] = useState(0);
  const remeasureTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (remeasureTimerRef.current) clearTimeout(remeasureTimerRef.current);
    },
    [],
  );

  const measureAndroidOffset = useCallback((localY: number) => {
    androidViewRef.current?.measureInWindow?.((_x, windowY) => {
      const screenY = windowY + statusBarHeight;
      const next = Math.max(0, Math.round(screenY - localY));
      setAndroidOffset((prev) => (prev === next ? prev : next));
    });
  }, [statusBarHeight]);

  const handleAndroidLayout = useCallback(
    (event: LayoutChangeEvent) => {
      onLayout?.(event);
      const localY = event.nativeEvent.layout.y;
      measureAndroidOffset(localY);
      // 画面遷移のアニメーション中は画面上の位置がずれて見えるため、落ち着いた後にもう一度測る
      if (remeasureTimerRef.current) clearTimeout(remeasureTimerRef.current);
      remeasureTimerRef.current = setTimeout(
        () => measureAndroidOffset(localY),
        ANDROID_REMEASURE_DELAY_MS,
      );
    },
    [onLayout, measureAndroidOffset],
  );

  if (Platform.OS === "android") {
    // contentContainerStyle は behavior="position" 専用 (padding では RN でも使われない)
    const { contentContainerStyle: _unused, ...androidRest } = rest;
    return (
      <KeyboardControllerAvoidingView
        // keyboard-controller 1.22.7 の型は ref を旧 `View` で受ける (RN 0.88 の Strict API では View は関数型で、実体の ViewInstance と合わない)
        ref={androidViewRef as unknown as React.Ref<View>}
        behavior={behavior}
        keyboardVerticalOffset={androidOffset + keyboardVerticalOffset}
        onLayout={handleAndroidLayout}
        {...androidRest}
        style={sideStyle}
      >
        {children}
      </KeyboardControllerAvoidingView>
    );
  }

  return (
    <KeyboardAvoidingView
      behavior={behavior}
      keyboardVerticalOffset={keyboardVerticalOffset}
      onLayout={onLayout}
      {...restWithoutStyle}
      style={sideStyle}
    >
      {children}
    </KeyboardAvoidingView>
  );
};
