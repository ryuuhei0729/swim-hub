import AsyncStorage from "@react-native-async-storage/async-storage";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  parseScannerHandoffPayload,
  type ScannerHandoffConsumeResult,
  type ScannerHandoffPayload,
} from "@apps/shared/utils/scannerHandoff";

/** チームの保存成功後に端末へ残す印のキー (§1.6)。値は保存した練習の ID */
export function scannerHandoffMarkerKey(userId: string, handoffId: string): string {
  return `scannerHandoffSaved:${userId}:${handoffId}`;
}

// 印は「同じリンクを開き直したときの二重取り込み防止」のための補助。読み書きに失敗しても保存自体は止めない
export async function readScannerHandoffMarker(userId: string, handoffId: string): Promise<string | null> {
  try {
    return (await AsyncStorage.getItem(scannerHandoffMarkerKey(userId, handoffId))) || null;
  } catch {
    return null;
  }
}

export async function writeScannerHandoffMarker(
  userId: string,
  handoffId: string,
  practiceId: string,
): Promise<void> {
  try {
    await AsyncStorage.setItem(scannerHandoffMarkerKey(userId, handoffId), practiceId);
  } catch (error) {
    console.error("scannerHandoff: 端末マーカーの保存に失敗:", error);
  }
}

export async function removeScannerHandoffMarker(userId: string, handoffId: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(scannerHandoffMarkerKey(userId, handoffId));
  } catch (error) {
    console.error("scannerHandoff: 端末マーカーの削除に失敗:", error);
  }
}

export interface ConsumeScannerHandoffArgs {
  handoffId: string;
  practiceId: string;
  /** 個人: 保存したログの ID (= handoffId)。チームは渡さない */
  practiceLogId?: string;
}

/**
 * consume_scanner_handoff を 1 回呼ぶ。ok / already なら true (同じ練習で使用済みも成功扱い)。
 * 通信エラーや、DB が受け付けなかった結果 (forbidden など) は false
 */
export async function consumeScannerHandoff(
  supabase: SupabaseClient,
  { handoffId, practiceId, practiceLogId }: ConsumeScannerHandoffArgs,
): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc("consume_scanner_handoff", {
      p_id: handoffId,
      p_practice_id: practiceId,
      ...(practiceLogId ? { p_practice_log_id: practiceLogId } : {}),
    });
    if (error) return false;
    const result = data as ScannerHandoffConsumeResult | null;
    return result === "ok" || result === "already";
  } catch (error) {
    console.error("scannerHandoff: consume に失敗:", error);
    return false;
  }
}

/** consume を呼び、通信エラーなどで失敗したら 1 回だけ再試行する (§1.6)。最終的に成功したか */
export async function consumeScannerHandoffWithRetry(
  supabase: SupabaseClient,
  args: ConsumeScannerHandoffArgs,
): Promise<boolean> {
  if (await consumeScannerHandoff(supabase, args)) return true;
  return consumeScannerHandoff(supabase, args);
}

export interface ScannerHandoffRowData {
  payload: ScannerHandoffPayload;
  /** 行の created_at (ISO 8601)。日付の初期値 (JST) の元 */
  createdAt: string;
}

/**
 * scanner_handoffs の行を読み、形を検証して返す。RLS により「自分の・未使用・未期限切れ」の行だけ読める。
 * 行が無い・形が不正 (範囲外・style が不正・times が長すぎる) なら null
 */
export async function fetchScannerHandoff(
  supabase: SupabaseClient,
  handoffId: string,
): Promise<ScannerHandoffRowData | null> {
  const { data, error } = await supabase
    .from("scanner_handoffs")
    .select("id, menu, swimmers, created_at")
    .eq("id", handoffId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const payload = parseScannerHandoffPayload(data);
  if (!payload) return null;
  return { payload, createdAt: String((data as { created_at?: unknown }).created_at ?? "") };
}
