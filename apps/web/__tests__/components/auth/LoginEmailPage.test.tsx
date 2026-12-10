/**
 * メール画面 (/[locale]/login/email) — ログイン | 新規登録 の切り替え (S web)
 *
 * 仕様: docs/specs/auth-entry.md 2-2 (メール画面)・3 (S web)・5 の成功条件
 *   [W-M01] タイトル「メールアドレスで続ける」と、入口 (/login) へ戻るリンク (redirect_to を保つ)
 *   [W-M02] 上部に「ログイン | 新規登録」。role="tablist"・role="tab"・aria-selected。
 *           ?mode=signup のときだけ新規登録側で開き、それ以外は必ずログイン側 (成功条件 4。3 の S web)
 *   [W-M03] 切り替えるとメールアドレスは残り、パスワードとエラーは消える (成功条件 5)
 *   [W-M04] ログイン側: 項目と検証は今と同じ。誤った組・通信エラーで今と同じメッセージ、もう一度押せる。
 *           成功すると redirect_to (無ければ /dashboard) へ (成功条件 6・14)
 *   [W-M05] ログイン側の「パスワードを忘れた方」は /reset-password へ (成功条件 17)
 *   [W-M06] 新規登録側: 名前・性別・生年月日・メール・パスワード (条件の一覧) と同意文。検証は今と同じ (成功条件 7・9)
 *   [W-M07] redirect_to は、切り替えても・戻っても引き継ぐ (成功条件 14。3 の S web)
 *   [W-M08] 文言はロケールに従う (ja / en。旧 AuthForm.i18n.test.tsx の観点を移した)
 *
 * 新規登録の送信後 (確認メールの案内・「ログインに戻る」・登録済み) と、ログイン済みで来たときは
 * signup-email-confirmation.test.tsx が見る。
 *
 * 切り替えは画面の中の状態で行う (URL の mode は最初に開く側を決めるだけ)。
 * next/navigation の useSearchParams はこのファイルで固定の値を返す。
 */

import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AuthContextType } from "@swim-hub/shared/types/auth";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import enJson from "@apps/shared/messages/en.json";
import jaJson from "@apps/shared/messages/ja.json";
import {
  OLD_AUTH_WORDING_JA as OLD,
  OLD_CROSS_LINK_PATTERN_JA,
  withAuthEntryKeys,
} from "@apps/shared/__tests__/helpers/authEntryMessages";
import LoginEmailPage from "@/app/[locale]/(unauthenticated)/login/email/page";
import { useAuth } from "@/contexts";
import { buildAuthContext } from "../../utils/authContext";
import { renderWithI18n, type TestLocale } from "../../utils/render";

// auth.entry.* / auth.emailAuth.* は Developer が足すまで JSON に無いので、型だけ Contract のキーを足す
const ja = withAuthEntryKeys(jaJson);
const en = withAuthEntryKeys(enJson);

const h = vi.hoisted(() => ({
  params: new URLSearchParams(),
  router: { push: vi.fn(), replace: vi.fn() },
}));

vi.mock("@/contexts");
vi.mock("@/i18n/navigation");
vi.mock("@/i18n/fullPageNavigation", () => ({ useFullPageRouter: () => h.router }));
vi.mock("next/navigation", () => ({ useSearchParams: () => h.params }));

const MESSAGES = { ja, en } as const;

type SignIn = AuthContextType["signIn"];
type SignUp = AuthContextType["signUp"];
type SignInResult = Awaited<ReturnType<SignIn>>;

/** Supabase の AuthError の形をしたテスト用の失敗 */
const failed = (error: Record<string, unknown>) => ({ data: null, error }) as unknown as SignInResult;

let signIn: Mock<SignIn>;
let signUp: Mock<SignUp>;

beforeEach(() => {
  h.params = new URLSearchParams();
  signIn = vi.fn<SignIn>(async () => ({ data: null, error: null }));
  signUp = vi.fn<SignUp>(async () => ({ data: null, error: null }));
  vi.mocked(useAuth).mockReturnValue(buildAuthContext({ user: null, session: null, signIn, signUp }));
});

function renderPage(query: Record<string, string> = {}, locale: TestLocale = "ja") {
  h.params = new URLSearchParams(query);
  return renderWithI18n(<LoginEmailPage />, { locale });
}

const tabLogin = () => screen.getByTestId("email-auth-tab-login");
const tabSignup = () => screen.getByTestId("email-auth-tab-signup");
const emailInput = () => screen.getByTestId("email-input") as HTMLInputElement;
const passwordInput = () => screen.getByTestId("password-input") as HTMLInputElement;

function setValue(el: HTMLElement, value: string) {
  fireEvent.change(el, { target: { value } });
}

async function submit(form: "login" | "signup") {
  const button = screen.getByTestId(form === "login" ? "login-button" : "signup-button");
  const formEl = button.closest("form");
  await act(async () => {
    // ブラウザの required 検証を経由せず、送信ハンドラを走らせる
    if (formEl) fireEvent.submit(formEl);
    else fireEvent.click(button);
  });
}

async function switchTo(side: "login" | "signup") {
  await act(async () => {
    fireEvent.click(side === "login" ? tabLogin() : tabSignup());
  });
}

const hrefOf = (el: HTMLElement) => new URL(el.getAttribute("href") ?? "", "http://localhost");

// ---------------------------------------------------------------------------

describe("[W-M01] タイトルと戻るリンク", () => {
  it("見出しは「メールアドレスで続ける」", () => {
    renderPage();
    expect(screen.getByRole("heading", { name: ja.auth.emailAuth.title })).toBeInTheDocument();
  });

  it("戻るリンクは入口 (/login) を指す", () => {
    renderPage();
    const back = hrefOf(screen.getByTestId("back-to-login-options-link"));
    expect(back.pathname).toBe("/login");
    expect(back.searchParams.get("redirect_to")).toBeNull();
  });

  it("旧画面の題 (メールでログイン) と、新規登録 (/signup) へのリンクは出さない", () => {
    const { container } = renderPage();
    expect(screen.queryByText(ja.auth.signin.emailPageTitle)).toBeNull();
    expect(screen.queryByTestId("signup-link")).toBeNull();
    expect(screen.queryByText(OLD.switchToSignup)).toBeNull();
    expect(screen.queryByText(OLD_CROSS_LINK_PATTERN_JA)).toBeNull();
    expect(container.querySelector('a[href^="/signup"]')).toBeNull();
  });
});

describe("[W-M02] ログイン | 新規登録 の切り替え", () => {
  it("tablist の中に2つの tab があり、文言は「ログイン」「新規登録」", () => {
    renderPage();
    const tablist = screen.getByRole("tablist");
    const tabs = within(tablist).getAllByRole("tab");
    expect(tabs).toEqual([tabLogin(), tabSignup()]);
    expect(tabLogin()).toHaveTextContent(ja.auth.emailAuth.tabLogin);
    expect(tabSignup()).toHaveTextContent(ja.auth.emailAuth.tabSignup);
  });

  it.each([
    ["mode なし", {}],
    ["mode=login", { mode: "login" }],
    ["mode=SIGNUP (大文字は別物)", { mode: "SIGNUP" }],
    ["mode=空", { mode: "" }],
    ["mode=不正な値", { mode: "register" }],
  ])("%s ならログイン側で開く", (_label, query) => {
    renderPage(query as Record<string, string>);
    expect(tabLogin()).toHaveAttribute("aria-selected", "true");
    expect(tabSignup()).toHaveAttribute("aria-selected", "false");
    expect(screen.getByTestId("login-button")).toBeInTheDocument();
    expect(screen.queryByTestId("signup-name-input")).toBeNull();
  });

  it("?mode=signup のときだけ新規登録側で開く", () => {
    renderPage({ mode: "signup" });
    expect(tabSignup()).toHaveAttribute("aria-selected", "true");
    expect(tabLogin()).toHaveAttribute("aria-selected", "false");
    expect(screen.getByTestId("signup-button")).toBeInTheDocument();
    expect(screen.queryByTestId("login-button")).toBeNull();
  });

  it("タブを押すと切り替わり、もう一度押すと戻る", async () => {
    renderPage();
    await switchTo("signup");
    expect(tabSignup()).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("signup-name-input")).toBeInTheDocument();
    expect(screen.queryByTestId("login-button")).toBeNull();

    await switchTo("login");
    expect(tabLogin()).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("login-button")).toBeInTheDocument();
    expect(screen.queryByTestId("signup-name-input")).toBeNull();
  });

  it("切り替えの「アカウントをお持ちの方はこちら」ボタン (旧 AuthForm) は無い", async () => {
    renderPage();
    expect(screen.queryByTestId("toggle-auth-mode-button")).toBeNull();
    await switchTo("signup");
    expect(screen.queryByTestId("toggle-auth-mode-button")).toBeNull();
    expect(screen.queryByText(OLD.switchToSignin)).toBeNull();
    expect(screen.queryByText(OLD_CROSS_LINK_PATTERN_JA)).toBeNull();
  });
});

describe("[W-M03] 切り替えたとき", () => {
  it("メールアドレスは残る (ログイン → 新規登録 → ログイン)", async () => {
    renderPage();
    setValue(emailInput(), "keep@example.com");
    await switchTo("signup");
    expect(emailInput().value).toBe("keep@example.com");

    setValue(emailInput(), "edited@example.com");
    await switchTo("login");
    expect(emailInput().value).toBe("edited@example.com");
  });

  it("パスワードは消える (どちら向きでも)", async () => {
    renderPage();
    setValue(passwordInput(), "Secret123!");
    await switchTo("signup");
    expect(passwordInput().value).toBe("");

    setValue(passwordInput(), "Another123!");
    await switchTo("login");
    expect(passwordInput().value).toBe("");
  });

  it("ログイン側のエラーは、切り替えると消え、戻しても出ない", async () => {
    signIn.mockResolvedValueOnce(failed({ message: "Invalid login credentials" }));
    renderPage();
    setValue(emailInput(), "user@example.com");
    setValue(passwordInput(), "wrong-pass");
    await submit("login");
    expect(screen.getByText(ja.auth.errors.invalidCredentials)).toBeInTheDocument();

    await switchTo("signup");
    expect(screen.queryByText(ja.auth.errors.invalidCredentials)).toBeNull();
    await switchTo("login");
    expect(screen.queryByText(ja.auth.errors.invalidCredentials)).toBeNull();
  });

  it("新規登録側のエラーは、切り替えると消え、戻しても出ない", async () => {
    renderPage({ mode: "signup" });
    await submit("signup");
    expect(screen.getByText(ja.auth.validation.nameRequired)).toBeInTheDocument();

    await switchTo("login");
    expect(screen.queryByText(ja.auth.validation.nameRequired)).toBeNull();
    await switchTo("signup");
    expect(screen.queryByText(ja.auth.validation.nameRequired)).toBeNull();
  });
});

describe("[W-M04] ログイン側", () => {
  it("メール (type=email・required)・パスワード (required) と「ログイン」ボタン", () => {
    renderPage();
    expect(emailInput()).toHaveAttribute("type", "email");
    expect(emailInput()).toBeRequired();
    expect(passwordInput()).toHaveAttribute("type", "password");
    expect(passwordInput()).toBeRequired();
    expect(screen.getByTestId("login-button")).toHaveTextContent(ja.auth.emailAuth.submitLogin);
  });

  it("正しい組なら signIn(メール, パスワード) を1回呼び、redirect_to が無ければ /dashboard へ", async () => {
    renderPage();
    setValue(emailInput(), "user@example.com");
    setValue(passwordInput(), "Secret123!");
    await submit("login");

    expect(signIn).toHaveBeenCalledTimes(1);
    expect(signIn).toHaveBeenCalledWith("user@example.com", "Secret123!");
    await waitFor(() => expect(h.router.push).toHaveBeenCalledWith("/dashboard"));
  });

  it("誤った組: 「メールアドレスまたはパスワードが正しくありません」を出し、もう一度押せる", async () => {
    signIn.mockResolvedValueOnce(failed({ status: 400, message: "Invalid login credentials" }));
    renderPage();
    setValue(emailInput(), "user@example.com");
    setValue(passwordInput(), "wrong-pass");
    await submit("login");

    expect(screen.getByText(ja.auth.errors.invalidCredentials)).toBeInTheDocument();
    expect(h.router.push).not.toHaveBeenCalled();
    expect(screen.getByTestId("login-button")).not.toBeDisabled();

    setValue(passwordInput(), "Secret123!");
    await submit("login");
    expect(signIn).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(h.router.push).toHaveBeenCalledTimes(1));
  });

  it("通信エラー: 通信エラーのメッセージを出し、もう一度押せる", async () => {
    signIn.mockResolvedValueOnce(failed({ message: "Failed to fetch: network error" }));
    renderPage();
    setValue(emailInput(), "user@example.com");
    setValue(passwordInput(), "Secret123!");
    await submit("login");

    expect(screen.getByText(ja.auth.errors.networkError)).toBeInTheDocument();
    expect(screen.getByTestId("login-button")).not.toBeDisabled();
    await submit("login");
    expect(signIn).toHaveBeenCalledTimes(2);
  });

  it("送信中はボタンを押せない (二重送信しない)", async () => {
    let finish!: (v: SignInResult) => void;
    signIn.mockImplementationOnce(() => new Promise<SignInResult>((resolve) => (finish = resolve)));
    renderPage();
    setValue(emailInput(), "user@example.com");
    setValue(passwordInput(), "Secret123!");
    await submit("login");
    expect(screen.getByTestId("login-button")).toBeDisabled();

    await act(async () => finish({ data: null, error: null }));
  });
});

describe("[W-M05] パスワードを忘れたとき", () => {
  it("ログイン側に /reset-password へのリンクがある", () => {
    renderPage();
    const link = screen.getByTestId("forgot-password-link");
    expect(hrefOf(link).pathname).toBe("/reset-password");
    expect(link).toHaveTextContent(ja.auth.forgotPassword);
  });

  it("新規登録側には出さない", async () => {
    renderPage({ mode: "signup" });
    expect(screen.queryByTestId("forgot-password-link")).toBeNull();
  });
});

describe("[W-M06] 新規登録側の項目と検証", () => {
  it("名前・性別・生年月日・メール・パスワードと、パスワードの条件の一覧がある", () => {
    renderPage({ mode: "signup" });
    expect(screen.getByTestId("signup-name-input")).toBeInTheDocument();
    const gender = screen.getByRole("group", { name: ja.auth.fields.gender });
    expect(within(gender).getByRole("button", { name: ja.auth.fields.genderMale })).toHaveAttribute("aria-pressed", "true");
    expect(within(gender).getByRole("button", { name: ja.auth.fields.genderFemale })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("textbox", { name: ja.common.birthdayInput.yearLabel })).toBeInTheDocument();
    expect(emailInput()).toBeInTheDocument();
    expect(passwordInput()).toHaveAttribute("autocomplete", "new-password");
    expect(screen.getByText(ja.auth.passwordRequirements.title)).toBeInTheDocument();
    for (const key of ["minLength", "lowercase", "uppercase", "digit", "symbol"] as const) {
      expect(screen.getByText(ja.auth.passwordRequirements[key])).toBeInTheDocument();
    }
  });

  it("送信ボタンは「アカウントを作成」", () => {
    renderPage({ mode: "signup" });
    expect(screen.getByTestId("signup-button")).toHaveTextContent(ja.auth.emailAuth.submitSignup);
  });

  it("規約とプライバシーポリシーへの同意文がある", () => {
    renderPage({ mode: "signup" });
    const notice = screen.getByTestId("auth-legal-notice");
    expect(notice.querySelector('a[href="/terms"]')?.textContent).toBe(ja.auth.legal.termsOfService);
    expect(notice.querySelector('a[href="/privacy"]')?.textContent).toBe(ja.auth.legal.privacyPolicy);
  });

  it.each([
    { name: "名前が空", values: { name: "" }, message: () => ja.auth.validation.nameRequired },
    { name: "名前が空白だけ", values: { name: "   " }, message: () => ja.auth.validation.nameRequired },
    { name: "5文字 (境界: 6文字未満)", values: { password: "Ab1!x" }, message: () => ja.auth.validation.passwordMinLength },
    { name: "小文字なし", values: { password: "ABC123!" }, message: () => ja.auth.validation.passwordLowercase },
    { name: "大文字なし", values: { password: "abc123!" }, message: () => ja.auth.validation.passwordUppercase },
    { name: "数字なし", values: { password: "Abcdef!" }, message: () => ja.auth.validation.passwordDigit },
    { name: "記号なし", values: { password: "Abc1234" }, message: () => ja.auth.validation.passwordSymbol },
  ])("$name: 今と同じメッセージを出し、signUp を呼ばない", async ({ values, message }) => {
    renderPage({ mode: "signup" });
    const v = { name: "テストユーザー", email: "new@example.com", password: "Test1234!", ...values };
    setValue(screen.getByTestId("signup-name-input"), v.name);
    setValue(emailInput(), v.email);
    setValue(passwordInput(), v.password);
    await submit("signup");

    expect(screen.getByText(message())).toBeInTheDocument();
    expect(signUp).not.toHaveBeenCalled();
  });

  it("6文字ちょうど (境界) で条件を満たせば signUp(メール, パスワード, 名前, 性別, 生年月日) を呼ぶ", async () => {
    renderPage({ mode: "signup" });
    setValue(screen.getByTestId("signup-name-input"), "テストユーザー");
    setValue(emailInput(), "new@example.com");
    setValue(passwordInput(), "Ab1!xy");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: ja.auth.fields.genderFemale }));
    });
    await submit("signup");

    expect(signUp).toHaveBeenCalledTimes(1);
    expect(signUp).toHaveBeenCalledWith("new@example.com", "Ab1!xy", "テストユーザー", 1, undefined);
  });

  it("存在しない日付 (2000/2/30) のエラーが出ている間は登録せず、直せば登録できる (旧 AuthForm.birthdayInvalid.test.tsx から移した。#132)", async () => {
    const user = userEvent.setup();
    renderPage({ mode: "signup" });
    await user.type(screen.getByTestId("signup-name-input"), "テストユーザー");
    await user.type(emailInput(), "new@example.com");
    await user.type(passwordInput(), "Test1234!");
    await user.type(screen.getByRole("textbox", { name: "生年" }), "2000");
    await user.type(screen.getByRole("textbox", { name: "生月" }), "2");
    await user.type(screen.getByRole("textbox", { name: "生日" }), "30");
    expect(await screen.findByText(ja.common.birthdayInput.invalidDate)).toBeInTheDocument();

    await submit("signup");
    expect(await screen.findByText(ja.auth.validation.birthdayInvalid)).toBeInTheDocument();
    expect(signUp).not.toHaveBeenCalled();

    const day = screen.getByRole("textbox", { name: "生日" });
    await user.clear(day);
    await user.type(day, "29");
    await submit("signup");
    await waitFor(() =>
      expect(signUp).toHaveBeenCalledWith("new@example.com", "Test1234!", "テストユーザー", 0, "2000-02-29"),
    );
  });
});

describe("[W-M07] redirect_to の引き継ぎ", () => {
  const RT = "/ja/scanner-import/8f5b8c2e?x=1";

  it("戻るリンクは redirect_to を保ったまま入口 (/login) へ戻る (ログイン側・新規登録側とも)", async () => {
    renderPage({ redirect_to: RT });
    let back = hrefOf(screen.getByTestId("back-to-login-options-link"));
    expect(back.pathname).toBe("/login");
    expect(back.searchParams.get("redirect_to")).toBe(RT);
    expect(back.searchParams.get("mode")).toBeNull();

    await switchTo("signup");
    back = hrefOf(screen.getByTestId("back-to-login-options-link"));
    expect(back.pathname).toBe("/login");
    expect(back.searchParams.get("redirect_to")).toBe(RT);
  });

  it("新規登録側に切り替えてからログイン側に戻ってログインしても、redirect_to の先へ着く", async () => {
    renderPage({ redirect_to: "/ja/teams/team-abc" });
    await switchTo("signup");
    await switchTo("login");
    setValue(emailInput(), "user@example.com");
    setValue(passwordInput(), "Secret123!");
    await submit("login");

    await waitFor(() => expect(h.router.push).toHaveBeenCalledWith("/teams/team-abc"));
  });

  it("?mode=signup で来てログイン側に切り替えてログインしても、redirect_to の先へ着く", async () => {
    renderPage({ mode: "signup", redirect_to: "/en/mypage" });
    await switchTo("login");
    setValue(emailInput(), "user@example.com");
    setValue(passwordInput(), "Secret123!");
    await submit("login");

    await waitFor(() => expect(h.router.push).toHaveBeenCalledWith("/mypage"));
  });
});

describe.each(["ja", "en"] as const)("[W-M08] 文言のロケール — %s", (locale) => {
  const M = MESSAGES[locale];

  it("見出し・タブ・ログインボタンがそのロケールの文言", () => {
    renderPage({}, locale);
    expect(screen.getByRole("heading", { name: M.auth.emailAuth.title })).toBeInTheDocument();
    expect(tabLogin()).toHaveTextContent(M.auth.emailAuth.tabLogin);
    expect(tabSignup()).toHaveTextContent(M.auth.emailAuth.tabSignup);
    expect(screen.getByTestId("login-button")).toHaveTextContent(M.auth.emailAuth.submitLogin);
    expect(screen.getByTestId("forgot-password-link")).toHaveTextContent(M.auth.forgotPassword);
  });

  it("新規登録側のボタン・検証メッセージ・パスワードの条件がそのロケールの文言", async () => {
    renderPage({ mode: "signup" }, locale);
    expect(screen.getByTestId("signup-button")).toHaveTextContent(M.auth.emailAuth.submitSignup);
    expect(screen.getByText(M.auth.passwordRequirements.title)).toBeInTheDocument();
    await submit("signup");
    expect(screen.getByText(M.auth.validation.nameRequired)).toBeInTheDocument();
  });
});

it("[W-M08] ja と en の期待値が異なる (同じならロケールの切り替えを確かめられない)", () => {
  expect(ja.auth.emailAuth.tabLogin).not.toBe(en.auth.emailAuth.tabLogin);
  expect(ja.auth.emailAuth.submitSignup).not.toBe(en.auth.emailAuth.submitSignup);
  expect(ja.auth.validation.nameRequired).not.toBe(en.auth.validation.nameRequired);
});
