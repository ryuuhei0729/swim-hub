"use client";

// =============================================================================
// 大会一覧で種目を選んだときの絞り込み (水路・引き継ぎ) と自己ベストの欄
// (mobile の apps/mobile/components/records/RecordEventSummary.tsx と同じ)
// =============================================================================

import React from "react";
import { useLocale, useTranslations } from "next-intl";
import { subYears } from "date-fns";
import { ArrowUpIcon } from "@heroicons/react/24/outline";
import { formatDate, type SupportedLocale } from "@apps/shared/utils/date";
import { formatTime } from "@apps/shared/utils/time";
import type { RecordWithDetails } from "@apps/shared/types";
import {
  getRecordDate,
  type EventHistory,
  type PoolFilter,
} from "@apps/shared/utils/recordList";
import PoolBadge from "@/components/ui/PoolBadge";
import {
  SEGMENTED_SWITCH_ITEM_BASE,
  SEGMENTED_SWITCH_ITEM_SELECTED,
  SEGMENTED_SWITCH_ITEM_UNSELECTED,
  SEGMENTED_SWITCH_TRACK,
} from "@/components/ui/segmentedSwitchStyles";
import { cn } from "@/utils/cn";

/**
 * 種目を選んだときの絞り込み: 水路の切り替え (全て / 短水路 / 長水路) と、右に「引き継ぎ」のチェック。
 * チェックを付けるとリレーの引き継ぎの記録だけ、外すと個人の記録だけを並べる (既定は外す)
 */
export function RecordEventFilters({
  pool,
  onPoolChange,
  relayOnly,
  onRelayOnlyChange,
}: {
  pool: PoolFilter;
  onPoolChange: (value: PoolFilter) => void;
  relayOnly: boolean;
  onRelayOnlyChange: (value: boolean) => void;
}) {
  const t = useTranslations("recordMobile");
  const tCompetition = useTranslations("competition");
  const options: { value: PoolFilter; label: string }[] = [
    { value: "all", label: t("list.all") },
    { value: 0, label: t("list.poolShortAbbrev") },
    { value: 1, label: t("list.poolLongAbbrev") },
  ];
  return (
    <div className="flex items-center justify-between gap-3">
      <div
        role="radiogroup"
        aria-label={tCompetition("table.pool")}
        className={cn(SEGMENTED_SWITCH_TRACK, "sm:flex-nowrap")}
        data-testid="record-event-pool"
      >
        {options.map((option) => {
          const selected = pool === option.value;
          return (
            <button
              key={String(option.value)}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onPoolChange(option.value)}
              className={cn(
                SEGMENTED_SWITCH_ITEM_BASE,
                "h-8 px-3.5 text-[13px]",
                selected ? SEGMENTED_SWITCH_ITEM_SELECTED : SEGMENTED_SWITCH_ITEM_UNSELECTED,
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
      <label
        className={cn(
          "flex cursor-pointer select-none items-center gap-1.5 px-1 py-1.5 text-sm font-semibold",
          relayOnly ? "text-blue-600" : "text-gray-500",
        )}
      >
        <input
          type="checkbox"
          checked={relayOnly}
          onChange={(event) => onRelayOnlyChange(event.target.checked)}
          className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
          data-testid="record-event-relay"
        />
        {t("list.relayOnly")}
      </label>
    </div>
  );
}

function useBestSub() {
  const t = useTranslations("competition");
  const locale = useLocale() as SupportedLocale;
  return (best: RecordWithDetails) =>
    `${formatDate(getRecordDate(best), "numeric", locale)} ${
      best.competition
        ? best.competition.title || t("client.competitionFallback")
        : `(${t("client.bulkInputLabel")})`
    }`;
}

const CARD_CLASS = "rounded-2xl border border-gray-200 bg-white px-3.5 py-3";

/**
 * 種目を選んだときのベストの欄。一覧と同じ記録 (個人 / 引き継ぎ) で出す。
 * - 全て: 長水路と短水路のベストを並べる (物差しが違うので 1 年前との差は出さない)
 * - 水路を絞ったとき: ベストと「1 年前の時点のベスト」、その差
 * 当てはまる記録が無いときは「条件に合う記録はありません」
 */
export function RecordEventSummary({
  pool,
  relayOnly,
  history,
  longHistory,
  shortHistory,
  today,
}: {
  pool: PoolFilter;
  /** 「引き継ぎ」のチェック。付いているときは見出しを「引き継ぎベスト」にする */
  relayOnly: boolean;
  /** 選んでいる水路の自己ベスト (pool が "all" のときは使わない) */
  history: EventHistory;
  /** 「全て」のときに並べる、長水路と短水路それぞれの自己ベスト */
  longHistory: EventHistory;
  shortHistory: EventHistory;
  today: Date;
}) {
  const t = useTranslations("recordMobile");
  const locale = useLocale() as SupportedLocale;
  const bestSub = useBestSub();
  const bestLabel = t(relayOnly ? "list.relayBest" : "list.personalBest");
  const empty = (
    <p className="py-6 text-center text-sm text-gray-500">{t("list.noMatchingRecords")}</p>
  );

  if (pool === "all") {
    const columns = [
      { poolType: 1, best: longHistory.best },
      { poolType: 0, best: shortHistory.best },
    ].flatMap((column) => (column.best ? [{ poolType: column.poolType, best: column.best }] : []));
    if (columns.length === 0) return empty;
    return (
      <div className={CARD_CLASS} data-testid="record-event-summary">
        <div className="flex gap-3">
          {columns.map(({ poolType, best }) => (
            <div key={poolType} className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-gray-500">{bestLabel}</span>
                <PoolBadge poolType={poolType} />
              </div>
              <p className="text-[22px] font-bold text-gray-900 tabular-nums">
                {formatTime(best.time)}
              </p>
              <p className="truncate text-[11px] text-gray-500">{bestSub(best)}</p>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const { best, bestOneYearAgo } = history;
  if (!best) return empty;
  const improvement = bestOneYearAgo !== null ? bestOneYearAgo - best.time : null;
  return (
    <div className={CARD_CLASS} data-testid="record-event-summary">
      <div className="flex gap-3">
        <div className="min-w-0 flex-1">
          <span className="text-[11px] text-gray-500">{bestLabel}</span>
          <p className="text-[22px] font-bold text-gray-900 tabular-nums">{formatTime(best.time)}</p>
          <p className="truncate text-[11px] text-gray-500">{bestSub(best)}</p>
        </div>
        {bestOneYearAgo !== null && (
          <div className="min-w-0 flex-1">
            <span className="text-[11px] text-gray-500">
              {t(relayOnly ? "list.relayBestOneYearAgo" : "list.bestOneYearAgo")}
            </span>
            <p className="text-[22px] font-bold text-gray-500 tabular-nums">
              {formatTime(bestOneYearAgo)}
            </p>
            <p className="text-[11px] text-gray-500">
              {t("list.asOf", { date: formatDate(subYears(today, 1), "numeric", locale) })}
            </p>
          </div>
        )}
      </div>
      {improvement !== null && (
        <div
          className="mt-2.5 flex border-t border-slate-100 pt-2.5"
          data-testid="record-event-improvement"
        >
          {improvement > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-blue-100 px-2.5 py-1 text-sm font-bold text-blue-700">
              <ArrowUpIcon className="h-3.5 w-3.5" aria-hidden="true" />
              {t("list.improvedInYear", { diff: formatTime(improvement) })}
            </span>
          ) : (
            <span className="text-[13px] text-gray-500">{t("list.noChangeInYear")}</span>
          )}
        </div>
      )}
    </div>
  );
}
