"use client";

// =============================================================================
// 大会一覧の上の種目のボタンと「その他」のシート
// (mobile の apps/mobile/components/records/RecordEventPicker.tsx と同じ。ただし mobile は上のボタンを
//  4 つに固定しているが、web は幅に収まるだけ並べる (2026-12-06 ユーザー指定))
// =============================================================================

import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronDownIcon } from "@heroicons/react/24/outline";
import {
  STROKE_ORDER,
  groupEventsByStroke,
  type EventOption,
} from "@apps/shared/utils/recordList";
import BottomSheet from "@/components/ui/BottomSheet";
import { cn } from "@/utils/cn";

/** ボタンの表記「50m Fr」(mobile と同じ、距離と略号の間に空白) */
const eventLabel = (event: EventOption) => `${event.style.distance}m ${event.style.style}`;

/** 幅を測れないとき (描画前・テストの jsdom) に上のボタンに並べる種目の数 (mobile と同じ) */
export const TOP_EVENT_COUNT = 4;

/** ボタンどうしの間隔 (gap-2) */
const CHIP_GAP_PX = 8;

/**
 * 幅 available に、widths の先頭から何個まで並べられるか (間隔 gap を挟む)。
 * 1 つも入らなくても 0 を返す (残りは「その他」から選べる)
 */
export function countFittingChips(widths: readonly number[], available: number, gap: number): number {
  let used = 0;
  let count = 0;
  for (const width of widths) {
    const next = used + (count > 0 ? gap : 0) + width;
    if (next > available) break;
    used = next;
    count += 1;
  }
  return count;
}

const CHIP_CLASS =
  "inline-flex h-[34px] items-center gap-1 whitespace-nowrap rounded-full border px-3.5 text-[13px] font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500";
const CHIP_SELECTED = "border-blue-600 bg-blue-600 text-white";
const CHIP_UNSELECTED = "border-gray-300 bg-white text-gray-700 hover:bg-gray-50";

interface RecordEventChipsProps {
  /** 全期間で泳いだ回数が多い順の種目 */
  events: EventOption[];
  /** 選んでいる種目。null は何も選んでいない (大会ごとの一覧) */
  selectedStyleId: number | null;
  onSelect: (styleId: number | null) => void;
  onOpenMore: () => void;
}

/**
 * 種目のボタン。泳いだ回数が多い順に、幅に収まるだけ並べ、収まらない分は右端に固定した「その他」から選ぶ。
 * 押すとその種目に絞り、選んでいるボタンをもう一度押すと解除して大会ごとの一覧に戻る
 * (「すべて」のボタンは置かない)。並んでいない種目を「その他」から選んだら、選んでいる間だけ先頭に出す。
 *
 * 何個入るかは、見えない所に全部のボタンを並べて幅を測って決める (画面幅が変わったら測り直す)
 */
export function RecordEventChips({
  events,
  selectedStyleId,
  onSelect,
  onOpenMore,
}: RecordEventChipsProps) {
  const t = useTranslations("recordMobile");
  const barRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const moreMeasureRef = useRef<HTMLSpanElement>(null);
  // 測った幅。null は測れていない (描画前・jsdom)。そのときは mobile と同じく TOP_EVENT_COUNT 個にする
  const [layout, setLayout] = useState<{
    total: number;
    more: number;
    widthById: Map<number, number>;
  } | null>(null);

  const measure = useCallback(() => {
    const bar = barRef.current;
    const row = measureRef.current;
    if (!bar || !row) return;
    const widthById = new Map<number, number>();
    for (const child of Array.from(row.children)) {
      const element = child as HTMLElement;
      if (element.dataset.styleId) widthById.set(Number(element.dataset.styleId), element.offsetWidth);
    }
    const total = bar.clientWidth;
    const measurable = total > 0 && [...widthById.values()].some((width) => width > 0);
    setLayout(
      measurable ? { total, more: moreMeasureRef.current?.offsetWidth ?? 0, widthById } : null,
    );
  }, []);

  // 種目が変わったら測り直す。画面幅が変わったときも測り直す
  useLayoutEffect(() => {
    measure();
  }, [measure, events]);

  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(bar);
    return () => observer.disconnect();
  }, [measure]);

  const chips = useMemo(() => {
    const selected = events.find((event) => event.styleId === selectedStyleId);
    // 並べられた分に入っていない種目を選んでいたら、先頭に出す
    const withSelected = (top: EventOption[]) =>
      selected && !top.includes(selected) ? [selected, ...top] : top;

    if (!layout) return withSelected(events.slice(0, TOP_EVENT_COUNT));

    const widthOf = (list: EventOption[]) => list.map((event) => layout.widthById.get(event.styleId) ?? 0);
    // 全部入るなら「その他」は出さない
    if (countFittingChips(widthOf(events), layout.total, CHIP_GAP_PX) === events.length) return events;
    // 入らないときは「その他」の分を空けて数える
    const available = layout.total - layout.more - CHIP_GAP_PX;
    const top = events.slice(0, countFittingChips(widthOf(events), available, CHIP_GAP_PX));
    if (!selected || top.includes(selected)) return top;
    const rest = events.filter((event) => event !== selected);
    const order = [selected, ...rest];
    return order.slice(0, Math.max(1, countFittingChips(widthOf(order), available, CHIP_GAP_PX)));
  }, [layout, events, selectedStyleId]);
  const showMore = events.length > chips.length;

  return (
    <div ref={barRef} className="relative flex items-center gap-2">
      {/* 幅を測るための見えない並び (全部の種目と「その他」) */}
      <div
        aria-hidden="true"
        className="pointer-events-none invisible absolute left-0 top-0 h-0 w-full overflow-hidden"
      >
        <div ref={measureRef} className="flex w-max gap-2">
          {events.map((event) => (
            <span
              key={event.styleId}
              data-style-id={event.styleId}
              className={cn(CHIP_CLASS, CHIP_UNSELECTED)}
            >
              {eventLabel(event)}
            </span>
          ))}
          <span ref={moreMeasureRef} className={cn(CHIP_CLASS, "px-3")}>
            {t("list.more")}
            <ChevronDownIcon className="h-3.5 w-3.5" />
          </span>
        </div>
      </div>

      <div className="flex min-w-0 flex-1 gap-2" data-testid="record-event-chips">
        {chips.map((event) => {
          const selected = selectedStyleId === event.styleId;
          return (
            <button
              key={event.styleId}
              type="button"
              aria-pressed={selected}
              onClick={() => onSelect(selected ? null : event.styleId)}
              data-testid={`record-event-chip-${event.styleId}`}
              className={cn(CHIP_CLASS, "shrink-0", selected ? CHIP_SELECTED : CHIP_UNSELECTED)}
            >
              {eventLabel(event)}
            </button>
          );
        })}
      </div>
      {showMore && (
        <button
          type="button"
          onClick={onOpenMore}
          aria-haspopup="dialog"
          data-testid="record-event-chip-more"
          className={cn(
            CHIP_CLASS,
            "shrink-0 border-dashed border-blue-300 bg-white px-3 text-blue-600 hover:bg-blue-50",
          )}
        >
          {t("list.more")}
          <ChevronDownIcon className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

interface RecordEventSheetProps {
  isOpen: boolean;
  onClose: () => void;
  events: EventOption[];
  selectedStyleId: number | null;
  onSelect: (styleId: number | null) => void;
}

/**
 * 「その他」のシート。泳法ごとに、記録がある距離だけをボタンで並べる (記録の回数を添える)。
 * 水路はここでは選ばない (種目を選んだあとの画面で切り替える)
 */
export function RecordEventSheet({
  isOpen,
  onClose,
  events,
  selectedStyleId,
  onSelect,
}: RecordEventSheetProps) {
  const t = useTranslations("recordMobile");
  const tPractice = useTranslations("practice");
  const byStroke = useMemo(() => groupEventsByStroke(events), [events]);
  return (
    <BottomSheet isOpen={isOpen} onClose={onClose} title={t("list.pickEvent")}>
      <div className="space-y-3.5 pb-1" data-testid="record-event-sheet">
        {STROKE_ORDER.map((stroke) => (
          <div key={stroke} className="flex items-start gap-2.5">
            <span className="w-24 shrink-0 pt-[7px] text-sm font-bold text-gray-700">
              {tPractice(`styleAbbrev.${stroke}`)}
            </span>
            {byStroke[stroke].length === 0 ? (
              <span className="pt-[7px] text-[13px] text-gray-400">
                {t("list.noRecordsForStroke")}
              </span>
            ) : (
              <div className="flex flex-1 flex-wrap gap-2">
                {byStroke[stroke].map((event) => {
                  const selected = event.styleId === selectedStyleId;
                  return (
                    <button
                      key={event.styleId}
                      type="button"
                      aria-pressed={selected}
                      aria-label={eventLabel(event)}
                      onClick={() => onSelect(selected ? null : event.styleId)}
                      data-testid={`record-event-sheet-${event.styleId}`}
                      className={cn(
                        CHIP_CLASS,
                        "gap-1.5 px-3",
                        selected ? CHIP_SELECTED : CHIP_UNSELECTED,
                      )}
                    >
                      {event.style.distance}m
                      {/* 個人で泳いだ回数。引き継ぎでしか泳いでいない種目は「1R」のように引き継ぎの回数 */}
                      <span
                        className={cn(
                          "text-[11px] font-normal",
                          selected ? "text-blue-100" : "text-gray-500",
                        )}
                      >
                        {event.count > 0 ? event.count : `${event.relayCount}R`}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ))}
      </div>
    </BottomSheet>
  );
}
