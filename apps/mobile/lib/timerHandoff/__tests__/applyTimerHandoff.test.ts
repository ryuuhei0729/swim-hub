// =============================================================================
// 受け渡しデータ → CompetitionTabForm の記録行の入力 (純関数)
// Sprint Contract timer-handoff §1.1 / §2 A3・A4・A7 / 成功条件 12・17・18・19
//
//   - タイム・スプリット (累計) ・メモ (finish_memo + "{distance}m: {memo}" の行)・動画パスを入れる
//   - Free は既存の上限ロジックで 3 件に切る (受け渡しのスプリットにゴールは入っていない)
//   - timer で 1/100 秒未満を切り捨て済みの値を、そのまま (丸め直さずに) 入れる。
//     表示文字列は timer の表示 (stopwatch-formats.formatTime) と同じになり、
//     表示文字列を読み直しても同じ値になる (フォームの blur で再パースされても値が変わらない)
//   - 種目は race_distance と同じ距離の候補に絞る。候補が無ければ絞らない
//   - #53: 既存の行への上書き (タイム・スプリットは置き換え、メモは追記)
// =============================================================================

import { describe, expect, it } from "vitest";
import { parseTimeFlexible } from "@apps/shared/utils/time";
import {
  buildTimerHandoffNote,
  buildTimerHandoffRecordInput,
  mergeTimerHandoffNote,
  narrowStylesByRaceDistance,
  type TimerHandoff,
} from "@/lib/timerHandoff/applyTimerHandoff";

const ID = "3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b";

function handoff(over: Partial<TimerHandoff> = {}): TimerHandoff {
  return {
    id: ID,
    race_distance: 100,
    finish_time: 61.23,
    splits: [
      { distance: 25, split_time: 13.45, memo: "浮き上がり良" },
      { distance: 50, split_time: 29.87, memo: "ターン遅い" },
      { distance: 75, split_time: 45.6, memo: "" },
    ],
    finish_memo: "ラスト失速",
    video_path: `videos/user-1/timer-handoff/${ID}.mp4`,
    video_thumbnail_path: `thumbnails/user-1/timer-handoff/${ID}.jpg`,
    ...over,
  };
}

describe("buildTimerHandoffRecordInput — タイム・スプリット", () => {
  it("finish_time をタイムに、splits を累計のスプリットに入れる (距離はそのまま)", () => {
    const input = buildTimerHandoffRecordInput(handoff(), { isPremium: true });
    expect(input.time).toBe(61.23);
    expect(input.timeDisplayValue).toBe("1:01.23");
    expect(input.splitTimes).toEqual([
      { distance: 25, splitTime: 13.45, splitTimeDisplayValue: "13.45" },
      { distance: 50, splitTime: 29.87, splitTimeDisplayValue: "29.87" },
      { distance: 75, splitTime: 45.6, splitTimeDisplayValue: "45.60" },
    ]);
    expect(input.droppedSplitCount).toBe(0);
  });

  it("スプリットが無ければ空配列", () => {
    const input = buildTimerHandoffRecordInput(handoff({ splits: [] }), { isPremium: false });
    expect(input.splitTimes).toEqual([]);
    expect(input.droppedSplitCount).toBe(0);
  });

  it("12.5m のような小数の距離もそのまま入れる", () => {
    const input = buildTimerHandoffRecordInput(
      handoff({ race_distance: 25, splits: [{ distance: 12.5, split_time: 7.01, memo: "" }] }),
      { isPremium: false },
    );
    expect(input.splitTimes.map((s) => s.distance)).toEqual([12.5]);
  });
});

describe("buildTimerHandoffRecordInput — 1/100 秒未満の端数 (成功条件 18)", () => {
  // 左: timer の計測値 / 中: timer が切り捨てて送る値 / 右: timer の表示 (stopwatch-formats.formatTime)
  it.each([
    [83.456, 83.45, "1:23.45"],
    [2.55, 2.55, "2.55"], // 2.55 は浮動小数で 2.5499… になる。素朴な切り捨てだと 2.54 になる値
    [30.009, 30.0, "30.00"],
    [60.001, 60.0, "1:00.00"],
    [599.999, 599.99, "9:59.99"],
    [600.0, 600.0, "10:00.00"],
  ])("計測 %s → 受け渡し %s は、値 %s のまま・表示も timer と同じ", (_measured, sent, shown) => {
    const input = buildTimerHandoffRecordInput(
      handoff({ finish_time: sent, splits: [{ distance: 50, split_time: sent, memo: "" }], race_distance: 100 }),
      { isPremium: true },
    );
    expect(input.time).toBe(sent);
    expect(input.timeDisplayValue).toBe(shown);
    expect(parseTimeFlexible(input.timeDisplayValue)).toBe(sent);
    expect(input.splitTimes[0]!.splitTime).toBe(sent);
    expect(input.splitTimes[0]!.splitTimeDisplayValue).toBe(shown);
    expect(parseTimeFlexible(input.splitTimes[0]!.splitTimeDisplayValue)).toBe(sent);
  });
});

describe("buildTimerHandoffRecordInput — Free のスプリット上限 (成功条件 17)", () => {
  const fourLaps = [
    { distance: 25, split_time: 13.45, memo: "" },
    { distance: 50, split_time: 29.87, memo: "" },
    { distance: 75, split_time: 45.6, memo: "" },
    { distance: 100, split_time: 61.0, memo: "" },
  ];

  it("Free: 4 件届いたら 3 件に切り、落とした件数を返す", () => {
    const input = buildTimerHandoffRecordInput(handoff({ race_distance: 200, finish_time: 125.0, splits: fourLaps }), {
      isPremium: false,
    });
    expect(input.splitTimes.map((s) => s.distance)).toEqual([25, 50, 75]);
    expect(input.droppedSplitCount).toBe(1);
  });

  it("Premium: 4 件とも残る", () => {
    const input = buildTimerHandoffRecordInput(handoff({ race_distance: 200, finish_time: 125.0, splits: fourLaps }), {
      isPremium: true,
    });
    expect(input.splitTimes).toHaveLength(4);
    expect(input.droppedSplitCount).toBe(0);
  });

  it("Free: ラップ 3 (100m のゴールは受け渡しに入っていない) は 3 件とも残る", () => {
    const input = buildTimerHandoffRecordInput(handoff(), { isPremium: false });
    expect(input.splitTimes.map((s) => s.distance)).toEqual([25, 50, 75]);
    expect(input.droppedSplitCount).toBe(0);
  });

  it("Free: race_distance が無くても、ラップ 3 は 3 件とも残る", () => {
    const input = buildTimerHandoffRecordInput(handoff({ race_distance: null }), { isPremium: false });
    expect(input.splitTimes).toHaveLength(3);
    expect(input.droppedSplitCount).toBe(0);
  });
});

describe("buildTimerHandoffRecordInput — 動画", () => {
  it("Premium: 受け渡しの動画パスをプレビュー用に入れる", () => {
    const input = buildTimerHandoffRecordInput(handoff(), { isPremium: true });
    expect(input.videoPath).toBe(`videos/user-1/timer-handoff/${ID}.mp4`);
    expect(input.videoThumbnailPath).toBe(`thumbnails/user-1/timer-handoff/${ID}.jpg`);
  });

  it("動画の無い受け渡しは null", () => {
    const input = buildTimerHandoffRecordInput(handoff({ video_path: null, video_thumbnail_path: null }), {
      isPremium: true,
    });
    expect(input.videoPath).toBeNull();
    expect(input.videoThumbnailPath).toBeNull();
  });
});

describe("buildTimerHandoffNote — メモ", () => {
  it("finish_memo の後に、メモのあるスプリットを \"{distance}m: {memo}\" の行で続ける", () => {
    const note = buildTimerHandoffNote(
      handoff({
        finish_memo: "ラスト失速",
        splits: [
          { distance: 25, split_time: 13.45, memo: "浮き上がり良" },
          { distance: 50, split_time: 29.87, memo: "ターン遅い" },
        ],
      }),
    );
    expect(note).toBe("ラスト失速\n25m: 浮き上がり良\n50m: ターン遅い");
  });

  it("finish_memo もスプリットのメモも無ければ空文字", () => {
    const note = buildTimerHandoffNote(
      handoff({ finish_memo: null, splits: [{ distance: 25, split_time: 13.45, memo: "" }] }),
    );
    expect(note).toBe("");
  });

  it("buildTimerHandoffRecordInput の note は buildTimerHandoffNote と同じ", () => {
    const h = handoff();
    expect(buildTimerHandoffRecordInput(h, { isPremium: false }).note).toBe(buildTimerHandoffNote(h));
  });
});

describe("mergeTimerHandoffNote — #53 のメモの追記 (成功条件 20)", () => {
  it("入力済みのメモを残したまま、受け渡しのメモを後ろに足す", () => {
    // Contract v1.1 §7: 既存のメモが空でなければ 既存 + "\n" + 追加分
    expect(mergeTimerHandoffNote("予選。体調良し", "ラスト失速\n25m: 浮き上がり良")).toBe(
      "予選。体調良し\nラスト失速\n25m: 浮き上がり良",
    );
  });

  it("入力済みのメモが空なら受け渡しのメモだけ", () => {
    expect(mergeTimerHandoffNote("", "ラスト失速")).toBe("ラスト失速");
  });

  it("受け渡しのメモが空なら入力済みのメモのまま", () => {
    expect(mergeTimerHandoffNote("予選", "")).toBe("予選");
  });
});

describe("narrowStylesByRaceDistance — 種目の候補 (成功条件 19)", () => {
  const styles = [
    { id: 1, name_jp: "50m自由形", distance: 50 },
    { id: 2, name_jp: "100m自由形", distance: 100 },
    { id: 3, name_jp: "100m背泳ぎ", distance: 100 },
    { id: 4, name_jp: "200m自由形", distance: 200 },
  ];

  it("race_distance と同じ距離の種目に絞る (自動選択はしないので、候補を返すだけ)", () => {
    const result = narrowStylesByRaceDistance(styles, 100);
    expect(result.styles.map((s) => s.id)).toEqual([2, 3]);
    expect(result.matched).toBe(true);
  });

  it.each([75, 12.5, 25])("本体の種目に無い距離 (%s) なら絞らずに全件を返し、matched: false", (distance) => {
    const result = narrowStylesByRaceDistance(styles, distance);
    expect(result.styles).toEqual(styles);
    expect(result.matched).toBe(false);
  });

  it("race_distance が無ければ絞らない", () => {
    const result = narrowStylesByRaceDistance(styles, null);
    expect(result.styles).toEqual(styles);
  });
});
