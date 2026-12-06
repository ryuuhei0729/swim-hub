import { formatTimeBest } from "@apps/shared/utils/time";
import { limitSplitTimesForFreePlan } from "@/utils/splitTimeLimit";

/** timer_handoffs の splits の 1 件。累計タイム (timer 側で 1/100 秒未満を切り捨て済み)。ゴールは入っていない */
export interface TimerHandoffSplit {
  distance: number;
  split_time: number;
  memo: string;
}

/** 画面に反映するのに必要な timer_handoffs の列 */
export interface TimerHandoff {
  id: string;
  race_distance: number | null;
  finish_time: number;
  splits: TimerHandoffSplit[];
  finish_memo: string | null;
  video_path: string | null;
  video_thumbnail_path: string | null;
}

export interface TimerHandoffRecordInput {
  time: number;
  timeDisplayValue: string;
  splitTimes: Array<{ distance: number; splitTime: number; splitTimeDisplayValue: string }>;
  note: string;
  videoPath: string | null;
  videoThumbnailPath: string | null;
  /** Free の上限で落としたスプリットの件数 */
  droppedSplitCount: number;
}

/** finish_memo を先頭に、メモのあるスプリットを "{distance}m: {memo}" の行で続ける (改行区切り) */
export function buildTimerHandoffNote(handoff: TimerHandoff): string {
  const lines: string[] = [];
  const finishMemo = handoff.finish_memo?.trim();
  if (finishMemo) lines.push(finishMemo);
  for (const split of handoff.splits) {
    const memo = split.memo.trim();
    if (memo) lines.push(`${split.distance}m: ${memo}`);
  }
  return lines.join("\n");
}

/** #53: 入力済みのメモを残したまま、受け渡しのメモを後ろに足す */
export function mergeTimerHandoffNote(existing: string, add: string): string {
  if (add === "") return existing;
  if (existing.trim() === "") return add;
  return `${existing}\n${add}`;
}

/**
 * 受け渡しデータを記録行の入力に変換する。値は timer で切り捨て済みなので丸め直さずにそのまま入れる。
 * 動画のパスは Premium のときだけ (Premium でなければ保存時に添付されない)。
 */
export function buildTimerHandoffRecordInput(
  handoff: TimerHandoff,
  options: { isPremium: boolean },
): TimerHandoffRecordInput {
  const { splitTimes, droppedCount } = limitSplitTimesForFreePlan(
    handoff.splits.map((split) => ({
      distance: split.distance,
      splitTime: split.split_time,
      splitTimeDisplayValue: formatTimeBest(split.split_time),
    })),
    { isPremium: options.isPremium, raceDistance: handoff.race_distance },
  );
  return {
    time: handoff.finish_time,
    timeDisplayValue: formatTimeBest(handoff.finish_time),
    splitTimes,
    note: buildTimerHandoffNote(handoff),
    videoPath: options.isPremium ? handoff.video_path : null,
    videoThumbnailPath: options.isPremium ? handoff.video_thumbnail_path : null,
    droppedSplitCount: droppedCount,
  };
}

/** race_distance と同じ距離の種目に絞る。同じ距離の種目が無い・距離が無いときは絞らない (matched: false) */
export function narrowStylesByRaceDistance<T extends { distance: number }>(
  styles: T[],
  raceDistance: number | null,
): { styles: T[]; matched: boolean } {
  if (raceDistance == null) return { styles, matched: false };
  const narrowed = styles.filter((style) => style.distance === raceDistance);
  return narrowed.length > 0 ? { styles: narrowed, matched: true } : { styles, matched: false };
}
