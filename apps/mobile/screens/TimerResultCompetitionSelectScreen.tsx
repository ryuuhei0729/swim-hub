import React, { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { format } from "date-fns";
import { Feather } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/contexts/AuthProvider";
import { LoadingSpinner } from "@/components/layout/LoadingSpinner";
import { ErrorView } from "@/components/layout/ErrorView";
import { colors, cardSurface } from "@/constants/theme";
import { useSafeInsets } from "@/hooks/useSafeInsets";
import { getSafeFooterPadding } from "@/utils/safeFooterPadding";
import { fetchTimerHandoffStatus } from "@/lib/timerHandoff/api";
import { loadCompetitionFormDraft } from "@/lib/timerHandoff/competitionFormDraft";
import { parseCompetitionFormDraftForm } from "@/lib/timerHandoff/competitionFormDraftForm";
import { resolveTimerResultLanding } from "@/lib/timerHandoff/resolveTimerResultLanding";
import { useCompetitionsListQuery } from "@apps/shared/hooks/queries/records";
import type { MainStackParamList } from "@/navigation/types";

type RouteProps = RouteProp<MainStackParamList, "TimerResultCompetitionSelect">;
type NavProp = NativeStackNavigationProp<MainStackParamList>;

/**
 * swimhub://timer-result/{handoffId} の行き先。
 * 状態 RPC で計測結果を確認し、
 *   - この requestId の下書きがある (#53) → 大会選択を挟まずに下書きから CompetitionTabForm を復元する
 *   - 下書きなしで ok → 記録を追加する大会を選ぶ (#51/#52)
 *   - ok 以外 → 状態ごとの文言を出して戻る
 */
export const TimerResultCompetitionSelectScreen: React.FC = () => {
  const { handoffId } = useRoute<RouteProps>().params;
  const navigation = useNavigation<NavProp>();
  const { supabase, user } = useAuth();
  const { t } = useTranslation();
  const insets = useSafeInsets();
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  // 確認は 1 回だけ行う (画面の再描画で、メッセージや遷移を二重に出さない)
  const startedRef = useRef(false);

  const competitionsQuery = useCompetitionsListQuery(supabase);

  const check = useCallback(async () => {
    if (!user) return;
    setFailed(false);
    try {
      const status = await fetchTimerHandoffStatus(supabase, handoffId);
      const storedDraft = await loadCompetitionFormDraft({ userId: user.id, requestId: handoffId });
      const draftForm = storedDraft ? parseCompetitionFormDraftForm(storedDraft.form) : null;
      const landing = resolveTimerResultLanding({
        handoffId,
        status,
        draft: storedDraft && draftForm ? storedDraft : null,
      });

      if (landing.kind === "select_competition") {
        setReady(true);
      } else if (landing.kind === "message") {
        Alert.alert(t("common.notice"), t(landing.messageKey), [
          { text: "OK", onPress: () => navigation.goBack() },
        ]);
      } else if (draftForm) {
        if (landing.messageKey) Alert.alert(t("common.notice"), t(landing.messageKey));
        // 計測に出たフォームがスタックに残っていれば、新しく開かずにそこへ戻る
        // (フォームが 2 つ重なると、保存で大会が二重に登録されうる)
        // (下書きの戻り先の書き直しが間に合わないことがあるので、params の requestId でも見分ける)
        const original = navigation
          .getState()
          .routes.filter((r) => r.name === "CompetitionTabForm")
          .at(-1);
        const originalParams = original?.params as
          | Partial<MainStackParamList["CompetitionTabForm"]>
          | undefined;
        const isOriginalForm =
          !!original &&
          ((!!draftForm.sourceRouteKey && original.key === draftForm.sourceRouteKey) ||
            originalParams?.timerDraftRequestId === handoffId);
        if (original && isOriginalForm) {
          navigation.popTo(
            "CompetitionTabForm",
            {
              ...(original.params as MainStackParamList["CompetitionTabForm"]),
              timerDraftRequestId: handoffId,
              // 前に反映した受け渡しが残らないよう、ok 以外では明示的に外す
              timerHandoffId: landing.applyHandoff ? handoffId : undefined,
            },
            { merge: true },
          );
          return;
        }
        navigation.replace("CompetitionTabForm", {
          competitionId: draftForm.competitionId ?? undefined,
          date: draftForm.date,
          teamId: draftForm.teamId ?? undefined,
          initialTab: "record",
          timerDraftRequestId: handoffId,
          ...(landing.applyHandoff ? { timerHandoffId: handoffId } : {}),
        });
      }
    } catch (error) {
      console.error("計測結果の確認エラー:", error);
      setFailed(true);
    }
  }, [user, supabase, handoffId, navigation, t]);

  useEffect(() => {
    if (startedRef.current || !user) return;
    startedRef.current = true;
    void check();
  }, [check, user]);

  const openForm = (params: { competitionId?: string; date: string }) => {
    navigation.replace("CompetitionTabForm", {
      ...params,
      initialTab: "record",
      timerHandoffId: handoffId,
    });
  };

  // 記録を追加できるのは今日 (端末の日付) までの大会。未来の大会は記録タブが出ない
  const today = format(new Date(), "yyyy-MM-dd");
  const selectableCompetitions = (competitionsQuery.data ?? []).filter((c) => c.date <= today);

  if (failed) {
    return (
      <ErrorView
        message={t("timerHandoff.select.loadFailed")}
        fullScreen
        onRetry={() => void check()}
      />
    );
  }

  if (!ready) return <LoadingSpinner fullScreen />;

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[
        styles.content,
        // 最後の大会が下端のナビゲーションバー (Android edge-to-edge) の背後に入らないようにする
        { paddingBottom: getSafeFooterPadding(16, insets.bottom) },
      ]}
    >
      <Text style={styles.heading}>{t("timerHandoff.select.heading")}</Text>
      <Pressable
        style={[styles.row, styles.newRow]}
        onPress={() => openForm({ date: format(new Date(), "yyyy-MM-dd") })}
        accessibilityRole="button"
        testID="timer-result-new-competition"
      >
        <Feather name="plus-circle" size={20} color={colors.primary} />
        <Text style={styles.newRowText}>{t("timerHandoff.select.newCompetition")}</Text>
      </Pressable>
      {competitionsQuery.isLoading && <LoadingSpinner size="small" />}
      {selectableCompetitions.map((competition) => (
        <Pressable
          key={competition.id}
          style={styles.row}
          onPress={() => openForm({ competitionId: competition.id, date: competition.date })}
          accessibilityRole="button"
          testID={`timer-result-competition-${competition.id}`}
        >
          <View style={styles.rowBody}>
            <Text style={styles.rowTitle} numberOfLines={1}>
              {competition.title || t("timerHandoff.select.untitled")}
            </Text>
            <Text style={styles.rowSub} numberOfLines={1}>
              {[competition.date, competition.place].filter(Boolean).join("  ")}
            </Text>
          </View>
          <Feather name="chevron-right" size={20} color={colors.textSecondary} />
        </Pressable>
      ))}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: 16, gap: 12 },
  heading: { fontSize: 16, fontWeight: "600", color: colors.textPrimary },
  row: {
    ...cardSurface,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 14,
  },
  newRow: { borderColor: colors.primary },
  newRowText: { fontSize: 15, fontWeight: "600", color: colors.primary },
  rowBody: { flex: 1, gap: 2 },
  rowTitle: { fontSize: 15, fontWeight: "600", color: colors.textPrimary },
  rowSub: { fontSize: 13, color: colors.textSecondary },
});
