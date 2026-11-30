// =============================================================================
// AuthEntryScreens.appleButton.test.tsx
// =============================================================================
//
// ログイン方法の画面 (LoginMethodScreen) と新規登録の入口 (GetStartedScreen) で、
// Apple のボタンが iOS だけでなく Android でも出ること。
// useAppleAuth は Android でもブラウザの OAuth で使える (isAvailable=true) ので、
// ボタンの部品が Platform で null を返すと入口が無くなる (総点検 B2)。
// フックは本物を使い、フックの isAvailable と画面の表示が食い違わないことを見る。

import { render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ja from "../../../../packages/shared/messages/ja.json";

const mocks = vi.hoisted(() => ({
  platformOS: "android" as string,
}));

vi.mock("react-native", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-native")>();
  return {
    ...actual,
    Platform: {
      get OS() {
        return mocks.platformOS;
      },
      select: <T,>(obj: { ios?: T; android?: T; default?: T }): T | undefined => {
        if (mocks.platformOS === "ios") return obj.ios ?? obj.default;
        if (mocks.platformOS === "android") return obj.android ?? obj.default;
        return obj.default;
      },
    },
  };
});

vi.mock("react-native-svg", () => ({
  default: () => null,
  Path: () => null,
}));
vi.mock("expo-apple-authentication", () => ({
  isAvailableAsync: vi.fn(async () => true),
  signInAsync: vi.fn(),
  AppleAuthenticationScope: { FULL_NAME: 0, EMAIL: 1 },
}));
vi.mock("expo-web-browser", () => ({
  openAuthSessionAsync: vi.fn(),
  maybeCompleteAuthSession: vi.fn(),
}));
vi.mock("@ryuuhei0729/swimhub-oauth/mobile", () => ({ claimOAuthCode: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ supabase: { auth: {} } }));
vi.mock("@/lib/google-auth", () => ({
  getRedirectUri: () => "swimhub://auth/callback",
  extractTokensFromUrl: () => ({}),
  oauthSessionGuard: { active: false },
  localizeOAuthErrorCode: (code: string) => code,
}));
vi.mock("@/lib/lastLoginMethod", () => ({
  saveLastLoginMethod: vi.fn(),
  loadLastLoginMethod: vi.fn(async () => null),
}));
vi.mock("@/hooks/useGoogleAuth", () => ({
  useGoogleAuth: () => ({
    signInWithGoogle: vi.fn(),
    loading: false,
    error: null,
    clearError: vi.fn(),
  }),
}));

import { LoginMethodScreen } from "../LoginMethodScreen";
import { GetStartedScreen } from "../GetStartedScreen";

afterEach(() => {
  mocks.platformOS = "android";
});

describe.each(["android", "ios"])("Apple のボタン (%s)", (os) => {
  it("ログイン方法の画面に「Appleでログイン」が出る", async () => {
    mocks.platformOS = os;
    render(<LoginMethodScreen />);

    await waitFor(() => {
      expect(screen.getByText(ja.auth.appleSignin)).toBeTruthy();
    });
  });

  it("新規登録の入口に「Appleで新規登録」が出る", () => {
    mocks.platformOS = os;
    render(<GetStartedScreen />);

    expect(screen.getByText(ja.auth.appleSignup)).toBeTruthy();
  });
});

describe("Apple を使えない環境 (web)", () => {
  it("ボタンも、ボタンを包む空の View も出さない", () => {
    mocks.platformOS = "web";
    render(<LoginMethodScreen />);

    expect(screen.queryByText(ja.auth.appleSignin)).toBeNull();
    // 先頭のボタンが Google になる (Apple 用の空の View が先頭に残らない)
    expect(screen.queryByRole("button", { name: ja.auth.appleSignin })).toBeNull();
  });
});
