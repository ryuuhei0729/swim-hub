// =============================================================================
// GoogleCalendarSyncSettings.disconnect.test.tsx
// =============================================================================
//
// Google カレンダー連携の解除で、トークンと連携フラグに加えて練習・大会の
// google_event_id も消し、Supabase のエラーを失敗として知らせる
// (web の GoogleCalendarSyncSettings と同じ。swimhub-tasks#97)。

import { fireEvent, render, waitFor } from "@testing-library/react";
import React from "react";
import { Alert } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UserProfile } from "@swim-hub/shared/types";
import ja from "../../../../../packages/shared/messages/ja.json";

const state = vi.hoisted(() => ({
  rpcError: null as unknown,
  tableErrors: {} as Record<string, unknown>,
  updates: [] as { table: string; values: unknown; column: string; value: unknown }[],
  session: null as { access_token: string } | null,
  /** 呼ばれた順 (revoke と DB の書き込み) */
  calls: [] as string[],
  revoke: vi.fn(async (_token: string) => true),
}));

// react-native-svg は vitest で読み込めないためロゴの描画を省く
vi.mock("react-native-svg", () => ({
  default: () => null,
  Path: () => null,
}));

const supabase = {
  rpc: vi.fn(async () => {
    state.calls.push("rpc");
    return { error: state.rpcError };
  }),
  from: (table: string) => ({
    update: (values: unknown) => ({
      eq: async (column: string, value: unknown) => {
        state.updates.push({ table, values, column, value });
        return { error: state.tableErrors[table] ?? null };
      },
    }),
  }),
};

vi.mock("@/contexts/AuthProvider", () => ({
  useAuth: () => ({ supabase, user: { id: "user-1" }, session: state.session }),
}));
vi.mock("@/hooks/useGoogleAuth", () => ({
  useGoogleAuth: () => ({ connectGoogleCalendar: vi.fn(), loading: false }),
}));
vi.mock("@/lib/google-calendar-api", () => ({
  syncAllToGoogleCalendar: vi.fn(),
  revokeGoogleCalendarToken: (token: string) => {
    state.calls.push("revoke");
    return state.revoke(token);
  },
}));

import { GoogleCalendarSyncSettings } from "../GoogleCalendarSyncSettings";

const profile = {
  google_calendar_enabled: true,
  google_calendar_sync_practices: true,
  google_calendar_sync_competitions: true,
} as unknown as UserProfile;

type AlertButton = { text?: string; style?: string; onPress?: () => Promise<void> | void };

/** 確認ダイアログで「解除」を選んだことにして、その処理の完了を待つ */
const confirmDisconnect = async () => {
  const button = document.querySelector('[accessibilitylabel="連携を解除"]');
  if (!button) throw new Error("連携解除ボタンが見つからない");
  fireEvent.click(button);
  const alertMock = vi.mocked(Alert.alert);
  const buttons = alertMock.mock.calls[0]?.[2] as AlertButton[];
  const destructive = buttons.find((b) => b.style === "destructive");
  await destructive?.onPress?.();
};

describe("GoogleCalendarSyncSettings — 連携解除", () => {
  beforeEach(() => {
    state.rpcError = null;
    state.tableErrors = {};
    state.updates = [];
    state.session = null;
    state.calls = [];
    state.revoke.mockReset();
    state.revoke.mockResolvedValue(true);
    vi.mocked(Alert.alert).mockClear();
    supabase.rpc.mockClear();
  });

  it("トークン・連携フラグに加えて練習と大会の google_event_id も消す", async () => {
    const onUpdate = vi.fn();
    render(<GoogleCalendarSyncSettings profile={profile} onUpdate={onUpdate} />);

    await confirmDisconnect();

    expect(supabase.rpc).toHaveBeenCalledWith("set_google_refresh_token", {
      p_user_id: "user-1",
      p_token: null,
    });
    expect(state.updates).toEqual([
      { table: "users", values: { google_calendar_enabled: false }, column: "id", value: "user-1" },
      { table: "practices", values: { google_event_id: null }, column: "user_id", value: "user-1" },
      {
        table: "competitions",
        values: { google_event_id: null },
        column: "user_id",
        value: "user-1",
      },
    ]);
    await waitFor(() => expect(onUpdate).toHaveBeenCalled());
  });

  it("Supabase がエラーを返したら失敗を知らせ、onUpdate を呼ばない", async () => {
    state.rpcError = { message: "rpc failed" };
    const onUpdate = vi.fn();
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<GoogleCalendarSyncSettings profile={profile} onUpdate={onUpdate} />);

    await confirmDisconnect();

    const alertMock = vi.mocked(Alert.alert);
    // 1回目は確認ダイアログ、2回目が失敗の通知
    expect(alertMock).toHaveBeenCalledTimes(2);
    expect(alertMock.mock.calls[1]?.[1]).toBe("連携解除に失敗しました。");
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it("トークンと連携フラグを消せたあとに予定 ID のリセットだけ失敗した場合は、画面を「未連携」に更新したうえで後片付けの失敗を知らせる", async () => {
    state.tableErrors = { competitions: { message: "update failed" } };
    const onUpdate = vi.fn();
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<GoogleCalendarSyncSettings profile={profile} onUpdate={onUpdate} />);

    await confirmDisconnect();

    const alertMock = vi.mocked(Alert.alert);
    expect(alertMock).toHaveBeenCalledTimes(2);
    expect(alertMock.mock.calls[1]?.[1]).toBe(
      ja.settings.googleCalendar.errors.disconnectCleanupFailed,
    );
    expect(onUpdate).toHaveBeenCalledTimes(1);
  });

  it("DB からトークンを消す前に、Google 側でトークンを失効させる (#97)", async () => {
    state.session = { access_token: "access-1" };
    render(<GoogleCalendarSyncSettings profile={profile} onUpdate={vi.fn()} />);

    await confirmDisconnect();

    expect(state.revoke).toHaveBeenCalledWith("access-1");
    expect(state.calls.slice(0, 2)).toEqual(["revoke", "rpc"]);
  });

  it("Google 側の失効に失敗しても、連携の解除は続ける", async () => {
    state.session = { access_token: "access-1" };
    state.revoke.mockResolvedValue(false);
    const onUpdate = vi.fn();
    render(<GoogleCalendarSyncSettings profile={profile} onUpdate={onUpdate} />);

    await confirmDisconnect();

    expect(supabase.rpc).toHaveBeenCalledWith("set_google_refresh_token", {
      p_user_id: "user-1",
      p_token: null,
    });
    await waitFor(() => expect(onUpdate).toHaveBeenCalled());
  });
});
