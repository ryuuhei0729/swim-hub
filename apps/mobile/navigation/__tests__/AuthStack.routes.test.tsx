// =============================================================================
// AuthStack.routes.test.tsx — 未ログインのスタックに登録された画面
// =============================================================================
//
// 仕様: docs/specs/auth-entry.md 1-8・3 (S mobile)
//   [AS-1] 最初の画面は入口 (Welcome)
//   [AS-2] 登録するのは 入口・メール画面 (EmailAuth)・パスワード再設定 (ResetPassword) の3つだけ。
//          GetStarted・LoginMethod・EmailLogin・EmailSignup は消す
//
// GuardianStack.routes.test.tsx と同じく、createNativeStackNavigator を差し替えて
// <Stack.Navigator> と <Stack.Screen> に渡された props を記録する。
// =============================================================================

import { render } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/screens/WelcomeScreen", () => ({ WelcomeScreen: () => null }));
vi.mock("@/screens/EmailAuthScreen", () => ({ EmailAuthScreen: () => null }));
vi.mock("@/screens/ResetPasswordScreen", () => ({ ResetPasswordScreen: () => null }));

interface CapturedProps {
  name?: string;
  initialRouteName?: string;
  [key: string]: unknown;
}

const stackMocks = vi.hoisted(() => ({
  navigator: null as CapturedProps | null,
  screens: [] as CapturedProps[],
}));

vi.mock("@react-navigation/native-stack", () => ({
  createNativeStackNavigator: () => ({
    Navigator: ({ children, ...props }: { children: React.ReactNode } & CapturedProps) => {
      stackMocks.navigator = props;
      return children;
    },
    Screen: (props: CapturedProps) => {
      stackMocks.screens.push(props);
      return null;
    },
  }),
}));

import { AuthStack } from "../AuthStack";

describe("AuthStack — 登録された画面", () => {
  beforeEach(() => {
    stackMocks.navigator = null;
    stackMocks.screens = [];
    render(<AuthStack />);
  });

  it("[AS-1] 最初の画面は入口 (Welcome)", () => {
    expect(stackMocks.navigator?.initialRouteName).toBe("Welcome");
    expect(stackMocks.screens[0]?.name).toBe("Welcome");
  });

  it("[AS-2] 入口・メール画面・パスワード再設定の3画面だけを登録する", () => {
    expect(stackMocks.screens.map((s) => s.name)).toEqual(["Welcome", "EmailAuth", "ResetPassword"]);
  });

  it("[AS-2] 旧画面 (GetStarted・LoginMethod・EmailLogin・EmailSignup) は登録しない", () => {
    const names = stackMocks.screens.map((s) => s.name);
    for (const old of ["GetStarted", "LoginMethod", "EmailLogin", "EmailSignup"]) {
      expect(names, old).not.toContain(old);
    }
  });

  it("メール画面には画面の部品 (component) が渡っている", () => {
    const emailAuth = stackMocks.screens.find((s) => s.name === "EmailAuth");
    expect(typeof emailAuth?.component).toBe("function");
  });
});
