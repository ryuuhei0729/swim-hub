// =============================================================================
// 受け渡しの API クライアント — Sprint Contract timer-handoff §1.3・§1.4 / §2 A2・A5 / 成功条件 13・15
//
//   - fetchTimerHandoffStatus: 状態 RPC get_timer_handoff_status(p_id) の返り値をそのまま返す
//   - consumeTimerHandoff: 本体 web の POST /api/timer-handoffs/consume を Bearer で呼ぶ。
//     失敗したら 1 回だけ再試行し、それでも失敗なら null (画面が「記録は保存されています」を出す)
// =============================================================================

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "@/lib/env";
import { consumeTimerHandoff, fetchTimerHandoffStatus } from "@/lib/timerHandoff/api";

const HANDOFF_ID = "3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b";
const RECORD_ID = HANDOFF_ID;
const OK_BODY = { consumed: true, alreadyConsumed: false, videoAttached: true, videoDropped: null };

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("fetchTimerHandoffStatus", () => {
  it("get_timer_handoff_status を p_id で呼び、返り値の状態を返す", async () => {
    const rpc = vi.fn(async () => ({ data: "other_account", error: null }));
    const status = await fetchTimerHandoffStatus({ rpc } as unknown as Parameters<typeof fetchTimerHandoffStatus>[0], HANDOFF_ID);
    expect(rpc).toHaveBeenCalledWith("get_timer_handoff_status", { p_id: HANDOFF_ID });
    expect(status).toBe("other_account");
  });
});

describe("consumeTimerHandoff", () => {
  it("POST /api/timer-handoffs/consume に Bearer と { handoffId, recordId } を送り、結果を返す", async () => {
    fetchMock.mockResolvedValueOnce(json(200, OK_BODY));
    const result = await consumeTimerHandoff({ handoffId: HANDOFF_ID, recordId: RECORD_ID, accessToken: "tok" });
    expect(result).toEqual(OK_BODY);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe(`${env.webApiUrl}/api/timer-handoffs/consume`);
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer tok");
    expect(JSON.parse(String(init.body))).toEqual({ handoffId: HANDOFF_ID, recordId: RECORD_ID });
  });

  it("1 回目が通信エラーなら 1 回だけ再試行し、2 回目の結果を返す", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Network request failed"));
    fetchMock.mockResolvedValueOnce(json(200, { ...OK_BODY, alreadyConsumed: true }));
    const result = await consumeTimerHandoff({ handoffId: HANDOFF_ID, recordId: RECORD_ID, accessToken: "tok" });
    expect(result).toEqual({ ...OK_BODY, alreadyConsumed: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("1 回目が 5xx なら再試行する", async () => {
    fetchMock.mockResolvedValueOnce(json(500, { error: "x" }));
    fetchMock.mockResolvedValueOnce(json(200, OK_BODY));
    const result = await consumeTimerHandoff({ handoffId: HANDOFF_ID, recordId: RECORD_ID, accessToken: "tok" });
    expect(result).toEqual(OK_BODY);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("2 回とも失敗したら null (それ以上は再試行しない)", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Network request failed"));
    fetchMock.mockResolvedValueOnce(json(500, { error: "x" }));
    const result = await consumeTimerHandoff({ handoffId: HANDOFF_ID, recordId: RECORD_ID, accessToken: "tok" });
    expect(result).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("videoDropped (premium_required / attach_failed) は結果にそのまま載せて返す", async () => {
    const dropped = { consumed: true, alreadyConsumed: false, videoAttached: false, videoDropped: "premium_required" };
    fetchMock.mockResolvedValueOnce(json(200, dropped));
    expect(await consumeTimerHandoff({ handoffId: HANDOFF_ID, recordId: RECORD_ID, accessToken: "tok" })).toEqual(
      dropped,
    );
  });
});
