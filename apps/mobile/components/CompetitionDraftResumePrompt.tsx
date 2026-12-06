import { useEffect, useRef } from "react";
import { Alert } from "react-native";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/contexts/AuthProvider";
import {
  clearCompetitionFormDraft,
  loadCompetitionFormDraft,
} from "@/lib/timerHandoff/competitionFormDraft";
import { parseCompetitionFormDraftForm } from "@/lib/timerHandoff/competitionFormDraftForm";
import type { MainStackParamList } from "@/navigation/types";

interface Props {
  /** 処理待ちの timer-result リンクがあるか (あれば、リンクの処理が復元を兼ねるので聞かない) */
  hasPendingTimerResultLink: boolean;
  /** 「続きから入力」で CompetitionTabForm を下書きから復元して開く */
  onResume: (params: MainStackParamList["CompetitionTabForm"]) => void;
}

/**
 * アプリを起動したとき、SwimHub Timer で計測に出る前の下書きが残っていれば、続きから入力するか聞く。
 * MainStack を表示できる状態 (ログイン済み・オンボーディング完了・保護者でない) になって最初の 1 回だけ。
 * 画面は描かない (null を返す)。
 */
export function CompetitionDraftResumePrompt({
  hasPendingTimerResultLink,
  onResume,
}: Props): null {
  const { t } = useTranslation();
  const { user, loading, onboardingCompleted, isGuardian } = useAuth();
  const askedRef = useRef(false);
  const canShowMain = !loading && !!user && onboardingCompleted === true && isGuardian === false;

  useEffect(() => {
    if (!canShowMain || !user || askedRef.current) return;
    askedRef.current = true;
    if (hasPendingTimerResultLink) return;

    const ask = async () => {
      const draft = await loadCompetitionFormDraft({ userId: user.id });
      const form = draft ? parseCompetitionFormDraftForm(draft.form) : null;
      if (!draft || !form) return;
      Alert.alert(t("common.notice"), t("timerHandoff.draft.resumePrompt"), [
        {
          text: t("timerHandoff.draft.discard"),
          style: "destructive",
          onPress: () => void clearCompetitionFormDraft(),
        },
        {
          text: t("timerHandoff.draft.resume"),
          onPress: () =>
            onResume({
              competitionId: form.competitionId ?? undefined,
              date: form.date,
              teamId: form.teamId ?? undefined,
              initialTab: "record",
              timerDraftRequestId: draft.requestId,
            }),
        },
      ]);
    };
    ask().catch((error) => console.error("下書きの確認エラー:", error));
  }, [canShowMain, user, hasPendingTimerResultLink, onResume, t]);

  return null;
}
