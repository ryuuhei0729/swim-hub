import { getPracticeTimeAllowance } from "@swim-hub/shared/utils/premium";

/**
 * SwimHub Scanner の解析結果を個人の練習に取り込むとき、1 メニューのタイムを Free の上限までに切る。
 * 上限は DB の enforce_free_practice_times_limit と同じ (新しいログなので保存済み 0 件として数える)。
 *
 * チームの handleScanApply の limitTimes と同じく、入力のある (time > 0) タイムを先頭から数え、
 * 空欄 (time <= 0) はそのまま残す。入力の配列は書き換えない。
 */
export function limitHandoffTimes<T extends { time: number }>(
  times: T[],
  isPremium: boolean,
): { times: T[]; truncated: boolean } {
  const allowance = getPracticeTimeAllowance(0, isPremium);
  const filled = times.filter((entry) => entry.time > 0);
  if (filled.length <= allowance) return { times, truncated: false };
  const keep = new Set(filled.slice(0, allowance));
  return { times: times.filter((entry) => entry.time <= 0 || keep.has(entry)), truncated: true };
}
