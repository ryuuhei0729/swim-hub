"use client";

import React from "react";
import { useTranslations } from "next-intl";

/**
 * 長水路 / 短水路の印。同じ種目でもタイムの物差しが違うので、ひと目で分かるよう色を分ける
 * (mobile の apps/mobile/components/records/PoolBadge.tsx と同じ色)。
 * 長水路は藍、短水路は青緑。ベスト差のバッジ (青・橙・赤) と取り違えない色にしている
 */
export default function PoolBadge({ poolType }: { poolType: number }) {
  const t = useTranslations("common");
  const isLong = poolType !== 0;
  return (
    <span
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded px-1.5 py-px text-[11px] font-bold ${
        isLong ? "bg-indigo-100 text-indigo-800" : "bg-teal-100 text-teal-700"
      }`}
    >
      {isLong ? t("poolTypeLong") : t("poolTypeShort")}
    </span>
  );
}
