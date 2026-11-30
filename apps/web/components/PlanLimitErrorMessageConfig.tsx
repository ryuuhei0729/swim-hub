"use client";

import { useEffect } from "react";
import { useTranslations } from "next-intl";
import { configurePlanLimitErrorMessage } from "@apps/shared/utils/userFacingError";
import { FREE_PLAN_LIMITS } from "@apps/shared/constants/premium";

/**
 * DB のトリガが Free の件数上限 (練習タイム 18 件・スプリット 3 件) で保存を拒否したとき、
 * toUserFacingMessage が汎用の失敗文言ではなく上限の文言を返すように登録する。
 * 判別は packages/shared/utils/planLimitError.ts。何も描画しない。
 */
export default function PlanLimitErrorMessageConfig() {
  const t = useTranslations("forms.premium");
  useEffect(() => {
    configurePlanLimitErrorMessage((kind) =>
      kind === "practice_times"
        ? t("practiceTimeLimit", { limit: FREE_PLAN_LIMITS.PRACTICE_TIMES_PER_LOG })
        : t("splitTimeLimit", { limit: FREE_PLAN_LIMITS.SPLIT_TIMES_PER_RECORD }),
    );
    return () => configurePlanLimitErrorMessage(null);
  }, [t]);
  return null;
}
