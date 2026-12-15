import React from "react";
import { View, Text, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import type { PasswordChecks } from "@swim-hub/shared/utils/validators";

const ITEMS: { key: keyof PasswordChecks; labelKey: string }[] = [
  { key: "minLength", labelKey: "auth.passwordRequirements.minLength" },
  { key: "lowercase", labelKey: "auth.passwordRequirements.lowercase" },
  { key: "uppercase", labelKey: "auth.passwordRequirements.uppercase" },
  { key: "digit", labelKey: "auth.passwordRequirements.digit" },
  { key: "symbol", labelKey: "auth.passwordRequirements.symbol" },
];

/** パスワードの条件チェックリスト (新規登録・パスワード変更で共通) */
export const PasswordRequirementsList: React.FC<{ checks: PasswordChecks }> = ({ checks }) => {
  const { t } = useTranslation();
  return (
    <View style={styles.requirements}>
      <Text style={styles.requirementsTitle}>{t("auth.passwordRequirements.title")}</Text>
      {ITEMS.map(({ key, labelKey }) => {
        const met = checks[key];
        return (
          <View key={key} style={styles.requirementRow}>
            <Ionicons
              name={met ? "checkmark-circle" : "ellipse-outline"}
              size={14}
              color={met ? "#10B981" : "#9CA3AF"}
            />
            <Text style={[styles.requirementText, met && styles.requirementTextMet]}>
              {t(labelKey)}
            </Text>
          </View>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  requirements: {
    marginTop: 8,
    gap: 4,
  },
  requirementsTitle: {
    fontSize: 12,
    color: "#6B7280",
    fontWeight: "500",
    marginBottom: 2,
  },
  requirementRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  requirementText: {
    fontSize: 12,
    color: "#9CA3AF",
  },
  requirementTextMet: {
    color: "#10B981",
  },
});
