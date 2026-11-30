/**
 * GoogleCalendarSyncSettings — 連携解除 (#97)
 * - DB からトークンを消す前に、Google 側でトークンを失効させる (/api/google-calendar/revoke)
 * - 失効に失敗しても解除は続ける
 * - トークンと連携フラグを消せたあとに予定 ID のリセットだけ失敗した場合は、画面を更新したうえで
 *   後片付けの失敗を知らせる (以前は「連携中」の表示のまま残っていた)
 * mobile の GoogleCalendarSyncSettings.disconnect.test.tsx と同じ仕様。
 */

import React from "react";
import { renderWithI18n as render, screen, waitFor } from "../../utils/render";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UserProfile } from "@apps/shared/types";
import ja from "@apps/shared/messages/ja.json";

const state = vi.hoisted(() => ({
  calls: [] as string[],
  rpcError: null as unknown,
  tableErrors: {} as Record<string, unknown>,
}));

const supabase = {
  rpc: vi.fn(async () => {
    state.calls.push("rpc");
    return { error: state.rpcError };
  }),
  from: (table: string) => ({
    update: () => ({
      eq: async () => {
        state.calls.push(`update:${table}`);
        return { error: state.tableErrors[table] ?? null };
      },
    }),
  }),
};

vi.mock("@/contexts", () => ({
  useAuth: () => ({ signInWithOAuth: vi.fn(), supabase, user: { id: "user-1" } }),
}));

import GoogleCalendarSyncSettings from "@/components/settings/GoogleCalendarSyncSettings";

const CONNECTED_PROFILE = {
  id: "user-1",
  google_calendar_enabled: true,
  google_calendar_sync_practices: true,
  google_calendar_sync_competitions: true,
} as unknown as UserProfile;

const fetchMock = vi.fn();

beforeEach(() => {
  state.calls = [];
  state.rpcError = null;
  state.tableErrors = {};
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => {
    state.calls.push("revoke");
    return { ok: true, json: async () => ({ revoked: true }) };
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("confirm", () => true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function clickDisconnect() {
  const user = userEvent.setup();
  await user.click(
    screen.getByRole("button", { name: ja.settings.googleCalendar.disconnectButton }),
  );
}

describe("GoogleCalendarSyncSettings — 連携解除", () => {
  it("DB からトークンを消す前に、Google 側でトークンを失効させる", async () => {
    const onUpdate = vi.fn();
    render(<GoogleCalendarSyncSettings profile={CONNECTED_PROFILE} onUpdate={onUpdate} />);

    await clickDisconnect();

    await waitFor(() => expect(onUpdate).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith("/api/google-calendar/revoke", { method: "POST" });
    expect(state.calls.slice(0, 2)).toEqual(["revoke", "rpc"]);
  });

  it("Google 側の失効に失敗しても、連携の解除は続ける", async () => {
    fetchMock.mockRejectedValue(new Error("network"));
    const onUpdate = vi.fn();
    render(<GoogleCalendarSyncSettings profile={CONNECTED_PROFILE} onUpdate={onUpdate} />);

    await clickDisconnect();

    await waitFor(() => expect(onUpdate).toHaveBeenCalled());
    expect(supabase.rpc).toHaveBeenCalledWith("set_google_refresh_token", {
      p_user_id: "user-1",
      p_token: null,
    });
  });

  it("予定 ID のリセットだけ失敗したら、画面を更新したうえで後片付けの失敗を知らせる", async () => {
    state.tableErrors = { competitions: { message: "update failed" } };
    const onUpdate = vi.fn();
    render(<GoogleCalendarSyncSettings profile={CONNECTED_PROFILE} onUpdate={onUpdate} />);

    await clickDisconnect();

    expect(
      await screen.findByText(ja.settings.googleCalendar.errors.disconnectCleanupFailed),
    ).toBeInTheDocument();
    expect(onUpdate).toHaveBeenCalledTimes(1);
  });

  it("トークンの削除に失敗したら解除の失敗を知らせ、画面は更新しない", async () => {
    state.rpcError = { message: "rpc failed" };
    const onUpdate = vi.fn();
    render(<GoogleCalendarSyncSettings profile={CONNECTED_PROFILE} onUpdate={onUpdate} />);

    await clickDisconnect();

    expect(
      await screen.findByText(ja.settings.googleCalendar.errors.disconnectFailed),
    ).toBeInTheDocument();
    expect(onUpdate).not.toHaveBeenCalled();
  });
});
