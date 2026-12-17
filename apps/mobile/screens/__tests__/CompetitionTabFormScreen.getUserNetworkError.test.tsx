/**
 * CompetitionTabFormScreen — getUser() が通信エラーのとき「セッションが見つかりません」ではなく通信エラーの文言を出す
 * (CMP-31 / Android の通信エラー)
 *
 * 回帰テストの NG: 保存の途中で通信が切れると、auth.getUser() が通信エラー (user = null) を返し、
 * 画面は「セッションが見つかりません。再度ログインしてください。」を出していた (ログインし直す必要は無い)。
 * 大会フォームの getUser() は 2 か所 (編集で開くときの読み込み・エントリーの保存)。
 *
 * 通信エラーの文言は、アプリの起動時と同じく configureNetworkErrorMessage(getNetworkErrorMessage) を登録して出す。
 * モックは competitionTabFormScreenHarness が持つ。
 */
import "./competitionTabFormScreenHarness";
import React from "react";
import { act, configure, fireEvent, render, waitFor } from "@testing-library/react";
import { onlineManager } from "@tanstack/react-query";
import { Alert } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ja from "@apps/shared/messages/ja.json";
import { configureNetworkErrorMessage } from "@apps/shared/utils/userFacingError";
import { getNetworkErrorMessage } from "@/lib/networkErrorMessage";
import {
  createWrapper,
  harness,
  resetCompetitionTabFormHarness,
  wasShown,
  type HarnessStyle,
} from "./competitionTabFormScreenHarness";
import { CompetitionTabFormScreen } from "@/screens/CompetitionTabFormScreen";

configure({ testIdAttribute: "testID" });

const STYLES: HarnessStyle[] = [{ id: 2, name_jp: "50m自由形", name: "50m Freestyle", style: "Fr", distance: 50 }];
const COMP_ID = "comp-net";
const FUTURE_DATE = "2099-06-01";

const SESSION_NOT_FOUND = ja.auth.errorMap.sessionNotFound;
const NETWORK_FAILED = ja.common.network.failed;
const NETWORK_TIMEOUT = ja.common.network.timeout;

/** auth-js が通信の失敗を包んだエラー (Android の文言) */
const androidOffline = () =>
  Object.assign(
    new Error("fetch failed: java.net.ConnectException: Failed to connect to localhost/127.0.0.1:54321"),
    { name: "AuthRetryableFetchError", status: 0 },
  );

type GetUser = ReturnType<typeof vi.fn>;
const getUser = () => (harness.auth.supabase as { auth: { getUser: GetUser } }).auth.getUser;

function setupExisting() {
  harness.styles = STYLES;
  harness.competitionRow = {
    id: COMP_ID,
    date: FUTURE_DATE,
    end_date: null,
    title: "冬季記録会",
    place: "辰巳",
    pool_type: 0,
    note: "",
    team_id: null,
    image_paths: [],
  };
  harness.routeParams = { competitionId: COMP_ID, date: FUTURE_DATE, initialTab: "entry" };
}

beforeEach(() => {
  resetCompetitionTabFormHarness();
  vi.mocked(Alert.alert).mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  onlineManager.setOnline(true);
  configureNetworkErrorMessage(getNetworkErrorMessage);
});

afterEach(() => {
  configureNetworkErrorMessage(null);
});

describe("編集で開くときの getUser() (CMP-31)", () => {
  it("Android の通信エラーなら、通信エラーの文言を出す (「セッションが見つかりません」ではない)", async () => {
    setupExisting();
    getUser().mockResolvedValue({ data: { user: null }, error: androidOffline() });
    render(<CompetitionTabFormScreen />, { wrapper: createWrapper() });

    await waitFor(() => expect(wasShown(NETWORK_FAILED)).toBe(true));
    expect(wasShown(SESSION_NOT_FOUND)).toBe(false);
  });

  it("Android の時間切れ (SocketTimeoutException) なら、時間切れの文言を出す", async () => {
    setupExisting();
    getUser().mockResolvedValue({
      data: { user: null },
      error: Object.assign(new Error("java.net.SocketTimeoutException: timeout"), {
        name: "AuthRetryableFetchError",
        status: 0,
      }),
    });
    render(<CompetitionTabFormScreen />, { wrapper: createWrapper() });

    await waitFor(() => expect(wasShown(NETWORK_TIMEOUT)).toBe(true));
    expect(wasShown(SESSION_NOT_FOUND)).toBe(false);
  });

  it("対照: 通信エラーでなくセッションが無い (user = null、error なし) なら、今までどおり取得失敗として扱う", async () => {
    setupExisting();
    getUser().mockResolvedValue({ data: { user: null }, error: null });
    render(<CompetitionTabFormScreen />, { wrapper: createWrapper() });

    await waitFor(() => expect(vi.mocked(Alert.alert)).toHaveBeenCalled());
    expect(wasShown(NETWORK_FAILED)).toBe(false);
  });
});

describe("エントリーの保存の getUser() (CMP-31)", () => {
  async function openThenGoOffline(error: unknown) {
    setupExisting();
    const utils = render(<CompetitionTabFormScreen />, { wrapper: createWrapper() });
    await waitFor(() => expect(utils.getByTestId("entry-style-1-option-2")).toBeTruthy());
    fireEvent.click(utils.getByTestId("entry-style-1-option-2"));
    await waitFor(() => expect(utils.getByTestId("entry-style-1-current").textContent).toBe("2"));

    // 開いた後、保存の途中で通信が切れた
    getUser().mockResolvedValue({ data: { user: null }, error });
    await act(async () => {
      fireEvent.click(utils.getByTestId("competition-tab-form-save"));
    });
    return utils;
  }

  it("Android の通信エラーなら、通信エラーの文言を出す (「セッションが見つかりません」ではない)", async () => {
    await openThenGoOffline(androidOffline());

    await waitFor(() => expect(wasShown(NETWORK_FAILED)).toBe(true));
    expect(wasShown(SESSION_NOT_FOUND)).toBe(false);
    expect(harness.createPersonalEntry).not.toHaveBeenCalled();
  });

  it("iOS の通信エラー (Network request failed) でも同じ", async () => {
    await openThenGoOffline(
      Object.assign(new TypeError("Network request failed"), { name: "AuthRetryableFetchError", status: 0 }),
    );

    await waitFor(() => expect(wasShown(NETWORK_FAILED)).toBe(true));
    expect(wasShown(SESSION_NOT_FOUND)).toBe(false);
  });

  it("対照: 通信エラーでなくセッションが無いなら、「セッションが見つかりません」を出す", async () => {
    await openThenGoOffline(Object.assign(new Error("Auth session missing!"), { name: "AuthSessionMissingError", status: 400 }));

    await waitFor(() => expect(wasShown(SESSION_NOT_FOUND)).toBe(true));
    expect(harness.createPersonalEntry).not.toHaveBeenCalled();
  });
});
