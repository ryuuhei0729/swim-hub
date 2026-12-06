// =============================================================================
// Premium 判定ユーティリティ - Swim Hub 共通パッケージ
// =============================================================================

import type { SubscriptionInfo } from "../types/auth";
import { FREE_PLAN_LIMITS } from "../constants/premium";

/**
 * ユーザーが Premium かどうかを判定する
 *
 * 判定ロジック:
 *   plan = 'premium'
 *   AND status IN ('active', 'trialing')
 *   AND (premium_expires_at IS NULL OR premium_expires_at > NOW())
 */
export function checkIsPremium(subscription: SubscriptionInfo | null): boolean {
  if (!subscription) return false;

  const { plan, status, premiumExpiresAt } = subscription;

  if (plan !== "premium") return false;
  if (status !== "active" && status !== "trialing") return false;

  if (premiumExpiresAt) {
    const expiresAt = new Date(premiumExpiresAt);
    if (expiresAt <= new Date()) return false;
  }

  return true;
}

/**
 * ユーザーのプランに応じた制限値を取得する
 */
export function getPlanLimits(isPremium: boolean) {
  return {
    splitTimesPerRecord: isPremium ? Infinity : FREE_PLAN_LIMITS.SPLIT_TIMES_PER_RECORD,
    practiceTimesPerLog: isPremium ? Infinity : FREE_PLAN_LIMITS.PRACTICE_TIMES_PER_LOG,
    imageUploadEnabled: canUploadImage(isPremium),
  };
}

/**
 * 画像アップロードが許可されているかチェック
 *
 * 画像は Free / Premium 双方で許可される（動画のみ Premium 限定）。
 * 判定は FREE_PLAN_LIMITS.IMAGE_UPLOAD_ENABLED を単一の source of truth とする。
 */
export function canUploadImage(isPremium: boolean): boolean {
  return FREE_PLAN_LIMITS.IMAGE_UPLOAD_ENABLED || isPremium;
}

/**
 * Split-time の登録件数が制限内かチェック
 */
export function canAddSplitTimes(count: number, isPremium: boolean): boolean {
  if (isPremium) return true;
  return count < FREE_PLAN_LIMITS.SPLIT_TIMES_PER_RECORD;
}

/**
 * PracticeTime の登録件数が制限内かチェック
 */
export function canAddPracticeTimes(count: number, isPremium: boolean): boolean {
  if (isPremium) return true;
  return count < FREE_PLAN_LIMITS.PRACTICE_TIMES_PER_LOG;
}

/**
 * 練習ログ(メニュー) 1 件の、入力済みタイムの件数 (time > 0 のものだけ数える)。
 * web・mobile とも、上限の判定はマスの位置ではなくこの件数で行う。
 */
export function countEnteredPracticeTimes(times: readonly { time: number }[] | null | undefined): number {
  return (times ?? []).filter((t) => t.time > 0).length;
}

/**
 * 1 練習ログ(メニュー)で保存できるタイムの件数。
 *
 * Free の上限は PRACTICE_TIMES_PER_LOG (18) 件。ただし、Premium の期間に上限を超えて
 * 保存した練習ログは、Free に戻ってもその件数まではそのまま保存できる (増やすのは不可)。
 * DB 側のトリガも「書き込み後の件数が上限を超え、かつ書き込み前より増えるときだけ拒否」
 * という同じ方針で判定する。
 *
 * @param savedCount そのログに保存済みのタイム件数 (新しいログなら 0)
 * @returns 保存できる件数。Premium なら Infinity
 */
export function getPracticeTimeAllowance(savedCount: number, isPremium: boolean): number {
  if (isPremium) return Infinity;
  return Math.max(FREE_PLAN_LIMITS.PRACTICE_TIMES_PER_LOG, savedCount);
}

/**
 * 保存しようとしている件数が上限を超えるか (= 上限より多く、かつ保存済みの件数より増える)。
 */
export function isOverPracticeTimeLimit(
  count: number,
  savedCount: number,
  isPremium: boolean,
): boolean {
  return count > getPracticeTimeAllowance(savedCount, isPremium);
}

/**
 * PracticeTime の上限を超えている練習ログ(メニュー)の位置を返す
 *
 * 上限は「1 練習ログ(= 1 メニュー)あたり」で数える。練習全体の合計では数えない
 * (モバイルの PracticeTimeFormScreen と同じ数え方)。
 * 保存済みの件数 (savedCountsPerLog) が上限を超えているログは、その件数までは超過とみなさない
 * (getPracticeTimeAllowance を参照)。
 *
 * @param timeCountsPerLog 練習ログごとの入力済みタイム件数 (練習ログの並び順)
 * @param savedCountsPerLog 練習ログごとの保存済みタイム件数 (同じ並び順。省略・欠けは 0 = 新しいログ)
 * @returns 上限を超えている練習ログの 0 始まりの位置。Premium なら常に空
 */
export function findLogsOverPracticeTimeLimit(
  timeCountsPerLog: readonly number[],
  isPremium: boolean,
  savedCountsPerLog: readonly number[] = [],
): number[] {
  if (isPremium) return [];
  return timeCountsPerLog.flatMap((count, index) =>
    isOverPracticeTimeLimit(count, savedCountsPerLog[index] ?? 0, isPremium) ? [index] : [],
  );
}
