import React, { useState } from "react";
import { View, Text, Pressable, ActivityIndicator, StyleSheet } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { Feather } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/contexts/AuthProvider";
import { LoginForm } from "@/components/auth/LoginForm";
import { SignupForm } from "@/components/auth/SignupForm";
import type { AuthStackParamList } from "@/navigation/types";

type Mode = "login" | "signup";

/**
 * メールで続ける画面。上部の「ログイン | 新規登録」で切り替える。
 * 描画するのは選んでいる側だけなので、パスワードとエラーは切り替えると消え、
 * メールアドレスだけをこの画面が持ち越す。
 */
export const EmailAuthScreen: React.FC = () => {
  const { isAuthenticated, loading } = useAuth();
  const navigation = useNavigation<NativeStackNavigationProp<AuthStackParamList>>();
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");

  if (loading || isAuthenticated) {
    return (
      <SafeAreaView style={styles.loadingContainer} edges={["top", "left", "right", "bottom"]}>
        <ActivityIndicator size="large" color="#2563EB" />
        {isAuthenticated && <Text style={styles.redirectingText}>{t("auth.redirecting")}</Text>}
      </SafeAreaView>
    );
  }

  const tabs: { value: Mode; label: string; testID: string }[] = [
    { value: "login", label: t("auth.emailAuth.tabLogin"), testID: "email-auth-tab-login" },
    { value: "signup", label: t("auth.emailAuth.tabSignup"), testID: "email-auth-tab-signup" },
  ];

  return (
    <SafeAreaView style={styles.container} edges={["top", "left", "right", "bottom"]}>
      <View style={styles.header}>
        <Pressable
          style={styles.backButton}
          onPress={() => navigation.goBack()}
          accessibilityRole="button"
          accessibilityLabel={t("common.back")}
        >
          <Feather name="arrow-left" size={24} color="#111827" />
        </Pressable>
      </View>

      <View style={styles.titleContainer}>
        <Text style={styles.title}>{t("auth.emailAuth.title")}</Text>
        <View style={styles.segment}>
          {tabs.map((tab) => {
            const selected = mode === tab.value;
            return (
              <Pressable
                key={tab.value}
                style={[styles.segmentItem, selected && styles.segmentItemSelected]}
                onPress={() => setMode(tab.value)}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                testID={tab.testID}
              >
                <Text style={[styles.segmentText, selected && styles.segmentTextSelected]}>
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {mode === "login" ? (
        <LoginForm embedded initialEmail={email} onEmailChange={setEmail} />
      ) : (
        <SignupForm
          initialEmail={email}
          onEmailChange={setEmail}
          onBackToLogin={() => setMode("login")}
        />
      )}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#EFF6FF",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  backButton: {
    padding: 8,
  },
  titleContainer: {
    paddingHorizontal: 24,
    maxWidth: 440,
    width: "100%",
    alignSelf: "center",
  },
  title: {
    fontSize: 28,
    fontWeight: "bold",
    color: "#111827",
    textAlign: "center",
    marginBottom: 16,
  },
  segment: {
    flexDirection: "row",
    backgroundColor: "#DBEAFE",
    borderRadius: 10,
    padding: 3,
  },
  segmentItem: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 8,
    borderRadius: 8,
  },
  segmentItemSelected: {
    backgroundColor: "#FFFFFF",
  },
  segmentText: {
    fontSize: 13,
    fontWeight: "500",
    color: "#6B7280",
  },
  segmentTextSelected: {
    color: "#2563EB",
    fontWeight: "700",
  },
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#EFF6FF",
  },
  redirectingText: {
    marginTop: 16,
    fontSize: 16,
    color: "#6B7280",
    fontWeight: "500",
  },
});
