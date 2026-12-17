"use client";

import { useState, useEffect, useCallback } from "react";
import type { EntryInfo } from "@apps/shared/types/ui";
import type {
  RecordLogFormState,
  RecordLogFormData,
  RecordLogEditData,
  SplitTimeDraft,
  SplitTimeRow,
  StyleOption,
} from "../types";
import type { PendingVideoData } from "@/stores/types";
import { isInvalidTimeInput, parseTimeFlexible } from "@apps/shared/utils/time";
import { formatSecondsToDisplay } from "../utils/formatters";
import { FREE_PLAN_LIMITS } from "@swim-hub/shared/constants/premium";
import { hasRecordInputBesidesTime } from "@/utils/tabModalDiff";
import { canStyleRelay, isStyleOptionValidForPool, styleIdToCodeKey } from "@/utils/swimStyle";
import { getReactionTimeError, type ReactionTimeError } from "../utils/reactionTimeValidation";

interface UseRecordLogFormOptions {
  isOpen: boolean;
  editData?: RecordLogEditData | null;
  /** 編集モードで複数レコードを一括初期化する場合に使用 (initialRecords が優先される) */
  initialRecords?: RecordLogEditData[];
  entryDataList?: EntryInfo[];
  styles?: StyleOption[];
  isPremium?: boolean;
}

interface UseRecordLogFormReturn {
  formDataList: RecordLogFormState[];
  hasUnsavedChanges: boolean;
  isSubmitted: boolean;
  setIsSubmitted: (value: boolean) => void;
  resetUnsavedChanges: () => void;
  resetFormData: () => void;
  addFormData: () => void;
  removeFormData: (index: number) => void;
  handleTimeChange: (index: number, value: string) => void;
  handleToggleRelaying: (index: number, checked: boolean) => void;
  handleNoteChange: (index: number, value: string) => void;
  handleVideoPathChange: (index: number, videoPath: string, thumbnailPath: string) => void;
  handlePendingFileChange: (index: number, file: File | null, thumbnail: Blob | null) => void;
  handleReactionTimeChange: (index: number, value: string) => void;
  handleStyleChange: (index: number, value: string) => void;
  handleAddSplitTime: (entryIndex: number) => void;
  handleAddSplitTimesEvery25m: (entryIndex: number) => void;
  handleAddSplitTimesEvery50m: (entryIndex: number) => void;
  handleRemoveSplitTime: (entryIndex: number, splitIndex: number) => void;
  handleSplitTimeChange: (
    entryIndex: number,
    splitIndex: number,
    field: "distance" | "splitTime",
    value: string,
  ) => void;
  prepareSubmitData: () => {
    hasStyleError: boolean;
    hasTimeFormatError: boolean;
    /** タイムが空なのにタイム以外の入力 (または既存 DB 行) がある最初の行。無ければ null */
    timeRequiredIndex: number | null;
    /** リアクションタイムが形式不正・範囲外 (-1〜2秒) の最初の行。無ければ null */
    reactionTimeError: { index: number; kind: ReactionTimeError } | null;
    submitList: RecordLogFormData[];
  };
  isSplitTimeLimitReached: (entryIndex: number) => boolean;
}

function createDefaultState(styleId: string): RecordLogFormState {
  return {
    styleId,
    time: 0,
    timeDisplayValue: "",
    isRelaying: false,
    splitTimes: [],
    note: "",
    videoPath: null,
    videoThumbnailPath: null,
    reactionTime: "",
  };
}

/**
 * 新規行のデフォルト種目: 50m自由形 (短水路・長水路のどちらでも行う)。
 * 無ければ長水路でも選べる先頭の種目 (25m 種目・100m 個人メドレーは既定にしない)、それも無ければ先頭
 */
export function findDefaultStyleId(styles: StyleOption[]): string {
  // 種目は名前ではなく styles.id → 泳法コード (StyleChipSelector と同じ styleIdToCodeKey) で探す
  const fifty = styles.find((s) => s.distance === 50 && styleIdToCodeKey(s.id) === "Fr");
  const target =
    fifty ?? styles.find((s) => isStyleOptionValidForPool(s, 1)) ?? styles[0];
  return target?.id != null ? String(target.id) : "";
}

/**
 * RecordLogForm の状態管理フック
 */
export const useRecordLogForm = ({
  isOpen,
  editData,
  initialRecords,
  entryDataList = [],
  styles = [],
  isPremium = false,
}: UseRecordLogFormOptions): UseRecordLogFormReturn => {
  const [formDataList, setFormDataList] = useState<RecordLogFormState[]>([]);
  const [isInitialized, setIsInitialized] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);

  // モーダルが閉じた時にリセット
  useEffect(() => {
    if (!isOpen) {
      setIsInitialized(false);
      setHasUnsavedChanges(false);
      setIsSubmitted(false);
    }
  }, [isOpen]);

  // 複数レコード一括初期化: initialRecords が到着したら isInitialized を無視して上書き
  useEffect(() => {
    if (!isOpen || !initialRecords || initialRecords.length === 0) return;

    setFormDataList(
      initialRecords.map((rec, index) => {
        const splitTimes =
          rec.splitTimes?.map((st: SplitTimeRow, i: number) => ({
            distance: st.distance,
            splitTime: st.splitTime,
            splitTimeDisplayValue: formatSecondsToDisplay(st.splitTime),
            uiKey: `split-${index}-${i}`,
          })) ?? [];
        const styleId =
          rec.styleId?.toString() ||
          entryDataList[index]?.styleId?.toString() ||
          (styles[0]?.id ? styles[0].id.toString() : "");
        return {
          styleId,
          time: rec.time ?? 0,
          timeDisplayValue: formatSecondsToDisplay(rec.time),
          isRelaying: rec.isRelaying || false,
          splitTimes,
          note: rec.note || "",
          videoPath: rec.videoPath ?? null,
          videoThumbnailPath: rec.videoThumbnailPath ?? null,
          reactionTime: rec.reactionTime?.toString() || "",
          existingRecordId: rec.id,
          // 読み込み時点の is_relaying を固定値として保持する (フォーム上の isRelaying
          // トグルとは独立)。split_times の書き込み判定は呼び出し側がこの値を使う
          existingRecordWasRelaying: rec.isRelaying || false,
        };
      }),
    );
    setIsInitialized(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialRecords]);

  // 通常初期化 (単一 editData またはエントリーリストから)
  useEffect(() => {
    if (!isOpen || isInitialized) return;

    if (editData) {
      const splitTimes =
        editData.splitTimes?.map((st: SplitTimeRow, index: number) => ({
          distance: st.distance,
          splitTime: st.splitTime,
          splitTimeDisplayValue: formatSecondsToDisplay(st.splitTime),
          uiKey: `split-${index}`,
        })) ?? [];

      const styleId =
        editData.styleId?.toString() ||
        entryDataList[0]?.styleId?.toString() ||
        (styles[0]?.id ? styles[0].id.toString() : "");

      setFormDataList([
        {
          styleId,
          time: editData.time ?? 0,
          timeDisplayValue: formatSecondsToDisplay(editData.time),
          isRelaying: editData.isRelaying || false,
          splitTimes,
          note: editData.note || "",
          videoPath: editData.videoPath ?? null,
          videoThumbnailPath: editData.videoThumbnailPath ?? null,
          reactionTime: editData.reactionTime?.toString() || "",
          // editData (1件の保存済みの記録) で開いた行も、保存済みの行として id を持つ
          // (initialRecords の経路と同じ。長水路の種目のガードが保存済みの行を見分けるのに使う)
          existingRecordId: editData.id,
        },
      ]);
      setIsInitialized(true);
    } else if (entryDataList.length > 0) {
      setFormDataList(
        entryDataList.map((entry, index) =>
          createDefaultState(
            entry.styleId ? String(entry.styleId) : styles[index]?.id?.toString() || "",
          ),
        ),
      );
      setIsInitialized(true);
    } else {
      setFormDataList([createDefaultState(findDefaultStyleId(styles))]);
      setIsInitialized(true);
    }
  }, [isOpen, editData, entryDataList, isInitialized, styles]);

  const updateFormData = useCallback(
    (index: number, updater: (prev: RecordLogFormState) => RecordLogFormState) => {
      setFormDataList((prev) => prev.map((item, i) => (i !== index ? item : updater(item))));
      setHasUnsavedChanges(true);
    },
    [],
  );

  const handleTimeChange = useCallback(
    (index: number, value: string) => {
      updateFormData(index, (prev) => {
        // 構造ガード: "1.23.45" 等はクイック解釈 (1:23.45=83.45秒) で受理し、
        // 解釈不能な入力のみ 0 のままにする
        const newTime = parseTimeFlexible(value) ?? 0;
        const styleId = prev.styleId;
        const style = styles.find((s) => s.id.toString() === styleId);
        const raceDistance = style?.distance;

        let updatedSplitTimes = [...prev.splitTimes];

        if (raceDistance && newTime > 0) {
          const existingSplitIndex = updatedSplitTimes.findIndex(
            (st) => typeof st.distance === "number" && st.distance === raceDistance,
          );

          if (existingSplitIndex >= 0) {
            updatedSplitTimes = updatedSplitTimes.map((st, idx) =>
              idx === existingSplitIndex
                ? {
                    ...st,
                    splitTime: newTime,
                    splitTimeDisplayValue: formatSecondsToDisplay(newTime),
                  }
                : st,
            );
          } else {
            updatedSplitTimes = [
              ...updatedSplitTimes,
              {
                distance: raceDistance,
                splitTime: newTime,
                splitTimeDisplayValue: formatSecondsToDisplay(newTime),
                uiKey: `split-${Date.now()}`,
              },
            ];
          }
        } else if (raceDistance && value.trim() === "") {
          // タイムを消したら、タイムから作った最終地点のスプリット行も消す (残すと古い値が
          // 表示され続ける)。入力途中の解釈できない値では消さない (打鍵ごとに行が消えて出る)
          updatedSplitTimes = updatedSplitTimes.filter(
            (st) => !(typeof st.distance === "number" && st.distance === raceDistance),
          );
        }

        return {
          ...prev,
          timeDisplayValue: value,
          time: newTime,
          splitTimes: updatedSplitTimes,
        };
      });
    },
    [updateFormData, styles],
  );

  const handleToggleRelaying = useCallback(
    (index: number, checked: boolean) => {
      updateFormData(index, (prev) => ({ ...prev, isRelaying: checked }));
    },
    [updateFormData],
  );

  const handleNoteChange = useCallback(
    (index: number, value: string) => {
      updateFormData(index, (prev) => ({ ...prev, note: value }));
    },
    [updateFormData],
  );

  const handleVideoPathChange = useCallback(
    (index: number, videoPath: string, thumbnailPath: string) => {
      updateFormData(index, (prev) => ({ ...prev, videoPath, videoThumbnailPath: thumbnailPath }));
    },
    [updateFormData],
  );

  const handlePendingFileChange = useCallback(
    (index: number, file: File | null, thumbnail: Blob | null) => {
      updateFormData(index, (prev) => ({
        ...prev,
        pendingVideo:
          file && thumbnail
            ? ({ file, thumbnail } as PendingVideoData)
            : undefined,
      }));
    },
    [updateFormData],
  );

  const handleReactionTimeChange = useCallback(
    (index: number, value: string) => {
      updateFormData(index, (prev) => ({ ...prev, reactionTime: value }));
    },
    [updateFormData],
  );

  const handleStyleChange = useCallback(
    (index: number, value: string) => {
      // 引き継ぎ (リレー) が無い種目 (100m 背泳ぎなど) に変えたときは、オンにしていた引き継ぎを戻す
      // (スイッチは非表示になるので、戻さないと保存した記録に is_relaying=true が残る)
      const style = styles.find((s) => s.id.toString() === value);
      const relayAllowed = style != null && canStyleRelay(style.id, style.distance);
      updateFormData(index, (prev) => ({
        ...prev,
        styleId: value,
        isRelaying: relayAllowed ? prev.isRelaying : false,
      }));
    },
    [updateFormData, styles],
  );

  // 最終タイム（種目距離と同じ距離のsplit-time）を除いた、課金対象のsplit-time数を返す
  const countBillableSplitTimes = useCallback(
    (entryIndex: number, splitTimes: SplitTimeDraft[]): number => {
      const styleId = formDataList[entryIndex]?.styleId;
      const style = styles.find((s) => s.id.toString() === styleId);
      const raceDistance = style?.distance;
      if (!raceDistance) return splitTimes.length;
      return splitTimes.filter(
        (st) => !(typeof st.distance === "number" && st.distance === raceDistance),
      ).length;
    },
    [formDataList, styles],
  );

  const handleAddSplitTime = useCallback(
    (entryIndex: number) => {
      updateFormData(entryIndex, (prev) => {
        if (!isPremium && countBillableSplitTimes(entryIndex, prev.splitTimes) >= FREE_PLAN_LIMITS.SPLIT_TIMES_PER_RECORD) {
          return prev;
        }
        return {
          ...prev,
          splitTimes: [
            ...prev.splitTimes,
            {
              distance: 0,
              splitTime: 0,
              splitTimeDisplayValue: "",
              uiKey: `split-${Date.now()}`,
            },
          ],
        };
      });
    },
    [updateFormData, isPremium, countBillableSplitTimes],
  );

  const handleAddSplitTimesEvery25m = useCallback(
    (entryIndex: number) => {
      updateFormData(entryIndex, (prev) => {
        const styleId = prev.styleId;
        const style = styles.find((s) => s.id.toString() === styleId);
        if (!style || !style.distance) return prev;

        const raceDistance = style.distance;
        const existingDistances = new Set(
          prev.splitTimes
            .map((st) =>
              typeof st.distance === "number"
                ? st.distance
                : st.distance === ""
                  ? null
                  : parseFloat(String(st.distance)) || null,
            )
            .filter((d): d is number => d !== null),
        );

        let newSplitTimes: SplitTimeDraft[] = [];
        for (let distance = 25; distance <= raceDistance; distance += 25) {
          if (!existingDistances.has(distance)) {
            newSplitTimes.push({
              distance,
              splitTime: 0,
              splitTimeDisplayValue: "",
              uiKey: `split-${Date.now()}-${distance}`,
            });
          }
        }

        if (newSplitTimes.length === 0) return prev;

        // Free ユーザーの場合、制限内に収まるよう切り詰める（最終タイムは除外してカウント）
        if (!isPremium) {
          const billableCount = countBillableSplitTimes(entryIndex, prev.splitTimes);
          const newBillable = newSplitTimes.filter(
            (st) => !(typeof st.distance === "number" && st.distance === raceDistance),
          );
          const maxNewBillable = FREE_PLAN_LIMITS.SPLIT_TIMES_PER_RECORD - billableCount;
          if (maxNewBillable <= 0 && newBillable.length > 0) {
            newSplitTimes = newSplitTimes.filter(
              (st) => typeof st.distance === "number" && st.distance === raceDistance,
            );
            if (newSplitTimes.length === 0) return prev;
          } else if (newBillable.length > maxNewBillable) {
            let billableAdded = 0;
            newSplitTimes = newSplitTimes.filter((st) => {
              const isRaceDist = typeof st.distance === "number" && st.distance === raceDistance;
              if (isRaceDist) return true;
              if (billableAdded < maxNewBillable) {
                billableAdded++;
                return true;
              }
              return false;
            });
          }
        }

        return {
          ...prev,
          splitTimes: [...prev.splitTimes, ...newSplitTimes],
        };
      });
    },
    [updateFormData, styles, isPremium, countBillableSplitTimes],
  );

  const handleAddSplitTimesEvery50m = useCallback(
    (entryIndex: number) => {
      updateFormData(entryIndex, (prev) => {
        const styleId = prev.styleId;
        const style = styles.find((s) => s.id.toString() === styleId);
        if (!style || !style.distance) return prev;

        const raceDistance = style.distance;
        const existingDistances = new Set(
          prev.splitTimes
            .map((st) =>
              typeof st.distance === "number"
                ? st.distance
                : st.distance === ""
                  ? null
                  : parseFloat(String(st.distance)) || null,
            )
            .filter((d): d is number => d !== null),
        );

        let newSplitTimes: SplitTimeDraft[] = [];
        for (let distance = 50; distance <= raceDistance; distance += 50) {
          if (!existingDistances.has(distance)) {
            newSplitTimes.push({
              distance,
              splitTime: 0,
              splitTimeDisplayValue: "",
              uiKey: `split-${Date.now()}-${distance}`,
            });
          }
        }

        if (newSplitTimes.length === 0) return prev;

        // Free ユーザーの場合、制限内に収まるよう切り詰める（最終タイムは除外してカウント）
        if (!isPremium) {
          const billableCount = countBillableSplitTimes(entryIndex, prev.splitTimes);
          const newBillable = newSplitTimes.filter(
            (st) => !(typeof st.distance === "number" && st.distance === raceDistance),
          );
          const maxNewBillable = FREE_PLAN_LIMITS.SPLIT_TIMES_PER_RECORD - billableCount;
          if (maxNewBillable <= 0 && newBillable.length > 0) {
            newSplitTimes = newSplitTimes.filter(
              (st) => typeof st.distance === "number" && st.distance === raceDistance,
            );
            if (newSplitTimes.length === 0) return prev;
          } else if (newBillable.length > maxNewBillable) {
            let billableAdded = 0;
            newSplitTimes = newSplitTimes.filter((st) => {
              const isRaceDist = typeof st.distance === "number" && st.distance === raceDistance;
              if (isRaceDist) return true;
              if (billableAdded < maxNewBillable) {
                billableAdded++;
                return true;
              }
              return false;
            });
          }
        }

        return {
          ...prev,
          splitTimes: [...prev.splitTimes, ...newSplitTimes],
        };
      });
    },
    [updateFormData, styles, isPremium, countBillableSplitTimes],
  );

  const handleRemoveSplitTime = useCallback(
    (entryIndex: number, splitIndex: number) => {
      updateFormData(entryIndex, (prev) => ({
        ...prev,
        splitTimes: prev.splitTimes.filter((_, i) => i !== splitIndex),
      }));
    },
    [updateFormData],
  );

  const handleSplitTimeChange = useCallback(
    (entryIndex: number, splitIndex: number, field: "distance" | "splitTime", value: string) => {
      updateFormData(entryIndex, (prev) => {
        const styleId = prev.styleId;
        const style = styles.find((s) => s.id.toString() === styleId);
        const raceDistance = style?.distance;

        const updatedSplitTimes = prev.splitTimes.map((st, i) => {
          if (i !== splitIndex) return st;
          if (field === "distance") {
            if (value === "") return { ...st, distance: "" };
            if (value.endsWith(".")) return { ...st, distance: value };
            const numValue = parseFloat(value);
            return { ...st, distance: isNaN(numValue) ? value : numValue };
          }
          const parsedTime = parseTimeFlexible(value) ?? 0;
          return {
            ...st,
            splitTimeDisplayValue: value,
            splitTime: parsedTime,
          };
        });

        const updatedSplit = updatedSplitTimes[splitIndex];
        if (!updatedSplit) return prev; // updatedSplitTimes は prev.splitTimes と同じ長さで
          // 生成され splitIndex は呼び出し元 (該当 split の index) から渡されるため通常常に
          // 存在するが、型上は保証されないため防御的に更新をスキップする
        if (
          field === "splitTime" &&
          raceDistance &&
          typeof updatedSplit.distance === "number" &&
          updatedSplit.distance === raceDistance
        ) {
          return {
            ...prev,
            splitTimes: updatedSplitTimes,
            time: updatedSplit.splitTime,
            timeDisplayValue:
              updatedSplit.splitTimeDisplayValue || formatSecondsToDisplay(updatedSplit.splitTime),
          };
        }

        return {
          ...prev,
          splitTimes: updatedSplitTimes,
        };
      });
    },
    [updateFormData, styles],
  );

  const resetUnsavedChanges = useCallback(() => {
    setHasUnsavedChanges(false);
  }, []);

  const resetFormData = useCallback(() => {
    setFormDataList([]);
  }, []);

  const addFormData = useCallback(() => {
    setFormDataList((prev) => [
      ...prev,
      createDefaultState(findDefaultStyleId(styles)),
    ]);
    setHasUnsavedChanges(true);
  }, [styles]);

  const removeFormData = useCallback((index: number) => {
    setFormDataList((prev) => prev.filter((_, i) => i !== index));
    setHasUnsavedChanges(true);
  }, []);

  const prepareSubmitData = useCallback((): {
    hasStyleError: boolean;
    hasTimeFormatError: boolean;
    /** タイムが空なのにタイム以外の入力 (または既存 DB 行) がある最初の行。無ければ null */
    timeRequiredIndex: number | null;
    /** リアクションタイムが形式不正・範囲外 (-1〜2秒) の最初の行。無ければ null */
    reactionTimeError: { index: number; kind: ReactionTimeError } | null;
    submitList: RecordLogFormData[];
  } => {
    let hasStyleError = false;
    let timeRequiredIndex: number | null = null;
    // 不正形式のタイム入力（"1.23.45" 等）が残っている場合は保存をブロックする
    // （time=0 として静かにレコードを落とさない）
    const hasTimeFormatError = formDataList.some(
      (data) =>
        isInvalidTimeInput(data.timeDisplayValue) ||
        data.splitTimes.some((st) => isInvalidTimeInput(st.splitTimeDisplayValue)),
    );
    // リアクションタイムの範囲 (-1〜2秒) を保存時にも検査する (入力欄の min/max 属性は
    // 保存を止めないため。mobile の CompetitionTabFormScreen と同じ判定)
    let reactionTimeError: { index: number; kind: ReactionTimeError } | null = null;
    for (const [index, data] of formDataList.entries()) {
      const kind = getReactionTimeError(data.reactionTime);
      if (kind) {
        reactionTimeError = { index, kind };
        break;
      }
    }
    const submitList: RecordLogFormData[] = formDataList.reduce<RecordLogFormData[]>(
      (acc, data, index) => {
        const styleId = data.styleId;

        if (!styleId) {
          hasStyleError = true;
          return acc;
        }

        // 種目の距離を取得
        const style = styles.find((s) => s.id.toString() === styleId);
        const raceDistance = style?.distance;

        if (data.time <= 0) {
          // タイムが無い行は送信対象から外れる。タイム以外の入力 (スプリット・メモ・動画など)
          // を黙って捨てたり、編集中の既存記録を確認なしで DB から削除したりしないよう、
          // 呼び出し側で保存を止められるように位置を返す
          if (timeRequiredIndex === null && hasRecordInputBesidesTime(data, raceDistance)) {
            timeRequiredIndex = index;
          }
          return acc;
        }

        const validSplitTimes = data.splitTimes
          .map((st) => {
            const distance =
              typeof st.distance === "number"
                ? st.distance
                : st.distance === ""
                  ? NaN
                  : parseFloat(String(st.distance));
            if (!isNaN(distance) && distance > 0 && st.splitTime > 0) {
              return { distance, splitTime: st.splitTime };
            }
            return null;
          })
          .filter((st): st is { distance: number; splitTime: number } => st !== null)
          // 種目の距離と同じ距離のsplit_timeは保存しない
          // （ゴールタイム=split_timeなので途中経過ではない）
          .filter((st) => !(raceDistance && st.distance === raceDistance));

        acc.push({
          ...data,
          styleId,
          splitTimes: validSplitTimes,
        });
        return acc;
      },
      [],
    );

    return { hasStyleError, hasTimeFormatError, timeRequiredIndex, reactionTimeError, submitList };
  }, [formDataList, styles]);

  const isSplitTimeLimitReached = useCallback(
    (entryIndex: number): boolean => {
      if (isPremium) return false;
      const entry = formDataList[entryIndex];
      if (!entry) return false;
      return countBillableSplitTimes(entryIndex, entry.splitTimes) >= FREE_PLAN_LIMITS.SPLIT_TIMES_PER_RECORD;
    },
    [isPremium, formDataList, countBillableSplitTimes],
  );

  return {
    formDataList,
    hasUnsavedChanges,
    isSubmitted,
    setIsSubmitted,
    resetUnsavedChanges,
    resetFormData,
    addFormData,
    removeFormData,
    handleTimeChange,
    handleToggleRelaying,
    handleNoteChange,
    handleVideoPathChange,
    handlePendingFileChange,
    handleReactionTimeChange,
    handleStyleChange,
    handleAddSplitTime,
    handleAddSplitTimesEvery25m,
    handleAddSplitTimesEvery50m,
    handleRemoveSplitTime,
    handleSplitTimeChange,
    prepareSubmitData,
    isSplitTimeLimitReached,
  };
};

export default useRecordLogForm;
