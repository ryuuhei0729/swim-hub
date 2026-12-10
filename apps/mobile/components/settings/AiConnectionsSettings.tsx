import React, { useCallback } from "react";
import { View, Text, StyleSheet, Pressable, Alert, Linking } from "react-native";
import { useTranslation } from "react-i18next";
import { formatDate } from "@apps/shared/utils/date";
import { cardSurface, colors } from "@/constants/theme";
import { useDateLocale } from "@/hooks/useDateLocale";
import type { McpGrant } from "@/lib/mcpGrants";
import type { McpGrantsLoadState } from "@/hooks/useMcpGrants";

/** 名前から決まる色 (Claude・ChatGPT 以外)。他社のロゴは使わず、頭文字に色を付ける */
const FALLBACK_COLORS = ["#2563eb", "#7c3aed", "#db2777", "#ea580c", "#0d9488", "#4f46e5", "#65a30d"] as const;

function iconColor(name: string | null): string {
  const normalized = (name ?? "").trim().toLowerCase();
  if (normalized.includes("claude")) return "#c96442";
  if (normalized.includes("chatgpt")) return "#10a37f";
  let hash = 0;
  for (const char of normalized) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return FALLBACK_COLORS[hash % FALLBACK_COLORS.length] ?? "#6b7280";
}

function initialOf(name: string | null): string {
  // ChatGPT は Claude と同じ「C」にならないよう「G」にする (色だけで見分けさせない)
  if ((name ?? "").trim().toLowerCase().includes("chatgpt")) return "G";
  const first = Array.from((name ?? "").trim())[0];
  return first ? first.toUpperCase() : "?";
}

interface Props {
  loadState: McpGrantsLoadState;
  grants: McpGrant[];
  revokingId: string | null;
  revokeFailed: boolean;
  onRetry: () => void;
  onRevoke: (grant: McpGrant) => void;
}

/** アカウント > AI と連携 の本体 (web の AiConnectionsSettings と同じ状態・文言) */
export const AiConnectionsSettings: React.FC<Props> = ({
  loadState,
  grants,
  revokingId,
  revokeFailed,
  onRetry,
  onRevoke,
}) => {
  const { t } = useTranslation();
  const locale = useDateLocale();

  const openGuide = useCallback(() => {
    void Linking.openURL(`https://swim-hub.app/${locale}/ai`).catch((error: unknown) => {
      console.error("AI 連携の説明ページを開けませんでした:", error);
    });
  }, [locale]);

  const displayName = (grant: McpGrant) => grant.client_name?.trim() || t("settings.aiConnections.unknownApp");

  const confirmRevoke = (grant: McpGrant) => {
    const name = displayName(grant);
    Alert.alert(
      t("settings.aiConnections.confirm.title", { name }),
      t("settings.aiConnections.confirm.message", { name }),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("settings.aiConnections.confirm.confirm"),
          style: "destructive",
          onPress: () => onRevoke(grant),
        },
      ],
    );
  };

  const renderBody = () => {
    if (loadState === "loading") {
      return (
        <View
          style={styles.list}
          accessibilityRole="progressbar"
          accessibilityLabel={t("settings.aiConnections.loading")}
          testID="ai-connections-loading"
        >
          {[0, 1].map((key) => (
            <View key={key} style={styles.item}>
              <View style={[styles.icon, styles.skeleton]} />
              <View style={styles.itemText}>
                <View style={[styles.skeleton, styles.skeletonName]} />
                <View style={[styles.skeleton, styles.skeletonDate]} />
              </View>
            </View>
          ))}
        </View>
      );
    }

    if (loadState === "error") {
      return (
        <View style={styles.center} accessibilityRole="alert" testID="ai-connections-error">
          <Text style={styles.errorText}>{t("settings.aiConnections.loadError")}</Text>
          <Pressable style={styles.secondaryButton} onPress={onRetry} accessibilityRole="button">
            <Text style={styles.secondaryButtonText}>{t("settings.aiConnections.retry")}</Text>
          </Pressable>
        </View>
      );
    }

    if (grants.length === 0) {
      return (
        <View style={styles.center} testID="ai-connections-empty">
          <Text style={styles.emptyTitle}>{t("settings.aiConnections.empty.title")}</Text>
          <Text style={styles.emptyDescription}>{t("settings.aiConnections.empty.description")}</Text>
          <Pressable onPress={openGuide} accessibilityRole="link" hitSlop={8}>
            <Text style={styles.link}>{t("settings.aiConnections.empty.link")}</Text>
          </Pressable>
        </View>
      );
    }

    return (
      <View style={styles.list} testID="ai-connections-list">
        {grants.map((grant) => {
          const name = displayName(grant);
          const connectedAt = formatDate(grant.created_at, "numeric", locale);
          const isRevoking = revokingId === grant.id;
          const disabled = revokingId !== null;
          return (
            <View key={grant.id} style={styles.item} testID={`ai-connection-${grant.id}`}>
              {/* 頭文字は飾り (アプリ名を隣に書いている)。読み上げない */}
              <View
                style={[styles.icon, { backgroundColor: iconColor(grant.client_name) }]}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              >
                <Text style={styles.iconText}>{initialOf(grant.client_name)}</Text>
              </View>
              <View style={styles.itemText}>
                <Text style={styles.name}>{name}</Text>
                {connectedAt !== "-" ? (
                  <Text style={styles.date}>{t("settings.aiConnections.connectedOn", { date: connectedAt })}</Text>
                ) : null}
              </View>
              <Pressable
                style={[styles.disconnectButton, disabled && styles.disabled]}
                onPress={() => confirmRevoke(grant)}
                disabled={disabled}
                accessibilityRole="button"
                accessibilityLabel={t("settings.aiConnections.disconnectAria", { name })}
                accessibilityState={{ disabled }}
              >
                <Text style={styles.disconnectText}>
                  {isRevoking ? t("settings.aiConnections.disconnecting") : t("settings.aiConnections.disconnect")}
                </Text>
              </Pressable>
            </View>
          );
        })}
      </View>
    );
  };

  return (
    <View style={styles.card}>
      <Text style={styles.description}>{t("settings.aiConnections.description")}</Text>
      {grants.length > 0 || loadState !== "ready" ? (
        <Pressable onPress={openGuide} accessibilityRole="link" hitSlop={8} style={styles.usageLink}>
          <Text style={styles.link}>{t("settings.aiConnections.usage")}</Text>
        </Pressable>
      ) : null}

      {revokeFailed ? (
        <View style={styles.revokeError} accessibilityRole="alert" testID="ai-connections-revoke-error">
          <Text style={styles.revokeErrorText}>{t("settings.aiConnections.revokeError")}</Text>
        </View>
      ) : null}

      {renderBody()}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    ...cardSurface,
    padding: 16,
  },
  description: {
    fontSize: 14,
    color: colors.textSecondary,
    lineHeight: 20,
    marginBottom: 8,
  },
  usageLink: {
    alignSelf: "flex-start",
    marginBottom: 12,
  },
  link: {
    fontSize: 14,
    color: colors.primary,
  },
  list: {
    gap: 10,
    marginTop: 4,
  },
  item: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    padding: 12,
  },
  icon: {
    width: 36,
    height: 36,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  iconText: {
    fontSize: 16,
    fontWeight: "700",
    color: "#FFFFFF",
  },
  itemText: {
    flex: 1,
    gap: 2,
  },
  name: {
    fontSize: 15,
    fontWeight: "600",
    color: colors.textPrimary,
  },
  date: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  disconnectButton: {
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    backgroundColor: colors.surface,
  },
  disconnectText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#DC2626",
  },
  disabled: {
    opacity: 0.5,
  },
  skeleton: {
    backgroundColor: "#E5E7EB",
  },
  skeletonName: {
    width: 96,
    height: 14,
    borderRadius: 4,
  },
  skeletonDate: {
    width: 128,
    height: 12,
    borderRadius: 4,
  },
  center: {
    alignItems: "center",
    gap: 8,
    paddingVertical: 16,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: "600",
    color: colors.textPrimary,
    textAlign: "center",
  },
  emptyDescription: {
    fontSize: 14,
    color: colors.textSecondary,
    textAlign: "center",
    lineHeight: 20,
  },
  errorText: {
    fontSize: 14,
    color: "#B91C1C",
    textAlign: "center",
  },
  secondaryButton: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    backgroundColor: colors.surface,
  },
  secondaryButtonText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#374151",
  },
  revokeError: {
    marginBottom: 12,
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#FECACA",
    backgroundColor: "#FEF2F2",
  },
  revokeErrorText: {
    fontSize: 14,
    color: "#B91C1C",
  },
});
