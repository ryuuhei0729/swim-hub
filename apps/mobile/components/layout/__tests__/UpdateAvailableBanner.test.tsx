// =============================================================================
// UpdateAvailableBanner.test.tsx - OTA の適用を案内するバナーと useOtaUpdatePrompt のテスト
// =============================================================================
//
// - 適用待ちの update (isUpdatePending) があるときだけ出し、「更新」で reloadAsync、× で閉じる
// - 開発中・updates 無効 (enabled=false) では、適用待ちがあっても出さず、確認もしない
// - フォアグラウンド復帰で、前回の確認から一定時間たっていれば確認してダウンロードする
//   (間隔内の復帰・active のままの変化では確認しない。確認の失敗で落ちない)

import { act, fireEvent, render, screen } from "@testing-library/react";
import { AppState } from "react-native";
import * as Updates from "expo-updates";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { UpdateAvailableBanner } from "../UpdateAvailableBanner";
import { OTA_FOREGROUND_CHECK_INTERVAL_MS } from "@/hooks/useOtaUpdatePrompt";

const MESSAGE = "新しいバージョンを利用できます";

function setPending(isUpdatePending: boolean) {
  vi.mocked(Updates.useUpdates).mockReturnValue({
    isUpdatePending,
    isUpdateAvailable: isUpdatePending,
    isChecking: false,
    isDownloading: false,
  } as unknown as ReturnType<typeof Updates.useUpdates>);
}

/** 登録された AppState の change リスナーを呼ぶ */
function emitAppState(state: string) {
  const calls = vi.mocked(AppState.addEventListener).mock.calls;
  const listener = calls.at(-1)?.[1] as ((next: string) => void) | undefined;
  if (!listener) throw new Error("AppState のリスナーが登録されていません");
  listener(state);
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.mocked(AppState.addEventListener).mockClear();
  vi.mocked(Updates.checkForUpdateAsync).mockReset();
  vi.mocked(Updates.fetchUpdateAsync).mockReset();
  vi.mocked(Updates.reloadAsync).mockReset();
  vi.mocked(Updates.checkForUpdateAsync).mockResolvedValue({ isAvailable: false } as never);
  vi.mocked(Updates.fetchUpdateAsync).mockResolvedValue({ isNew: true } as never);
  vi.mocked(Updates.reloadAsync).mockResolvedValue(undefined);
  setPending(false);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("UpdateAvailableBanner", () => {
  it("適用待ちの update が無ければ何も出さない", () => {
    render(<UpdateAvailableBanner enabled />);
    expect(screen.queryByText(MESSAGE)).toBeNull();
  });

  it("適用待ちの update があれば案内を出し、「更新」で再起動して適用する", () => {
    setPending(true);
    render(<UpdateAvailableBanner enabled />);

    expect(screen.getByText(MESSAGE)).toBeTruthy();
    fireEvent.click(screen.getByText("更新"));
    expect(Updates.reloadAsync).toHaveBeenCalledTimes(1);
    // 再起動中は二度押しできない
    expect(screen.getAllByRole("button").every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
  });

  it("再起動に失敗したら、もう一度押せるように戻す", async () => {
    setPending(true);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(Updates.reloadAsync).mockRejectedValue(new Error("reload failed"));
    render(<UpdateAvailableBanner enabled />);

    fireEvent.click(screen.getByText("更新"));
    await flush();
    expect(screen.getByText("更新")).toBeTruthy();
    expect((screen.getByText("更新").closest("button") as HTMLButtonElement).disabled).toBe(false);
  });

  it("× で閉じると、適用待ちのままでも出さない (再起動はしない)", () => {
    setPending(true);
    render(<UpdateAvailableBanner enabled />);

    fireEvent.click(screen.getByTestId("icon-x").closest("button")!);
    expect(screen.queryByText(MESSAGE)).toBeNull();
    expect(Updates.reloadAsync).not.toHaveBeenCalled();
  });

  it("開発中・updates 無効のビルドでは、適用待ちがあっても出さず、復帰時の確認もしない", () => {
    setPending(true);
    render(<UpdateAvailableBanner enabled={false} />);

    expect(screen.queryByText(MESSAGE)).toBeNull();
    expect(AppState.addEventListener).not.toHaveBeenCalled();
  });

  it("enabled を省略すると、テスト環境 (__DEV__) では無効になる", () => {
    setPending(true);
    render(<UpdateAvailableBanner />);
    expect(screen.queryByText(MESSAGE)).toBeNull();
  });
});

describe("useOtaUpdatePrompt のフォアグラウンド復帰時の確認", () => {
  it("起動から間隔がたってから復帰したら確かめ、新しい update があればダウンロードする", async () => {
    let now = 1_000_000;
    vi.mocked(Updates.checkForUpdateAsync).mockResolvedValue({ isAvailable: true } as never);
    render(<UpdateAvailableBanner enabled now={() => now} />);

    now += OTA_FOREGROUND_CHECK_INTERVAL_MS;
    emitAppState("background");
    emitAppState("active");
    await flush();

    expect(Updates.checkForUpdateAsync).toHaveBeenCalledTimes(1);
    expect(Updates.fetchUpdateAsync).toHaveBeenCalledTimes(1);
  });

  it("新しい update が無ければダウンロードしない", async () => {
    let now = 1_000_000;
    render(<UpdateAvailableBanner enabled now={() => now} />);

    now += OTA_FOREGROUND_CHECK_INTERVAL_MS;
    emitAppState("background");
    emitAppState("active");
    await flush();

    expect(Updates.checkForUpdateAsync).toHaveBeenCalledTimes(1);
    expect(Updates.fetchUpdateAsync).not.toHaveBeenCalled();
  });

  it("前回の確認 (起動時を含む) から間隔がたっていない復帰では確かめない", async () => {
    let now = 1_000_000;
    vi.mocked(Updates.checkForUpdateAsync).mockResolvedValue({ isAvailable: false } as never);
    render(<UpdateAvailableBanner enabled now={() => now} />);

    now += OTA_FOREGROUND_CHECK_INTERVAL_MS - 1;
    emitAppState("background");
    emitAppState("active");
    await flush();
    expect(Updates.checkForUpdateAsync).not.toHaveBeenCalled();

    // 間隔がたったら確かめ、そこからまた間隔を数える
    now += 1;
    emitAppState("background");
    emitAppState("active");
    await flush();
    expect(Updates.checkForUpdateAsync).toHaveBeenCalledTimes(1);

    now += 1000;
    emitAppState("background");
    emitAppState("active");
    await flush();
    expect(Updates.checkForUpdateAsync).toHaveBeenCalledTimes(1);
  });

  it("active のままの変化 (inactive を経ない) では確かめない", async () => {
    let now = 1_000_000;
    render(<UpdateAvailableBanner enabled now={() => now} />);

    now += OTA_FOREGROUND_CHECK_INTERVAL_MS * 2;
    emitAppState("active");
    await flush();
    expect(Updates.checkForUpdateAsync).not.toHaveBeenCalled();
  });

  it("確認に失敗しても落ちず、次の復帰でまた確かめる", async () => {
    let now = 1_000_000;
    vi.mocked(Updates.checkForUpdateAsync).mockRejectedValueOnce(new Error("offline"));
    render(<UpdateAvailableBanner enabled now={() => now} />);

    now += OTA_FOREGROUND_CHECK_INTERVAL_MS;
    emitAppState("background");
    emitAppState("active");
    await flush();
    expect(Updates.fetchUpdateAsync).not.toHaveBeenCalled();

    now += OTA_FOREGROUND_CHECK_INTERVAL_MS;
    emitAppState("background");
    emitAppState("active");
    await flush();
    expect(Updates.checkForUpdateAsync).toHaveBeenCalledTimes(2);
  });
});
