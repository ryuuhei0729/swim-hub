"use client";

// =============================================================================
// 管理者「メンバーの目標」の詳細: 選んだメンバー1人の フォーカスポイント・大会目標・
// マイルストーンを読み取り専用で出す。メンバー一覧 (TeamMemberGoalsList) から画面遷移で開く。
// 書き込み系 API・達成判定は一切呼ばない。
// =============================================================================

import React, { useMemo } from "react";
import { View, Text, ScrollView, Pressable, Platform, StyleSheet, ActivityIndicator } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/contexts/AuthProvider";
import { useSafeInsets } from "@/hooks/useSafeInsets";
import { getAutoAdjustedFooterPadding } from "@/utils/safeFooterPadding";
import { localizedStyleName } from "@/utils/styleName";
import { StyleAPI } from "@apps/shared/api/styles";
import { styleKeys } from "@apps/shared/hooks/queries/keys";
import { useTeamMemberGoalsQuery } from "@apps/shared/hooks/queries/teamMemberGoals";
import { selectVisibleMemberGoals } from "@apps/shared/utils/teamMemberGoalSummary";
import { toUserFacingMessage } from "@apps/shared/utils/userFacingError";
import type { TeamMemberGoal } from "@swim-hub/shared/types";
import { TeamMemberGoalCard } from "./TeamMemberGoalCard";
import { TeamMemberFocusPoints } from "./TeamMemberFocusPoints";

interface TeamMemberGoalDetailProps {
  teamId: string;
  memberId: string;
}

type SectionKey = "upcoming" | "noCompetition";

function sectionOf(goal: TeamMemberGoal): SectionKey {
  return goal.competition_date === null ? "noCompetition" : "upcoming";
}

const SECTION_ORDER: readonly SectionKey[] = ["upcoming", "noCompetition"];

export const TeamMemberGoalDetail: React.FC<TeamMemberGoalDetailProps> = ({ teamId, memberId }) => {
  const { t } = useTranslation();
  const insets = useSafeInsets();
  const { supabase } = useAuth();

  // 一覧と同じキーなので、一覧で取得済みならキャッシュをそのまま使う (取り直さない)
  const goalsQuery = useTeamMemberGoalsQuery(supabase, teamId, memberId);
  const stylesQuery = useQuery({
    queryKey: styleKeys.list(),
    queryFn: () => new StyleAPI(supabase).getStyles(),
    staleTime: 24 * 60 * 60 * 1000,
  });
  const stylesById = useMemo(
    () => new Map((stylesQuery.data ?? []).map((s) => [s.id, s])),
    [stylesQuery.data],
  );

  // 大会が終わった目標は出さない (本人の目標画面と同じ。複数日開催は終了日で判定)
  const visibleGoals = useMemo(
    () => selectVisibleMemberGoals(goalsQuery.data ?? []),
    [goalsQuery.data],
  );

  const sections = useMemo(
    () =>
      SECTION_ORDER.map((key) => ({
        key,
        goals: visibleGoals.filter((g) => sectionOf(g) === key),
      })).filter((s) => s.goals.length > 0),
    [visibleGoals],
  );

  const renderBody = () => {
    if (goalsQuery.isError) {
      return (
        <View style={styles.center}>
          <Feather name="alert-circle" size={40} color="#DC2626" />
          <Text style={styles.errorText}>
            {toUserFacingMessage(goalsQuery.error, t("teamMemberGoals.loadError"))}
          </Text>
          <Pressable
            style={styles.retryButton}
            onPress={() => goalsQuery.refetch()}
            accessibilityRole="button"
          >
            <Text style={styles.retryText}>{t("teamMemberGoals.retry")}</Text>
          </Pressable>
        </View>
      );
    }
    // 取得中 (data がまだ無い) はスピナー。前のメンバーの目標は出さない
    if (goalsQuery.data === undefined) {
      return (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#2563EB" />
          <Text style={styles.hint}>{t("common.loading")}</Text>
        </View>
      );
    }
    if (visibleGoals.length === 0) {
      return (
        <View style={styles.center}>
          <Text style={styles.emptyTitle}>{t("teamMemberGoals.empty")}</Text>
          <Text style={styles.hint}>{t("teamMemberGoals.emptyDesc")}</Text>
        </View>
      );
    }
    return (
      <View style={styles.sections}>
        {sections.map((section) => (
          <View key={section.key} style={styles.section}>
            <Text style={styles.sectionTitle}>{t(`teamMemberGoals.section.${section.key}`)}</Text>
            {section.goals.map((goal) => {
              const style = stylesById.get(goal.style_id);
              return (
                <TeamMemberGoalCard
                  key={goal.id}
                  goal={goal}
                  styleName={style ? localizedStyleName(style, t) : t("goals.list.styleFallback")}
                />
              );
            })}
          </View>
        ))}
      </View>
    );
  };

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[
        styles.content,
        { paddingBottom: getAutoAdjustedFooterPadding(32, insets.bottom, Platform.OS) },
      ]}
      // iOS は OS に下端の余白を足させる。Android は edge-to-edge でナビゲーションバーの背後まで描かれるので、末尾に inset 分の余白を自分で足す
      contentInsetAdjustmentBehavior="automatic"
    >
      <Text style={styles.note}>{t("teamMemberGoals.snapshotNote")}</Text>
      {/* 大会目標の上に、そのメンバーのフォーカスポイント (泳ぎで意識していること) を出す */}
      <TeamMemberFocusPoints teamId={teamId} memberId={memberId} />
      {renderBody()}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: { padding: 16, gap: 12 },
  hint: { fontSize: 13, color: "#6B7280", textAlign: "center" },
  center: { alignItems: "center", padding: 24, gap: 12 },
  errorText: { fontSize: 14, color: "#DC2626", textAlign: "center", lineHeight: 20 },
  retryButton: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: "#2563EB",
  },
  retryText: { fontSize: 14, fontWeight: "600", color: "#FFFFFF" },
  emptyTitle: { fontSize: 15, fontWeight: "600", color: "#374151" },
  note: { fontSize: 12, color: "#6B7280" },
  sections: { gap: 16 },
  section: { gap: 10 },
  sectionTitle: { fontSize: 14, fontWeight: "700", color: "#111827" },
});
