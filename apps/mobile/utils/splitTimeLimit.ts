import { FREE_PLAN_LIMITS } from "@swim-hub/shared/constants/premium";

interface SplitWithDistance {
  distance: number | string;
}

/**
 * Free プランの上限で課金対象になるスプリットの件数。
 * ゴール地点のスプリット (distance が raceDistance と同じ数値) はメインタイムのミラーなので数えない。
 * raceDistance が分からない (種目を選ぶ前など) ときは全件を数える。
 */
export function countBillableSplitTimes(
  splits: ReadonlyArray<SplitWithDistance>,
  raceDistance: number | null | undefined,
): number {
  if (!raceDistance) return splits.length;
  return splits.filter((st) => !(typeof st.distance === "number" && st.distance === raceDistance))
    .length;
}

/**
 * Free プランの上限にあわせて、課金対象のスプリットを先頭から数えて切り詰める (ゴールは常に残す)。
 * existingBillableCount は、すでにある課金対象の件数 (追加のときだけ渡す。上書きは 0)。
 */
export function limitSplitTimesForFreePlan<T extends SplitWithDistance>(
  splits: ReadonlyArray<T>,
  options: {
    isPremium: boolean;
    raceDistance: number | null | undefined;
    existingBillableCount?: number;
  },
): { splitTimes: T[]; droppedCount: number } {
  if (options.isPremium) return { splitTimes: [...splits], droppedCount: 0 };
  const room = Math.max(
    0,
    FREE_PLAN_LIMITS.SPLIT_TIMES_PER_RECORD - (options.existingBillableCount ?? 0),
  );
  let billableKept = 0;
  const kept = splits.filter((st) => {
    if (options.raceDistance && typeof st.distance === "number" && st.distance === options.raceDistance) {
      return true;
    }
    if (billableKept < room) {
      billableKept++;
      return true;
    }
    return false;
  });
  return { splitTimes: kept, droppedCount: splits.length - kept.length };
}
