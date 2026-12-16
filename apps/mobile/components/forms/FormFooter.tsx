import React from "react";
import { Platform, type StyleProp, type ViewStyle } from "react-native";
import { SafeAreaView, type Edge } from "react-native-safe-area-context";
import { useKeyboardState } from "react-native-keyboard-controller";

const BOTTOM: Edge[] = ["bottom"];
const NONE: Edge[] = [];

/**
 * FormKeyboardAvoidingView の中の下端固定フッターが、下余白 (bottom inset) を外すべきか。
 *
 * Android では FormKeyboardAvoidingView がナビゲーションバー込みのキーボードの高さだけ持ち上げるため、
 * キーボード表示中もナビゲーションバー分の下余白を付けると二重になり、ボタンとキーボードの間が空く
 * (AI テスター: 3 ボタンで約 48dp、ジェスチャーで約 24dp)。
 * 高さ 0 (フローティングキーボード) では持ち上がらないので外さない。
 */
export function useFooterKeyboardOpen(): boolean {
  const open = useKeyboardState((state) => state.isVisible && state.height > 0);
  return Platform.OS === "android" && open;
}

interface FormFooterProps {
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

/** FormKeyboardAvoidingView の中で画面下に固定するフッター (保存ボタンなど)。 */
export const FormFooter: React.FC<FormFooterProps> = ({ style, children }) => {
  const keyboardOpen = useFooterKeyboardOpen();
  return (
    <SafeAreaView edges={keyboardOpen ? NONE : BOTTOM} style={style}>
      {children}
    </SafeAreaView>
  );
};
