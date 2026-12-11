// =============================================================================
// WelcomeScreen.authEntry.test.tsx — 入口 (Welcome) を1画面にまとめる (S mobile)
// =============================================================================
//
// 仕様: docs/specs/auth-entry.md 2-1 (入口)・3 (S mobile は Welcome を作り替え)・5 の成功条件
//   [M-E01] タイトルはアプリ名「SwimHub」だけ (2026-12-11 に「へようこそ」を外した)。「アカウント作成」「ログイン」の題・サブタイトル、
//           「アカウントをお持ちの方は ログイン」などの行き来は無い (成功条件 1)
//   [M-E02] ロゴと「1つのアカウントで…」の案内を出す (2-1 の 1・3)
//   [M-E03] ボタンは Apple → Google → メールの順で、文言は「〜で続ける」(成功条件 2)
//   [M-E04] Apple・Google は今と同じ関数 (useAppleAuth / useGoogleAuth の signIn) を呼ぶ (成功条件 3)
//   [M-E05] 「メールアドレスで続ける」でメール画面 (EmailAuth) を開く (成功条件 4)
//   [M-E06] 「直近で利用」は前回の手段のボタン1つにだけ付き、読み上げラベルにも入る (成功条件 10)
//   [M-E07] 1つの処理中は他のボタンを押せない (2-1 の 6)
//   [M-E08] エラーは今の出し方のまま出る (2-1 の 5)
//   [M-E09] 規約とプライバシーポリシーへの同意文がある (成功条件 9)
//   [M-E10] 戻るボタンは戻り先があるときだけ出す (成功条件 12)
//
// Apple のボタンを Android でも出すこと (本物の useAppleAuth を通す) は
// AuthEntryScreens.appleButton.test.tsx が見る。ここではフックを差し替えて状態を作る。
//
// RN モックの事情 (__mocks__/react-native.ts):
//   Pressable は <button> になり、testID は DOM 属性 `testid`、accessibilityLabel は
//   `accessibilitylabel` になる。accessibilityState などオブジェクトの props は rnPropsOf で読む。
// =============================================================================

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import jaJson from "@apps/shared/messages/ja.json";
import {
  OLD_AUTH_WORDING_JA as OLD,
  OLD_CROSS_LINK_PATTERN_JA,
  withAuthEntryKeys,
} from "@apps/shared/__tests__/helpers/authEntryMessages";
import { rnPropsOf } from "@/__tests__/helpers/segmentedSwitch";

const h = vi.hoisted(() => ({
  nav: {
    navigate: vi.fn(),
    goBack: vi.fn(),
    canGoBack: vi.fn(() => false),
    setOptions: vi.fn(),
  },
  apple: {
    signInWithApple: vi.fn(async () => undefined),
    clearError: vi.fn(),
    loading: false,
    error: null as string | null,
    isAvailable: true,
  },
  google: {
    signInWithGoogle: vi.fn(async () => undefined),
    clearError: vi.fn(),
    loading: false,
    error: null as string | null,
  },
  lastMethod: null as "apple" | "google" | "email" | null,
}));

vi.mock("@react-navigation/native", () => ({
  useNavigation: () => h.nav,
  useFocusEffect: vi.fn((cb: () => void) => cb()),
}));
vi.mock("react-native-svg", () => ({ default: () => null, Path: () => null }));
vi.mock("@/hooks/useAppleAuth", () => ({ useAppleAuth: () => ({ ...h.apple }) }));
vi.mock("@/hooks/useGoogleAuth", () => ({ useGoogleAuth: () => ({ ...h.google }) }));
vi.mock("@/lib/lastLoginMethod", () => ({
  loadLastLoginMethod: vi.fn(async () => h.lastMethod),
  saveLastLoginMethod: vi.fn(async () => undefined),
}));
vi.mock("@/contexts/AuthProvider");

import { WelcomeScreen } from "../WelcomeScreen";

// auth.entry.* / auth.emailAuth.* は Developer が足すまで JSON に無いので、型だけ Contract のキーを足す
const ja = withAuthEntryKeys(jaJson);

const LAST_USED = ja.auth.signin.lastUsed;

beforeEach(() => {
  h.nav.canGoBack.mockReturnValue(false);
  h.apple.loading = false;
  h.apple.error = null;
  h.apple.isAvailable = true;
  h.google.loading = false;
  h.google.error = null;
  h.lastMethod = null;
});

/** 表示文言が label の <button> (Pressable)。部品の中の Text を含めて textContent で照合する */
function buttonWithText(label: string): HTMLButtonElement {
  const found = Array.from(document.querySelectorAll("button")).filter(
    (b) => (b.textContent ?? "").trim() === label,
  );
  if (found.length !== 1) throw new Error(`「${label}」のボタンが ${found.length} 個ある (1 個のはず)`);
  return found[0]!;
}

async function renderEntry() {
  const utils = render(<WelcomeScreen />);
  // 「直近で利用」は端末から非同期で読む。読み終わるまで待つ
  await act(async () => {
    await Promise.resolve();
  });
  return utils;
}

describe("[M-E01] タイトルと、消えるもの", () => {
  it("タイトルはアプリ名「SwimHub」", async () => {
    await renderEntry();
    expect(screen.getByText(ja.auth.entry.title)).toBeTruthy();
  });

  it("「アカウント作成」「ログイン」の題も、新規登録・ログインへの行き来のリンクも無い", async () => {
    await renderEntry();
    // 旧画面の文言は、キーを消したので文字列で書く (OLD_AUTH_WORDING_JA)
    for (const text of [
      OLD.signupTitle,
      ja.auth.signin.title,
      OLD.haveAccountPrompt,
      OLD.noAccountPrompt,
      OLD.crossLinkSignup,
      OLD.signupWelcomeTagline,
      OLD.signupStartButton,
    ]) {
      expect(screen.queryByText(text), text).toBeNull();
    }
    // 行き来のリンクは言い回しを変えても出さない (「アカウントをお持ち…」を含む文言がどこにも無い)
    expect(screen.queryByText(OLD_CROSS_LINK_PATTERN_JA)).toBeNull();
    // 旧 Welcome の「ログイン」ボタン
    expect(document.querySelector('[testid="welcome-login-button"]')).toBeNull();
  });

  it("新規登録とログインを選ばせない (旧画面 GetStarted / LoginMethod へは遷移しない)", async () => {
    await renderEntry();
    await act(async () => {
      for (const b of Array.from(document.querySelectorAll("button"))) fireEvent.click(b);
    });
    const targets = h.nav.navigate.mock.calls.map((c) => c[0]);
    expect(targets).not.toContain("GetStarted");
    expect(targets).not.toContain("LoginMethod");
    expect(targets).not.toContain("EmailLogin");
    expect(targets).not.toContain("EmailSignup");
  });
});

describe("[M-E02] ロゴと、3アプリ共通アカウントの案内", () => {
  it("アプリのアイコンを出す", async () => {
    const { container } = await renderEntry();
    expect(container.querySelector("img")).not.toBeNull();
  });

  it("「1つのアカウントで、SwimHub・Scanner・Timer すべてのアプリをご利用いただけます」を出す", async () => {
    await renderEntry();
    expect(screen.getByText(ja.auth.entry.crossAppNotice)).toBeTruthy();
  });
});

describe("[M-E03] ボタンの並びと文言", () => {
  it("Apple → Google → メール の順に並び、文言は「〜で続ける」", async () => {
    await renderEntry();
    const apple = buttonWithText(ja.auth.entry.withApple);
    const google = buttonWithText(ja.auth.entry.withGoogle);
    const email = buttonWithText(ja.auth.entry.withEmail);

    expect(apple.compareDocumentPosition(google) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(google.compareDocumentPosition(email) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("「〜でログイン」「〜で新規登録」「Emailで作成」の旧文言は出ない", async () => {
    await renderEntry();
    for (const text of [
      ja.auth.appleSignin,
      OLD.appleSignup,
      ja.auth.googleSignin,
      OLD.googleSignup,
      OLD.signinEmailMethodButton,
      OLD.signupEmailMethodButton,
    ]) {
      expect(screen.queryByText(text), text).toBeNull();
    }
  });

  it("メールのボタンは Maestro が使う testID (login-email-method-button) を持つ", async () => {
    await renderEntry();
    const email = document.querySelector('[testid="login-email-method-button"]');
    expect(email).not.toBeNull();
    expect((email?.textContent ?? "").trim()).toBe(ja.auth.entry.withEmail);
  });
});

describe("[M-E04][M-E05] 押したときの動き", () => {
  it("「Appleで続ける」は signInWithApple を1回呼び、Google は呼ばない", async () => {
    await renderEntry();
    await act(async () => {
      fireEvent.click(buttonWithText(ja.auth.entry.withApple));
    });
    expect(h.apple.signInWithApple).toHaveBeenCalledTimes(1);
    expect(h.google.signInWithGoogle).not.toHaveBeenCalled();
  });

  it("「Googleで続ける」は signInWithGoogle を1回呼び、Apple は呼ばない", async () => {
    await renderEntry();
    await act(async () => {
      fireEvent.click(buttonWithText(ja.auth.entry.withGoogle));
    });
    expect(h.google.signInWithGoogle).toHaveBeenCalledTimes(1);
    expect(h.apple.signInWithApple).not.toHaveBeenCalled();
  });

  it("「メールアドレスで続ける」はメール画面 (EmailAuth) を開く", async () => {
    await renderEntry();
    fireEvent.click(buttonWithText(ja.auth.entry.withEmail));
    expect(h.nav.navigate).toHaveBeenCalledTimes(1);
    expect(h.nav.navigate.mock.calls[0]?.[0]).toBe("EmailAuth");
  });
});

describe("[M-E06] 「直近で利用」", () => {
  const CASES = [
    { method: "apple", label: () => ja.auth.entry.withApple },
    { method: "google", label: () => ja.auth.entry.withGoogle },
    { method: "email", label: () => ja.auth.entry.withEmail },
  ] as const;

  it.each(CASES)("前回が $method なら、そのボタンにだけ付き、読み上げにも入る", async ({ method }) => {
    h.lastMethod = method;
    await renderEntry();

    await waitFor(() => expect(screen.getAllByText(LAST_USED)).toHaveLength(1));
    expect(document.querySelector(`[testid="login-last-used-${method}"]`)).not.toBeNull();
    for (const other of CASES.filter((c) => c.method !== method)) {
      expect(document.querySelector(`[testid="login-last-used-${other.method}"]`)).toBeNull();
    }

    // 読み上げラベル: 該当ボタンだけが「直近で利用」を含む
    for (const c of CASES) {
      const a11y = String(rnPropsOf(buttonWithText(c.label())).accessibilityLabel ?? "");
      expect(a11y, `${c.method} の読み上げ`).toContain(c.label());
      if (c.method === method) expect(a11y, `${c.method} の読み上げ`).toContain(LAST_USED);
      else expect(a11y, `${c.method} の読み上げ`).not.toContain(LAST_USED);
    }
  });

  it("前回の記録が無ければ、どこにも付かない", async () => {
    await renderEntry();
    expect(screen.queryByText(LAST_USED)).toBeNull();
    for (const c of CASES) {
      const a11y = String(rnPropsOf(buttonWithText(c.label())).accessibilityLabel ?? "");
      expect(a11y).not.toContain(LAST_USED);
    }
  });
});

describe("[M-E07] 1つの処理中は他のボタンを押せない", () => {
  it("Apple の処理中は Google とメールのボタンが押せない", async () => {
    h.apple.loading = true;
    await renderEntry();
    const google = buttonWithText(ja.auth.entry.withGoogle);
    const email = document.querySelector<HTMLButtonElement>('[testid="login-email-method-button"]')!;
    expect(google.disabled).toBe(true);
    expect(email.disabled).toBe(true);

    fireEvent.click(google);
    fireEvent.click(email);
    expect(h.google.signInWithGoogle).not.toHaveBeenCalled();
    expect(h.nav.navigate).not.toHaveBeenCalled();
  });

  it("Google の処理中は Apple とメールのボタンが押せない", async () => {
    h.google.loading = true;
    await renderEntry();
    const apple = buttonWithText(ja.auth.entry.withApple);
    const email = document.querySelector<HTMLButtonElement>('[testid="login-email-method-button"]')!;
    expect(apple.disabled).toBe(true);
    expect(email.disabled).toBe(true);

    fireEvent.click(apple);
    fireEvent.click(email);
    expect(h.apple.signInWithApple).not.toHaveBeenCalled();
    expect(h.nav.navigate).not.toHaveBeenCalled();
  });

  it("処理中でなければ3つとも押せる (ガードが常に効いているだけではない)", async () => {
    await renderEntry();
    expect(buttonWithText(ja.auth.entry.withApple).disabled).toBe(false);
    expect(buttonWithText(ja.auth.entry.withGoogle).disabled).toBe(false);
    expect(buttonWithText(ja.auth.entry.withEmail).disabled).toBe(false);
  });
});

describe("[M-E08] エラー", () => {
  it("Google のエラーを画面に出す", async () => {
    h.google.error = ja.auth.errors.googleFailed;
    await renderEntry();
    expect(screen.getByText(ja.auth.errors.googleFailed)).toBeTruthy();
  });

  it("Apple のエラーを画面に出す", async () => {
    h.apple.error = ja.auth.errors.appleFailed;
    await renderEntry();
    expect(screen.getByText(ja.auth.errors.appleFailed)).toBeTruthy();
  });
});

describe("[M-E09] 同意文", () => {
  it("利用規約とプライバシーポリシーへの同意文を出す", async () => {
    await renderEntry();
    expect(screen.getByText(ja.auth.legal.termsOfService)).toBeTruthy();
    expect(screen.getByText(ja.auth.legal.privacyPolicy)).toBeTruthy();
    expect(screen.getByText(new RegExp(ja.auth.legal.agreePrefix))).toBeTruthy();
  });
});

describe("[M-E10] 戻るボタン", () => {
  const backButton = () => document.querySelector(`[accessibilitylabel="${ja.common.back}"]`);

  it("戻り先が無い (起動直後の入口) ときは出さない", async () => {
    h.nav.canGoBack.mockReturnValue(false);
    await renderEntry();
    expect(backButton()).toBeNull();
  });

  it("戻り先があるときは出し、押すと戻る", async () => {
    h.nav.canGoBack.mockReturnValue(true);
    await renderEntry();
    const back = backButton();
    expect(back).not.toBeNull();
    fireEvent.click(back!);
    expect(h.nav.goBack).toHaveBeenCalledTimes(1);
  });
});
