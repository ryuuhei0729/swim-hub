"use client";

import React, { useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { PlusIcon } from "@heroicons/react/24/outline";
import { useAuth } from "@/contexts";
import { FOCUS_POINT_MAX_ACTIVE } from "@apps/shared/constants/focusPoints";
import { splitFocusPoints, useFocusPointsQuery } from "@apps/shared/hooks/queries/focusPoints";
import type { FocusPoint } from "@apps/shared/types";
import { formatDate, type SupportedLocale } from "@apps/shared/utils/date";
import FocusPointFormModal from "./FocusPointFormModal";

interface FocusPointsCardProps {
  /** 身についたものの一覧も出す (目標ページ用。ダッシュボードでは出さない) */
  showMastered?: boolean;
  /**
   * 0件のときの案内を、1件あるときと同じ高さの1行にする (見出しの「＋ 追加」から追加する)。
   * ダッシュボード用 (2026-12-06 ユーザー指定)。横のベストタイム表がこのカードの列の高さに合わせて
   * 伸びるので、点線の枠・例文・大きなボタンの案内だと表まで縦に伸びて見づらいため
   */
  compactEmpty?: boolean;
}

const CARD_CLASS = "bg-white rounded-lg shadow p-4 sm:p-5";

/** 開いているフォーム。"create" = 新規作成、FocusPoint = その行の編集 */
type FormTarget = "create" | FocusPoint | null;

/**
 * フォーカスポイント (数字で測らない、泳ぎで意識すること) のカード。
 * ダッシュボードと目標ページの両方に置き、どちらからでも追加・編集できる。
 * 取り組み中は FOCUS_POINT_MAX_ACTIVE 個までで、埋まっている間は「＋ 追加」を出さない
 * (別の端末で増えていた場合は、保存時に DB の上限エラーをフォームに出す)。
 * 縦に場所を取らないよう、件数は出さず、取り組み中は詰めた箇条書きで並べる (メモは出さない)
 */
export default function FocusPointsCard({
  showMastered = false,
  compactEmpty = false,
}: FocusPointsCardProps) {
  const t = useTranslations("focusPoints");
  const locale = useLocale() as SupportedLocale;
  const { supabase, user } = useAuth();
  // isPending: まだデータが無い間 (クエリが無効のあいだも含む)。isLoading だと無効のとき false になり、
  // 読み込み前に「まだありません」の案内が一瞬出てしまう
  const { data, isPending, isError } = useFocusPointsQuery(supabase, user?.id);
  const { active, mastered } = useMemo(() => splitFocusPoints(data ?? []), [data]);

  const [formTarget, setFormTarget] = useState<FormTarget>(null);
  const isFull = active.length >= FOCUS_POINT_MAX_ACTIVE;

  const handleAdd = () => {
    if (isFull) return;
    setFormTarget("create");
  };

  const handleEdit = (point: FocusPoint) => setFormTarget(point);

  if (isPending && !isError) {
    return (
      <section className={CARD_CLASS} aria-busy="true">
        <div className="h-5 w-32 animate-pulse rounded bg-gray-200" />
        <div className="mt-4 h-16 animate-pulse rounded bg-gray-100" />
      </section>
    );
  }

  return (
    <section className={CARD_CLASS} aria-labelledby="focus-points-heading" data-testid="focus-points-card">
      <div className="flex items-center justify-between gap-3">
        <h2 id="focus-points-heading" className="text-base font-semibold text-gray-900">
          {t("title")}
        </h2>
        {!isError && (active.length > 0 || compactEmpty) && !isFull && (
          <button
            type="button"
            onClick={handleAdd}
            aria-label={t("addAria")}
            className="-my-2 -mr-2 min-h-11 rounded-md px-3 py-2 text-sm font-medium text-blue-600 hover:bg-blue-50"
          >
            {t("add")}
          </button>
        )}
      </div>

      {isError ? (
        <p className="mt-3 text-sm text-red-600">{t("loadError")}</p>
      ) : active.length === 0 && compactEmpty ? (
        // 取り組み中の箇条書き1行と同じ高さ・位置に、案内を灰色で出す
        <p className="mt-1 flex items-start gap-2 px-1 py-0.5" data-testid="focus-points-empty-compact">
          <span
            className="mt-[0.5rem] h-1.5 w-1.5 shrink-0 rounded-full border border-gray-300"
            aria-hidden="true"
          />
          <span className="min-w-0 text-sm leading-[1.375rem] text-gray-500 break-words">
            {t("emptyTitle")}
          </span>
        </p>
      ) : active.length === 0 ? (
        <div className="mt-3 rounded-lg border-2 border-dashed border-gray-200 p-4 text-center">
          <p className="text-sm font-semibold text-gray-900">{t("emptyTitle")}</p>
          <p className="mt-1 text-xs text-gray-500">{t("emptyDescription")}</p>
          <button
            type="button"
            onClick={handleAdd}
            className="mt-3 inline-flex items-center gap-1 rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
          >
            <PlusIcon className="h-4 w-4" aria-hidden="true" />
            {t("addAria")}
          </button>
        </div>
      ) : (
        // 行の間は詰めておく (2026-12-06 ユーザー指定。横のベストタイム表がこの列の高さに合わせて伸びるため)
        <ul className="mt-1">
          {active.map((point) => (
            <li key={point.id}>
              <button
                type="button"
                onClick={() => handleEdit(point)}
                aria-label={t("editAria", { title: point.title })}
                className="flex w-full items-start gap-2 rounded-md px-1 py-0.5 text-left hover:bg-gray-50"
              >
                <span
                  className="mt-[0.5rem] h-1.5 w-1.5 shrink-0 rounded-full bg-blue-600"
                  aria-hidden="true"
                />
                <span className="min-w-0 text-sm font-semibold leading-[1.375rem] text-gray-900 break-words">
                  {point.title}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {showMastered && !isError && mastered.length > 0 && (
        <details className="mt-3 border-t border-gray-100 pt-3">
          <summary className="cursor-pointer text-sm font-medium text-gray-700">
            {t("masteredTitle", { count: mastered.length })}
          </summary>
          <ul className="mt-2 divide-y divide-gray-100">
            {mastered.map((point) => (
              <li key={point.id}>
                <button
                  type="button"
                  onClick={() => handleEdit(point)}
                  aria-label={t("editAria", { title: point.title })}
                  className="w-full rounded-md px-1 py-2 text-left hover:bg-gray-50"
                >
                  <span className="block text-sm text-gray-800 break-words">{point.title}</span>
                  <span className="block text-xs text-gray-500">
                    {t("masteredOn", { date: formatDate(point.mastered_at, "numeric", locale) })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {formTarget !== null && (
        <FocusPointFormModal
          focusPoint={formTarget === "create" ? null : formTarget}
          onClose={() => setFormTarget(null)}
        />
      )}
    </section>
  );
}
