// =============================================================================
// EmailAuthScreen.test.tsx — メール画面 (ログイン | 新規登録の切り替え) (S mobile)
// =============================================================================
//
// 仕様: docs/specs/auth-entry.md 2-2 (メール画面)・3 (S mobile: EmailAuth。中身は今の LoginForm・SignupForm)
//   [M-M01] タイトル「メールアドレスで続ける」と、入口へ戻るボタン (成功条件 12)
//   [M-M02] 上部に「ログイン | 新規登録」の切り替え。読み上げはタブ (accessibilityRole="tab"・
//           accessibilityState.selected)。最初はログイン (成功条件 4)
//   [M-M03] 切り替えるとメールアドレスは残り、パスワードとエラーは消える (成功条件 5)
//   [M-M04] ログイン側: 空入力・形式違い・誤った組・通信エラーで今と同じメッセージ。もう一度押せる (成功条件 6)
//   [M-M05] ログイン側: 「パスワードをお忘れですか？」でパスワード再設定へ (成功条件 17)
//   [M-M06] 新規登録側: 項目と検証は今と同じ (名前・性別・生年月日・メール・パスワード、
//           パスワードの条件の一覧)。下に規約の同意文 (成功条件 7・9)
//   [M-M07] 確認メールの後「ログインに戻る」でログイン側がメールアドレス入力済みで開く (成功条件 7)
//   [M-M08] 登録済みのメールで新規登録すると「既に登録されています」(成功条件 8。今の挙動のまま #96)
//   [M-M09] 性別・生年月日を signUp に渡す (旧 components/auth/__tests__/SignupForm.genderBirthday.test.tsx
//           から移した。swimhub-tasks#132)
//
// 画面を通して見る (LoginForm・SignupForm の props の形には依存しない)。
// 共通モックの TextInput は DOM の change を onChangeText に繋がないので、このファイルだけ繋ぐ
// (旧 SignupForm.genderBirthday.test.tsx と同じ方法。BirthdayInput の欄も placeholder で引いて入力する)。
// =============================================================================

import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import jaJson from "@apps/shared/messages/ja.json";
import {
  OLD_AUTH_WORDING_JA as OLD,
  OLD_CROSS_LINK_PATTERN_JA,
  withAuthEntryKeys,
} from "@apps/shared/__tests__/helpers/authEntryMessages";
import { useAuth } from "@/contexts/AuthProvider";
import { buildAuthContext } from "@/__tests__/helpers/authContext";
import { a11ySelected } from "@/__tests__/helpers/segmentedSwitch";

const h = vi.hoisted(() => ({
  nav: {
    navigate: vi.fn(),
    goBack: vi.fn(),
    canGoBack: vi.fn(() => true),
    setOptions: vi.fn(),
  },
}));

vi.mock("@/contexts/AuthProvider");
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => h.nav,
  useFocusEffect: vi.fn((cb: () => void) => cb()),
}));

vi.mock("react-native", async (importOriginal) => {
  const original = await importOriginal<typeof import("react-native")>();
  return {
    ...original,
    TextInput: ({
      onChangeText,
      editable,
      testID,
      secureTextEntry,
      ...props
    }: {
      onChangeText?: (text: string) => void;
      editable?: boolean;
      testID?: string;
      secureTextEntry?: boolean;
    } & Record<string, unknown>) =>
      React.createElement("input", {
        type: secureTextEntry ? "password" : "text",
        ...props,
        "data-testid": testID,
        disabled: editable === false,
        onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChangeText?.(e.target.value),
      }),
  };
});

import { EmailAuthScreen } from "../EmailAuthScreen";

// auth.entry.* / auth.emailAuth.* は Developer が足すまで JSON に無いので、型だけ Contract のキーを足す
const ja = withAuthEntryKeys(jaJson);

const EA = ja.auth.emailAuth;

type SignIn = ReturnType<typeof useAuth>["signIn"];
type SignUp = ReturnType<typeof useAuth>["signUp"];

let signIn: Mock<SignIn>;
let signUp: Mock<SignUp>;

beforeEach(() => {
  signIn = vi.fn<SignIn>(async () => ({ data: null, error: null }) as Awaited<ReturnType<SignIn>>);
  signUp = vi.fn<SignUp>(async () => ({ data: null, error: null }) as Awaited<ReturnType<SignUp>>);
  vi.mocked(useAuth).mockReturnValue(buildAuthContext({ user: null, signIn, signUp }));
});

// ---------------------------------------------------------------------------
// 取り出し
// ---------------------------------------------------------------------------

const byTid = (id: string) => document.querySelector<HTMLElement>(`[testid="${id}"]`);
const tabLogin = () => byTid("email-auth-tab-login");
const tabSignup = () => byTid("email-auth-tab-signup");
const input = (id: string) => screen.getByTestId(id) as HTMLInputElement;
const queryInput = (id: string) => screen.queryByTestId(id) as HTMLInputElement | null;

function type(id: string, text: string) {
  fireEvent.change(input(id), { target: { value: text } });
}

/** 表示文言が label の <button> (Pressable)。タブを除く */
function actionButton(label: string): HTMLButtonElement {
  const found = Array.from(document.querySelectorAll("button")).filter(
    (b) => (b.textContent ?? "").trim() === label && b.getAttribute("accessibilityrole") !== "tab",
  );
  if (found.length !== 1) throw new Error(`「${label}」のボタンが ${found.length} 個ある (1 個のはず)`);
  return found[0]!;
}

async function press(el: Element) {
  await act(async () => {
    fireEvent.click(el);
  });
}

async function switchTo(side: "login" | "signup") {
  const tab = side === "login" ? tabLogin() : tabSignup();
  if (!tab) throw new Error(`${side} のタブ (testID email-auth-tab-${side}) が無い`);
  await press(tab);
}

const submitLogin = () => press(byTid("login-submit-button")!);
const submitSignup = () => press(actionButton(EA.submitSignup));

function fillSignup({
  name = "テストユーザー",
  email = "new@example.com",
  password = "Test1234!",
}: { name?: string; email?: string; password?: string } = {}) {
  type("signup-name-input", name);
  type("signup-email-input", email);
  type("signup-password-input", password);
}

// ---------------------------------------------------------------------------

describe("[M-M01] タイトルと戻るボタン", () => {
  it("タイトルは「メールアドレスで続ける」", () => {
    render(<EmailAuthScreen />);
    expect(screen.getByText(EA.title)).toBeTruthy();
  });

  it("戻るボタンで入口へ戻る (navigation.goBack)", () => {
    render(<EmailAuthScreen />);
    const back = document.querySelector(`[accessibilitylabel="${ja.common.back}"]`);
    expect(back).not.toBeNull();
    fireEvent.click(back!);
    expect(h.nav.goBack).toHaveBeenCalledTimes(1);
  });

  it("旧画面のタイトル (メールでログイン / メールで登録) は出ない", () => {
    render(<EmailAuthScreen />);
    expect(screen.queryByText(ja.auth.signin.emailMethodTitle)).toBeNull();
    expect(screen.queryByText(OLD.signupEmailMethodTitle)).toBeNull();
  });
});

describe("[M-M02] ログイン | 新規登録 の切り替え", () => {
  it("2つのタブがあり、読み上げはタブ (accessibilityRole=tab)", () => {
    render(<EmailAuthScreen />);
    expect(tabLogin()?.getAttribute("accessibilityrole")).toBe("tab");
    expect(tabSignup()?.getAttribute("accessibilityrole")).toBe("tab");
    expect((tabLogin()?.textContent ?? "").trim()).toBe(EA.tabLogin);
    expect((tabSignup()?.textContent ?? "").trim()).toBe(EA.tabSignup);
  });

  it("最初はログイン側で開く (選択中はログインのタブだけ)", () => {
    render(<EmailAuthScreen />);
    expect(a11ySelected(tabLogin()!)).toBe(true);
    expect(a11ySelected(tabSignup()!)).toBe(false);
    expect(queryInput("login-email-input")).not.toBeNull();
    expect(queryInput("login-password-input")).not.toBeNull();
    expect(queryInput("signup-name-input")).toBeNull();
  });

  it("新規登録のタブで新規登録側に切り替わり、ログインのタブで戻る", async () => {
    render(<EmailAuthScreen />);
    await switchTo("signup");
    expect(a11ySelected(tabSignup()!)).toBe(true);
    expect(a11ySelected(tabLogin()!)).toBe(false);
    expect(queryInput("signup-name-input")).not.toBeNull();
    expect(queryInput("login-password-input")).toBeNull();

    await switchTo("login");
    expect(a11ySelected(tabLogin()!)).toBe(true);
    expect(queryInput("login-password-input")).not.toBeNull();
    expect(queryInput("signup-name-input")).toBeNull();
  });

  it("「アカウントをお持ちでない方」などの行き来のリンクは無い", async () => {
    render(<EmailAuthScreen />);
    // 旧画面の文言は、キーを消したので文字列で書く (OLD_AUTH_WORDING_JA)。
    // 完全一致に加えて「アカウントをお持ち…」を含む文言がどこにも無いことも見る
    for (const text of [OLD.noAccountPrompt, OLD.haveAccountPrompt, OLD.switchToSignup, OLD.switchToSignin]) {
      expect(screen.queryByText(text), text).toBeNull();
    }
    expect(screen.queryByText(OLD_CROSS_LINK_PATTERN_JA)).toBeNull();
    await switchTo("signup");
    expect(screen.queryByText(OLD.haveAccountPrompt)).toBeNull();
    expect(screen.queryByText(OLD.switchToSignin)).toBeNull();
    expect(screen.queryByText(OLD_CROSS_LINK_PATTERN_JA)).toBeNull();
  });
});

describe("[M-M03] 切り替えたとき", () => {
  it("ログイン側で入れたメールアドレスは、新規登録側に切り替えても残る", async () => {
    render(<EmailAuthScreen />);
    type("login-email-input", "keep@example.com");
    await switchTo("signup");
    expect(input("signup-email-input").value).toBe("keep@example.com");
  });

  it("新規登録側で直したメールアドレスは、ログイン側に戻しても残る", async () => {
    render(<EmailAuthScreen />);
    await switchTo("signup");
    type("signup-email-input", "edited@example.com");
    await switchTo("login");
    expect(input("login-email-input").value).toBe("edited@example.com");
  });

  it("パスワードは消える (ログイン → 新規登録 → ログイン のどちらでも空)", async () => {
    render(<EmailAuthScreen />);
    type("login-email-input", "user@example.com");
    type("login-password-input", "Secret123!");
    await switchTo("signup");
    expect(input("signup-password-input").value).toBe("");

    type("signup-password-input", "Another123!");
    await switchTo("login");
    expect(input("login-password-input").value).toBe("");
  });

  it("ログイン側のエラーは、切り替えると消え、戻しても出ない", async () => {
    render(<EmailAuthScreen />);
    await submitLogin();
    expect(screen.getByText(ja.auth.validation.emailRequired)).toBeTruthy();

    await switchTo("signup");
    expect(screen.queryByText(ja.auth.validation.emailRequired)).toBeNull();
    await switchTo("login");
    expect(screen.queryByText(ja.auth.validation.emailRequired)).toBeNull();
  });

  it("新規登録側のエラーは、切り替えると消え、戻しても出ない", async () => {
    render(<EmailAuthScreen />);
    await switchTo("signup");
    await submitSignup();
    expect(screen.getByText(ja.auth.validation.nameRequired)).toBeTruthy();

    await switchTo("login");
    expect(screen.queryByText(ja.auth.validation.nameRequired)).toBeNull();
    await switchTo("signup");
    expect(screen.queryByText(ja.auth.validation.nameRequired)).toBeNull();
  });
});

describe("[M-M04] ログイン側の送信", () => {
  it("送信ボタンの文言は「ログイン」(auth.emailAuth.submitLogin)", () => {
    render(<EmailAuthScreen />);
    expect((byTid("login-submit-button")?.textContent ?? "").trim()).toBe(EA.submitLogin);
  });

  it("正しい組なら signIn(メール, パスワード) を1回呼ぶ", async () => {
    render(<EmailAuthScreen />);
    type("login-email-input", "user@example.com");
    type("login-password-input", "Secret123!");
    await submitLogin();
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(signIn).toHaveBeenCalledWith("user@example.com", "Secret123!");
  });

  it.each([
    { name: "メールが空", email: "", password: "Secret123!", message: () => ja.auth.validation.emailRequired },
    { name: "メールの形式違い", email: "not-an-email", password: "Secret123!", message: () => ja.auth.errorMap.invalidEmail },
    { name: "パスワードが空", email: "user@example.com", password: "", message: () => ja.auth.validation.passwordRequired },
  ])("$name: 今と同じメッセージを出し、signIn を呼ばない", async ({ email, password, message }) => {
    render(<EmailAuthScreen />);
    if (email) type("login-email-input", email);
    if (password) type("login-password-input", password);
    await submitLogin();
    expect(screen.getByText(message())).toBeTruthy();
    expect(signIn).not.toHaveBeenCalled();
  });

  it("誤った組: 「メールアドレスまたはパスワードが正しくありません」を出し、直してもう一度押せる", async () => {
    signIn
      .mockResolvedValueOnce({
        data: null,
        error: { status: 400, message: "Invalid login credentials" },
      } as unknown as Awaited<ReturnType<SignIn>>)
      .mockResolvedValueOnce({ data: null, error: null } as Awaited<ReturnType<SignIn>>);
    render(<EmailAuthScreen />);
    type("login-email-input", "user@example.com");
    type("login-password-input", "wrong");
    await submitLogin();
    expect(screen.getByText(ja.auth.errors.invalidCredentials)).toBeTruthy();

    expect((byTid("login-submit-button") as HTMLButtonElement).disabled).toBe(false);
    type("login-password-input", "Secret123!");
    await submitLogin();
    expect(signIn).toHaveBeenCalledTimes(2);
    expect(signIn).toHaveBeenLastCalledWith("user@example.com", "Secret123!");
  });

  it("通信エラー: 通信エラーのメッセージを出し、もう一度押せる", async () => {
    signIn.mockResolvedValueOnce({
      data: null,
      error: { message: "Network request failed" },
    } as unknown as Awaited<ReturnType<SignIn>>);
    render(<EmailAuthScreen />);
    type("login-email-input", "user@example.com");
    type("login-password-input", "Secret123!");
    await submitLogin();
    expect(screen.getByText(ja.auth.errors.networkError)).toBeTruthy();

    await submitLogin();
    expect(signIn).toHaveBeenCalledTimes(2);
  });
});

describe("[M-M05] パスワードを忘れたとき", () => {
  it("ログイン側の「パスワードを忘れた方」でパスワード再設定 (ResetPassword) を開く", async () => {
    render(<EmailAuthScreen />);
    await press(actionButton(ja.auth.forgotPassword));
    expect(h.nav.navigate).toHaveBeenCalledTimes(1);
    expect(h.nav.navigate.mock.calls[0]?.[0]).toBe("ResetPassword");
  });

  it("新規登録側には出さない", async () => {
    render(<EmailAuthScreen />);
    await switchTo("signup");
    expect(screen.queryByText(ja.auth.forgotPassword)).toBeNull();
  });
});

describe("[M-M06] 新規登録側の項目と検証", () => {
  it("名前・性別・生年月日・メール・パスワードと、パスワードの条件の一覧 (6文字以上・小文字・大文字・数字・記号) がある", async () => {
    render(<EmailAuthScreen />);
    await switchTo("signup");
    expect(queryInput("signup-name-input")).not.toBeNull();
    expect(screen.getByText(ja.mypage.profileEdit.genderMale)).toBeTruthy();
    expect(screen.getByText(ja.mypage.profileEdit.genderFemale)).toBeTruthy();
    expect(screen.getByText(ja.auth.fields.birthday)).toBeTruthy();
    expect(queryInput("signup-email-input")).not.toBeNull();
    expect(queryInput("signup-password-input")).not.toBeNull();
    expect(screen.getByText(ja.auth.passwordRequirements.title)).toBeTruthy();
    for (const key of ["minLength", "lowercase", "uppercase", "digit", "symbol"] as const) {
      expect(screen.getByText(ja.auth.passwordRequirements[key])).toBeTruthy();
    }
  });

  it("送信ボタンの文言は「アカウントを作成」", async () => {
    render(<EmailAuthScreen />);
    await switchTo("signup");
    expect(actionButton(EA.submitSignup)).toBeTruthy();
  });

  it("規約とプライバシーポリシーへの同意文がある", async () => {
    render(<EmailAuthScreen />);
    await switchTo("signup");
    expect(screen.getByText(ja.auth.legal.termsOfService)).toBeTruthy();
    expect(screen.getByText(ja.auth.legal.privacyPolicy)).toBeTruthy();
  });

  it.each([
    { name: "名前が空", fill: { name: "" }, message: () => ja.auth.validation.nameRequired },
    { name: "メールが空", fill: { email: "" }, message: () => ja.auth.validation.emailRequired },
    { name: "メールの形式違い", fill: { email: "bad@" }, message: () => ja.auth.errorMap.invalidEmail },
    { name: "パスワードが空", fill: { password: "" }, message: () => ja.auth.validation.passwordRequired },
    { name: "5文字 (境界: 6文字未満)", fill: { password: "Ab1!x" }, message: () => ja.auth.validation.passwordMinLength },
    { name: "小文字なし", fill: { password: "ABC123!" }, message: () => ja.auth.validation.passwordLowercase },
    { name: "大文字なし", fill: { password: "abc123!" }, message: () => ja.auth.validation.passwordUppercase },
    { name: "数字なし", fill: { password: "Abcdef!" }, message: () => ja.auth.validation.passwordDigit },
    { name: "記号なし", fill: { password: "Abc1234" }, message: () => ja.auth.validation.passwordSymbol },
  ])("$name: 今と同じメッセージを出し、signUp を呼ばない", async ({ fill, message }) => {
    render(<EmailAuthScreen />);
    await switchTo("signup");
    fillSignup(fill);
    await submitSignup();
    expect(screen.getByText(message())).toBeTruthy();
    expect(signUp).not.toHaveBeenCalled();
  });

  it("6文字ちょうど (境界) で条件を満たせば登録できる", async () => {
    render(<EmailAuthScreen />);
    await switchTo("signup");
    fillSignup({ password: "Ab1!xy" });
    await submitSignup();
    expect(signUp).toHaveBeenCalledTimes(1);
  });
});

describe("[M-M07] 確認メールを送った後", () => {
  it("確認メールの案内を出し、「ログインに戻る」でログイン側がメールアドレス入力済み・パスワード空で開く", async () => {
    render(<EmailAuthScreen />);
    await switchTo("signup");
    fillSignup({ email: "fresh@example.com" });
    await submitSignup();

    expect(signUp).toHaveBeenCalledTimes(1);
    expect(screen.getByText(ja.auth.success.emailConfirmTitle)).toBeTruthy();
    expect(screen.getByText(ja.auth.success.emailConfirmationApp)).toBeTruthy();

    await press(actionButton(EA.backToLogin));

    expect(a11ySelected(tabLogin()!)).toBe(true);
    expect(input("login-email-input").value).toBe("fresh@example.com");
    expect(input("login-password-input").value).toBe("");
    expect(screen.queryByText(ja.auth.success.emailConfirmTitle)).toBeNull();
    // 画面の中で切り替える (旧 EmailLogin 画面へは遷移しない)
    expect(h.nav.navigate.mock.calls.map((c) => c[0])).not.toContain("EmailLogin");
  });
});

describe("[M-M08] 登録済みのメールで新規登録", () => {
  it("「このメールアドレスはすでに登録されています」を出し、確認メールの案内は出さない (#96)", async () => {
    signUp.mockResolvedValueOnce({
      data: null,
      error: { status: 422, code: "user_already_exists", message: "User already registered" },
    } as unknown as Awaited<ReturnType<SignUp>>);
    render(<EmailAuthScreen />);
    await switchTo("signup");
    fillSignup({ email: "existing@example.com" });
    await submitSignup();

    expect(screen.getByText(ja.auth.errorMap.emailAlreadyExists)).toBeTruthy();
    expect(screen.queryByText(ja.auth.success.emailConfirmTitle)).toBeNull();
  });

  it("登録済みでない失敗 (通信エラー) では「登録済み」と出さない", async () => {
    signUp.mockResolvedValueOnce({
      data: null,
      error: { message: "Network request failed" },
    } as unknown as Awaited<ReturnType<SignUp>>);
    render(<EmailAuthScreen />);
    await switchTo("signup");
    fillSignup();
    await submitSignup();

    expect(screen.getByText(ja.auth.errors.networkError)).toBeTruthy();
    expect(screen.queryByText(ja.auth.errorMap.emailAlreadyExists)).toBeNull();
  });
});

describe("[M-M09] 性別・生年月日 (#132)", () => {
  it("選んだ性別を signUp に渡す (生年月日が未入力なら undefined)", async () => {
    render(<EmailAuthScreen />);
    await switchTo("signup");
    fillSignup();
    await press(screen.getByText(ja.mypage.profileEdit.genderFemale));
    await submitSignup();

    expect(signUp).toHaveBeenCalledWith("new@example.com", "Test1234!", "テストユーザー", 1, undefined);
  });

  it("入力した生年月日を yyyy-MM-dd で signUp に渡す (性別は既定の男性)", async () => {
    render(<EmailAuthScreen />);
    await switchTo("signup");
    fillSignup();
    fireEvent.change(screen.getByPlaceholderText("1996"), { target: { value: "2005" } });
    fireEvent.change(screen.getByPlaceholderText("2"), { target: { value: "4" } });
    fireEvent.change(screen.getByPlaceholderText("22"), { target: { value: "9" } });
    await submitSignup();

    expect(signUp).toHaveBeenCalledWith("new@example.com", "Test1234!", "テストユーザー", 0, "2005-04-09");
  });

  it("存在しない日付 (2000/2/30) のエラーが出ている間は登録しない。直せば登録できる", async () => {
    render(<EmailAuthScreen />);
    await switchTo("signup");
    fillSignup();
    fireEvent.change(screen.getByPlaceholderText("1996"), { target: { value: "2000" } });
    fireEvent.change(screen.getByPlaceholderText("2"), { target: { value: "2" } });
    fireEvent.change(screen.getByPlaceholderText("22"), { target: { value: "30" } });
    await submitSignup();

    expect(signUp).not.toHaveBeenCalled();
    expect(screen.getByText(ja.auth.validation.birthdayInvalid)).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText("22"), { target: { value: "29" } });
    await submitSignup();
    expect(signUp).toHaveBeenCalledWith("new@example.com", "Test1234!", "テストユーザー", 0, "2000-02-29");
  });
});
