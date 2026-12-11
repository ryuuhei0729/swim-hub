import React, { useEffect, useState } from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import { Image } from "expo-image";
import { SafeAreaView } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { Feather } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import appIcon from "@/assets/icons/app-icon.png";
import { useGoogleAuth } from "@/hooks/useGoogleAuth";
import { useAppleAuth } from "@/hooks/useAppleAuth";
import { AppleLoginButton } from "@/components/auth/AppleLoginButton";
import { GoogleLoginButton } from "@/components/auth/GoogleLoginButton";
import { LastUsedBadge } from "@/components/auth/LastUsedBadge";
import { LegalAgreement } from "@/components/auth/LegalAgreement";
import { loadLastLoginMethod, type LoginMethod } from "@/lib/lastLoginMethod";
import type { AuthStackParamList } from "@/navigation/types";

/**
 * 未ログインの入口。Apple・Google・メールのどれで続けるかを選ぶ (新規登録とログインは選ばせない)。
 */
export const WelcomeScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<AuthStackParamList>>();
  const { t } = useTranslation();
  const {
    signInWithGoogle,
    loading: googleLoading,
    error: googleError,
    clearError: clearGoogleError,
  } = useGoogleAuth();
  const {
    signInWithApple,
    loading: appleLoading,
    error: appleError,
    clearError: clearAppleError,
    isAvailable: isAppleAvailable,
  } = useAppleAuth();
  const [lastLoginMethod, setLastLoginMethod] = useState<LoginMethod | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadLastLoginMethod().then((method) => {
      if (!cancelled) setLastLoginMethod(method);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const isLoading = googleLoading || appleLoading;
  const emailLabel = t("auth.entry.withEmail");

  // バッジは読み上げ対象外のため、該当ボタンの読み上げラベルに「直近で利用」を含める
  const a11yLabel = (method: LoginMethod, label: string) =>
    lastLoginMethod === method ? `${label}, ${t("auth.signin.lastUsed")}` : label;

  const handleApple = async () => {
    if (appleLoading) return;
    clearAppleError();
    await signInWithApple();
  };

  const handleGoogle = async () => {
    if (googleLoading) return;
    clearGoogleError();
    await signInWithGoogle();
  };

  const displayError = googleError || appleError;

  return (
    <SafeAreaView style={styles.container} edges={["top", "left", "right", "bottom"]}>
      {navigation.canGoBack() && (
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
      )}

      <View style={styles.content}>
        <View style={styles.logoContainer}>
          <Image source={appIcon} style={styles.logo} contentFit="contain" />
          <Text style={styles.title}>{t("auth.entry.title")}</Text>
          <Text style={styles.notice}>{t("auth.entry.crossAppNotice")}</Text>
        </View>

        {displayError && (
          <View style={styles.errorContainer}>
            <Text style={styles.errorText}>{displayError}</Text>
          </View>
        )}

        <View style={styles.buttonGroup}>
          {isAppleAvailable && (
            <View>
              <AppleLoginButton
                onPress={handleApple}
                loading={appleLoading}
                disabled={isLoading}
                label={t("auth.entry.withApple")}
                accessibilityLabel={a11yLabel("apple", t("auth.entry.withApple"))}
              />
              {lastLoginMethod === "apple" && <LastUsedBadge testID="login-last-used-apple" />}
            </View>
          )}

          <View>
            <GoogleLoginButton
              onPress={handleGoogle}
              loading={googleLoading}
              disabled={isLoading}
              label={t("auth.entry.withGoogle")}
              accessibilityLabel={a11yLabel("google", t("auth.entry.withGoogle"))}
            />
            {lastLoginMethod === "google" && <LastUsedBadge testID="login-last-used-google" />}
          </View>

          <View>
            <Pressable
              style={({ pressed }) => [
                styles.emailButton,
                isLoading && styles.buttonDisabled,
                pressed && !isLoading && styles.emailButtonPressed,
              ]}
              onPress={() => navigation.navigate("EmailAuth")}
              disabled={isLoading}
              accessibilityRole="button"
              accessibilityLabel={a11yLabel("email", emailLabel)}
              testID="login-email-method-button"
            >
              <View style={styles.emailButtonContent}>
                <Feather name="mail" size={20} color="#374151" />
                <Text style={styles.emailButtonText}>{emailLabel}</Text>
              </View>
            </Pressable>
            {lastLoginMethod === "email" && <LastUsedBadge testID="login-last-used-email" />}
          </View>
        </View>
      </View>

      <View style={styles.legalContainer}>
        <LegalAgreement />
      </View>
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
  content: {
    flex: 1,
    paddingHorizontal: 24,
    justifyContent: "center",
  },
  logoContainer: {
    alignItems: "center",
    gap: 12,
    marginBottom: 32,
  },
  logo: {
    width: 96,
    height: 96,
    borderRadius: 20,
  },
  title: {
    fontSize: 28,
    // ログイン後のヘッダーと同じブランドのフォント (App.tsx で読み込む)
    fontFamily: "ChakraPetch_700Bold",
    color: "#111827",
  },
  notice: {
    fontSize: 14,
    color: "#6B7280",
    textAlign: "center",
    lineHeight: 20,
  },
  errorContainer: {
    backgroundColor: "#FEF2F2",
    borderColor: "#FECACA",
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
    marginBottom: 16,
  },
  errorText: {
    color: "#DC2626",
    fontSize: 14,
    lineHeight: 20,
  },
  buttonGroup: {
    gap: 12,
  },
  emailButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#FFFFFF",
    borderRadius: 8,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: "#D1D5DB",
    minHeight: 48,
  },
  emailButtonPressed: {
    backgroundColor: "#F3F4F6",
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  emailButtonContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  emailButtonText: {
    fontSize: 16,
    fontWeight: "500",
    color: "#374151",
  },
  legalContainer: {
    paddingHorizontal: 32,
    paddingBottom: 16,
    alignItems: "center",
  },
});
