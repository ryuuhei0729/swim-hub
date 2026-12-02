"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { ArrowLeftIcon } from "@heroicons/react/24/outline";

/**
 * 「その他」から開く画面 (ランキング・メンバーの目標) の見出しの左に置く「戻る」。
 * 見出しを二重にしないため、TeamSubScreenView の「← 戻る 〇〇」の帯の代わりに使う。
 * testid は帯の戻るボタンと同じ (どちらの画面でも同じ手順で戻れる)
 */
export default function SubScreenBackButton({ onBack }: { onBack: () => void }) {
  const tCommon = useTranslations("common");
  return (
    <button
      type="button"
      onClick={onBack}
      aria-label={tCommon("back")}
      title={tCommon("back")}
      data-testid="team-sub-screen-back"
      className="-ml-2 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-gray-600 hover:bg-gray-100 hover:text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
    >
      <ArrowLeftIcon className="h-5 w-5" aria-hidden="true" />
    </button>
  );
}
