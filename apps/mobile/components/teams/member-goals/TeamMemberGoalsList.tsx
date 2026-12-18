"use client";

// =============================================================================
// 管理者「メンバーの目標」のメンバー一覧 (web の案C と同じ考え方)。
//   - 名前で絞り込める
//   - 各メンバーの右に、一番近い大会の目標の進み具合 (マイルストーン達成率 % / 達成 / 未設定) を出す
//   - 押すとそのメンバーの詳細 (TeamMemberGoalDetail) の画面へ進む
// 進み具合のため全員分の目標を `useTeamMembersGoalsQueries` で取る (キーは詳細と共通なので、
// 詳細を開いたときは取り直さない)。
// =============================================================================

import React, { useMemo, useState } from "react";
import { View, Text, TextInput, ScrollView, Pressable, Platform, StyleSheet } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/contexts/AuthProvider";
import { useTeamMembersGoalsQueries } from "@apps/shared/hooks/queries/teamMemberGoals";
import { excludeNonSwimmers } from "@apps/shared/utils/swimmerFilter";
import {
  summarizeMemberGoals,
  type MemberGoalsSummary,
} from "@apps/shared/utils/teamMemberGoalSummary";
import type { TeamMembershipWithUser } from "@swim-hub/shared/types";
import { colors } from "@/constants/theme";
import { useSafeInsets } from "@/hooks/useSafeInsets";
import { getAutoAdjustedFooterPadding } from "@/utils/safeFooterPadding";

export interface TeamMemberGoalsListProps {
  teamId: string;
  members: TeamMembershipWithUser[];
  onSelect: (member: { userId: string; name: string }) => void;
}

const DOT_COLOR: Record<MemberGoalsSummary["kind"], string> = {
  active: "#3B82F6",
  achieved: "#22C55E",
  cancelled: "#D1D5DB",
  none: "#D1D5DB",
  error: "#F87171",
  loading: "#E5E7EB",
};

export const TeamMemberGoalsList: React.FC<TeamMemberGoalsListProps> = ({
  teamId,
  members,
  onSelect,
}) => {
  const { t } = useTranslation();
  const insets = useSafeInsets();
  const { supabase } = useAuth();
  const [query, setQuery] = useState("");

  // 候補: 承認済み・アクティブな泳者だけ (以前の選択チップと同じ条件)
  const candidates = useMemo(
    () =>
      excludeNonSwimmers(members.filter((m) => m.status === "approved" && m.is_active === true)),
    [members],
  );
  const candidateIds = useMemo(() => candidates.map((m) => m.user_id), [candidates]);
  const goalsQueries = useTeamMembersGoalsQueries(supabase, teamId, candidateIds);

  const items = candidates.map((member, index) => {
    const goalsQuery = goalsQueries[index];
    return {
      userId: member.user_id,
      name: member.users.name || t("teams.mobile.unnamedMember"),
      summary: goalsQuery ? summarizeMemberGoals(goalsQuery) : ({ kind: "loading" } as const),
    };
  });
  const keyword = query.trim().toLowerCase();
  const filtered = keyword
    ? items.filter((item) => item.name.toLowerCase().includes(keyword))
    : items;

  const summaryLabel = (summary: MemberGoalsSummary): string => {
    switch (summary.kind) {
      case "loading":
        return "";
      case "error":
        return t("teamMemberGoals.list.loadFailed");
      case "none":
        return t("teamMemberGoals.list.noGoal");
      case "achieved":
        return t("teamMemberGoals.status.goal.achieved");
      case "cancelled":
        return t("teamMemberGoals.status.goal.cancelled");
      case "active":
        return summary.progress === null
          ? t("teamMemberGoals.list.goalCount", { count: summary.count })
          : `${summary.progress.toFixed(0)}%`;
    }
  };

  if (candidates.length === 0) {
    return (
      <View style={styles.center}>
        <Text style={styles.hint}>{t("teamMemberGoals.noSelectableMembers")}</Text>
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[
        styles.content,
        { paddingBottom: getAutoAdjustedFooterPadding(32, insets.bottom, Platform.OS) },
      ]}
      // iOS は OS に下端の余白を足させる。Android は edge-to-edge でナビゲーションバーの背後まで描かれるので、末尾に inset 分の余白を自分で足す
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.searchBox}>
        <Feather name="search" size={15} color="#9CA3AF" />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t("teamMemberGoals.list.searchPlaceholder")}
          placeholderTextColor="#9CA3AF"
          accessibilityLabel={t("teamMemberGoals.list.searchPlaceholder")}
          style={styles.searchInput}
          autoCorrect={false}
          autoCapitalize="none"
          clearButtonMode="while-editing"
          testID="member-goals-search"
        />
      </View>
      <Text style={styles.note}>{t("teamMemberGoals.snapshotNote")}</Text>

      {filtered.length === 0 ? (
        <Text style={styles.hint}>{t("teamMemberGoals.list.noMatch")}</Text>
      ) : (
        <View style={styles.list} accessibilityLabel={t("teamMemberGoals.memberLabel")}>
          {filtered.map((item, index) => {
            const label = summaryLabel(item.summary);
            return (
              <Pressable
                key={item.userId}
                style={({ pressed }) => [
                  styles.row,
                  index < filtered.length - 1 && styles.rowDivider,
                  pressed && styles.rowPressed,
                ]}
                onPress={() => onSelect({ userId: item.userId, name: item.name })}
                accessibilityRole="button"
                accessibilityLabel={label ? `${item.name} ${label}` : item.name}
                testID={`member-goals-member-${item.userId}`}
              >
                <View style={[styles.dot, { backgroundColor: DOT_COLOR[item.summary.kind] }]} />
                <Text style={styles.name} numberOfLines={1}>
                  {item.name}
                </Text>
                {item.summary.kind === "loading" ? (
                  <View style={styles.skeleton} />
                ) : (
                  <Text
                    style={[
                      styles.value,
                      item.summary.kind === "achieved" && styles.valueAchieved,
                      item.summary.kind === "error" && styles.valueError,
                    ]}
                  >
                    {label}
                  </Text>
                )}
                <Feather name="chevron-right" size={16} color="#9CA3AF" />
              </Pressable>
            );
          })}
        </View>
      )}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: { padding: 16, gap: 10 },
  center: { alignItems: "center", padding: 24 },
  hint: { fontSize: 13, color: colors.textSecondary, textAlign: "center", paddingVertical: 16 },
  note: { fontSize: 12, color: colors.textSecondary },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#D1D5DB",
    backgroundColor: colors.surface,
  },
  searchInput: { flex: 1, paddingVertical: 9, fontSize: 15, color: colors.textPrimary },
  list: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    overflow: "hidden",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 13,
    backgroundColor: colors.surface,
  },
  rowDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  rowPressed: { backgroundColor: "#F9FAFB" },
  dot: { width: 8, height: 8, borderRadius: 4 },
  name: { flex: 1, fontSize: 15, color: colors.textPrimary },
  value: { fontSize: 13, color: colors.textSecondary, fontVariant: ["tabular-nums"] },
  valueAchieved: { color: "#15803D", fontWeight: "600" },
  valueError: { color: "#DC2626" },
  skeleton: { width: 32, height: 10, borderRadius: 4, backgroundColor: "#F3F4F6" },
});
