"use client";

// =============================================================================
// 日付ごとに並べる一覧の共通部品 (練習一覧・大会一覧。mobile の
// apps/mobile/components/ui/DateGroupedList.tsx と同じ見え方)
//
//   2026年12月                     ← 月の見出し
//   ┌──────────────────────────┐
//   │ 12 │ 朝練 · 辰巳            │  ← 1 日 (1 大会) 1 行。左に日の数字と曜日
//   │ 木 │ 100m × 6 @1'30" 自由形 │     (日曜は赤、土曜は青)
//   ├──────────────────────────┤
//   │  3 │ …                     │
//   └──────────────────────────┘
// =============================================================================

import React from "react";
import { useLocale } from "next-intl";
import { getDay, isValid, parseISO } from "date-fns";
import { formatDate, type SupportedLocale } from "@apps/shared/utils/date";
import { cn } from "@/utils/cn";

const SUNDAY = 0;
const SATURDAY = 6;

/** 一覧の見出し (月・タグの種目・年など) */
export function ListSectionHeader({ title }: { title: string }) {
  return <h2 className="mt-3 mb-1.5 px-0.5 text-sm font-bold text-gray-700">{title}</h2>;
}

/** 月の見出し (「2026年12月」)。month は yyyy-MM-dd */
export function ListMonthHeader({ month }: { month: string }) {
  const locale = useLocale() as SupportedLocale;
  return <ListSectionHeader title={formatDate(month, "yearMonth", locale)} />;
}

/** 見出しの下の白いカード。中の行は細い線で区切る */
export function ListCard({ children, testId }: { children: React.ReactNode; testId?: string }) {
  return (
    <div
      className="divide-y divide-slate-200 rounded-2xl border border-gray-200 bg-white"
      data-testid={testId}
    >
      {children}
    </div>
  );
}

/**
 * 行の左の日付の列。月の見出しの下では日の数字だけ、月をまたいで並ぶ一覧では「12/2」の形
 */
export function ListDateColumn({ date, withMonth }: { date: string; withMonth?: boolean }) {
  const locale = useLocale() as SupportedLocale;
  const parsed = parseISO(date);
  const valid = isValid(parsed);
  const dayOfWeek = valid ? getDay(parsed) : -1;
  return (
    <div className={cn("flex shrink-0 flex-col items-center pt-px", withMonth ? "w-13" : "w-10")}>
      <span
        className={cn(
          "whitespace-nowrap font-bold leading-snug text-gray-900 tabular-nums",
          withMonth ? "text-[13px]" : "text-[17px]",
        )}
      >
        {valid ? formatDate(parsed, withMonth ? "monthDayNumeric" : "dayNumber", locale) : "-"}
      </span>
      <span
        className={cn(
          "text-[11px]",
          dayOfWeek === SUNDAY
            ? "text-red-600"
            : dayOfWeek === SATURDAY
              ? "text-blue-600"
              : "text-gray-500",
        )}
      >
        {valid ? formatDate(parsed, "weekdayShort", locale) : ""}
      </span>
    </div>
  );
}

interface PressableProps {
  onPress: () => void;
  ariaLabel: string;
  className?: string;
  children: React.ReactNode;
  testId?: string;
}

/**
 * 押せる行 (またはその一部)。キーボード (Enter / Space) でも押せる。
 * 中にブロック要素を並べるので <button> ではなく role="button" の div にする。
 * 角の丸め・余白は className で渡す (utils/cn は後のクラスで前を上書きしないので、ここでは持たない)
 */
export function Pressable({ onPress, ariaLabel, className, children, testId }: PressableProps) {
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={ariaLabel}
      onClick={onPress}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onPress();
        }
      }}
      data-testid={testId}
      className={cn(
        "cursor-pointer transition-colors hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** 行の中身 (左に日付の列、右に本文) の余白 */
export const LIST_ROW_CLASS = "flex gap-2.5 py-2 pl-2 pr-3";

/** 行の 1 段目 (練習名・大会名) の文字。色と下の余白は置き場所ごとに足す */
export const LIST_TITLE_TEXT_CLASS = "truncate text-sm font-bold";
/** 右に小さく添える場所 */
export const LIST_TITLE_SUB_CLASS = "text-xs font-normal text-gray-500";

/**
 * 日付 (yyyy-MM-dd) で新しい順に並んだものを、月ごとのまとまりにする。
 * 並び順はそのまま (月の中も入力の順)
 */
export function groupByMonth<T>(
  items: readonly T[],
  getDate: (item: T) => string,
): { month: string; items: T[] }[] {
  const groups: { month: string; items: T[] }[] = [];
  for (const item of items) {
    const month = `${getDate(item).slice(0, 7)}-01`;
    const last = groups[groups.length - 1];
    if (last && last.month === month) last.items.push(item);
    else groups.push({ month, items: [item] });
  }
  return groups;
}
