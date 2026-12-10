/**
 * 新規登録の後 (確認メール待ち) と、登録直後の仮セッション — 入口を1画面にまとめた後 (S web)
 *
 * 背景 (旧 v1〜v3): 新規登録の直後に Supabase がメール未確認の仮セッション付き SIGNED_IN を出すと、
 * isAuthenticated=true になったページが即座にリダイレクトし、確認メールの案内が消えるバグがあった。
 * 旧 signup/page.tsx は `isEmailVerified = !!user?.email_confirmed_at` のときだけ送る分岐で直した。
 * docs/specs/auth-entry.md 3 (S web) は「今の signup/page.tsx の分岐を残す」とし、
 * 入口 (/login) とメール画面 (/login/email) の両方が、メール未確認の仮セッションの人を送らない。
 *
 * Verification Checklist:
 *   [V-01] 新規登録に成功すると確認メールの案内を出し、フォームは隠れる (成功条件 7)
 *   [V-02] 案内の「ログインに戻る」で、同じ画面のログイン側がメールアドレス入力済み・パスワード空で開く
 *          (成功条件 7。旧版は /login へのリンクだった)。redirect_to も保つ (成功条件 14)
 *   [V-03] 登録済みのメールで新規登録すると「既に登録されています」と案内付きで出し、確認メールの案内は出さない
 *          (成功条件 8。今の挙動のまま #96)。それ以外の失敗でも確認メールの案内は出さない
 *   [V-05] email_confirmed_at=null の仮セッションでは、入口もメール画面もリダイレクトせず画面を出す
 *   [V-06] email_confirmed_at があるログイン済みの人は、入口でもメール画面でもダッシュボード (または redirect_to) へ
 *          送られる (成功条件 13)。旧 signup ページの送り先 /onboarding ではない
 *          (オンボーディング未完了の人は (authenticated) の layout が /onboarding へ送る)
 *
 * 2026-12-10: 旧版は AuthForm (mode=signup) と SignupPage (/signup) を直接描画し、next-intl を手書きの
 * 翻訳表でモックしていた。/signup・/signup/email のページを消して /login・/login/email に寄せたので、
 * 新しいページを本物の messages で描画する形に書き換えた。
 */

import type { Session, User } from "@supabase/supabase-js";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import type { AuthContextType } from "@swim-hub/shared/types/auth";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import jaJson from "@apps/shared/messages/ja.json";
import { withAuthEntryKeys } from "@apps/shared/__tests__/helpers/authEntryMessages";
import LoginPage from "@/app/[locale]/(unauthenticated)/login/page";
import LoginEmailPage from "@/app/[locale]/(unauthenticated)/login/email/page";
import { useAuth } from "@/contexts";
import { buildAuthContext } from "../../utils/authContext";
import { renderWithI18n } from "../../utils/render";

// auth.entry.* / auth.emailAuth.* は Developer が足すまで JSON に無いので、型だけ Contract のキーを足す
const ja = withAuthEntryKeys(jaJson);

const h = vi.hoisted(() => ({
  params: new URLSearchParams(),
  router: { push: vi.fn(), replace: vi.fn() },
}));

vi.mock("@/contexts");
vi.mock("@/i18n/navigation");
vi.mock("@/i18n/fullPageNavigation", () => ({ useFullPageRouter: () => h.router }));
vi.mock("next/navigation", () => ({ useSearchParams: () => h.params }));

type SignIn = AuthContextType["signIn"];
type SignUp = AuthContextType["signUp"];
type SignUpResult = Awaited<ReturnType<SignUp>>;

/** Supabase の AuthError の形をしたテスト用の失敗 */
const failed = (error: Record<string, unknown>) => ({ data: null, error }) as unknown as SignUpResult;

let signUp: Mock<SignUp>;
let signIn: Mock<SignIn>;

beforeEach(() => {
  h.params = new URLSearchParams();
  signUp = vi.fn<SignUp>(
    async () => ({ data: { user: { id: "new-user" }, session: null }, error: null }) as unknown as SignUpResult,
  );
  signIn = vi.fn<SignIn>(async () => ({ data: null, error: null }));
  vi.mocked(useAuth).mockReturnValue(buildAuthContext({ user: null, session: null, signUp, signIn }));
});

const emailInput = () => screen.getByTestId("email-input") as HTMLInputElement;
const passwordInput = () => screen.getByTestId("password-input") as HTMLInputElement;

function renderSignup(query: Record<string, string> = {}) {
  h.params = new URLSearchParams({ mode: "signup", ...query });
  return renderWithI18n(<LoginEmailPage />, { locale: "ja" });
}

async function fillAndSubmitSignup(email = "test@example.com") {
  fireEvent.change(screen.getByTestId("signup-name-input"), { target: { value: "テストユーザー" } });
  fireEvent.change(emailInput(), { target: { value: email } });
  fireEvent.change(passwordInput(), { target: { value: "Test1234!" } });
  await act(async () => {
    fireEvent.submit(screen.getByTestId("signup-button").closest("form")!);
  });
}

// ===========================================================================

describe("[V-01] 新規登録に成功すると確認メールの案内を出す", () => {
  it("確認メールの案内 (題と本文) を出し、フォームと送信ボタンは隠れる", async () => {
    renderSignup();
    await fillAndSubmitSignup();

    expect(signUp).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(ja.auth.success.emailConfirmTitle)).toBeInTheDocument();
    expect(screen.getByText(ja.auth.success.emailConfirmation)).toBeInTheDocument();
    expect(screen.queryByTestId("signup-button")).toBeNull();
    expect(screen.queryByTestId("signup-name-input")).toBeNull();
  });

  it("案内を出している間にリダイレクトしない", async () => {
    renderSignup();
    await fillAndSubmitSignup();
    await screen.findByText(ja.auth.success.emailConfirmTitle);
    expect(h.router.push).not.toHaveBeenCalled();
  });
});

describe("[V-02] 案内の「ログインに戻る」", () => {
  it("同じ画面のログイン側が、登録したメールアドレス入力済み・パスワード空で開く", async () => {
    renderSignup();
    await fillAndSubmitSignup("fresh@example.com");

    const back = await screen.findByTestId("back-to-login-button");
    expect(back).toHaveTextContent(ja.auth.emailAuth.backToLogin);
    await act(async () => {
      fireEvent.click(back);
    });

    expect(screen.getByTestId("email-auth-tab-login")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("login-button")).toBeInTheDocument();
    expect(emailInput().value).toBe("fresh@example.com");
    expect(passwordInput().value).toBe("");
    expect(screen.queryByText(ja.auth.success.emailConfirmTitle)).toBeNull();
  });

  it("戻った後にログインすると redirect_to の先へ着く", async () => {
    renderSignup({ redirect_to: "/ja/teams/team-abc" });
    await fillAndSubmitSignup("fresh@example.com");
    await act(async () => {
      fireEvent.click(await screen.findByTestId("back-to-login-button"));
    });
    fireEvent.change(passwordInput(), { target: { value: "Test1234!" } });
    await act(async () => {
      fireEvent.submit(screen.getByTestId("login-button").closest("form")!);
    });

    expect(signIn).toHaveBeenCalledWith("fresh@example.com", "Test1234!");
    await waitFor(() => expect(h.router.push).toHaveBeenCalledWith("/teams/team-abc"));
  });
});

describe("[V-03] 新規登録に失敗したとき", () => {
  it("登録済みのメールアドレス (code=user_already_exists) は「既に登録されています」と次にすることを案内し、確認メールの案内は出さない (#96)", async () => {
    signUp.mockResolvedValueOnce(
      failed({ status: 422, code: "user_already_exists", message: "User already registered" }),
    );
    renderSignup();
    await fillAndSubmitSignup("existing@example.com");

    expect(await screen.findByText(ja.auth.supabaseErrors.userAlreadyRegisteredWithHint)).toBeInTheDocument();
    expect(screen.queryByText(ja.auth.success.emailConfirmTitle)).toBeNull();
    // 新規登録側に留まり、直して送り直せる
    expect(screen.getByTestId("signup-button")).not.toBeDisabled();
    expect(screen.getByTestId("email-auth-tab-signup")).toHaveAttribute("aria-selected", "true");
  });

  it("登録済み以外の失敗 (通信エラー) では「既に登録されています」と出さず、確認メールの案内も出さない", async () => {
    signUp.mockResolvedValueOnce(failed({ message: "network error" }));
    renderSignup();
    await fillAndSubmitSignup();

    expect(await screen.findByText(ja.auth.errors.networkError)).toBeInTheDocument();
    expect(screen.queryByText(ja.auth.supabaseErrors.userAlreadyRegisteredWithHint)).toBeNull();
    expect(screen.queryByText(ja.auth.success.emailConfirmTitle)).toBeNull();
  });
});

// ===========================================================================
// [V-05] / [V-06] ログイン済み・仮セッションで入口・メール画面に来たとき
// ===========================================================================

const UNVERIFIED: AuthState = {
  user: { id: "test-user-id", email: "test@example.com", email_confirmed_at: undefined, confirmed_at: undefined },
  session: { access_token: "fake-token" },
};
const UNVERIFIED_WITH_CONFIRMED_AT: AuthState = {
  // confirmed_at はあるが email_confirmed_at が無い: 旧 v3 で confirmed_at を判定に使わないことにした
  user: { id: "test-user-id", email: "test@example.com", email_confirmed_at: undefined, confirmed_at: "2026-06-29T00:00:00.000Z" },
  session: { access_token: "fake-token" },
};
const VERIFIED: AuthState = {
  user: {
    id: "test-user-id",
    email: "test@example.com",
    email_confirmed_at: "2026-06-29T00:00:00.000Z",
    confirmed_at: "2026-06-29T00:00:00.000Z",
  },
  session: { access_token: "fake-token" },
};

type AuthState = { user: Partial<User>; session: { access_token: string } };

function authAs(state: AuthState) {
  vi.mocked(useAuth).mockReturnValue(
    buildAuthContext({
      user: state.user,
      session: state.session as unknown as Session,
      signUp,
      signIn,
    }),
  );
}

const PAGES = [
  {
    name: "入口 (/login)",
    render: () => renderWithI18n(<LoginPage />, { locale: "ja" }),
    shown: () => screen.queryByTestId("email-signin-button"),
  },
  {
    name: "メール画面 (/login/email)",
    render: () => renderWithI18n(<LoginEmailPage />, { locale: "ja" }),
    shown: () => screen.queryByTestId("email-auth-tab-login"),
  },
  {
    name: "メール画面の新規登録側 (/login/email?mode=signup)",
    render: () => {
      h.params = new URLSearchParams({ mode: "signup" });
      return renderWithI18n(<LoginEmailPage />, { locale: "ja" });
    },
    shown: () => screen.queryByTestId("signup-button") ?? screen.queryByTestId("email-auth-tab-signup"),
  },
] as const;

describe.each(PAGES)("[V-05] メール未確認の仮セッション — $name", ({ render, shown }) => {
  it("email_confirmed_at が無く session がある (登録直後) ならリダイレクトせず、画面を出す", async () => {
    authAs(UNVERIFIED);
    render();
    await act(async () => {
      await Promise.resolve();
    });
    expect(h.router.push).not.toHaveBeenCalled();
    expect(h.router.replace).not.toHaveBeenCalled();
    expect(shown()).not.toBeNull();
  });

  it("confirmed_at だけがあり email_confirmed_at が無い場合もリダイレクトしない", async () => {
    authAs(UNVERIFIED_WITH_CONFIRMED_AT);
    render();
    await act(async () => {
      await Promise.resolve();
    });
    expect(h.router.push).not.toHaveBeenCalled();
    expect(shown()).not.toBeNull();
  });

  it("未ログイン (user=null・session=null) ならリダイレクトせず、画面を出す", async () => {
    render();
    await act(async () => {
      await Promise.resolve();
    });
    expect(h.router.push).not.toHaveBeenCalled();
    expect(shown()).not.toBeNull();
  });
});

describe.each(PAGES)("[V-06] メール確認済みのログイン済み — $name", ({ render, shown }) => {
  it("ダッシュボードへ1回だけ送り、/onboarding へは送らない。画面の中身は出さない", async () => {
    authAs(VERIFIED);
    render();
    await waitFor(() => expect(h.router.push).toHaveBeenCalledTimes(1));
    expect(h.router.push).toHaveBeenCalledWith("/dashboard");
    expect(h.router.push).not.toHaveBeenCalledWith("/onboarding");
    expect(shown()).toBeNull();
  });
});

describe("[V-06] redirect_to 付きで、ログイン済みの人が来たとき", () => {
  it.each([
    ["入口", () => renderWithI18n(<LoginPage />, { locale: "ja" })],
    ["メール画面", () => renderWithI18n(<LoginEmailPage />, { locale: "ja" })],
  ])("%s: redirect_to の先 (locale を除いたパス) へ送る", async (_name, render) => {
    h.params = new URLSearchParams({ redirect_to: "/ja/scanner-import/abc" });
    authAs(VERIFIED);
    render();
    await waitFor(() => expect(h.router.push).toHaveBeenCalledWith("/scanner-import/abc"));
  });
});
