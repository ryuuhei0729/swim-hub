/**
 * useReceivedRecordFeedbacksQuery — 自分宛ての記録 FB の受信一覧 (mobile のお知らせ画面。2026-12-18 Sprint Contract v1)
 *
 *   - RecordFeedbackAPI.listReceived(userId) を呼び、queryKey は recordFeedbackKeys.received(userId)
 *   - userId が無ければ取りに行かない
 *   - recordFeedbackKeys.received は recordFeedbackKeys.all の下 (all の invalidate で取り直される) で、ユーザーごとに別
 *   - 記録を開いて既読にしたら (useMarkRecordFeedbacksReadMutation) 受信一覧も取り直す (useInvalidateRecordFeedbacks に received を追加)
 *
 * 前提: 既存の兄弟フックと同じ引数の形 (supabase, userId, { enabled?, api? })
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { RecordFeedbackAPI } from "../../../api/recordFeedbacks";
import {
  recordFeedbackKeys,
  useMarkRecordFeedbacksReadMutation,
  useReceivedRecordFeedbacksQuery,
} from "../../../hooks/queries/recordFeedbacks";
import { createTestQueryClient, createWrapper, renderQueryHook } from "../../utils/test-utils";

const supabase = {} as SupabaseClient;

function fakeApi() {
  const listReceived = vi.fn(async (_userId: string, _limit?: number) => [{ id: "f1", record_id: "r1" }]);
  const markRead = vi.fn(async (_recordId: string) => 1);
  return {
    listReceived,
    markRead,
    api: { listReceived, markRead } as unknown as RecordFeedbackAPI,
  };
}

describe("recordFeedbackKeys.received", () => {
  it("recordFeedbackKeys.all の下にあり、ユーザーごとに別のキー", () => {
    const a = recordFeedbackKeys.received("user-a");
    const b = recordFeedbackKeys.received("user-b");
    expect(a.slice(0, recordFeedbackKeys.all.length)).toEqual([...recordFeedbackKeys.all]);
    expect(a).not.toEqual(b);
    expect(a).not.toEqual(recordFeedbackKeys.unread("user-a"));
  });
});

describe("useReceivedRecordFeedbacksQuery", () => {
  it("自分の userId で listReceived を呼び、結果を received(userId) に入れる", async () => {
    const { listReceived, api } = fakeApi();
    const { result, queryClient } = renderQueryHook(() => useReceivedRecordFeedbacksQuery(supabase, "me", { api }));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(listReceived).toHaveBeenCalledTimes(1);
    expect(listReceived.mock.calls[0]?.[0]).toBe("me");
    expect(result.current.data).toEqual([{ id: "f1", record_id: "r1" }]);
    expect(queryClient.getQueryData(recordFeedbackKeys.received("me"))).toEqual([{ id: "f1", record_id: "r1" }]);
  });

  it("userId が無ければ取りに行かない", async () => {
    const { listReceived, api } = fakeApi();
    renderQueryHook(() => useReceivedRecordFeedbacksQuery(supabase, undefined, { api }));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(listReceived).not.toHaveBeenCalled();
  });

  it("記録を開いて既読にしたら (markRead が1件以上)、受信一覧を取り直す", async () => {
    const { listReceived, markRead, api } = fakeApi();
    const queryClient = createTestQueryClient();
    const wrapper = createWrapper(queryClient);
    const { result } = renderHook(
      () => ({
        received: useReceivedRecordFeedbacksQuery(supabase, "me", { api }),
        markRead: useMarkRecordFeedbacksReadMutation(supabase, api),
      }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.received.isSuccess).toBe(true));
    expect(listReceived).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.markRead.mutateAsync({ recordId: "r1" });
    });

    expect(markRead).toHaveBeenCalledWith("r1");
    await waitFor(() => expect(listReceived).toHaveBeenCalledTimes(2));
  });
});
