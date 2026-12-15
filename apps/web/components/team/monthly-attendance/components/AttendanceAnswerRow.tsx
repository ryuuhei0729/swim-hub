"use client";

import React, { useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { AttendanceStatus } from "@swim-hub/shared/types";
import { formatDate, type SupportedLocale } from "@apps/shared/utils/date";
import { effectiveAttendanceStatus, type MyAttendanceItem } from "@/utils/teamAttendance";
import { ATTENDANCE_NOTE_MAX_LENGTH, type MyAnswerChange } from "../hooks/useMyAttendanceSaver";
import { AttendanceStatusBadge } from "./StatusBadge";

interface AttendanceAnswerRowProps {
  item: MyAttendanceItem;
  /** 押した時点で保存する */
  onSave: (item: MyAttendanceItem, change: MyAnswerChange) => void;
  /** 行を押したとき (全員の出欠を開く)。無ければ行は押せない */
  onOpen?: (item: MyAttendanceItem) => void;
}

const ANSWER_BUTTONS: ReadonlyArray<{
  status: AttendanceStatus;
  labelKey: "attendanceList.statusPresent" | "attendanceList.statusAbsent" | "attendanceList.statusOther";
  activeClass: string;
  hoverClass: string;
}> = [
  {
    status: "present",
    labelKey: "attendanceList.statusPresent",
    activeClass: "bg-green-100 text-green-800 border-green-500",
    hoverClass: "hover:bg-green-50",
  },
  {
    status: "absent",
    labelKey: "attendanceList.statusAbsent",
    activeClass: "bg-red-100 text-red-800 border-red-500",
    hoverClass: "hover:bg-red-50",
  },
  {
    status: "other",
    labelKey: "attendanceList.statusOther",
    activeClass: "bg-yellow-100 text-yellow-800 border-yellow-500",
    hoverClass: "hover:bg-yellow-50",
  },
];

/**
 * 自分の出欠の 1 行 (直近の出欠・月の詳細で共通)。
 * 出席 / 欠席 / その他 は押した時点で保存する (選択中のものをもう一度押すと未回答に戻す)。備考は入力欄から離れたとき・Enter で保存する。
 */
export const AttendanceAnswerRow = React.memo(
  ({ item, onSave, onOpen }: AttendanceAnswerRowProps) => {
    const t = useTranslations("teams");
    const locale = useLocale() as SupportedLocale;
    const { event, myAttendance } = item;
    // 出席 / 欠席 / その他 のボタンと備考欄を囲む要素 (フォーカスがこの中で移るときは保存しない)
    const controlsRef = useRef<HTMLDivElement>(null);
    const savedStatus = myAttendance?.status ?? null;
    const savedNote = myAttendance?.note ?? "";

    // 備考の入力中の値。保存された備考が変わったら (締切後編集の印が付いた・失敗して戻った等) 合わせる
    const [draftNote, setDraftNote] = useState(savedNote);
    const [prevSavedNote, setPrevSavedNote] = useState(savedNote);
    if (prevSavedNote !== savedNote) {
      setPrevSavedNote(savedNote);
      setDraftNote(savedNote);
    }

    // mobile (attendanceEventTitle) と同じく、名前があれば名前、無い練習は「練習」
    const title =
      event.title || (event.type === "practice" ? t("monthDetail.practiceLabel") : "");
    const dateLabel = formatDate(event.date, "shortWithWeekday", locale);

    const isNoteDirty = () => draftNote.trim() !== savedNote.trim();

    const commitNote = () => {
      if (!isNoteDirty()) return;
      onSave(item, { status: savedStatus, note: draftNote });
    };

    const handleAnswer = (status: AttendanceStatus) => {
      // 選択中のステータスをもう一度押したら未回答 (status = null) に戻す。行は消さず、備考は残す
      // (締切後なら、保存側が今までどおり確認ダイアログと「締切後編集」の印を扱う)
      if (savedStatus === status) {
        onSave(item, { status: null, note: draftNote });
        return;
      }
      onSave(item, { status, note: draftNote });
    };

    /** フォーカスが行の操作部品 (ボタン・備考欄) の外へ出たら、未保存の備考を保存する */
    const handleControlsBlur = (e: React.FocusEvent<HTMLElement>) => {
      const next = e.relatedTarget;
      // 同じ行のボタン・備考欄へ移っただけなら、そちらの操作 (押す・離れる) に任せる
      if (next instanceof Node && controlsRef.current?.contains(next)) return;
      commitNote();
    };

    const handleRowKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onOpen?.(item);
      }
    };

    const interactiveProps = onOpen
      ? {
          onClick: () => onOpen(item),
          onKeyDown: handleRowKeyDown,
          tabIndex: 0,
          role: "button" as const,
          "aria-label": t("monthDetail.openAttendanceAriaLabel", {
            date: dateLabel,
            title,
          }),
        }
      : {};

    return (
      <div
        className={`p-4 ${onOpen ? "hover:bg-gray-50 cursor-pointer" : ""} ${
          event.type === "competition" ? "bg-purple-50" : "bg-white"
        }`}
        {...interactiveProps}
      >
        {/* スマホ幅では 日付・名前 と 回答欄 を縦に積む (横に並べると 375px ではみ出す) */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
          <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-sm font-bold text-gray-900 whitespace-nowrap">{dateLabel}</span>
            <h3 className="text-xs font-medium text-gray-900 break-words">{title}</h3>
            {event.place && (
              <span className="text-xs text-gray-600 break-words">@{event.place}</span>
            )}
          </div>

          <div
            className="flex flex-col items-start gap-1.5 sm:items-end sm:shrink-0"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              // 行の Enter / Space (詳細を開く) に届かないよう止める。Esc はモーダルを閉じる
              // 操作なので外へ通す (止めると月詳細のモーダルが回答欄から Esc で閉じない)
              if (e.key !== "Escape") e.stopPropagation();
            }}
          >
            <AttendanceStatusBadge status={effectiveAttendanceStatus(event)} />
            <div
              ref={controlsRef}
              className="flex w-full flex-wrap items-center gap-1.5 sm:w-auto sm:flex-nowrap"
            >
              {ANSWER_BUTTONS.map((button) => (
                <button
                  key={button.status}
                  type="button"
                  onClick={() => handleAnswer(button.status)}
                  onBlur={handleControlsBlur}
                  aria-pressed={savedStatus === button.status}
                  className={`px-2 py-1 rounded text-xs font-medium transition-colors border-2 ${
                    savedStatus === button.status
                      ? button.activeClass
                      : `bg-gray-100 text-gray-600 border-transparent ${button.hoverClass}`
                  }`}
                >
                  {t(button.labelKey)}
                </button>
              ))}
              <input
                type="text"
                value={draftNote}
                onChange={(e) => setDraftNote(e.target.value.slice(0, ATTENDANCE_NOTE_MAX_LENGTH))}
                // 同じ行の出席 / 欠席 / その他 へ移ったときは、そのボタンを押せば備考も一緒に送る。
                // 押さずに行の外へ出たときはボタン側の onBlur で保存する
                onBlur={handleControlsBlur}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    e.currentTarget.blur();
                  }
                  // Esc は外のモーダルがその場で閉じ、行ごと消えるので blur での保存を待てない。
                  // 閉じる前に保存する (× で閉じたときと同じく、入力した備考を残す)
                  if (e.key === "Escape" && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                    commitNote();
                  }
                }}
                placeholder={t("monthDetail.notePlaceholder")}
                maxLength={ATTENDANCE_NOTE_MAX_LENGTH}
                aria-label={t("monthDetail.notePlaceholder")}
                className="min-w-0 flex-1 basis-40 sm:flex-none sm:w-60 px-2 py-1 border border-gray-300 rounded-md text-xs focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
          </div>
        </div>
      </div>
    );
  },
);

AttendanceAnswerRow.displayName = "AttendanceAnswerRow";
