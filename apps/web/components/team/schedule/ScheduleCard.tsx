"use client";

// =============================================================================
// 予定タブのカードの外枠 (練習・大会で共通)。
//
//   ┃ 12 │ 十六校 [受付中]                       [エントリー] [⋯]
//   ┃ 木 │ 東京アクアティクスセンター (25m)
//
// - 左端の色の帯で種類を見分ける (練習 = 緑 / 大会 = 青)
// - 左に日付ブロック (日の数字と曜日)。年月は一覧の月見出しが受け持つ
// - 右に主な操作のボタン、編集・削除など頻度の低い操作は「⋯」メニューにしまう
// - スマホ幅では操作ボタンを本文の下に回す (右寄せ)
// - カード全体を押すと詳細 (練習: タイム一覧 / 大会: 記録一覧) を開く。中のボタンは
//   カードのクリックと分ける (各ボタン側・ActionMenu 側で stopPropagation)
//
// ⚠️ カードに overflow-hidden を付けないこと。「⋯」のメニューがカードの外へはみ出して出る
// =============================================================================

import React from "react";
import { useLocale, useTranslations } from "next-intl";
import { EllipsisHorizontalIcon } from "@heroicons/react/24/outline";
import { getDay, isValid, parseISO } from "date-fns";
import { formatDate, type SupportedLocale } from "@apps/shared/utils/date";
import ActionMenu, { type ActionMenuItem } from "@/components/ui/ActionMenu";

export type ScheduleCardKind = "practice" | "competition";

interface ScheduleCardProps {
  kind: ScheduleCardKind;
  /** yyyy-MM-dd */
  date: string;
  title: string;
  /** タイトルの横に出すバッジ (エントリーの受付状況など) */
  badge?: React.ReactNode;
  /** タイトルの下に並べる補足 (場所・期間など)。空の行は出さない */
  details?: readonly React.ReactNode[];
  note?: string | null;
  /** 右側 (スマホでは下) に常に見せる操作ボタン */
  actions?: React.ReactNode;
  /** 「⋯」メニューの中身。空なら「⋯」を出さない */
  menuItems?: readonly ActionMenuItem[];
  onOpen: () => void;
  ariaLabel: string;
  testId?: string;
  menuTestId?: string;
}

const STRIPE_CLASS: Record<ScheduleCardKind, string> = {
  practice: "border-l-emerald-500",
  competition: "border-l-blue-500",
};

/** 土曜は青・日曜は赤 (カレンダーの慣習) */
function weekdayColorClass(date: Date): string {
  const day = getDay(date);
  if (day === 0) return "text-red-500";
  if (day === 6) return "text-blue-500";
  return "text-gray-500";
}

export default function ScheduleCard({
  kind,
  date,
  title,
  badge,
  details = [],
  note,
  actions,
  menuItems = [],
  onOpen,
  ariaLabel,
  testId,
  menuTestId,
}: ScheduleCardProps) {
  const t = useTranslations("teams");
  const locale = useLocale() as SupportedLocale;
  // 型は string だが、実データの異常 (null) でも落とさず「-」を出す
  const parsed = date ? parseISO(date) : new Date(Number.NaN);
  const hasDate = isValid(parsed);
  const visibleDetails = details.filter(Boolean);

  return (
    <div
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen();
        }
      }}
      tabIndex={0}
      role="button"
      aria-label={ariaLabel}
      data-testid={testId}
      data-schedule-kind={kind}
      className={`flex w-full items-stretch rounded-lg border border-gray-200 border-l-4 bg-white text-left transition-colors duration-200 cursor-pointer hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 ${STRIPE_CLASS[kind]}`}
    >
      {/* 日付ブロック */}
      <div className="flex w-12 shrink-0 flex-col items-center justify-center py-3 sm:w-14">
        <span className="text-xl font-bold leading-none text-gray-900 tabular-nums">
          {hasDate ? formatDate(parsed, "dayNumber", locale) : "-"}
        </span>
        {hasDate && (
          <span className={`mt-1 text-xs font-medium ${weekdayColorClass(parsed)}`}>
            {formatDate(parsed, "weekdayShort", locale)}
          </span>
        )}
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-2 py-3 pr-3 sm:flex-row sm:items-center sm:gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-semibold text-gray-900 wrap-break-word sm:text-base">
              {title}
            </span>
            {badge}
          </div>
          {visibleDetails.map((detail, index) => (
            <p key={index} className="mt-0.5 text-xs text-gray-500 wrap-break-word sm:text-sm">
              {detail}
            </p>
          ))}
          {note && (
            <p className="mt-1 text-xs text-gray-600 line-clamp-2 wrap-break-word sm:text-sm">
              {note}
            </p>
          )}
        </div>

        {(actions || menuItems.length > 0) && (
          // スマホ幅 (本文の下に回るとき) も右寄せにする。「⋯」のメニューはボタンの右端に
          // 揃えて開くので、左に置くと画面の左外へはみ出す
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
            {actions}
            {menuItems.length > 0 && (
              <ActionMenu
                items={menuItems}
                label={t("mobile.schedule.moreActions")}
                trigger={<EllipsisHorizontalIcon className="h-5 w-5" aria-hidden="true" />}
                triggerClassName="inline-flex h-8 w-8 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
                testId={menuTestId}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
