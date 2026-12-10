// =============================================================================
// AuthEntryScreens.appleButton.test.tsx
// =============================================================================
//
// 入口 (WelcomeScreen) で、Apple のボタン「Appleで続ける」が iOS だけでなく Android でも出ること
// (docs/specs/auth-entry.md 2-1 の 6:「Apple ボタンを出す条件は今のまま (S mobile は iOS と Android)」)。
// useAppleAuth は Android でもブラウザの OAuth で使える (isAvailable=true) ので、
// ボタンの部品が Platform で null を返すと入口が無くなる (総点検 B2)。
// フックは本物を使い、フックの isAvailable と画面の表示が食い違わないことを見る。
//
// 2026-12-10: 入口を1画面にまとめ、ログイン方法の画面 (LoginMethodScreen) と新規登録の入口
// (GetStartedScreen) を消したので、対象を作り替えた WelcomeScreen に移した。
// 入口のそれ以外の振る舞いは WelcomeScreen.authEntry.test.tsx が見る。

import { act, render, screen } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import jaJson from "../../../../packages/shared/messages/ja.json";
import { withAuthEntryKeys } from "@apps/shared/__tests__/helpers/authEntryMessages";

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

vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: vi.fn(), goBack: vi.fn(), canGoBack: () => false }),
  useFocusEffect: vi.fn((cb: () => void) => cb()),
}));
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
vi.mock("@/contexts/AuthProvider");

import { WelcomeScreen } from "../WelcomeScreen";

// auth.entry.* / auth.emailAuth.* は Developer が足すまで JSON に無いので、型だけ Contract のキーを足す
const ja = withAuthEntryKeys(jaJson);

afterEach(() => {
  mocks.platformOS = "android";
});

async function renderEntry() {
  render(<WelcomeScreen />);
  // useAppleAuth の isAvailable は非同期に決まる
  await act(async () => {
    await Promise.resolve();
  });
}

describe.each(["android", "ios"])("Apple のボタン (%s)", (os) => {
  it("入口に「Appleで続ける」が出る", async () => {
    mocks.platformOS = os;
    await renderEntry();

    expect(await screen.findByText(ja.auth.entry.withApple)).toBeTruthy();
  });
});

describe("Apple を使えない環境 (web)", () => {
  it("Apple のボタンを出さず、入口のボタンの先頭は Google になる", async () => {
    mocks.platformOS = "web";
    await renderEntry();

    expect(screen.queryByText(ja.auth.entry.withApple)).toBeNull();
    const first = Array.from(document.querySelectorAll("button")).find((b) =>
      [ja.auth.entry.withApple, ja.auth.entry.withGoogle, ja.auth.entry.withEmail].includes(
        (b.textContent ?? "").trim(),
      ),
    );
    expect((first?.textContent ?? "").trim()).toBe(ja.auth.entry.withGoogle);
  });
});
