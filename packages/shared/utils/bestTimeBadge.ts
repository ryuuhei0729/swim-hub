// =============================================================================
// ベストタイムのバッジ判定ユーティリティ - Swim Hub共通パッケージ
// Web/Mobile が共用する純粋関数 (一覧の BestTimeBadge / ベストタイム表の New バッジ)
// =============================================================================

import { differenceInDays, isValid, parseISO } from "date-fns";

import type { ListBestCandidates } from "../api/records";
import { formatTimeBest } from "./time";

/** 自己ベストと同記録とみなす許容誤差（秒）＝ web share/utils.ts BEST_EPSILON と同値 */
export const BEST_EPSILON = 0.005;

/** 一覧ベストバッジの状態（web/mobile 共用） */
export type BestBadgeState =
  | { kind: "first" }
  | { kind: "best"; label: string }
  | { kind: "slower"; label: string }
  | { kind: "none" };

/** 自己ベストとの差分を符号付きでフォーマット（改善=マイナス, 同記録=±0, 悪化=プラス） */
export function formatBestDelta(time: number, previousBest: number): string {
  const delta = time - previousBest;
  if (Math.abs(delta) <= BEST_EPSILON) return `Best±${formatTimeBest(0)}`;
  const sign = delta < 0 ? "-" : "+";
  return `Best${sign}${formatTimeBest(Math.abs(delta))}`;
}

/**
 * 一覧ベストバッジの状態を判定する純粋関数。
 * - isFirstRecord=true（previousBest が null）→ 初記録
 * - previousBest が数値かつ改善（同値含む: time - previousBest <= EPSILON）→ ベスト更新
 * - previousBest が数値かつ悪化（time - previousBest > EPSILON）→ ベストより遅い
 * - 判定不能（time <= 0 等）→ 非表示
 */
export function getBestBadgeState(
  time: number,
  previousBest: number | null | undefined,
  isFirstRecord: boolean,
): BestBadgeState {
  if (!Number.isFinite(time) || time <= 0) return { kind: "none" };
  if (isFirstRecord) return { kind: "first" };
  if (previousBest == null) return { kind: "none" };
  const label = formatBestDelta(time, previousBest);
  return time - previousBest <= BEST_EPSILON ? { kind: "best", label } : { kind: "slower", label };
}

/** 日本時間 (UTC+9、夏時間なし)。記録の「日」はこの暦日で数える */
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/**
 * YYYY-MM-DD 形式の日付を created_at 比較用に正規化する。
 * YYYY-MM-DD (10文字) はその日の日本時間 0:00 (= 前日 15:00Z) に拡張し、それより前に
 * 登録したものだけを対象にする。ISO タイムスタンプの場合はそのまま返す。
 */
export function normalizeRecordDateForBulkComparison(recordDate: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(recordDate)) {
    return `${recordDate}T00:00:00.000+09:00`;
  }
  return recordDate;
}

/** タイムスタンプを日本時間の暦日 (YYYY-MM-DD) にする。読めなければ先頭 10 文字 */
export function toJstDay(timestamp: string): string {
  const ms = new Date(timestamp).getTime();
  if (!Number.isFinite(ms)) return timestamp.slice(0, 10);
  return new Date(ms + JST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * 「recordDate 時点の過去ベスト」に含める記録の範囲。
 *
 * recordDate は、大会記録なら大会日 (YYYY-MM-DD)、大会に紐付かない記録なら登録日時 (created_at)。
 * 記録の「日」は日本時間の暦日で数える (UTC の日付で比べると、日本時間 0〜9 時の登録が前日扱いになる)。
 * - 大会記録 (YYYY-MM-DD): 前日までの大会の記録 (同じ日の大会は含めない) と、その日の
 *   日本時間 0:00 より前に登録した大会に紐付かない記録
 * - 大会に紐付かない記録 (タイムスタンプ): 登録した日 (日本時間) までの大会の記録 (同じ日の大会も
 *   含める。大会の記録は、その日のうちに後から登録した記録より前にあったものとみなす) と、
 *   それより前に登録した大会に紐付かない記録
 */
export interface PreviousBestCutoff {
  /** 大会記録: competitions.date がこの日より前 (lt) か、この日以前 (lte) を含める */
  competitionDate: { op: "lt" | "lte"; day: string };
  /** 大会に紐付かない記録: created_at がこの時刻より前のものを含める */
  bulkCreatedBefore: string;
}

export function getPreviousBestCutoff(recordDate: string): PreviousBestCutoff {
  if (/^\d{4}-\d{2}-\d{2}$/.test(recordDate)) {
    return {
      competitionDate: { op: "lt", day: recordDate },
      bulkCreatedBefore: normalizeRecordDateForBulkComparison(recordDate),
    };
  }
  return {
    competitionDate: { op: "lte", day: toJstDay(recordDate) },
    bulkCreatedBefore: recordDate,
  };
}

/**
 * グループ単位で一括取得した候補 (RecordAPI.getListBestCandidates) から
 * 「recordDate 時点の過去ベスト」を求める純粋関数。per-record クエリ版 (getPreviousBestTime) と
 * 同じ範囲 (getPreviousBestCutoff) で判定する:
 * - 自分自身 (recordId) を除外
 * - 大会記録は competitions.date を日付部分 (YYYY-MM-DD) の文字列で比較する
 * - 大会に紐付かない記録は created_at の時刻で比較する
 * 候補なし = null（その時点で初記録）。
 */
export function computeListPreviousBest(
  candidates: ListBestCandidates,
  recordId: string,
  recordDate: string,
): number | null {
  const cutoff = getPreviousBestCutoff(recordDate);
  const { op, day } = cutoff.competitionDate;
  const bulkCutoffMs = new Date(cutoff.bulkCreatedBefore).getTime();

  let best: number | null = null;
  for (const row of candidates.competitionRows) {
    if (row.id === recordId) continue;
    const rowDay = row.date.slice(0, 10);
    if (op === "lt" ? rowDay >= day : rowDay > day) continue;
    if (best === null || row.time < best) best = row.time;
  }
  for (const row of candidates.bulkRows) {
    if (row.id === recordId || new Date(row.created_at).getTime() >= bulkCutoffMs) continue;
    if (best === null || row.time < best) best = row.time;
  }
  return best;
}

// -----------------------------------------------------------------------------
// New バッジ (直近の記録を赤文字 + New バッジで強調) 判定
// -----------------------------------------------------------------------------

/** New バッジ / 赤文字の対象期間（日）。大会実施日からの経過日数で判定する */
export const NEW_RECORD_DAYS = 30;

/**
 * ベストタイムを「New」（New バッジ + 赤文字）として強調表示するかを判定する。
 *
 * 判定軸は **大会実施日 (competitions.date)**。記録行の作成日時 (created_at) ではないため、
 * 過去の大会の記録を今日入力しても New にはならない。
 * 一括登録は competition が無く引数が null/undefined になるため常に false（判定対象外）。
 * 未来日の大会は「大会日からまだ 30 日経っていない」状態なので New として扱う。
 */
export function isNewRecord(
  competitionDate: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!competitionDate) return false;
  const date = parseISO(competitionDate);
  if (!isValid(date)) return false;
  return differenceInDays(now, date) <= NEW_RECORD_DAYS;
}
