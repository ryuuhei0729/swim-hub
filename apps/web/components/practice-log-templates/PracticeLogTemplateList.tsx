"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import { createBrowserClient } from "@supabase/ssr";
import { PlusIcon } from "@heroicons/react/24/outline";
import Button from "@/components/ui/Button";
import {
  usePracticeLogTemplatesQuery,
  usePracticeLogTemplateCountQuery,
  useDeletePracticeLogTemplateMutation,
  useTogglePracticeLogTemplateFavoriteMutation,
} from "@swim-hub/shared/hooks";
import { PRACTICE_LOG_TEMPLATE_LIMIT } from "@swim-hub/shared/constants/premium";
import { PracticeLogTemplateCard } from "./PracticeLogTemplateCard";
import type { PracticeLogTemplate } from "@swim-hub/shared/types";


interface PracticeLogTemplateListProps {
  onCreateNew: () => void;
  onEdit: (template: PracticeLogTemplate) => void;
}

export function PracticeLogTemplateList({ onCreateNew, onEdit }: PracticeLogTemplateListProps) {
  const t = useTranslations("practiceLogTemplates");
  const supabase = createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  );

  const { data: templates, isLoading, error } = usePracticeLogTemplatesQuery(supabase);
  const { data: count } = usePracticeLogTemplateCountQuery(supabase);
  const deleteMutation = useDeletePracticeLogTemplateMutation(supabase);
  const toggleFavoriteMutation = useTogglePracticeLogTemplateFavoriteMutation(supabase);

  const handleToggleFavorite = useCallback(
    (templateId: string) => {
      toggleFavoriteMutation.mutate(templateId);
    },
    [toggleFavoriteMutation],
  );

  const handleDelete = useCallback(
    (templateId: string) => {
      deleteMutation.mutate(templateId);
    },
    [deleteMutation],
  );

  // お気に入りとそれ以外を分離
  const favoriteTemplates = templates?.filter((t) => t.is_favorite) || [];
  const otherTemplates = templates?.filter((t) => !t.is_favorite) || [];

  const isAtLimit = (count || 0) >= PRACTICE_LOG_TEMPLATE_LIMIT;

  if (isLoading) {
    return (
      <div className="animate-pulse space-y-4">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-24 bg-gray-200 rounded-lg" />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="text-center py-8 text-red-600">{t("list.loadError")}</div>
    );
  }

  return (
    <div className="space-y-6">
      {/* ヘッダー */}
      <div className="flex items-center justify-between">
        <p className="text-sm text-gray-600">
          {t("list.savedCount", { count: count || 0, max: PRACTICE_LOG_TEMPLATE_LIMIT })}
        </p>
      </div>

      {/* テンプレートがない場合 */}
      {templates?.length === 0 && (
        <div className="text-center py-12 bg-gray-50 rounded-lg">
          <p className="text-gray-500 mb-4">{t("list.emptyText")}</p>
          <Button
            type="button"
            onClick={onCreateNew}
            className="inline-flex items-center gap-2"
          >
            <PlusIcon className="h-5 w-5" />
            {t("list.emptyCreateButton")}
          </Button>
        </div>
      )}

      {/* お気に入りテンプレート */}
      {favoriteTemplates.length > 0 && (
        <section>
          <h2 className="text-sm font-medium text-gray-500 mb-3 flex items-center gap-1">
            {t("list.favoritesTitle")}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {favoriteTemplates.map((template) => (
              <PracticeLogTemplateCard
                key={template.id}
                template={template}
                onToggleFavorite={handleToggleFavorite}
                onDelete={handleDelete}
                onEdit={onEdit}
                isLoading={toggleFavoriteMutation.isPending || deleteMutation.isPending}
              />
            ))}
          </div>
        </section>
      )}

      {/* その他のテンプレート */}
      {otherTemplates.length > 0 && (
        <section>
          {favoriteTemplates.length > 0 && (
            <h2 className="text-sm font-medium text-gray-500 mb-3">{t("list.allTemplatesTitle")}</h2>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            {otherTemplates.map((template) => (
              <PracticeLogTemplateCard
                key={template.id}
                template={template}
                onToggleFavorite={handleToggleFavorite}
                onDelete={handleDelete}
                onEdit={onEdit}
                isLoading={toggleFavoriteMutation.isPending || deleteMutation.isPending}
              />
            ))}
          </div>
        </section>
      )}

      {/* 新規作成ボタン（テンプレートがある場合） */}
      {templates && templates.length > 0 && (
        <button
          type="button"
          onClick={onCreateNew}
          disabled={isAtLimit}
          className={`w-full py-3 border-2 border-dashed rounded-lg flex items-center justify-center gap-2 transition-colors ${
            isAtLimit
              ? "border-gray-200 text-gray-400 cursor-not-allowed"
              : "border-gray-300 text-gray-600 hover:border-blue-500 hover:text-blue-600"
          }`}
        >
          <PlusIcon className="h-5 w-5" />
          {isAtLimit ? t("list.atLimitButton") : t("list.createNewButton")}
        </button>
      )}
    </div>
  );
}
