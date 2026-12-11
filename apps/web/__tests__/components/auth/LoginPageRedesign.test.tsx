/**
 * 入口 (/[locale]/login) — ログインと新規登録の入口を1画面にまとめる (S web)
 *
 * 仕様: docs/specs/auth-entry.md 2-1 (入口)・3 (S web)・5 の成功条件
 *   [W-E01] タイトルはアプリ名「SwimHub」だけ (2026-12-11 に「へようこそ」を外した)。「アカウント作成」「ログイン」の題と、
 *           新規登録 (/signup) への行き来のリンクは無い (成功条件 1)
 *   [W-E02] 「1つのアカウントで…すべてのアプリをご利用いただけます」を出す (2-1 の 3)
 *   [W-E03] ボタンは Apple → Google → メールの順で、文言は「〜で続ける」(成功条件 2。今は Google が先)
 *   [W-E04] Apple・Google は今と同じ関数 (useAuth().signInWithOAuth) を今と同じ引数で呼ぶ (成功条件 3)。
 *           redirectTo を渡さないので、AuthProvider が URL の redirect_to を引き継ぐ (成功条件 14)
 *   [W-E05] 「メールアドレスで続ける」は /login/email (ログイン側) へ。redirect_to を引き継ぐ (成功条件 4・14)
 *   [W-E06] 「直近で利用」は前回の手段のボタン1つにだけ付き、読み上げ (説明) にも入る (成功条件 10)
 *   [W-E07] 1つの処理中は他のボタンを押せない (2-1 の 6)
 *   [W-E08] エラーは今の出し方のまま (OAuth の失敗・URL の ?error=)
 *   [W-E09] 規約とプライバシーポリシーへの同意文がある (成功条件 9)
 *
 * ログイン済みで来たときの振る舞い (メール未確認の仮セッションを送らない) は
 * signup-email-confirmation.test.tsx、redirect_to の locale 除去は auth/loginRedirectLocaleStrip.test.tsx が見る。
 *
 * 2026-12-10: 旧版はログイン画面リデザイン (Google → Apple → メール、/signup への誘導リンク) と
 * EmailSignInForm を見ていた。入口を1画面にまとめたので、入口の仕様に書き換えた
 * (メール画面は LoginEmailPage.test.tsx)。
 */

import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import type { AuthContextType } from "@swim-hub/shared/types/auth";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import jaJson from "@apps/shared/messages/ja.json";
import {
  OLD_AUTH_WORDING_JA as OLD,
  OLD_CROSS_LINK_PATTERN_JA,
  withAuthEntryKeys,
} from "@apps/shared/__tests__/helpers/authEntryMessages";
import LoginPage from "@/app/[locale]/(unauthenticated)/login/page";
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

const ENTRY = ja.auth.entry;
const LAST_USED = ja.auth.signin.lastUsed;
const COOKIE = "swimhub_last_login_method";

type SignInWithOAuth = AuthContextType["signInWithOAuth"];
type OAuthResult = Awaited<ReturnType<SignInWithOAuth>>;

let signInWithOAuth: Mock<SignInWithOAuth>;

beforeEach(() => {
  h.params = new URLSearchParams();
  signInWithOAuth = vi.fn<SignInWithOAuth>(async () => ({ error: null }));
  vi.mocked(useAuth).mockReturnValue(
    buildAuthContext({ user: null, session: null, signInWithOAuth }),
  );
});

afterEach(() => {
  document.cookie = `${COOKIE}=; Path=/; Max-Age=0`;
});

const appleButton = () => screen.getByTestId("apple-signin-button");
const googleButton = () => screen.getByTestId("google-signin-button");
const emailButton = () => screen.getByTestId("email-signin-button");
const text = (el: Element) => (el.textContent ?? "").trim();

async function renderEntry() {
  const utils = renderWithI18n(<LoginPage />, { locale: "ja" });
  // 「直近で利用」は Cookie をハイドレーション後に読む
  await act(async () => {
    await Promise.resolve();
  });
  return utils;
}

describe("[W-E01] タイトルと、消えるもの", () => {
  it("見出しはアプリ名「SwimHub」", async () => {
    await renderEntry();
    expect(screen.getByRole("heading", { name: ENTRY.title })).toBeInTheDocument();
  });

  it("「アカウント作成」「ログイン」の題・サブタイトルは出さない", async () => {
    await renderEntry();
    // 旧画面の題・サブタイトルは、キーを消したので文字列で書く (OLD_AUTH_WORDING_JA)。
    // 旧入口のサブタイトル auth.signin.entrySubtitle (「SwimHubへようこそ」) は出さないので、見出しが1つであることで見る
    for (const t of [OLD.signupTitle, OLD.signupSubtitle, ja.auth.signin.title]) {
      expect(screen.queryByText(t), t).toBeNull();
    }
    expect(screen.getAllByRole("heading")).toHaveLength(1);
    expect(screen.getAllByText(ENTRY.title)).toHaveLength(1);
  });

  it("新規登録 (/signup) への行き来のリンクは無い", async () => {
    const { container } = await renderEntry();
    expect(screen.queryByTestId("signup-link")).toBeNull();
    expect(screen.queryByText(OLD.switchToSignup)).toBeNull();
    expect(screen.queryByText(OLD_CROSS_LINK_PATTERN_JA)).toBeNull();
    expect(container.querySelector('a[href^="/signup"]')).toBeNull();
  });
});

describe("[W-E02] 3アプリ共通アカウントの案内", () => {
  it("「1つのアカウントで、SwimHub・Scanner・Timer すべてのアプリをご利用いただけます」を出す", async () => {
    await renderEntry();
    expect(screen.getByText(ENTRY.crossAppNotice)).toBeInTheDocument();
  });
});

describe("[W-E03] ボタンの並びと文言", () => {
  it("Apple → Google → メール の順に並ぶ", async () => {
    await renderEntry();
    expect(appleButton().compareDocumentPosition(googleButton()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(googleButton().compareDocumentPosition(emailButton()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("文言は「Appleで続ける」「Googleで続ける」「メールアドレスで続ける」", async () => {
    await renderEntry();
    expect(text(appleButton())).toBe(ENTRY.withApple);
    expect(text(googleButton())).toBe(ENTRY.withGoogle);
    expect(text(emailButton())).toBe(ENTRY.withEmail);
  });

  it("「〜でログイン」「Emailでログイン」の旧文言は出ない", async () => {
    await renderEntry();
    for (const t of [ja.auth.appleSignin, ja.auth.googleSignin, OLD.signinEmailMethodButton, OLD.appleSignup, OLD.googleSignup]) {
      expect(screen.queryByText(t), t).toBeNull();
    }
  });
});

describe("[W-E04] Apple・Google を押したとき", () => {
  it("「Appleで続ける」は signInWithOAuth('apple') を1回だけ呼ぶ (redirectTo を渡さない)", async () => {
    await renderEntry();
    await act(async () => {
      fireEvent.click(appleButton());
    });
    expect(signInWithOAuth).toHaveBeenCalledTimes(1);
    expect(signInWithOAuth.mock.calls[0]).toEqual(["apple"]);
  });

  it("「Googleで続ける」は今と同じ引数で signInWithOAuth('google', …) を1回だけ呼ぶ", async () => {
    await renderEntry();
    await act(async () => {
      fireEvent.click(googleButton());
    });
    expect(signInWithOAuth).toHaveBeenCalledTimes(1);
    expect(signInWithOAuth.mock.calls[0]).toEqual([
      "google",
      { queryParams: { access_type: "offline", prompt: "consent" } },
    ]);
  });
});

describe("[W-E05] 「メールアドレスで続ける」の行き先", () => {
  const hrefOf = () => new URL(emailButton().getAttribute("href") ?? "", "http://localhost");

  it("redirect_to が無ければ /login/email (mode を付けない = ログイン側)", async () => {
    await renderEntry();
    const url = hrefOf();
    expect(url.pathname).toBe("/login/email");
    expect(url.searchParams.get("mode")).toBeNull();
    expect(url.searchParams.get("redirect_to")).toBeNull();
  });

  it("redirect_to があればそのまま引き継ぐ", async () => {
    h.params = new URLSearchParams({ redirect_to: "/ja/scanner-import/abc?x=1" });
    await renderEntry();
    const url = hrefOf();
    expect(url.pathname).toBe("/login/email");
    expect(url.searchParams.get("redirect_to")).toBe("/ja/scanner-import/abc?x=1");
    expect(url.searchParams.get("mode")).toBeNull();
  });
});

describe("[W-E06] 「直近で利用」", () => {
  const CASES = [
    { method: "apple", button: appleButton },
    { method: "google", button: googleButton },
    { method: "email", button: emailButton },
  ] as const;

  it.each(CASES)("前回が $method なら、そのボタンにだけ付き、説明として読み上げる", async ({ method, button }) => {
    document.cookie = `${COOKIE}=${method}; Path=/`;
    await renderEntry();

    await waitFor(() => expect(screen.getAllByText(LAST_USED)).toHaveLength(1));
    expect(screen.getByTestId(`last-used-badge-${method}`)).toBeInTheDocument();
    expect(button()).toHaveAccessibleDescription(LAST_USED);
    for (const other of CASES.filter((c) => c.method !== method)) {
      expect(screen.queryByTestId(`last-used-badge-${other.method}`)).toBeNull();
      expect(other.button()).not.toHaveAccessibleDescription(LAST_USED);
    }
  });

  it("前回の記録が無ければ、どこにも付かない", async () => {
    await renderEntry();
    expect(screen.queryByText(LAST_USED)).toBeNull();
  });
});

describe("[W-E07] 1つの処理中は他のボタンを押せない", () => {
  it("Google の処理中は Apple・Google が押せず、メールのリンクも無効になる", async () => {
    let finish!: (v: OAuthResult) => void;
    signInWithOAuth.mockImplementationOnce(() => new Promise<OAuthResult>((resolve) => (finish = resolve)));
    await renderEntry();

    await act(async () => {
      fireEvent.click(googleButton());
    });
    expect(googleButton()).toBeDisabled();
    expect(appleButton()).toBeDisabled();
    expect(emailButton()).toHaveAttribute("aria-disabled", "true");

    fireEvent.click(appleButton());
    expect(signInWithOAuth).toHaveBeenCalledTimes(1);

    await act(async () => finish({ error: null }));
    expect(appleButton()).not.toBeDisabled();
    expect(emailButton()).not.toHaveAttribute("aria-disabled", "true");
  });

  it("処理中でなければ押せる (ガードが常に効いているだけではない)", async () => {
    await renderEntry();
    expect(appleButton()).not.toBeDisabled();
    expect(googleButton()).not.toBeDisabled();
    expect(emailButton()).not.toHaveAttribute("aria-disabled", "true");
  });
});

describe("[W-E08] エラー", () => {
  it("Apple の失敗で「Apple認証に失敗しました」を出す", async () => {
    signInWithOAuth.mockResolvedValueOnce({ error: new Error("x") } as unknown as OAuthResult);
    await renderEntry();
    await act(async () => {
      fireEvent.click(appleButton());
    });
    expect(screen.getByText(ja.auth.errors.appleFailed)).toBeInTheDocument();
  });

  it("Google の失敗で「Google認証に失敗しました」を出す", async () => {
    signInWithOAuth.mockResolvedValueOnce({ error: new Error("x") } as unknown as OAuthResult);
    await renderEntry();
    await act(async () => {
      fireEvent.click(googleButton());
    });
    expect(screen.getByText(ja.auth.errors.googleFailed)).toBeInTheDocument();
  });

  it("URL の ?error=access_denied を今の文言で出す", async () => {
    h.params = new URLSearchParams({ error: "access_denied" });
    await renderEntry();
    expect(screen.getByText(ja.auth.errorMap.accessDenied)).toBeInTheDocument();
  });
});

describe("[W-E09] 同意文", () => {
  it("利用規約 (/terms) とプライバシーポリシー (/privacy) へのリンクを含む同意文を出す", async () => {
    await renderEntry();
    const notice = screen.getByTestId("auth-legal-notice");
    expect(notice.querySelector('a[href="/terms"]')?.textContent).toBe(ja.auth.legal.termsOfService);
    expect(notice.querySelector('a[href="/privacy"]')?.textContent).toBe(ja.auth.legal.privacyPolicy);
    expect(notice.textContent).toBe(
      `${ja.auth.legal.agreePrefix}${ja.auth.legal.termsOfService}${ja.auth.legal.conjunction}${ja.auth.legal.privacyPolicy}${ja.auth.legal.agreeSuffix}`,
    );
  });
});
