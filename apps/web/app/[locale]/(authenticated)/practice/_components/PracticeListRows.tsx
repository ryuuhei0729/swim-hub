"use client";

// =============================================================================
// 練習一覧の行 (mobile の apps/mobile/components/practices/PracticeListRows.tsx と同じ形)
// - PracticeDayRow: タグを選んでいないときの 1 日分 (日付 / 練習名 · 場所 / メニューごとに平均とタグ)
// - PracticeTagLogRow: タグを選んだときの 1 行 (日付 / メニュー (下に練習名 · 場所) / 平均)
// - PracticeTagMoreRow: タグを選んだときのカードの最後の「もっと見る (あと n 件)」
// =============================================================================

import React from "react";
import { useTranslations } from "next-intl";
import type { PracticeLogWithTags, PracticeWithLogs } from "@apps/shared/types";
import { toStyleCode } from "@apps/shared/utils/swimStyles";
import { formatTimeAverage } from "@apps/shared/utils/time";
import {
  getLogAverage,
  getLogTags,
  type PracticeDayGroup,
  type TaggedLogRow,
} from "@apps/shared/utils/practiceList";
import {
  LIST_ROW_CLASS,
  LIST_TITLE_TEXT_CLASS,
  LIST_TITLE_SUB_CLASS,
  ListDateColumn,
  Pressable,
} from "@/components/history/DateGroupedList";
import { getTagTextColor } from "@/components/share/utils";
import { cn } from "@/utils/cn";

type PracticeT = ReturnType<typeof useTranslations<"practice">>;

/** 練習 (またはそのメニュー 1 件) を押したとき。log はメニュー未登録の練習なら null */
export type PracticeLogPressHandler = (
  practice: PracticeWithLogs,
  log: PracticeLogWithTags | null,
) => void;

const DEFAULT_TAG_COLOR = "#6B7280";

/** サークル「1'30"」(1 分未満も「0'40"」。mobile の一覧と同じ) */
function formatCircleTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${minutes}'${secs.toString().padStart(2, "0")}"`;
}

/** 「100m × 6 × 3」。セットが 1 なら「× 1」は省く */
export function formatMenu(log: PracticeLogWithTags): string {
  const base = `${log.distance}m × ${log.rep_count}`;
  return log.set_count > 1 ? `${base} × ${log.set_count}` : base;
}

/** 種目の略さない名前 (自由形など)。知らない値はそのまま */
export function styleLabel(style: string, t: PracticeT): string {
  const code = toStyleCode(style);
  return code ? t(`styleAbbrev.${code}`) : style;
}

/**
 * 「@1'30" 自由形」(キック・プルは「@1'30" 自由形 Kick」)。サークルが無ければ種目だけ。
 * showStyle が false なら種目は省く (種目の見出しの下で使う)
 */
function formatMenuDetail(log: PracticeLogWithTags, t: PracticeT, showStyle: boolean): string {
  const circle = log.circle ? `@${formatCircleTime(log.circle)}` : "";
  if (!showStyle) return circle;
  // キック・プルは「自由形 Kick」のように種目の後ろに付ける (Swim は付けない。日別の詳細と同じ)
  const category = log.swim_category && log.swim_category !== "Swim" ? ` ${log.swim_category}` : "";
  const styleName = `${styleLabel(log.style, t)}${category}`;
  return circle ? `${circle} ${styleName}` : styleName;
}

const practiceTitle = (practice: PracticeWithLogs, t: PracticeT) =>
  practice.title || t("client.practiceTitle");

/** メニュー 1 件: 「100m × 6 × 3 @1'30" 自由形」と右に平均、下にタグ */
function MenuLine({
  log,
  showTags = true,
  showStyle = true,
}: {
  log: PracticeLogWithTags;
  showTags?: boolean;
  showStyle?: boolean;
}) {
  const t = useTranslations("practice");
  const average = getLogAverage(log);
  const tags = showTags ? getLogTags(log) : [];
  const detail = formatMenuDetail(log, t, showStyle);
  return (
    <div>
      <div className="flex items-baseline gap-2.5">
        <span className="min-w-0 flex-1 truncate text-[13px] text-gray-800 tabular-nums">
          {formatMenu(log)}
          {detail ? <span className="text-gray-500"> {detail}</span> : null}
        </span>
        {average !== null && (
          <span className="flex shrink-0 items-baseline gap-1" data-testid="practice-log-average">
            <span className="text-[10px] text-gray-500">{t("list.average")}</span>
            <span className="text-base font-bold text-gray-900 tabular-nums">
              {formatTimeAverage(average)}
            </span>
          </span>
        )}
      </div>
      {tags.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1">
          {tags.map((tag) => {
            const color = tag.color || DEFAULT_TAG_COLOR;
            return (
              <span
                key={tag.id}
                className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                style={{ backgroundColor: color, color: getTagTextColor(color) }}
              >
                {tag.name}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** 練習名と場所 (「朝練 · 辰巳」) */
function PracticeTitle({ practice }: { practice: PracticeWithLogs }) {
  const t = useTranslations("practice");
  return (
    <p className={cn(LIST_TITLE_TEXT_CLASS, "mb-0.5 text-gray-900")}>
      {practiceTitle(practice, t)}
      {practice.place ? <span className={LIST_TITLE_SUB_CLASS}> · {practice.place}</span> : null}
    </p>
  );
}

/**
 * タグを選んでいないときの一覧の 1 日分。日付は 1 回だけ出し、その日の練習を縦に並べる
 * (朝練と夕練は点線で区切る)。メニュー 1 件ごとに押せて、押したメニューだけを詳細で開く
 * (練習名は最初のメニューと一緒に押せる)
 */
export function PracticeDayRow({
  group,
  onLogPress,
}: {
  group: PracticeDayGroup;
  onLogPress: PracticeLogPressHandler;
}) {
  const t = useTranslations("practice");
  return (
    <div className={LIST_ROW_CLASS} data-testid={`practice-day-${group.date}`}>
      <ListDateColumn date={group.date} />
      <div className="min-w-0 flex-1">
        {group.practices.map((practice, practiceIndex) => {
          const logs = practice.practice_logs ?? [];
          return (
            <div
              key={practice.id}
              className={cn(
                "space-y-1.5",
                practiceIndex > 0 && "mt-2 border-t border-dashed border-gray-200 pt-2",
              )}
            >
              {logs.length === 0 ? (
                <Pressable
                  onPress={() => onLogPress(practice, null)}
                  ariaLabel={practiceTitle(practice, t)}
                  className="-mx-1 rounded-md px-1"
                >
                  <PracticeTitle practice={practice} />
                </Pressable>
              ) : (
                logs.map((log, logIndex) => (
                  <Pressable
                    key={log.id}
                    onPress={() => onLogPress(practice, log)}
                    ariaLabel={`${practiceTitle(practice, t)} ${formatMenu(log)}`}
                    className="-mx-1 rounded-md px-1"
                  >
                    {logIndex === 0 && <PracticeTitle practice={practice} />}
                    <MenuLine log={log} />
                  </Pressable>
                ))
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** タグを選んだときの 1 行: 日付 / メニュー (下に練習名 · 場所) / 平均。種目は見出しに出すので行には出さない */
export function PracticeTagLogRow({
  row,
  onLogPress,
}: {
  row: TaggedLogRow;
  onLogPress: PracticeLogPressHandler;
}) {
  const t = useTranslations("practice");
  const { practice, log } = row;
  return (
    <Pressable
      onPress={() => onLogPress(practice, log)}
      ariaLabel={`${practiceTitle(practice, t)} ${formatMenu(log)}`}
      className={cn(LIST_ROW_CLASS, "first:rounded-t-2xl last:rounded-b-2xl")}
    >
      <ListDateColumn date={practice.date} withMonth />
      <div className="min-w-0 flex-1">
        <MenuLine log={log} showTags={false} showStyle={false} />
        <p className="mt-0.5 truncate text-[11px] text-gray-500">
          {practiceTitle(practice, t)}
          {practice.place ? ` · ${practice.place}` : ""}
        </p>
      </div>
    </Pressable>
  );
}

/** タグを選んだときのカードの最後の行: 「もっと見る (あと n 件)」。押すとそのカードの残りを全部出す */
export function PracticeTagMoreRow({
  groupKey,
  remaining,
  onPress,
}: {
  groupKey: string;
  /** まだ出していないメニューの数 */
  remaining: number;
  onPress: (groupKey: string) => void;
}) {
  const tCommon = useTranslations("common");
  const label = `${tCommon("loadMore.button")} (${tCommon("loadMore.remaining", { n: remaining })})`;
  return (
    <button
      type="button"
      onClick={() => onPress(groupKey)}
      data-testid={`practice-tag-more-${groupKey}`}
      className="block w-full rounded-b-2xl py-2.5 text-center text-[13px] font-semibold text-blue-600 hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
    >
      {label}
    </button>
  );
}
