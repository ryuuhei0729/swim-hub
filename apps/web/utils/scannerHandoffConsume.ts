import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@swim-hub/shared/types";
import { scannerHandoffSavedKey } from "@swim-hub/shared/utils/scannerHandoff";

// localStorage が使えない環境 (プライベートモードなど) でも、練習ログの保存の成否には影響させない

/** 保存した練習の ID を端末に残す (consume に失敗しても、開き直したときに consume だけ行えるように) */
export function writeScannerHandoffSavedMarker(userId: string, handoffId: string, practiceId: string): void {
  try {
    window.localStorage.setItem(scannerHandoffSavedKey(userId, handoffId), practiceId);
  } catch (error) {
    console.error("保存済みの印を残せませんでした:", error);
  }
}

/** 端末に残した保存済みの練習の ID。無ければ null */
export function readScannerHandoffSavedMarker(userId: string, handoffId: string): string | null {
  try {
    return window.localStorage.getItem(scannerHandoffSavedKey(userId, handoffId));
  } catch (error) {
    console.error("保存済みの印を読めませんでした:", error);
    return null;
  }
}

function clearScannerHandoffSavedMarker(userId: string, handoffId: string): void {
  try {
    window.localStorage.removeItem(scannerHandoffSavedKey(userId, handoffId));
  } catch (error) {
    console.error("保存済みの印を消せませんでした:", error);
  }
}

/**
 * 保存済みの練習で SwimHub Scanner の解析結果を使用済みにする (RPC consume_scanner_handoff)。
 * 通信などで失敗したら 1 回だけ再試行する。
 *
 * - RPC が応答したとき (ok / already、およびこれ以上やり直せない consumed / expired など) は
 *   端末マーカーを消して true を返す
 * - 2 回とも通信などで失敗したらマーカーを残して false を返す
 */
export async function consumeScannerHandoffWithRetry(
  supabase: SupabaseClient<Database>,
  params: { userId: string; handoffId: string; practiceId: string },
): Promise<boolean> {
  const { userId, handoffId, practiceId } = params;
  for (let attempt = 0; attempt < 2; attempt++) {
    const { data, error } = await supabase.rpc("consume_scanner_handoff", {
      p_id: handoffId,
      p_practice_id: practiceId,
    });
    if (!error) {
      if (data !== "ok" && data !== "already") {
        console.error("解析結果を使用済みにできませんでした:", data);
      }
      clearScannerHandoffSavedMarker(userId, handoffId);
      return true;
    }
    console.error("解析結果の使用済み更新に失敗しました:", error);
  }
  return false;
}
