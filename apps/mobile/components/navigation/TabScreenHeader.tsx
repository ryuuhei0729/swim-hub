"use client";

import React from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useTranslation } from "react-i18next";
import { useTodoItems } from "@/hooks/useTodoItems";
import { useNotificationsBadge } from "@/hooks/useNotificationsBadge";
import { formatBadgeCount } from "@/utils/formatBadgeCount";
import type { MainStackParamList } from "@/navigation/types";

const ALERT_RED = "#EF4444";

interface TabScreenHeaderProps {
  /** 左に出す画面名 (タブのラベルと同じ文言) */
  title: string;
}

/**
 * 5つのタブ共通のヘッダー。左に画面名、右に白いピル型の3連ボタン (お知らせ・ToDo・アカウント)。
 * 3ボタンは MainStack の Notifications / Todo / Account を右スライドで開く。
 * navigate なので、連打しても同じ画面は1つしか積まれない。
 */
export const TabScreenHeader: React.FC<TabScreenHeaderProps> = ({ title }) => {
  const { t } = useTranslation();
  const navigation =
    useNavigation<NativeStackNavigationProp<MainStackParamList>>();
  const { count } = useTodoItems();
  const { hasUnread } = useNotificationsBadge();
  const todoBadge = formatBadgeCount(count);

  return (
    <View style={styles.header}>
      <Text style={styles.title} numberOfLines={1} accessibilityRole="header">
        {title}
      </Text>
      <View style={styles.actions}>
        <Pressable
          testID="header-notifications"
          style={styles.action}
          onPress={() => navigation.navigate("Notifications")}
          accessibilityRole="button"
          accessibilityLabel={
            hasUnread
              ? t("navigation.mobile.header.notificationsUnreadAria")
              : t("navigation.mobile.header.notifications")
          }
        >
          <Feather name="bell" size={22} color="#1F2937" />
          {hasUnread && (
            <View testID="header-notifications-dot" style={styles.dot} />
          )}
        </Pressable>
        <Pressable
          testID="header-todo"
          style={styles.action}
          onPress={() => navigation.navigate("Todo")}
          accessibilityRole="button"
          accessibilityLabel={
            todoBadge
              ? `${t("navigation.mobile.header.todo")} (${t("navigation.mobile.header.todoBadgeAria", { count })})`
              : t("navigation.mobile.header.todo")
          }
        >
          <Feather name="check-square" size={22} color="#1F2937" />
          {todoBadge && (
            <View testID="header-todo-badge" style={styles.badge}>
              <Text style={styles.badgeText}>{todoBadge}</Text>
            </View>
          )}
        </Pressable>
        <Pressable
          testID="header-account"
          style={styles.action}
          onPress={() => navigation.navigate("Account")}
          accessibilityRole="button"
          accessibilityLabel={t("navigation.mobile.header.account")}
        >
          <Feather name="user" size={22} color="#1F2937" />
        </Pressable>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingLeft: 20,
    paddingRight: 16,
    paddingTop: 8,
    paddingBottom: 8,
    gap: 12,
  },
  title: {
    flexShrink: 1,
    fontSize: 28,
    fontWeight: "800",
    color: "#111827",
  },
  actions: {
    flexDirection: "row",
    backgroundColor: "#FFFFFF",
    borderRadius: 999,
    padding: 4,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    shadowColor: "#0F172A",
    shadowOpacity: 0.08,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  action: {
    width: 46,
    height: 42,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
  dot: {
    position: "absolute",
    top: 8,
    right: 12,
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: ALERT_RED,
    borderWidth: 1.5,
    borderColor: "#FFFFFF",
  },
  badge: {
    position: "absolute",
    top: 1,
    right: 0,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 5,
    borderRadius: 9,
    backgroundColor: ALERT_RED,
    borderWidth: 1.5,
    borderColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: {
    fontSize: 11,
    fontWeight: "700",
    color: "#FFFFFF",
    lineHeight: 13,
  },
});
