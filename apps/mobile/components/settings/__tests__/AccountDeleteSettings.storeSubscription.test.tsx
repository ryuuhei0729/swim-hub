// =============================================================================
// AccountDeleteSettings.storeSubscription.test.tsx
// =============================================================================
//
// アカウント削除と、ストア (App Store・Google Play) の自動更新 (Sprint Contract v2 D8)。
// サーバーはストアの契約を解約できない (RevenueCat API v2 の解約は Web Billing 専用) ので、
// 自動更新が有効な間は削除ボタンの代わりに、そのストアでの解約の案内と管理画面を開くボタンを出す。
//   - preview の appStoreAutoRenewing / googlePlayAutoRenewing で切り替える (両方なら App Store を先に)
//   - DELETE が 409 APP_STORE_ / GOOGLE_PLAY_SUBSCRIPTION_ACTIVE を返したら、その案内に切り替える
//   - 解約後に削除が失敗した (DELETE_FAILED_AFTER_SUBSCRIPTION_CANCEL) ら、もう一度削除すればよいと伝える

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { Alert } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ja from "../../../../../packages/shared/messages/ja.json";

const state = vi.hoisted(() => ({
  preview: null as unknown,
  deleteResponse: { ok: true, status: 200, body: { success: true } as unknown },
  fetch: vi.fn(),
  openURL: vi.fn(async (_url: string) => true),
  signOut: vi.fn(async () => {}),
}));

vi.mock("react-native", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Linking: { openURL: state.openURL },
}));

vi.mock("@/contexts/AuthProvider", () => ({
  useAuth: () => ({ session: { access_token: "token-1" }, signOut: state.signOut }),
}));

vi.mock("@/lib/fetchWithTimeout", () => ({
  fetchWithTimeout: (url: string, init?: { method?: string }) => {
    state.fetch(url, init);
    if (url.endsWith("/preview")) {
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(state.preview) });
    }
    const { ok, status, body } = state.deleteResponse;
    return Promise.resolve({ ok, status, json: () => Promise.resolve(body) });
  },
}));

import { AccountDeleteSettings } from "../AccountDeleteSettings";

const del = ja.settings.accountDelete;
const APP_STORE_URL = "https://apps.apple.com/account/subscriptions";
const GOOGLE_PLAY_URL = "https://play.google.com/store/account/subscriptions";

const preview = (over: Record<string, unknown> = {}) => ({
  canDelete: true,
  cancelsOnDelete: [],
  appStoreAutoRenewing: false,
  appStoreManagementUrl: APP_STORE_URL,
  googlePlayAutoRenewing: false,
  googlePlayManagementUrl: GOOGLE_PLAY_URL,
  ...over,
});

/** 削除ボタン → 確認の Alert の「削除する」を押す */
async function pressDeleteAndConfirm() {
  fireEvent.click(await screen.findByRole("button", { name: del.deleteButtonAriaLabel }));
  const buttons = vi.mocked(Alert.alert).mock.calls.at(-1)?.[2] as
    | { text: string; onPress?: () => void }[]
    | undefined;
  const confirm = buttons?.find((b) => b.text === del.confirmDialog.confirmLabel);
  expect(confirm).toBeDefined();
  confirm?.onPress?.();
}

describe("AccountDeleteSettings (mobile) — ストアの自動更新", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    state.preview = preview();
    state.deleteResponse = { ok: true, status: 200, body: { success: true } };
  });

  it("Google Play の自動更新中は、削除ボタンの代わりに案内を出し、ボタンで Google Play の管理画面を開く", async () => {
    state.preview = preview({ canDelete: false, googlePlayAutoRenewing: true });
    render(<AccountDeleteSettings />);

    expect(await screen.findByText(del.googlePlayActive.title)).toBeTruthy();
    expect(screen.getByText(del.googlePlayActive.message)).toBeTruthy();
    expect(screen.queryByRole("button", { name: del.deleteButtonAriaLabel })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: del.googlePlayActive.openSubscriptionSettings }));
    expect(state.openURL).toHaveBeenCalledWith(GOOGLE_PLAY_URL);
  });

  it("App Store の自動更新中は App Store の案内を出し、App Store の管理画面を開く", async () => {
    state.preview = preview({ canDelete: false, appStoreAutoRenewing: true });
    render(<AccountDeleteSettings />);

    expect(await screen.findByText(del.appStoreActive.title)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: del.appStoreActive.openSubscriptionSettings }));
    expect(state.openURL).toHaveBeenCalledWith(APP_STORE_URL);
  });

  it("両方が自動更新中なら、App Store の案内を先に出す", async () => {
    state.preview = preview({ canDelete: false, appStoreAutoRenewing: true, googlePlayAutoRenewing: true });
    render(<AccountDeleteSettings />);

    expect(await screen.findByText(del.appStoreActive.title)).toBeTruthy();
    expect(screen.queryByText(del.googlePlayActive.title)).toBeNull();
  });

  it("削除が 409 GOOGLE_PLAY_SUBSCRIPTION_ACTIVE なら、Google Play の案内に切り替える (画面を開いた後に契約したとき)", async () => {
    state.deleteResponse = { ok: false, status: 409, body: { code: "GOOGLE_PLAY_SUBSCRIPTION_ACTIVE", error: "x" } };
    render(<AccountDeleteSettings />);
    await waitFor(() => expect(state.fetch).toHaveBeenCalled());

    await pressDeleteAndConfirm();

    expect(await screen.findByText(del.googlePlayActive.title)).toBeTruthy();
    expect(screen.queryByRole("button", { name: del.deleteButtonAriaLabel })).toBeNull();
    expect(state.signOut).not.toHaveBeenCalled();
  });

  it("削除が 409 APP_STORE_SUBSCRIPTION_ACTIVE なら、App Store の案内に切り替える", async () => {
    state.deleteResponse = { ok: false, status: 409, body: { code: "APP_STORE_SUBSCRIPTION_ACTIVE", error: "x" } };
    render(<AccountDeleteSettings />);
    await waitFor(() => expect(state.fetch).toHaveBeenCalled());

    await pressDeleteAndConfirm();

    expect(await screen.findByText(del.appStoreActive.title)).toBeTruthy();
    expect(screen.queryByText(del.googlePlayActive.title)).toBeNull();
  });

  it("解約後に削除が失敗したら、解約は済んでいてもう一度削除すればよいと伝える (サーバーの文は出さない)", async () => {
    state.deleteResponse = {
      ok: false,
      status: 500,
      body: { code: "DELETE_FAILED_AFTER_SUBSCRIPTION_CANCEL", error: "サーバー側の文" },
    };
    render(<AccountDeleteSettings />);
    await waitFor(() => expect(state.fetch).toHaveBeenCalled());

    await pressDeleteAndConfirm();

    await waitFor(() =>
      expect(Alert.alert).toHaveBeenCalledWith(expect.any(String), del.errors.deleteFailedAfterCancel),
    );
    expect(state.signOut).not.toHaveBeenCalled();
  });
});
