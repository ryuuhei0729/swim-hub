"use client";

import React from "react";
import { View, Text, StyleSheet } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { PressableScale } from "@/components/ui/PressableScale";

interface RetryViewProps {
  message: string;
  onRetry: () => void;
}

/**
 * 読み込みに失敗したときの表示 (メッセージ + 再試行ボタン)。
 * ErrorView と違い通信エラーの文言への読み替え (i18n の本体の読み込み) を持たない。
 * ToDo・お知らせ画面のように、ナビゲーション統合テストで本物を組む画面で使う。
 */
export const RetryView: React.FC<RetryViewProps> = ({ message, onRetry }) => {
  const { t } = useTranslation();
  return (
    <View style={styles.container}>
      <Feather name="alert-triangle" size={48} color="#DC2626" />
      <Text style={styles.message}>{message}</Text>
      <PressableScale
        style={styles.button}
        onPress={onRetry}
        accessibilityRole="button"
      >
        <Text style={styles.buttonText}>{t("common.retry")}</Text>
      </PressableScale>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
    gap: 16,
  },
  message: {
    fontSize: 15,
    color: "#374151",
    textAlign: "center",
  },
  button: {
    backgroundColor: "#2563EB",
    borderRadius: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  buttonText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#FFFFFF",
  },
});
