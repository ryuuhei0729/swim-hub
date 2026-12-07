// =============================================================================
// #53 「SwimHub Timer で計測」から timer を開く — Sprint Contract timer-handoff §1.2 / §2 A6 / 成功条件 24
//
//   - swimhubtimer://measure?requestId={uuid}&distance={number?}&returnUrl={encoded}
//     returnUrl は swimhub://timer-result/{requestId} と完全一致 (timer はこれ以外を無視する)
//   - canOpenURL は使わず、openURL を試して失敗したらフォールバック (ネイティブ設定を変えないため)
//   - timer が無いとき: iOS は App Store (id6759323295) を開く。Android はストアを開かず案内だけ ("unavailable")
// =============================================================================

import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  openURL: vi.fn(),
  canOpenURL: vi.fn(),
  platform: { OS: "ios" as "ios" | "android" },
}));

// __mocks__/react-native には Linking が無いので足す。Platform.OS はテストごとに切り替える
vi.mock("react-native", async (importOriginal) => {
  const original = await importOriginal<typeof import("react-native")>();
  return {
    ...original,
    Linking: { openURL: h.openURL, canOpenURL: h.canOpenURL },
    Platform: {
      get OS() {
        return h.platform.OS;
      },
      select: <T,>(obj: { ios?: T; android?: T; default?: T }) => obj[h.platform.OS] ?? obj.default,
    },
  };
});

import { TIMER_APP_STORE_URL, buildTimerMeasureUrl, openTimerMeasure } from "@/lib/timerHandoff/openTimerApp";

const REQUEST_ID = "3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b";

beforeEach(() => {
  h.platform.OS = "ios";
  h.openURL.mockResolvedValue(true);
});

describe("buildTimerMeasureUrl", () => {
  it("requestId・distance・returnUrl を付けた swimhubtimer://measure を作る", () => {
    const url = new URL(buildTimerMeasureUrl({ requestId: REQUEST_ID, distance: 100 }));
    expect(`${url.protocol}//${url.host}${url.pathname}`).toBe("swimhubtimer://measure");
    expect(url.searchParams.get("requestId")).toBe(REQUEST_ID);
    expect(url.searchParams.get("distance")).toBe("100");
    expect(url.searchParams.get("returnUrl")).toBe(`swimhub://timer-result/${REQUEST_ID}`);
  });

  it("returnUrl はエンコードされている (timer 側で完全一致を判定できる)", () => {
    const raw = buildTimerMeasureUrl({ requestId: REQUEST_ID, distance: 100 });
    expect(raw).toContain(`returnUrl=${encodeURIComponent(`swimhub://timer-result/${REQUEST_ID}`)}`);
  });

  it("距離が分からなければ distance を付けない", () => {
    const url = new URL(buildTimerMeasureUrl({ requestId: REQUEST_ID, distance: null }));
    expect(url.searchParams.has("distance")).toBe(false);
    expect(url.searchParams.get("returnUrl")).toBe(`swimhub://timer-result/${REQUEST_ID}`);
  });

  it("12.5 のような小数の距離もそのまま渡す", () => {
    const url = new URL(buildTimerMeasureUrl({ requestId: REQUEST_ID, distance: 12.5 }));
    expect(url.searchParams.get("distance")).toBe("12.5");
  });
});

describe("openTimerMeasure", () => {
  it("timer が開けたら opened で、ストアは開かない", async () => {
    const result = await openTimerMeasure({ requestId: REQUEST_ID, distance: 100 });
    expect(result).toBe("opened");
    expect(h.openURL).toHaveBeenCalledTimes(1);
    expect(h.openURL).toHaveBeenCalledWith(buildTimerMeasureUrl({ requestId: REQUEST_ID, distance: 100 }));
    expect(h.canOpenURL).not.toHaveBeenCalled();
  });

  it("iOS で timer が無い (openURL が失敗) ときは App Store の timer のページを開く", async () => {
    h.openURL.mockRejectedValueOnce(new Error("No app to handle swimhubtimer://"));
    const result = await openTimerMeasure({ requestId: REQUEST_ID, distance: 100 });
    expect(result).toBe("app_store");
    expect(TIMER_APP_STORE_URL).toBe("https://apps.apple.com/app/id6759323295");
    expect(h.openURL).toHaveBeenLastCalledWith(TIMER_APP_STORE_URL);
    expect(h.canOpenURL).not.toHaveBeenCalled();
  });

  it("Android で timer が無いときはストアを開かず unavailable (画面が案内文を出す)", async () => {
    h.platform.OS = "android";
    h.openURL.mockRejectedValueOnce(new Error("No Activity found to handle Intent"));
    const result = await openTimerMeasure({ requestId: REQUEST_ID, distance: 100 });
    expect(result).toBe("unavailable");
    expect(h.openURL).toHaveBeenCalledTimes(1);
    expect(h.canOpenURL).not.toHaveBeenCalled();
  });
});
