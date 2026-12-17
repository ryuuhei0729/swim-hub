// =============================================================================
// 本人の大会記録の保存で「同じ大会・同じ種目の自分の記録」を書き込み直前に取り直す
// =============================================================================
// フォームを開いた後に別の経路 (管理者の代理入力など) で同じ種目の記録が作られていても、
// 保存で2件目を作らず、その記録を UPDATE する (Sprint Contract fix5 D5 / OPS-32)。

import type { SupabaseClient } from "@supabase/supabase-js";

export interface OwnRecordForSave {
  id: string;
  style_id: number;
  created_at: string | null;
}

/** この大会の自分の記録 (リレーの脚を除く) を、古い順に全件取り直す */
export async function fetchOwnRecordsForSave(
  supabase: SupabaseClient,
  competitionId: string,
  userId: string,
): Promise<OwnRecordForSave[]> {
  const { data, error } = await supabase
    .from("records")
    .select("id, style_id, created_at")
    .eq("competition_id", competitionId)
    .eq("user_id", userId);
  if (error) {
    console.error("自分の既存の記録の取得エラー:", error);
    throw new Error("records の読み込みに失敗しました");
  }
  const rows = (data as OwnRecordForSave[] | null) ?? [];
  if (rows.length === 0) return [];

  // リレーの脚の記録 (relay_record_legs が指す records) は個人の記録ではないので、割り当ての候補にしない
  // (個人種目の styles.id を持つため、そのままだと脚のタイムが個人のタイムに書き換わる)
  const { data: legRows, error: legError } = await supabase
    .from("relay_record_legs")
    .select("record_id")
    .in(
      "record_id",
      rows.map((r) => r.id),
    );
  if (legError) {
    console.error("リレーの脚の取得エラー:", legError);
    throw new Error("relay_record_legs の読み込みに失敗しました");
  }
  const legRecordIds = new Set(
    ((legRows as Array<{ record_id: string | null }> | null) ?? []).flatMap((leg) =>
      leg.record_id ? [leg.record_id] : [],
    ),
  );

  return rows
    .filter((r) => !legRecordIds.has(r.id))
    .sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? ""));
}

/**
 * 同じ種目で、まだこの保存に使われていない自分の記録を1件取り出して使用済みにする。
 * 無ければ null (= 新しく作ってよい)
 */
export function claimOwnRecord(
  ownRecords: readonly OwnRecordForSave[],
  claimedIds: Set<string>,
  styleId: number,
): OwnRecordForSave | null {
  const match = ownRecords.find((r) => r.style_id === styleId && !claimedIds.has(r.id));
  if (!match) return null;
  claimedIds.add(match.id);
  return match;
}
