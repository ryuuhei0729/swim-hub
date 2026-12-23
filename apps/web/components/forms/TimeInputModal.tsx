"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { useTranslations } from "next-intl";
import Button from "@/components/ui/Button";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { XMarkIcon, InformationCircleIcon } from "@heroicons/react/24/outline";
import { formatTime, formatTimeAverage } from "@apps/shared/utils/time";
import { useQuickTimeInput } from "@/components/forms/shared/TimeInput/hooks";
import {
  changeQuickTimeCell,
  confirmQuickTimeCell,
  focusQuickTimeCell,
  savedTimeCell,
  stripQuickTimeCell,
  type QuickTimeCell,
} from "@apps/shared/utils/quickTimeCell";

/** time (秒)・displayValue と、2本目以降のマスク入力の途中経過は QuickTimeCell が持つ */
interface TimeEntry extends QuickTimeCell {
  id: string;
  setNumber: number;
  repNumber: number;
}

interface TimeInputModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (times: TimeEntry[]) => void;
  setCount: number;
  repCount: number;
  initialTimes?: TimeEntry[];
  menuNumber?: number; // メニュー番号を追加
}

export default function TimeInputModal({
  isOpen,
  onClose,
  onSubmit,
  setCount,
  repCount,
  initialTimes = [],
  menuNumber,
}: TimeInputModalProps) {
  const t = useTranslations("forms.timeInput");
  const tUnsaved = useTranslations("forms.unsavedChanges");
  const [times, setTimes] = useState<TimeEntry[]>([]);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);
  const [confirmContext, setConfirmContext] = useState<"close" | "back">("close");
  const [showHelp, setShowHelp] = useState(false);
  const isInitializedRef = useRef(false);
  const ignorePopStateRef = useRef(false);
  // マスク入力のセルで、入力の直前に先頭から選択していたか (全選択して貼り付け・打鍵)。
  // onChange の時点では選択範囲が消えているので、keydown / paste で覚えておく
  const replaceFromStartRef = useRef<{ id: string; replaced: boolean } | null>(null);
  const { getContext, resetContext, setContext } = useQuickTimeInput();

  // 全てのセット・レップの組み合わせを生成する関数
  const generateTimeCombinations = useCallback((): TimeEntry[] => {
    const allCombinations: TimeEntry[] = [];
    for (let set = 1; set <= setCount; set++) {
      for (let rep = 1; rep <= repCount; rep++) {
        const uniqueId = `${set}-${rep}-${Date.now()}-${Math.random()}`;

        // 既存のタイムデータから該当するものを検索
        const existingTime = initialTimes?.find((t) => t.setNumber === set && t.repNumber === rep);

        allCombinations.push({
          id: uniqueId,
          setNumber: set,
          repNumber: rep,
          ...savedTimeCell(existingTime?.time ?? 0, formatTime(existingTime?.time ?? 0)),
        });
      }
    }
    return allCombinations;
  }, [setCount, repCount, initialTimes]);

  // 依存する値が変更されたときに組み合わせを再生成
  useEffect(() => {
    if (isOpen) {
      setTimes(generateTimeCombinations());
      isInitializedRef.current = false;
      // 初期化後に少し待ってからフラグを立てる（初回設定で未保存扱いにならないようにする）
      setTimeout(() => {
        isInitializedRef.current = true;
      }, 100);
    }
  }, [setCount, repCount, initialTimes, isOpen, generateTimeCombinations]);

  // モーダルが閉じた時にリセット
  useEffect(() => {
    if (!isOpen) {
      setHasUnsavedChanges(false);
      setIsSubmitted(false);
      setShowConfirmDialog(false);
      setShowHelp(false);
      isInitializedRef.current = false;
    }
  }, [isOpen]);

  // モーダルオープン時にコンテキストをリセット
  useEffect(() => {
    if (isOpen) {
      resetContext();
    }
  }, [isOpen, resetContext]);

  // ブラウザバックでの離脱を防ぐ
  useEffect(() => {
    if (!isOpen || !hasUnsavedChanges || isSubmitted) return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };

    const handlePopState = () => {
      if (ignorePopStateRef.current) {
        ignorePopStateRef.current = false;
        return;
      }
      if (hasUnsavedChanges && !isSubmitted) {
        window.history.pushState(null, "", window.location.href);
        setConfirmContext("back");
        setShowConfirmDialog(true);
      }
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    window.history.pushState(null, "", window.location.href);
    window.addEventListener("popstate", handlePopState);

    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      window.removeEventListener("popstate", handlePopState);
    };
  }, [isOpen, hasUnsavedChanges, isSubmitted]);

  const handleClose = useCallback(() => {
    if (hasUnsavedChanges && !isSubmitted) {
      setConfirmContext("close");
      setShowConfirmDialog(true);
      return;
    }
    onClose();
  }, [hasUnsavedChanges, isSubmitted, onClose]);

  const handleConfirmClose = useCallback(() => {
    if (confirmContext === "back") {
      ignorePopStateRef.current = true;
      window.history.back();
    }
    setShowConfirmDialog(false);
    onClose();
  }, [confirmContext, onClose]);

  const handleCancelClose = useCallback(() => {
    setShowConfirmDialog(false);
  }, []);

  if (!isOpen) return null;

  const replaceEntry = (next: TimeEntry) =>
    setTimes((prev) => prev.map((entry) => (entry.id === next.id ? next : entry)));

  // 2本目以降: フォーカス時に直前の本の十の位 (分がある場合は「分.十の位」) を先に入れておく。
  // Enter で次のセルへ移ったときは直前の本の確定がまだ state に反映されていないため、
  // 関数形式の更新で最新の値を見る
  const handleQuickFocus = (globalIndex: number) => {
    setTimes((prev) =>
      prev.map((entry, i) =>
        i === globalIndex ? focusQuickTimeCell(entry, prev[globalIndex - 1]?.time ?? 0) : entry,
      ),
    );
  };

  // 入力の解釈は shared の quickTimeCell が持つ (代理入力・mobile と同じ)
  const handleChange = (entry: TimeEntry, value: string) => {
    const remembered = replaceFromStartRef.current;
    replaceFromStartRef.current = null;
    const next = changeQuickTimeCell(entry, value, {
      replacedFromStart: remembered?.id === entry.id && remembered.replaced,
    });

    replaceEntry(next);
    // 初期化完了後の変更のみ追跡
    if (next.displayValue !== entry.displayValue && isInitializedRef.current) {
      setHasUnsavedChanges(true);
    }
  };

  // 確定（フォーカスアウト または Enter）。自由入力はここで解釈する。マスク入力で一の位まで
  // 打たずに離れたセルは空に戻す
  const handleConfirm = (entry: TimeEntry) => {
    const { cell, context } = confirmQuickTimeCell(entry, getContext());
    if (context) setContext(context);
    replaceEntry(cell);
  };

  /** 入力の直前の選択範囲を覚える (先頭から選んで上書きしたら、シードの続きとして扱わない) */
  const rememberSelection = (entry: TimeEntry, input: HTMLInputElement) => {
    if (entry.quickSeed === undefined) return;
    const start = input.selectionStart;
    const end = input.selectionEnd;
    replaceFromStartRef.current = {
      id: entry.id,
      replaced: start === 0 && end !== null && end > 0,
    };
  };

  // Enterキーで確定＋次のフィールドへ移動
  const handleKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
    currentIndex: number,
    entry: TimeEntry,
  ) => {
    rememberSelection(entry, e.currentTarget);
    if (e.key === "Enter") {
      e.preventDefault();
      handleConfirm(entry);
      const inputs = document.querySelectorAll<HTMLInputElement>("[data-time-input]");
      const nextInput = inputs[currentIndex + 1];
      if (nextInput) {
        nextInput.focus();
      }
    }
  };

  const handleSubmit = () => {
    setIsSubmitted(true);
    setHasUnsavedChanges(false);
    // クイック入力用の内部状態は保存先に渡さない
    onSubmit(times.map(stripQuickTimeCell));
    onClose();
  };

  const getTimesBySet = (setNumber: number) => {
    return times.filter((te) => te.setNumber === setNumber);
  };

  const _getSetTotal = (setNumber: number) => {
    const setTimes = getTimesBySet(setNumber);
    return setTimes.reduce((sum, te) => sum + te.time, 0);
  };

  const getSetAverage = (setNumber: number) => {
    const setTimes = getTimesBySet(setNumber);
    const validTimes = setTimes.filter((te) => te.time > 0);
    if (validTimes.length === 0) return 0;
    return validTimes.reduce((sum, te) => sum + te.time, 0) / validTimes.length;
  };

  const _getOverallTotal = () => {
    return times.reduce((sum, te) => sum + te.time, 0);
  };

  const getOverallAverage = () => {
    const validTimes = times.filter((te) => te.time > 0);
    if (validTimes.length === 0) return 0;
    return validTimes.reduce((sum, te) => sum + te.time, 0) / validTimes.length;
  };

  // 最速タイム (mobile PracticeTimeFormScreen と同じく、入力済みの中で最も速いタイム)
  const getFastestTime = () => {
    const validTimes = times.filter((te) => te.time > 0);
    if (validTimes.length === 0) return 0;
    return Math.min(...validTimes.map((te) => te.time));
  };

  return (
    <div className="fixed inset-0 z-80 overflow-y-auto" data-testid="time-input-modal">
      <div className="flex min-h-screen items-center justify-center px-4 sm:px-0 py-4">
        <div className="fixed inset-0 bg-black/40 transition-opacity" onClick={handleClose}></div>

        <div className="relative bg-white rounded-lg shadow-2xl border-2 border-gray-300 w-full max-w-4xl">
          {/* ヘッダー */}
          <div className="bg-white px-3 sm:px-6 py-2 sm:py-4 border-b border-gray-200">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <h3 className="text-sm sm:text-lg leading-6 font-medium text-gray-900">
                  {menuNumber ? t("title", { n: menuNumber }) : t("titleGeneric")}
                </h3>
                {/* ヒントラベル + ポップオーバー */}
                <div className="relative group/help">
                  <button
                    type="button"
                    onClick={() => setShowHelp((v) => !v)}
                    onBlur={() => setShowHelp(false)}
                    className="sm:pointer-events-none flex items-center gap-0.5 text-xs text-gray-500 hover:text-gray-700"
                  >
                    <InformationCircleIcon className="h-4 w-4 shrink-0" />
                    <span>{t("helpTitle")}</span>
                  </button>
                  {/* デスクトップ: ホバーで表示 */}
                  <div className="hidden group-hover/help:sm:block absolute top-full mt-1.5 left-0 w-72 max-w-[calc(100vw-2rem)] p-3 bg-gray-800 text-white text-xs rounded shadow-lg z-50 leading-relaxed">
                    <p className="whitespace-pre-line">{t("helpBodyMask")}</p>
                  </div>
                  {/* スマホ: タップトグル */}
                  {showHelp && (
                    <div className="sm:hidden absolute top-full mt-1.5 left-0 w-72 max-w-[calc(100vw-2rem)] p-3 bg-gray-800 text-white text-xs rounded shadow-lg z-50 leading-relaxed">
                      <p className="whitespace-pre-line">{t("helpBodyMask")}</p>
                    </div>
                  )}
                </div>
              </div>
              <button
                type="button"
                className="text-gray-400 hover:text-gray-500"
                onClick={handleClose}
                aria-label={t("titleGeneric")}
              >
                <XMarkIcon className="h-5 w-5 sm:h-6 sm:w-6" />
              </button>
            </div>
            <p className="text-[10px] sm:text-sm text-gray-600 mt-0.5 sm:mt-1">
              {t("subtitle", { sets: setCount, reps: repCount })}
            </p>
          </div>

          {/* タイム入力フォーム */}
          <div className="bg-white px-2 sm:px-6 py-2 sm:py-4 max-h-96 overflow-y-auto">
            <div className="space-y-3 sm:space-y-6">
              {Array.from({ length: setCount }, (_, setIndex) => {
                const setNumber = setIndex + 1;
                const setTimes = getTimesBySet(setNumber);
                const setAverage = getSetAverage(setNumber);
                const validTimesCount = setTimes.filter((te) => te.time > 0).length;

                return (
                  <div key={setNumber} className="border border-gray-200 rounded-lg p-2 sm:p-4">
                    <div className="flex items-center justify-between mb-1.5 sm:mb-4">
                      <h4 className="text-xs sm:text-md font-semibold text-gray-900">{t("setHeader", { n: setNumber })}</h4>
                      <div className="text-[10px] sm:text-sm text-gray-600">
                        {t("average")} {setAverage > 0 ? formatTimeAverage(setAverage) : t("notEntered")}
                        {validTimesCount > 0 && ` (${validTimesCount})`}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-1.5 sm:gap-3">
                      {setTimes.map((timeEntry, repIndex) => {
                        const globalIndex = setIndex * repCount + repIndex;
                        // 1本目は自由入力。2本目以降は直前の本の十の位 (と分) を引き継ぐマスク入力
                        const isQuickInputCell = globalIndex > 0;
                        return (
                          <div key={timeEntry.id}>
                            <label className="block text-[10px] sm:text-xs font-medium text-gray-700 mb-0.5">
                              {t("repLabel", { n: timeEntry.repNumber })}
                            </label>
                            <input
                              type="text"
                              inputMode="decimal"
                              placeholder="2.00.00"
                              value={timeEntry.displayValue || ""}
                              onChange={(e) => handleChange(timeEntry, e.target.value)}
                              onFocus={isQuickInputCell ? () => handleQuickFocus(globalIndex) : undefined}
                              onBlur={() => handleConfirm(timeEntry)}
                              onKeyDown={(e) => handleKeyDown(e, globalIndex, timeEntry)}
                              onPaste={(e) => rememberSelection(timeEntry, e.currentTarget)}
                              className="w-full px-1.5 sm:px-3 py-1 sm:py-2 border border-gray-300 rounded-md text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                              data-testid={`time-input-${timeEntry.setNumber}-${timeEntry.repNumber}`}
                              data-time-input
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 平均値表示 */}
          <div className="bg-gray-50 px-3 sm:px-6 py-2 sm:py-3 border-t border-gray-200">
            <div className="flex items-center justify-between">
              <span className="text-xs sm:text-sm font-medium text-gray-700">{t("overallAvg")}</span>
              <span className="text-sm sm:text-lg font-bold text-blue-600">
                {getOverallAverage() > 0 ? formatTimeAverage(getOverallAverage()) : t("notEntered")}
              </span>
            </div>
            <div className="flex items-center justify-between mt-1">
              <span className="text-xs sm:text-sm font-medium text-gray-700">{t("fastest")}</span>
              <span
                className="text-sm sm:text-lg font-bold text-red-600"
                data-testid="time-input-fastest"
              >
                {getFastestTime() > 0 ? formatTime(getFastestTime()) : t("notEntered")}
              </span>
            </div>
          </div>

          {/* フッター */}
          <div className="bg-gray-50 px-3 sm:px-6 py-2 sm:py-3 flex flex-col sm:flex-row-reverse gap-1.5 sm:gap-3">
            <Button
              onClick={handleSubmit}
              className="w-full sm:w-auto"
              data-testid="save-times-button"
            >
              {t("save")}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={handleClose}
              className="w-full sm:w-auto"
            >
              {t("cancel")}
            </Button>
          </div>
        </div>
      </div>

      {/* 確認ダイアログ */}
      <ConfirmDialog
        isOpen={showConfirmDialog}
        onConfirm={handleConfirmClose}
        onCancel={handleCancelClose}
        title={tUnsaved("title")}
        message={
          confirmContext === "back"
            ? tUnsaved("messageBack")
            : tUnsaved("messageClose")
        }
        confirmLabel={confirmContext === "back" ? tUnsaved("confirmBack") : tUnsaved("confirmClose")}
        cancelLabel={tUnsaved("cancel")}
        variant="warning"
      />
    </div>
  );
}
