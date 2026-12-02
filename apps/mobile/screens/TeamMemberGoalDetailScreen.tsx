"use client";

import React from "react";
import { View, StyleSheet } from "react-native";
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import { TeamMemberGoalDetail } from "@/components/teams/member-goals/TeamMemberGoalDetail";
import {
  TeamAdminOnlyNotice,
  renderTeamSubScreenState,
} from "@/components/teams/TeamSubScreenState";
import { useTeamAdminView } from "@/hooks/useTeamAdminView";
import { colors } from "@/constants/theme";
import type { MainStackParamList } from "@/navigation/types";

type RouteProps = RouteProp<MainStackParamList, "TeamMemberGoalDetail">;

/**
 * メンバーの目標の詳細 (管理者ビュー専用)。メンバーの目標の一覧で押したメンバーを開く。
 * ヘッダーの見出しはメンバー名 (MainStack の options が route.params.memberName を使う)
 */
export const TeamMemberGoalDetailScreen: React.FC = () => {
  const { teamId, memberId } = useRoute<RouteProps>().params;
  const navigation = useNavigation();
  const { members, isLoading, error, refetch, effectiveIsAdminView } = useTeamAdminView(teamId);

  const state = renderTeamSubScreenState({
    isLoading,
    hasData: members.length > 0,
    error,
    onRetry: () => void refetch(),
  });
  if (state) return state;

  // 一覧と同じく管理者ビューのときだけ (開いている間に管理者ビューを外した場合も含む)
  if (!effectiveIsAdminView) {
    return <TeamAdminOnlyNotice onBack={() => navigation.goBack()} />;
  }

  return (
    <View style={styles.container}>
      <TeamMemberGoalDetail teamId={teamId} memberId={memberId} />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
});
