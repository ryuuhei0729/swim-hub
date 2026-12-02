"use client";

/**
 * チームの練習・大会の詳細シート (タイム一覧 / 記録一覧) に置く操作。
 * 予定タブのカードには操作を置かず、カードを押して開くこのシートから
 * 記録追加・代理入力・エントリー・編集・削除を行う。
 */
import React from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";

/** 練習系は緑、大会系は青 (カードのボタンと同じ色分け) */
const TONE_COLOR = {
  green: "#059669",
  blue: "#2563EB",
} as const;

export function SheetActionButton({
  icon,
  label,
  onPress,
  tone,
  testID,
}: {
  icon: React.ComponentProps<typeof Feather>["name"];
  label: string;
  onPress: () => void;
  tone: keyof typeof TONE_COLOR;
  testID?: string;
}) {
  const color = TONE_COLOR[tone];
  return (
    <Pressable
      style={({ pressed }) => [styles.actionButton, { borderColor: color }, pressed && styles.pressed]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
    >
      <Feather name={icon} size={14} color={color} />
      <Text style={[styles.actionButtonText, { color }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

/** シートの見出しの下に、操作ボタンを右寄せで横に並べる (入りきらなければ折り返す) */
export function SheetActionRow({ children }: { children: React.ReactNode }) {
  return <View style={styles.actionRow}>{children}</View>;
}

/** 管理者だけがシートの見出しに出す、練習・大会そのものの編集・削除 */
export function SheetAdminIcons({
  onEdit,
  onDelete,
  isDeleting,
  deleteDisabled,
}: {
  onEdit: () => void;
  onDelete: () => void;
  isDeleting: boolean;
  deleteDisabled: boolean;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.adminIcons}>
      <Pressable
        style={styles.iconButton}
        onPress={onEdit}
        accessibilityRole="button"
        accessibilityLabel={t("common.edit")}
        hitSlop={6}
      >
        <Feather name="edit-2" size={18} color="#2563EB" />
      </Pressable>
      <Pressable
        style={[styles.iconButton, deleteDisabled && styles.disabled]}
        onPress={onDelete}
        disabled={deleteDisabled}
        accessibilityRole="button"
        accessibilityLabel={t("common.delete")}
        accessibilityState={{ disabled: deleteDisabled, busy: isDeleting }}
        hitSlop={6}
      >
        {isDeleting ? (
          <ActivityIndicator size="small" color="#EF4444" />
        ) : (
          <Feather name="trash-2" size={18} color="#EF4444" />
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  actionRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#E5E7EB",
  },
  actionButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    backgroundColor: "#FFFFFF",
  },
  actionButtonText: {
    fontSize: 13,
    fontWeight: "600",
  },
  pressed: {
    opacity: 0.6,
  },
  adminIcons: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  iconButton: {
    padding: 6,
  },
  disabled: {
    opacity: 0.4,
  },
});
