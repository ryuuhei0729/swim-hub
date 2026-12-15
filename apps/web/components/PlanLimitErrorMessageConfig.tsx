"use client";

import { useEffect } from "react";
import { useTranslations } from "next-intl";
import { configurePlanLimitErrorMessage, configureUserFacingErrorMessage } from "@apps/shared/utils/userFacingError";
import { FREE_PLAN_LIMITS, PRACTICE_LOG_TEMPLATE_LIMIT } from "@apps/shared/constants/premium";

/**
 * DB のトリガが Free の件数上限 (練習タイム 18 件・スプリット 3 件・テンプレート 10 件) で保存を拒否したとき、
 * toUserFacingMessage が汎用の失敗文言ではなく上限の文言を返すように登録する。
 * 判別は packages/shared/utils/planLimitError.ts。あわせて UserFacingError のコード → 各言語の文言の引き当ても登録する。何も描画しない。
 */
export default function PlanLimitErrorMessageConfig() {
  const t = useTranslations("forms.premium");
  const tTemplates = useTranslations("practiceLogTemplates");
  const tUserFacing = useTranslations("errors.userFacing");
  useEffect(() => {
    configurePlanLimitErrorMessage((kind) => {
      switch (kind) {
        case "practice_times":
          return t("practiceTimeLimit", { limit: FREE_PLAN_LIMITS.PRACTICE_TIMES_PER_LOG });
        case "split_times":
          return t("splitTimeLimit", { limit: FREE_PLAN_LIMITS.SPLIT_TIMES_PER_RECORD });
        case "practice_log_templates":
          return tTemplates("limitReached", { limit: PRACTICE_LOG_TEMPLATE_LIMIT });
      }
    });
    return () => configurePlanLimitErrorMessage(null);
  }, [t, tTemplates]);

  // UserFacingError のコード (参加・権限・お知らせなど) を表示言語の文言に引き当てる
  useEffect(() => {
    configureUserFacingErrorMessage((code) => (tUserFacing.has(code) ? tUserFacing(code) : null));
    return () => configureUserFacingErrorMessage(null);
  }, [tUserFacing]);
  return null;
}
