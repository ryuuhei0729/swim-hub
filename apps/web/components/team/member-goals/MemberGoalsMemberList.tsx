"use client";

// =============================================================================
// 管理者「メンバーの目標」の左側: メンバー一覧 (名前で絞り込み + 各メンバーの進み具合)。
// 押したメンバーの目標を右側 (スマホ幅では次の画面) に出す。
// =============================================================================

import React, { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { MagnifyingGlassIcon } from "@heroicons/react/24/outline";
import type { MemberGoalsSummary } from "@apps/shared/utils/teamMemberGoalSummary";

export interface MemberGoalsListItem {
  userId: string;
  name: string;
  summary: MemberGoalsSummary;
}

interface MemberGoalsMemberListProps {
  items: readonly MemberGoalsListItem[];
  selectedId: string;
  onSelect: (userId: string) => void;
}

const DOT_CLASS = {
  active: "bg-blue-500",
  achieved: "bg-green-500",
  cancelled: "bg-gray-300",
  none: "bg-gray-300",
  error: "bg-red-400",
  loading: "bg-gray-200",
} as const;

export default function MemberGoalsMemberList({
  items,
  selectedId,
  onSelect,
}: MemberGoalsMemberListProps) {
  const t = useTranslations("teamMemberGoals");
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return items;
    return items.filter((item) => item.name.toLowerCase().includes(keyword));
  }, [items, query]);

  return (
    <div
      className="rounded-lg border border-gray-200 bg-white p-2"
      data-testid="member-goals-member-list"
    >
      <div className="relative">
        <MagnifyingGlassIcon
          className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400"
          aria-hidden="true"
        />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("list.searchPlaceholder")}
          aria-label={t("list.searchPlaceholder")}
          className="w-full rounded-md border border-gray-300 bg-white py-1.5 pl-8 pr-2 text-sm text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>

      {filtered.length === 0 ? (
        <p className="px-2 py-6 text-center text-xs text-gray-500">{t("list.noMatch")}</p>
      ) : (
        // 人数が多いと縦に長くなるので、md 以上 (右に詳細を並べるとき) はこの中だけをスクロールさせる
        <ul
          className="mt-2 space-y-0.5 md:max-h-[36rem] md:overflow-y-auto"
          aria-label={t("memberLabel")}
        >
          {filtered.map((item) => {
            const isSelected = item.userId === selectedId;
            const { summary } = item;
            return (
              <li key={item.userId}>
                <button
                  type="button"
                  onClick={() => onSelect(item.userId)}
                  aria-current={isSelected ? "true" : undefined}
                  data-testid={`member-goals-member-${item.userId}`}
                  className={`flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                    isSelected
                      ? "bg-blue-50 font-semibold text-gray-900"
                      : "text-gray-700 hover:bg-gray-50"
                  }`}
                >
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${DOT_CLASS[summary.kind]}`}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 truncate">{item.name}</span>
                  <SummaryLabel summary={summary} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** 名前の右に出す進み具合 (一番近い大会の目標で決める) */
function SummaryLabel({ summary }: { summary: MemberGoalsSummary }) {
  const t = useTranslations("teamMemberGoals");
  switch (summary.kind) {
    case "loading":
      return (
        <span className="h-3 w-8 shrink-0 animate-pulse rounded bg-gray-100" aria-hidden="true" />
      );
    case "error":
      return (
        <span className="shrink-0 text-xs font-normal text-red-600">{t("list.loadFailed")}</span>
      );
    case "none":
      return <span className="shrink-0 text-xs font-normal text-gray-400">{t("list.noGoal")}</span>;
    case "achieved":
      return (
        <span className="shrink-0 text-xs font-medium text-green-700">
          {t("status.goal.achieved")}
        </span>
      );
    case "cancelled":
      return (
        <span className="shrink-0 text-xs font-normal text-gray-500">
          {t("status.goal.cancelled")}
        </span>
      );
    case "active":
      return (
        <span className="shrink-0 text-xs font-normal text-gray-500 tabular-nums">
          {summary.progress === null
            ? t("list.goalCount", { count: summary.count })
            : `${summary.progress.toFixed(0)}%`}
        </span>
      );
  }
}
