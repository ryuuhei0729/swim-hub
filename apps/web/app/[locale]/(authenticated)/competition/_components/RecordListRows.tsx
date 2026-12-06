"use client";

// =============================================================================
// 大会一覧の行 (mobile の apps/mobile/components/records/RecordListRows.tsx と同じ形)
// - CompetitionRow: 種目を選んでいないときの 1 大会分 (日付 / 大会名 · 場所と水路 / 記録ごとの行)
// - EventRecordRow: 種目を選んだときの 1 行 (日付 / 大会名と水路 / タイム / ベスト差)
// =============================================================================

import React from "react";
import { useTranslations } from "next-intl";
import type { RecordWithDetails } from "@apps/shared/types";
import { formatTime } from "@apps/shared/utils/time";
import type { EntryOnlyItem } from "@apps/shared/utils/entryOnlyFilter";
import { getRecordDate, type CompetitionGroup } from "@apps/shared/utils/recordList";
import {
  LIST_ROW_CLASS,
  LIST_TITLE_TEXT_CLASS,
  LIST_TITLE_SUB_CLASS,
  ListDateColumn,
  Pressable,
} from "@/components/history/DateGroupedList";
import BestTimeBadge from "@/components/ui/BestTimeBadge";
import PoolBadge from "@/components/ui/PoolBadge";
import RecordFeedbackCountBadge from "@/components/record-feedback/RecordFeedbackCountBadge";
import { cn } from "@/utils/cn";
import { localizedEventName, type StyleAbbrevLabel } from "../_utils/eventName";

/** FB の件数 (チーム記録のみ)。記録 id ごと */
export type FeedbackSummaries = Record<string, { count: number; unreadCount: number }>;

/** 種目名の翻訳 (ja は「自由形」) を渡す関数を作る */
export function useStyleAbbrevLabel(): StyleAbbrevLabel {
  const tPractice = useTranslations("practice");
  return (code) => tPractice(`styleAbbrev.${code}`);
}

function useCompetitionTitle() {
  const t = useTranslations("competition");
  return (group: CompetitionGroup) =>
    group.isStandalone
      ? `(${t("client.bulkInputLabel")})`
      : group.title || t("client.competitionFallback");
}

/** タイム。リレーの引き継ぎの記録は末尾に R を付ける */
function RecordTime({ record }: { record: RecordWithDetails }) {
  return (
    <span className="shrink-0 text-right text-base font-bold text-gray-900 tabular-nums">
      {formatTime(record.time)}
      {record.is_relaying && <span className="ml-1 text-[13px] font-bold text-red-600">R</span>}
    </span>
  );
}

/** ベスト差のバッジ (記録した時点の自己ベストとの差) */
function BestBadgeCell({ record }: { record: RecordWithDetails }) {
  return (
    <span className="flex min-w-16 shrink-0 justify-end">
      <BestTimeBadge
        recordId={record.id}
        styleId={record.style_id}
        currentTime={record.time}
        recordDate={record.competition?.date ?? record.created_at}
        poolType={record.pool_type}
        isRelaying={record.is_relaying}
        compact
      />
    </span>
  );
}

/**
 * 記録 1 件の行: 種目 / FB / タイム (リレーは R) / ベスト差。
 * 大会に紐づかない一括入力の記録は大会の水路が無いので、記録ごとに水路の印を付ける
 */
function RecordLine({
  record,
  feedback,
  showPool,
}: {
  record: RecordWithDetails;
  feedback?: { count: number; unreadCount: number };
  showPool: boolean;
}) {
  const label = useStyleAbbrevLabel();
  const tRecord = useTranslations("recordMobile");
  return (
    <div className="flex min-h-[26px] items-center gap-2">
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className="truncate text-[13px] text-gray-800">
          {localizedEventName(record.style, label) || tRecord("unknownValue")}
        </span>
        {showPool && <PoolBadge poolType={record.pool_type} />}
        <RecordFeedbackCountBadge
          count={feedback?.count ?? 0}
          hasUnread={(feedback?.unreadCount ?? 0) > 0}
        />
      </div>
      <RecordTime record={record} />
      <BestBadgeCell record={record} />
    </div>
  );
}

/** エントリー済みで記録がまだ無い種目の行: 種目 / 「エントリー済み」/ 「記録を入力 ›」 */
function EntryLine({ entry }: { entry: EntryOnlyItem }) {
  const label = useStyleAbbrevLabel();
  const tRecord = useTranslations("recordMobile");
  const tDash = useTranslations("dashboard");
  return (
    <div className="flex min-h-[26px] items-center gap-2">
      <span className="min-w-0 flex-1 truncate text-[13px] text-gray-800">
        {localizedEventName(entry.styleName, label)}
      </span>
      <span className="shrink-0 text-xs text-gray-500">{tDash("entry.entered")}</span>
      <span className="min-w-16 shrink-0 text-right text-xs font-bold text-blue-600">
        {tRecord("list.enterRecord")} ›
      </span>
    </div>
  );
}

/** 大会名 · 場所 と、大会の水路の印 */
function CompetitionTitle({ group }: { group: CompetitionGroup }) {
  const title = useCompetitionTitle();
  return (
    <div className="mb-0.5 flex items-center gap-1.5">
      <p className={cn(LIST_TITLE_TEXT_CLASS, group.isStandalone ? "text-gray-600" : "text-gray-900")}>
        {title(group)}
        {group.place ? <span className={LIST_TITLE_SUB_CLASS}> · {group.place}</span> : null}
      </p>
      {!group.isStandalone && group.poolType !== null && <PoolBadge poolType={group.poolType} />}
    </div>
  );
}

/**
 * 種目を選んでいないときの一覧の 1 大会分。日付と大会名は 1 回だけ出し、その大会の記録を種目ごとに並べる。
 * 記録 1 件ごとに押せて、押した記録の詳細を開く (大会名は最初の記録と一緒に押せる)。
 * エントリー済みで記録がまだ無い種目は「記録を入力 ›」を出し、押すとその大会の詳細を開く
 */
export function CompetitionRow({
  group,
  feedbackSummaries,
  onRecordPress,
  onEntryPress,
}: {
  group: CompetitionGroup;
  feedbackSummaries: FeedbackSummaries;
  onRecordPress: (record: RecordWithDetails) => void;
  onEntryPress: (entry: EntryOnlyItem) => void;
}) {
  const title = useCompetitionTitle();
  const label = useStyleAbbrevLabel();
  const tRecord = useTranslations("recordMobile");
  const name = title(group);
  return (
    <div className={LIST_ROW_CLASS} data-testid={`competition-row-${group.key}`}>
      <ListDateColumn date={group.date} />
      <div className="min-w-0 flex-1 space-y-0.5">
        {group.records.map((record, index) => (
          <Pressable
            key={record.id}
            onPress={() => onRecordPress(record)}
            ariaLabel={`${name} ${localizedEventName(record.style, label)} ${formatTime(record.time)}${record.is_relaying ? " R" : ""}`}
            className="-mx-1 rounded-md px-1"
          >
            {index === 0 && <CompetitionTitle group={group} />}
            <RecordLine
              record={record}
              feedback={feedbackSummaries[record.id]}
              showPool={group.isStandalone}
            />
          </Pressable>
        ))}
        {group.entries.map((entry, index) => (
          <Pressable
            key={entry.entryId}
            onPress={() => onEntryPress(entry)}
            ariaLabel={`${name} ${localizedEventName(entry.styleName, label)} ${tRecord("list.enterRecord")}`}
            className="-mx-1 rounded-md px-1"
          >
            {index === 0 && group.records.length === 0 && <CompetitionTitle group={group} />}
            <EntryLine entry={entry} />
          </Pressable>
        ))}
      </div>
    </div>
  );
}

/** 種目を選んだときの 1 行: 日付 / 大会名と水路の印 / タイム (リレーは R) / ベスト差 */
export function EventRecordRow({
  record,
  onRecordPress,
}: {
  record: RecordWithDetails;
  onRecordPress: (record: RecordWithDetails) => void;
}) {
  const t = useTranslations("competition");
  const name = record.competition
    ? record.competition.title || t("client.competitionFallback")
    : `(${t("client.bulkInputLabel")})`;
  return (
    <Pressable
      onPress={() => onRecordPress(record)}
      ariaLabel={`${name} ${formatTime(record.time)}${record.is_relaying ? " R" : ""}`}
      className={cn(LIST_ROW_CLASS, "items-center first:rounded-t-2xl last:rounded-b-2xl")}
    >
      <ListDateColumn date={getRecordDate(record)} withMonth />
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className="truncate text-[13px] text-gray-700">{name}</span>
        <PoolBadge poolType={record.pool_type} />
      </div>
      <RecordTime record={record} />
      <BestBadgeCell record={record} />
    </Pressable>
  );
}
