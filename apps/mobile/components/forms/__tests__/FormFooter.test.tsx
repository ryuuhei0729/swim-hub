// =============================================================================
// FormFooter.test.tsx
// =============================================================================
// Android のキーボード表示中だけ下余白 (bottom inset) を外すこと。
// FormKeyboardAvoidingView がナビゲーションバー込みのキーボードの高さで持ち上げるため、
// 外さないとボタンとキーボードの間にナビゲーションバー分の隙間ができる。
// =============================================================================

import React from "react";
import { render } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";

const platformState = vi.hoisted(() => ({
  OS: "android" as "ios" | "android",
}));
const keyboardState = vi.hoisted(() => ({ isVisible: false, height: 0 }));

vi.mock("react-native", async (importOriginal) => {
  const original = await importOriginal<typeof import("react-native")>();
  return {
    ...original,
    Platform: {
      get OS() {
        return platformState.OS;
      },
      isPad: false,
    },
  };
});

vi.mock("react-native-keyboard-controller", () => ({
  useKeyboardState: <T,>(selector: (state: typeof keyboardState) => T) =>
    selector(keyboardState),
}));

vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({
    edges,
    children,
  }: {
    edges: string[];
    children?: React.ReactNode;
  }) => (
    <div data-testid="footer" data-edges={edges.join(",")}>
      {children}
    </div>
  ),
}));

import { FormFooter } from "../FormFooter";

const renderEdges = () => {
  const { getByTestId } = render(
    <FormFooter>
      <>save</>
    </FormFooter>,
  );
  return getByTestId("footer").getAttribute("data-edges");
};

describe("FormFooter", () => {
  afterEach(() => {
    platformState.OS = "android";
    keyboardState.isVisible = false;
    keyboardState.height = 0;
  });

  const showKeyboard = (height: number) => {
    keyboardState.isVisible = true;
    keyboardState.height = height;
  };

  it("Android: キーボードが閉じているときは下余白を付ける", () => {
    expect(renderEdges()).toBe("bottom");
  });

  it("Android: キーボード表示中は下余白を外す", () => {
    showKeyboard(300);
    expect(renderEdges()).toBe("");
  });

  it("Android: 高さ 0 のキーボード (フローティング) では持ち上がらないので下余白を付ける", () => {
    showKeyboard(0);
    expect(renderEdges()).toBe("bottom");
  });

  it("iOS: キーボード表示中も下余白を付ける (挙動を変えない)", () => {
    platformState.OS = "ios";
    showKeyboard(300);
    expect(renderEdges()).toBe("bottom");
  });
});
