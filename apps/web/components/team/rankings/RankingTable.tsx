"use client";

import React from "react";
import { useLocale, useTranslations } from "next-intl";
import { formatTimeBest } from "@apps/shared/utils/time";
import { formatDate, type SupportedLocale } from "@apps/shared/utils/date";
import type { TeamRankingRow } from "@apps/shared/types";

interface RankingTableProps {
  rows: readonly TeamRankingRow[];
}

const HEADER_CLASS = "py-2 px-2 font-medium text-gray-700";

/**
 * ランキング表。
 *
 * 並び順は RPC の `ORDER BY time ASC` と `assignCompetitionRanks` が唯一の定義元であり、
 * 列ヘッダーによる並べ替えは提供しない。ランキングでは並び順そのものが機能なので、
 * ユーザー操作で並べ替えると付与済みの順位表示と表の順序が食い違って嘘になる。
 * (「自分の行を見つけたい」は将来「自分をハイライト」で解く)
 */
export default function RankingTable({ rows }: RankingTableProps) {
  const t = useTranslations("teams.ranking");
  const tWaPoints = useTranslations("teams.waPointsCompare");
  const tCommon = useTranslations("common");
  const locale = useLocale();

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-gray-200">
            <th className={`${HEADER_CLASS} text-left w-12`}>{tWaPoints("rankLabel")}</th>
            <th className={`${HEADER_CLASS} text-left`}>{t("col.name")}</th>
            <th className={`${HEADER_CLASS} text-right`}>{t("col.time")}</th>
            {/* 大会・日付の列はスマホ幅では出さず、名前の下に1行で添える (横スクロールさせない) */}
            <th className={`${HEADER_CLASS} hidden text-left sm:table-cell`}>{t("col.competition")}</th>
            <th className={`${HEADER_CLASS} hidden text-left sm:table-cell`}>{t("col.date")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            // 一括登録の記録は大会を持たない。文言は `common.none` (mobile と同じキー) を
            // 使う。ここに "-" 等をハードコードすると同じ行が web と mobile で
            // 違う表示になる
            const competitionLabel = row.competitionTitle ?? tCommon("none");
            // 一括登録の記録は大会を持たないため competitionDate が null。その場合は
            // 記録の作成日時にフォールバックする (根拠は TeamRankingRecord.recordCreatedAt
            // の docstring)。両方 null のときは formatDate が "-" を返す。
            const dateLabel = formatDate(
              row.competitionDate ?? row.recordCreatedAt,
              "numeric",
              locale as SupportedLocale,
            );
            return (
              <tr
                key={row.recordId}
                className="border-b border-gray-100 last:border-b-0"
                data-testid={`team-rankings-row-${row.recordId}`}
              >
                <td className="py-2 px-2">
                  <RankBadge rank={row.rank} />
                </td>
                <td className="py-2 px-2">
                  {/* プロフィール画像は出さない (ユーザー依頼)。RPC も avatar_path を
                      返さなくなっているので、ここに Avatar を戻すには
                      supabase/migrations/20260907000000 の RETURNS TABLE から
                      列を足し直す必要がある。

                      ⚠️ `truncate` (white-space:nowrap) だけでは**省略記号は出ない**。
                      `<td>` 内の block 要素は幅が確定しないため、nowrap は
                      「セルの min-content = 氏名の全幅」として効き、表が横に伸びる
                      (実測: 49文字級の氏名で表の必要幅が 925px)。そこで max-w で上限を与え、
                      はじめて `truncate` が効く状態にする。
                        - スマホ幅: `max-w-40` (160px)。375px 幅で 順位・タイム列と並べて収まる
                        - `sm` 以上: `max-w-64` (256px)。表は全幅なので余裕がある
                      通常の氏名の実測最大は 142px ("Christopher Anderson") なので、
                      通常時は省略されない。
                      `title` で全文を残す。`aria-label` は付けない — CSS の
                      クリップは DOM のテキストを変えないので支援技術には全文が
                      読まれており、同じ文字列を aria-label で上書きするのは冗長。 */}
                  <span
                    className="block truncate font-medium text-gray-900 max-w-40 sm:max-w-64"
                    title={row.displayName}
                  >
                    {row.displayName}
                  </span>
                  {/* スマホ幅だけ: 大会・日付を名前の下に添える (sm 以上は右の列に出す) */}
                  <span className="mt-0.5 block max-w-40 truncate text-xs text-gray-500 sm:hidden">
                    {competitionLabel} · {dateLabel}
                  </span>
                </td>
                <td className="py-2 px-2 text-right font-bold text-blue-700 tabular-nums">
                  {formatTimeBest(row.time)}
                </td>
                <td className="hidden py-2 px-2 text-gray-700 sm:table-cell">
                  <span className="line-clamp-2 wrap-break-word">{competitionLabel}</span>
                </td>
                <td className="hidden py-2 px-2 text-gray-500 whitespace-nowrap sm:table-cell">
                  {dateLabel}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** 1〜3位はメダルの色の丸、4位以下は数字だけ。数字そのもの (同着の順位) は変えない */
const MEDAL_CLASS: Record<number, string> = {
  1: "bg-amber-100 text-amber-800 ring-1 ring-amber-300",
  2: "bg-slate-100 text-slate-700 ring-1 ring-slate-300",
  3: "bg-orange-100 text-orange-800 ring-1 ring-orange-300",
};

export function RankBadge({ rank }: { rank: number }) {
  const medal = MEDAL_CLASS[rank];
  return (
    <span
      className={`inline-flex h-7 w-7 items-center justify-center rounded-full text-sm font-semibold tabular-nums ${
        medal ?? "text-gray-700"
      }`}
    >
      {rank}
    </span>
  );
}
