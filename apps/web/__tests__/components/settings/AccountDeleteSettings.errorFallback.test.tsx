/**
 * AccountDeleteSettings — 削除失敗時のエラー表示 (情報露出防止の対テスト)
 *
 * 対象は今スプリントの Sprint Contract で「テストが皆無」と分類された13ファイルの1つ。
 * AccountDeleteSettings.tsx の handleDeleteAccount は fetch("/api/account/delete") の
 * 結果を catch し、`setError(toUserFacingMessage(err, tErrors("genericFailed")))` で
 * 表示する。生の Error (fetch 例外・非json応答等) と UserFacingError を対で注入し、
 * 前者は汎用フォールバックに潰され、後者はそのまま表示されることを検証する。
 *
 * (本番コードの handleDeleteAccount 自身は常に `throw new Error(...)` しか行わないため、
 * UserFacingError 側は fetch 境界を直接モックして注入する合成テストになる。これは
 * toUserFacingMessage を使うすべての catch ブロックに共通する「表示側の契約」を検証する
 * ためのものであり、将来 API 側が UserFacingError 相当のメッセージを返すよう変わっても
 * 表示が壊れないことを保証する)。
 */

import React from "react";
import { renderWithI18n as render, screen, waitFor } from "../../utils/render";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import ja from "@apps/shared/messages/ja.json";
import { UserFacingError } from "@swim-hub/shared/utils/userFacingError";

// ログイン・ログアウト直後の遷移はページ全体を読み直す useFullPageRouter を使う
// (前のユーザーの画面のキャッシュを使い回さないため)。渡すパスの検証は従来どおり同じモックで行う。
const fullPageRouter = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("@/i18n/fullPageNavigation", () => ({
  useFullPageRouter: () => fullPageRouter,
}));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

vi.mock("@/contexts", () => ({
  useAuth: () => ({
    session: { access_token: "token-1" },
    signOut: vi.fn().mockResolvedValue(undefined),
  }),
}));

import AccountDeleteSettings from "@/components/settings/AccountDeleteSettings";

describe("AccountDeleteSettings — 削除失敗時のエラー表示 — 情報露出防止の対テスト", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const clickDeleteAndConfirm = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole("button", { name: "アカウントを削除する" }));
    await user.click(await screen.findByRole("button", { name: "削除する" }));
  };

  it(
    "[V-ERR-01] fetch が非OKレスポンス (生のエラー文字列を含む) を返した場合、" +
      "汎用フォールバック文言 (genericFailed) が表示され、生のエラー文字列は表示されない",
    async () => {
      const user = userEvent.setup();
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({
          ok: false,
          json: () =>
            Promise.resolve({ error: 'relation "users" violates row-level security policy' }),
        }),
      );
      render(<AccountDeleteSettings />);

      await clickDeleteAndConfirm(user);

      await screen.findByText("エラーが発生しました");
      expect(screen.queryByText(/row-level security policy/)).not.toBeInTheDocument();
      expect(fullPageRouter.replace).not.toHaveBeenCalled();
    },
  );

  it("削除できたら、LP (トップ) へ移る", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) }));
    render(<AccountDeleteSettings />);

    await clickDeleteAndConfirm(user);

    await waitFor(() => expect(fullPageRouter.replace).toHaveBeenCalledWith("/"));
  });

  it(
    "[V-ERR-02] catch した error が UserFacingError の場合、そのメッセージがそのまま表示される" +
      " (対照実験: toUserFacingMessage の表示側契約を fetch 境界のモックで直接検証)",
    async () => {
      const user = userEvent.setup();
      // v2 D8 で、画面を開いたときに契約の状況 (preview) も読むようになった。
      // 本物の fetch は同期的には投げず reject するので、削除の呼び出しだけ reject させる
      vi.stubGlobal(
        "fetch",
        vi.fn().mockImplementation((url: string) =>
          url.includes("/preview")
            ? Promise.resolve({ ok: false, json: () => Promise.resolve({}) })
            : Promise.reject(new UserFacingError("テスト用の翻訳済みメッセージ")),
        ),
      );
      render(<AccountDeleteSettings />);

      await clickDeleteAndConfirm(user);

      await waitFor(() => {
        expect(screen.getByText("テスト用の翻訳済みメッセージ")).toBeInTheDocument();
      });
    },
  );
});

// =============================================================================
// Sprint Contract v2 D8 (2026-12-14): 有料契約の扱いを削除画面に出す
//   画面を開くと GET /api/account/delete/preview を呼ぶ。
//   App Store・Google Play の自動更新中は削除ボタンの代わりに案内と管理画面へのリンクを出す。削除の確認文に有料契約の扱いを 1 文足す。
//   DELETE が 409 APP_STORE_ / GOOGLE_PLAY_SUBSCRIPTION_ACTIVE なら案内に切り替え、502 SUBSCRIPTION_CANCEL_FAILED なら解約失敗の文言を出す
// =============================================================================
describe("AccountDeleteSettings — 有料契約 (v2 D8)", () => {
  const del = ja.settings.accountDelete as unknown as {
    paidSubscriptionNote: string;
    appStoreActive: { title: string; message: string; openSubscriptionSettings: string };
    googlePlayActive: { title: string; message: string; openSubscriptionSettings: string };
    errors: { cancelFailed: string; deleteFailedAfterCancel: string };
  };
  const preview = (over: Record<string, unknown> = {}) => ({
    canDelete: true,
    cancelsOnDelete: [],
    appStoreAutoRenewing: false,
    appStoreManagementUrl: "https://apps.apple.com/account/subscriptions",
    googlePlayAutoRenewing: false,
    googlePlayManagementUrl: "https://play.google.com/store/account/subscriptions",
    ...over,
  });
  const ok = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
  const ng = (status: number, body: unknown) => Promise.resolve({ ok: false, status, json: () => Promise.resolve(body) });
  let fetchMock: ReturnType<typeof vi.fn>;

  function stubFetch(previewBody: unknown, deleteResponse: () => Promise<unknown>) {
    fetchMock = vi.fn().mockImplementation((url: string) => (url.includes("/preview") ? ok(previewBody) : deleteResponse()));
    vi.stubGlobal("fetch", fetchMock);
  }
  const deleteCalls = () => fetchMock.mock.calls.filter(([url]) => !String(url).includes("/preview"));

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("画面を開くと、アクセストークン付きで契約の状況 (preview) を読む", async () => {
    stubFetch(preview(), () => ok({ success: true }));
    render(<AccountDeleteSettings />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe("/api/account/delete/preview");
    expect((init as { headers: Record<string, string> }).headers.Authorization).toBe("Bearer token-1");
  });

  it("App Store の自動更新中は、削除ボタンの代わりに案内と App Store の管理画面へのリンクを出す", async () => {
    stubFetch(preview({ canDelete: false, appStoreAutoRenewing: true }), () => ok({ success: true }));
    render(<AccountDeleteSettings />);

    expect(await screen.findByText(del.appStoreActive.title)).toBeInTheDocument();
    expect(screen.getByText(del.appStoreActive.message)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: del.appStoreActive.openSubscriptionSettings });
    expect(link).toHaveAttribute("href", "https://apps.apple.com/account/subscriptions");
    expect(screen.queryByRole("button", { name: "アカウントを削除する" })).not.toBeInTheDocument();
  });

  it("Google Play の自動更新中は、削除ボタンの代わりに案内と Google Play の管理画面へのリンクを出す", async () => {
    stubFetch(preview({ canDelete: false, googlePlayAutoRenewing: true }), () => ok({ success: true }));
    render(<AccountDeleteSettings />);

    expect(await screen.findByText(del.googlePlayActive.title)).toBeInTheDocument();
    expect(screen.getByText(del.googlePlayActive.message)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: del.googlePlayActive.openSubscriptionSettings });
    expect(link).toHaveAttribute("href", "https://play.google.com/store/account/subscriptions");
    expect(screen.queryByText(del.appStoreActive.title)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "アカウントを削除する" })).not.toBeInTheDocument();
  });

  it("App Store と Google Play の両方が自動更新中なら、App Store の案内を先に出す", async () => {
    stubFetch(preview({ canDelete: false, appStoreAutoRenewing: true, googlePlayAutoRenewing: true }), () =>
      ok({ success: true }),
    );
    render(<AccountDeleteSettings />);

    expect(await screen.findByText(del.appStoreActive.title)).toBeInTheDocument();
    expect(screen.queryByText(del.googlePlayActive.title)).not.toBeInTheDocument();
  });

  it("削除の確認文に、有料契約の扱いの 1 文が入る", async () => {
    const user = userEvent.setup();
    stubFetch(preview({ cancelsOnDelete: ["stripe"] }), () => ok({ success: true }));
    render(<AccountDeleteSettings />);
    await user.click(screen.getByRole("button", { name: "アカウントを削除する" }));
    expect(await screen.findByText(del.paidSubscriptionNote, { exact: false })).toBeInTheDocument();
  });

  it("削除が 409 APP_STORE_SUBSCRIPTION_ACTIVE なら、案内に切り替える (画面を開いた後に契約が変わったとき)", async () => {
    const user = userEvent.setup();
    stubFetch(preview(), () => ng(409, { code: "APP_STORE_SUBSCRIPTION_ACTIVE", error: "x" }));
    render(<AccountDeleteSettings />);
    await clickDeleteAndConfirmD8(user);

    expect(await screen.findByText(del.appStoreActive.title)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "アカウントを削除する" })).not.toBeInTheDocument();
  });

  it("削除が 409 GOOGLE_PLAY_SUBSCRIPTION_ACTIVE なら、Google Play の案内に切り替える", async () => {
    const user = userEvent.setup();
    stubFetch(preview(), () => ng(409, { code: "GOOGLE_PLAY_SUBSCRIPTION_ACTIVE", error: "x" }));
    render(<AccountDeleteSettings />);
    await clickDeleteAndConfirmD8(user);

    expect(await screen.findByText(del.googlePlayActive.title)).toBeInTheDocument();
    expect(screen.queryByText(del.appStoreActive.title)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "アカウントを削除する" })).not.toBeInTheDocument();
  });

  it("削除が 502 SUBSCRIPTION_CANCEL_FAILED なら、解約に失敗した文言を出す (サーバーの日本語の error は出さない)", async () => {
    const user = userEvent.setup();
    stubFetch(preview({ cancelsOnDelete: ["stripe"] }), () =>
      ng(502, { code: "SUBSCRIPTION_CANCEL_FAILED", error: "サーバー側の文" }),
    );
    render(<AccountDeleteSettings />);
    await clickDeleteAndConfirmD8(user);

    expect(await screen.findByText(del.errors.cancelFailed)).toBeInTheDocument();
    expect(screen.queryByText("サーバー側の文")).not.toBeInTheDocument();
    expect(deleteCalls()).toHaveLength(1);
  });

  it("解約後に削除が失敗した (DELETE_FAILED_AFTER_SUBSCRIPTION_CANCEL) なら、解約は済んでいてもう一度削除すればよいと伝える", async () => {
    const user = userEvent.setup();
    stubFetch(preview({ cancelsOnDelete: ["stripe"] }), () =>
      ng(500, { code: "DELETE_FAILED_AFTER_SUBSCRIPTION_CANCEL", error: "サーバー側の文" }),
    );
    render(<AccountDeleteSettings />);
    await clickDeleteAndConfirmD8(user);

    expect(await screen.findByText(del.errors.deleteFailedAfterCancel)).toBeInTheDocument();
    expect(screen.queryByText("サーバー側の文")).not.toBeInTheDocument();
    // もう一度押せる
    expect(screen.getByRole("button", { name: "アカウントを削除する" })).toBeEnabled();
  });

  it("preview が取れなくても削除は押せる (サーバーが同じ検査をする)", async () => {
    const user = userEvent.setup();
    fetchMock = vi.fn().mockImplementation((url: string) =>
      url.includes("/preview") ? ng(502, { code: "SUBSCRIPTION_CANCEL_FAILED" }) : ok({ success: true }),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<AccountDeleteSettings />);
    await clickDeleteAndConfirmD8(user);
    await waitFor(() => expect(deleteCalls()).toHaveLength(1));
  });

  async function clickDeleteAndConfirmD8(user: ReturnType<typeof userEvent.setup>) {
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await user.click(await screen.findByRole("button", { name: "アカウントを削除する" }));
    await user.click(await screen.findByRole("button", { name: "削除する" }));
  }
});

