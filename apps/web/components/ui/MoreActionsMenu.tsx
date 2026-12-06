"use client";

// =============================================================================
// 詳細モーダルの見出し・1件ごとの右上に置く「…」メニュー。
// 編集 → 共有 → 削除の順に、出せる操作だけを渡す (呼び出し側で条件を判定する)。
// 出せる操作が 0 件なら「…」自体を出さない。
// =============================================================================

import React from "react";
import { useTranslations } from "next-intl";
import { EllipsisHorizontalIcon } from "@heroicons/react/24/outline";
import ActionMenu, { type ActionMenuItem } from "./ActionMenu";

interface MoreActionsMenuProps {
  items: readonly ActionMenuItem[];
  /** 小さい行 (練習メニュー・記録 1 件) 用。省略時は見出し用の大きさ */
  size?: "sm" | "md";
  testId?: string;
}

export default function MoreActionsMenu({ items, size = "md", testId }: MoreActionsMenuProps) {
  const tCommon = useTranslations("common");
  if (items.length === 0) return null;

  return (
    <ActionMenu
      items={items}
      label={tCommon("moreActions")}
      testId={testId}
      triggerClassName={`inline-flex items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
        size === "sm" ? "h-8 w-8" : "h-10 w-10"
      }`}
      trigger={<EllipsisHorizontalIcon className="h-5 w-5" aria-hidden="true" />}
    />
  );
}
