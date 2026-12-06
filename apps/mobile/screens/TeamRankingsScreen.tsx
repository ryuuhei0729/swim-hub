"use client";

import React, { useLayoutEffect, useState } from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useTranslation } from "react-i18next";
import { TeamRankings } from "@/components/teams/rankings";
import { WaPointsCompareModal } from "@/components/teams/wa-points-compare";
import { renderTeamSubScreenState } from "@/components/teams/TeamSubScreenState";
import { useAuth } from "@/contexts/AuthProvider";
import { useTeamAdminView } from "@/hooks/useTeamAdminView";
import { colors } from "@/constants/theme";
import type { MainStackParamList } from "@/navigation/types";

type RouteProps = RouteProp<MainStackParamList, "TeamRankings">;

/**
 * チーム内ランキング。チームタブ「その他」のカードから開く。
 * 「WAポイントで比較」(種目をまたいでメンバーを比べる、絞り込みとは別の機能) は
 * ヘッダーの右上に置く (2026-12-03 ユーザー指定。以前は絞り込みの上の最上段にあった)。
 * ランキングの読み込み中・エラーでも押せるよう、ランキング本体ではなく画面のヘッダーに置く
 */
export const TeamRankingsScreen: React.FC = () => {
  const { t } = useTranslation();
  const { supabase } = useAuth();
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>();
  const { teamId } = useRoute<RouteProps>().params;
  const { members, isLoading, error, refetch } = useTeamAdminView(teamId);
  const [isWaPointsOpen, setIsWaPointsOpen] = useState(false);

  // メンバーが読めるまでは比べる相手がいないので、右上のボタンは出さない
  const canCompare = members.length > 0;
  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: canCompare
        ? () => (
            <Pressable
              onPress={() => setIsWaPointsOpen(true)}
              hitSlop={8}
              style={styles.headerButton}
              accessibilityRole="button"
              accessibilityLabel={t("teams.waPointsCompare.buttonLabel")}
              testID="team-rankings-wa-points-button"
            >
              <Feather name="award" size={16} color={colors.primary} />
              <Text style={styles.headerButtonText}>
                {t("teams.waPointsCompare.headerButtonLabel")}
              </Text>
            </Pressable>
          )
        : undefined,
    });
  }, [navigation, canCompare, t]);

  const state = renderTeamSubScreenState({
    isLoading,
    hasData: members.length > 0,
    error,
    onRetry: () => void refetch(),
  });
  if (state) return state;

  return (
    <View style={styles.container}>
      <TeamRankings teamId={teamId} />
      {/* members は親の配列をそのまま渡す (詰め替え禁止。WaPointsCompareModal の props の docstring 参照) */}
      <WaPointsCompareModal
        visible={isWaPointsOpen}
        onClose={() => setIsWaPointsOpen(false)}
        members={members}
        supabase={supabase}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  headerButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 6,
    minHeight: 32,
  },
  headerButtonText: {
    fontSize: 15,
    fontWeight: "600",
    color: colors.primary,
  },
});
