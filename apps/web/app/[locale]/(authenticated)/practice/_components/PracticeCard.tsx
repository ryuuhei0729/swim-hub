"use client";

import React from "react";
import { useLocale, useTranslations } from "next-intl";
import { isValid, parseISO } from "date-fns";
import { formatDate, type SupportedLocale } from "@apps/shared/utils/date";
import type { PracticeLogWithTags, PracticeWithLogs } from "@apps/shared/types";
import { toStyleCode } from "@apps/shared/utils/swimStyles";
import { buildPracticeLogLine } from "../_utils/practiceLogGrouping";

export interface PracticeCardProps {
  practice: PracticeWithLogs;
  /** このカードが表示する練習ログ。ログ未登録の練習は null(ヘッダー行のみのカードになる) */
  log: PracticeLogWithTags | null;
  /** 押したカードの練習と、そのカードのログ(詳細ではこのログ1件だけを表示する) */
  onClick: (practice: PracticeWithLogs, log: PracticeLogWithTags | null) => void;
}

/**
 * 練習履歴一覧の全幅カード(log-level, 2026-08-01)。
 *
 * 1枚 = 1練習ログ。大会タブ (CompetitionRecordCard: 1記録=1カード) と同じ粒度で、
 * 1つの練習に複数ログがある場合は同じヘッダー(日付/タイトル/場所)のカードが
 * ログの数だけ並ぶ。2026-07-23〜07-28 の day-level 表示(1練習=1カードに全ログを
 * 行として詰め込む)は、大会タブとの粒度不一致というユーザー指摘により撤回した。
 * カードのクリック先は PracticeDetailModal で、押したカードのログ1件だけが載る
 * (mobile の練習タブと同じ仕様)。
 *
 * 表示項目は mobile `apps/mobile/components/practices/PracticeItem.tsx` と同一
 * (日付+タイトル+場所+メニュー件数バッジ / そのログの距離×本数×セット+サークル+種目+タグ)。
 */
export default function PracticeCard({ practice, log, onClick }: PracticeCardProps) {
  const t = useTranslations("practice");
  const locale = useLocale() as SupportedLocale;

  // 種目コードをローカライズラベルに変換(PracticeDetails.tsx の getStyleLabel と同方式)。
  // practice_logs.style は CHECK 制約の無い自由記述列で legacy な小文字行が混在し得るため、
  // toStyleCode() で正規化してから翻訳キーを引く(生の "fr" のまま t() に渡すと
  // 該当キーが無く壊れたラベルになる)。正規化できない値はそのまま返す
  // (DB の name_jp 由来など、canonical な種目コードでない値の既存フォールバック)。
  const getStyleLabel = (styleValue: string): string => {
    const code = toStyleCode(styleValue);
    if (code) {
      return t(`styles.${code}`);
    }
    return styleValue;
  };

  const handleClick = () => onClick(practice, log);

  // "yyyy-MM-dd" を new Date に渡すと UTC として読まれ、UTC より西のタイムゾーンで前日になる。
  // parseISO はローカル日付として読む (CLAUDE.md ルール2)
  const parsedDate = practice.date ? parseISO(practice.date) : null;
  const formattedDate =
    parsedDate && isValid(parsedDate) ? formatDate(parsedDate, "numeric", locale) : "-";

  const title = practice.title || t("client.practiceTitle");

  // この練習に紐づくメニュー(ログ)数。2件以上のときだけバッジを出し、同じ練習のカードが
  // ほかにも並んでいることを一覧上で分かるようにする (mobile PracticeItem と同じ条件)
  const menuCount = practice.practice_logs?.length ?? 0;

  // このカードが担当する1ログ分の行(距離×本数×セット / サークル / 種目 / タグ)
  const logLine = buildPracticeLogLine(log, getStyleLabel, (distance, reps, sets) =>
    t("page.distanceFormat", { distance, reps, sets }),
  );

  const cardAriaLabel = t("client.viewDetailAriaLabelWithInfo", {
    date: formattedDate,
    place: practice.place || "-",
    style: log?.style || "-",
  });

  return (
    <div
      className="rounded-none sm:rounded-lg bg-white shadow p-3 sm:p-4 hover:bg-gray-50 cursor-pointer transition-colors"
      onClick={handleClick}
      tabIndex={0}
      role="button"
      aria-label={cardAriaLabel}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          handleClick();
        }
      }}
    >
      {/* 1行目: 日付、練習タイトル、場所 */}
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="text-xs text-gray-500">{formattedDate}</span>
        <span className="text-base font-semibold text-gray-900">{title}</span>
        {practice.place && <span className="text-xs text-gray-500">{practice.place}</span>}
        {menuCount >= 2 && (
          <span
            className="self-center shrink-0 inline-flex items-center px-2 py-0.5 rounded-full bg-gray-100 text-[11px] font-semibold text-gray-700"
            data-testid="practice-menu-count-badge"
          >
            {t("client.menuCount", { count: menuCount })}
          </span>
        )}
      </div>

      {/* 2行目: このカードのログの 距離×本数×セット・サークル・種目、タグ */}
      {logLine && (logLine.secondLineInfo || logLine.tags.length > 0) && (
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
          {logLine.secondLineInfo && (
            <span className="text-sm text-gray-600">{logLine.secondLineInfo}</span>
          )}
          {logLine.tags.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {logLine.tags.map((tag) => (
                <span
                  key={tag.id}
                  className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium text-black"
                  style={{ backgroundColor: tag.color }}
                >
                  {tag.name}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
