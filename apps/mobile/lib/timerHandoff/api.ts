import type { SupabaseClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";
import { fetchWithTimeout } from "@/lib/fetchWithTimeout";
import type { TimerHandoff } from "./applyTimerHandoff";
import type { TimerHandoffStatus } from "./resolveTimerResultLanding";

/** 状態 RPC。行の中身は返さず、5 つの状態のどれかだけを返す */
export async function fetchTimerHandoffStatus(
  supabase: SupabaseClient,
  id: string,
): Promise<TimerHandoffStatus> {
  const { data, error } = await supabase.rpc("get_timer_handoff_status", { p_id: id });
  if (error) throw error;
  return data as TimerHandoffStatus;
}

/** 受け渡しの行を読む (RLS で本人の行だけ見える)。見えなければ null */
export async function fetchTimerHandoff(
  supabase: SupabaseClient,
  id: string,
): Promise<TimerHandoff | null> {
  const { data, error } = await supabase
    .from("timer_handoffs")
    .select("id, race_distance, finish_time, splits, finish_memo, video_path, video_thumbnail_path")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    id: data.id,
    race_distance: data.race_distance,
    finish_time: data.finish_time,
    splits: Array.isArray(data.splits) ? (data.splits as unknown as TimerHandoff["splits"]) : [],
    finish_memo: data.finish_memo,
    video_path: data.video_path,
    video_thumbnail_path: data.video_thumbnail_path,
  };
}

export interface ConsumeTimerHandoffResult {
  consumed: boolean;
  alreadyConsumed: boolean;
  videoAttached: boolean;
  videoDropped: "premium_required" | "attach_failed" | null;
}

async function postConsume(params: {
  handoffId: string;
  recordId: string;
  accessToken: string;
}): Promise<ConsumeTimerHandoffResult | "retry" | null> {
  try {
    const res = await fetchWithTimeout(`${env.webApiUrl}/api/timer-handoffs/consume`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${params.accessToken}`,
      },
      body: JSON.stringify({ handoffId: params.handoffId, recordId: params.recordId }),
    });
    if (res.status >= 500) return "retry";
    if (!res.ok) return null;
    return (await res.json()) as ConsumeTimerHandoffResult;
  } catch {
    return "retry";
  }
}

/**
 * 保存した記録に受け渡しを紐づける (web API)。通信エラー・5xx は 1 回だけ再試行する。
 * 2 回失敗する・4xx のときは null (記録は保存済みなので、画面が「記録は保存されています」を出す)。
 */
export async function consumeTimerHandoff(params: {
  handoffId: string;
  recordId: string;
  accessToken: string;
}): Promise<ConsumeTimerHandoffResult | null> {
  const first = await postConsume(params);
  if (first !== "retry") return first;
  const second = await postConsume(params);
  return second === "retry" ? null : second;
}
