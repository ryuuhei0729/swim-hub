"use client";

// =============================================================================
// UpdateAvailableBanner - ダウンロード済みのアップデート (OTA) の適用を案内するバナー
// =============================================================================

import React from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { useSafeInsets } from "@/hooks/useSafeInsets";
import { useOtaUpdatePrompt, type UseOtaUpdatePromptOptions } from "@/hooks/useOtaUpdatePrompt";

interface UpdateAvailableBannerProps extends UseOtaUpdatePromptOptions {
  /** 画面のいちばん上に出すとき true (ノッチを避ける)。上に別のバナーがあるときは false */
  atTop?: boolean;
}

export const UpdateAvailableBanner: React.FC<UpdateAvailableBannerProps> = ({ atTop = true, ...options }) => {
  const insets = useSafeInsets();
  const { t } = useTranslation();
  const { visible, applying, apply, dismiss } = useOtaUpdatePrompt(options);

  if (!visible) return null;

  return (
    <View
      style={[styles.container, atTop && { paddingTop: Math.max(insets.top, 8) }]}
      accessibilityRole="alert"
    >
      <Feather name="download" size={14} color="#1E40AF" />
      <Text style={styles.text} numberOfLines={2}>
        {t("common.updateBanner.message")}
      </Text>
      <Pressable
        onPress={apply}
        disabled={applying}
        accessibilityRole="button"
        accessibilityLabel={t("common.updateBanner.actionLabel")}
        accessibilityState={{ disabled: applying, busy: applying }}
        style={({ pressed }) => [styles.action, pressed && styles.actionPressed]}
        hitSlop={8}
      >
        {applying ? (
          <ActivityIndicator size="small" color="#FFFFFF" />
        ) : (
          <Text style={styles.actionText}>{t("common.updateBanner.action")}</Text>
        )}
      </Pressable>
      <Pressable
        onPress={dismiss}
        disabled={applying}
        accessibilityRole="button"
        accessibilityLabel={t("common.updateBanner.dismissLabel")}
        hitSlop={8}
      >
        <Feather name="x" size={16} color="#1E40AF" />
      </Pressable>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    backgroundColor: "#EFF6FF",
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: "#BFDBFE",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  text: {
    flex: 1,
    fontSize: 13,
    color: "#1E40AF",
    fontWeight: "500",
  },
  action: {
    backgroundColor: "#2563EB",
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    minWidth: 64,
    alignItems: "center",
  },
  actionPressed: {
    opacity: 0.8,
  },
  actionText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "600",
  },
});
