import React from "react";
import { ScrollView, StyleSheet, RefreshControl } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AiConnectionsSettings } from "@/components/settings/AiConnectionsSettings";
import { useMcpGrants } from "@/hooks/useMcpGrants";
import { useSafeInsets } from "@/hooks/useSafeInsets";
import { usePullToRefresh } from "@/hooks/usePullToRefresh";
import { getSafeFooterPadding } from "@/utils/safeFooterPadding";
import { colors } from "@/constants/theme";

/**
 * アカウント > AI と連携
 * 連携中の AI アプリ (Claude・ChatGPT など) の確認と解除。Worker (apps/mcp) を直接呼ぶ。
 */
export const AiConnectionsScreen: React.FC = () => {
  const insets = useSafeInsets();
  const { loadState, grants, revokingId, revokeFailed, retry, refresh, revoke } = useMcpGrants();
  const { refreshing, handleRefresh } = usePullToRefresh(refresh);

  return (
    <SafeAreaView style={styles.container} edges={["left", "right"]}>
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: getSafeFooterPadding(32, insets.bottom) },
        ]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            colors={[colors.primary]}
            tintColor={colors.primary}
          />
        }
      >
        <AiConnectionsSettings
          loadState={loadState}
          grants={grants}
          revokingId={revokingId}
          revokeFailed={revokeFailed}
          onRetry={retry}
          onRevoke={revoke}
        />
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    gap: 16,
  },
});
