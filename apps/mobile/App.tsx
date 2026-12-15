import React from "react";
import { enableScreens } from "react-native-screens";
import { NavigationContainer } from "@react-navigation/native";
import { StatusBar } from "expo-status-bar";
import { View, ActivityIndicator, StyleSheet, Text, Pressable } from "react-native";
import { SafeAreaProvider, initialWindowMetrics } from "react-native-safe-area-context";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { useTranslation } from "react-i18next";
import * as Font from "expo-font";
import { ChakraPetch_700Bold } from "@expo-google-fonts/chakra-petch";
import { AuthProvider, useAuth } from "./contexts/AuthProvider";
import QueryProvider from "./providers/QueryProvider";
import { NetworkProvider, useNetwork } from "./providers/NetworkProvider";
import { isNetInfoOnline } from "./hooks/useNetworkStatus";
import { I18nProvider } from "./providers/I18nProvider";
import { ToastProvider } from "./providers/ToastProvider";
import { OfflineBanner } from "./components/layout/OfflineBanner";
import { UpdateAvailableBanner } from "./components/layout/UpdateAvailableBanner";
import { AuthStack } from "./navigation/AuthStack";
import { MainStack } from "./navigation/MainStack";
import { GuardianStack } from "./navigation/GuardianStack";
import { OnboardingStack } from "./navigation/OnboardingStack";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { HandoffLinkDispatcher } from "./components/HandoffLinkDispatcher";
import { CompetitionDraftResumePrompt } from "./components/CompetitionDraftResumePrompt";
import { useHandoffLinkReceiver } from "./hooks/useHandoffLinkReceiver";
import { navigationRef } from "./navigation/navigationRef";
import { useHandoffInboxStore } from "./stores/handoffInboxStore";
import { MilestoneAchievementPrompter } from "./components/goals/MilestoneAchievementPrompter";
import { supabase } from "./lib/supabase";
import { env } from "./lib/env";
import { configureMilestoneJudgment } from "@apps/shared/api/goals";
import {
  configureNetworkErrorMessage,
  configurePlanLimitErrorMessage,
  configureUserFacingErrorMessage,
  userFacingErrorMessageKey,
} from "@apps/shared/utils/userFacingError";
import { FREE_PLAN_LIMITS, PRACTICE_LOG_TEMPLATE_LIMIT } from "@apps/shared/constants/premium";
import i18n from "@/i18n";
import { getNetworkErrorMessage } from "./lib/networkErrorMessage";

// ChakraPetch_700Bold is used for the brand wordmark on the welcome/onboarding screens.
// Best-effort: failures fall back to the system font.
Font.loadAsync({ ChakraPetch_700Bold }).catch(() => {});

enableScreens();

// グローバル変数でWeb API URLを設定（shared packageから参照される）
declare global {
  var __SWIM_HUB_WEB_API_URL__: string | undefined;
}
globalThis.__SWIM_HUB_WEB_API_URL__ = env.webApiUrl;

// マイルストーンは記録から自動で達成にせず、達成候補として「もしかしてマイルストーンを
// 達成しましたか？」と確認する (MilestoneAchievementPrompter)。web は従来どおり自動達成
configureMilestoneJudgment({ autoAchieve: false });

// 保存失敗などのエラー表示 (toUserFacingMessage) で、圏外・タイムアウトが原因のときは
// 「保存に失敗しました」ではなく「通信できませんでした」系の文言を出す
configureNetworkErrorMessage((error) => getNetworkErrorMessage(error));

// DB のトリガが Free の件数上限で保存を拒否したときは、画面の上限と同じ文言を出す
configurePlanLimitErrorMessage((kind) => {
  switch (kind) {
    case "practice_times":
      return i18n.t("forms.premium.practiceTimeLimit", {
        limit: FREE_PLAN_LIMITS.PRACTICE_TIMES_PER_LOG,
      });
    case "split_times":
      return i18n.t("forms.premium.splitTimeLimit", {
        limit: FREE_PLAN_LIMITS.SPLIT_TIMES_PER_RECORD,
      });
    case "practice_log_templates":
      return i18n.t("practiceLogTemplates.limitReached", { limit: PRACTICE_LOG_TEMPLATE_LIMIT });
    default:
      return null;
  }
});

// UserFacingError のコードを、いま選んでいる言語の文言に引き当てる (引き当てられなければ日本語の既定文言)
configureUserFacingErrorMessage((code) => {
  const key = userFacingErrorMessageKey(code);
  return i18n.exists(key) ? i18n.t(key) : null;
});

/**
 * Supabase未初期化時のエラー画面
 */
const SupabaseErrorScreen: React.FC = () => {
  const { t } = useTranslation();
  return (
    <View style={styles.errorContainer}>
      <Text style={styles.errorTitle}>{t("common.app.setupErrorTitle")}</Text>
      <Text style={styles.errorMessage}>{t("common.app.supabaseConfigError")}</Text>
    </View>
  );
};

/**
 * 認証状態に応じてナビゲーションスタックを切り替えるコンポーネント
 */
const AppNavigator: React.FC = () => {
  // React Hooksは常に同じ順序で呼ばれる必要があるため、条件分岐の前に呼ぶ
  const {
    isAuthenticated,
    loading,
    onboardingCompleted,
    isGuardian,
    guardianCheckOffline,
    retryGuardianCheck,
    signOut,
  } = useAuth();
  const { isConnected, isInternetReachable } = useNetwork();
  const { t } = useTranslation();
  // swimhub://timer-result/... などのリンクを、未ログインでも受け取って保留する
  useHandoffLinkReceiver();
  const hasPendingTimerResultLink = useHandoffInboxStore(
    (state) => state.pending?.kind === "timer-result",
  );

  // デバッグ: レンダリング状態をログ出力
  if (__DEV__) {
    console.log(
      "[AppNavigator] render — loading:", loading,
      "isAuthenticated:", isAuthenticated,
      "onboardingCompleted:", onboardingCompleted,
      "isGuardian:", isGuardian,
      "supabase:", !!supabase,
    );
  }

  // Supabaseクライアントが初期化されていない場合はエラー画面を表示
  if (!supabase) {
    return <SupabaseErrorScreen />;
  }

  // 圏外で保護者かどうかを確定できなかった (この端末で使ったことが無い)。保護者に通常版を
  // 出さないよう、確認できるまで待つ。電波が戻れば AuthProvider が自動で問い合わせ直す
  if (!loading && isAuthenticated && isGuardian === null && guardianCheckOffline) {
    return (
      <View style={styles.errorContainer} testID="account-check-offline">
        <Text style={styles.offlineTitle}>{t("common.app.accountCheckOfflineTitle")}</Text>
        <Text style={styles.errorMessage}>{t("common.app.accountCheckOfflineMessage")}</Text>
        <Pressable
          style={styles.retryButton}
          onPress={retryGuardianCheck}
          accessibilityRole="button"
          testID="account-check-retry"
        >
          <Text style={styles.retryButtonText}>{t("common.retry")}</Text>
        </Pressable>
        <Pressable
          style={styles.signOutLink}
          onPress={() => void signOut()}
          accessibilityRole="button"
          testID="account-check-signout"
        >
          <Text style={styles.signOutLinkText}>{t("teams.mobile.guardian.logoutButton")}</Text>
        </Pressable>
        <StatusBar style="auto" />
      </View>
    );
  }

  // 認証状態 or オンボーディング状態 or 保護者かどうかの確認中 (loading または null)。
  // 保護者かどうかが決まる前に通常の画面を出すと、保護者に一瞬ボトムタブが見えるため待つ
  if (loading || (isAuthenticated && (onboardingCompleted === null || isGuardian === null))) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#2563EB" />
        <Text style={{ color: "#6B7280", marginTop: 12, fontSize: 13 }}>{t("common.loading")}</Text>
        <StatusBar style="auto" />
      </View>
    );
  }

  // オフライン判定（接続がない、またはインターネットに到達できない）
  // React Query の onlineManager と同じ基準 (isNetInfoOnline) で判定する
  const isOffline = !isNetInfoOnline({ isConnected, isInternetReachable });

  // 保護者アカウント (閲覧専用) はチーム画面だけの専用スタックにする。
  // オンボーディング (プロフィールの保存) も書き込みなので、保護者には出さない
  const showGuardian = isAuthenticated && isGuardian === true;

  // 認証状態 × オンボーディング状態に応じてスタックを切り替え
  const renderStack = () => {
    if (!isAuthenticated) return <AuthStack />;
    if (showGuardian) return <GuardianStack />;
    if (!onboardingCompleted) return <OnboardingStack />;
    return <MainStack />;
  };

  return (
    <View style={styles.container}>
      <OfflineBanner visible={isOffline} />
      {/* ダウンロード済みの OTA があれば「再起動して更新」を案内する (開発中・updates 無効時は出ない) */}
      <UpdateAvailableBanner atTop={!isOffline} />
      <NavigationContainer ref={navigationRef}>
        {renderStack()}
        <HandoffLinkDispatcher />
        <CompetitionDraftResumePrompt
          hasPendingTimerResultLink={hasPendingTimerResultLink}
          onResume={(params) =>
            // 行き先は MainStack の中の画面。ルートの型には載っていないので型を外して渡す
            (navigationRef as unknown as { navigate: (name: string, params: object) => void }).navigate(
              "CompetitionTabForm",
              params,
            )
          }
        />
        {isAuthenticated && onboardingCompleted && !showGuardian && <MilestoneAchievementPrompter />}
        <StatusBar
          style={isAuthenticated && !onboardingCompleted && !showGuardian ? "light" : "auto"}
        />
      </NavigationContainer>
    </View>
  );
};

/**
 * アプリケーションのエントリーポイント
 */
export default function App() {
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      {/* Android のキーボードの高さを表示中もずっと追いかける (FormKeyboardAvoidingView・ホームの入力モード)。
          RN 標準は表示/非表示の切り替わりで 1 回だけ高さを通知するため、タイミングで低い値のまま固まっていた。
          アプリは edge-to-edge (Expo) だが keyboard-controller の自動判定 (react-native-is-edge-to-edge) では
          検出されず、ナビゲーションバーを差し引いた高さになって画面下がその分隠れていたため明示する。
          preserveEdgeToEdge: keyboard-controller にウィンドウの設定を変えさせない */}
      <KeyboardProvider statusBarTranslucent navigationBarTranslucent preserveEdgeToEdge>
        <I18nProvider>
          <ErrorBoundary>
            <QueryProvider>
              <NetworkProvider>
                <AuthProvider>
                  {/* トーストは画面全体の上に出すため、ナビゲーターの外側で 1 つだけ持つ */}
                  <ToastProvider>
                    <AppNavigator />
                  </ToastProvider>
                </AuthProvider>
              </NetworkProvider>
            </QueryProvider>
          </ErrorBoundary>
        </I18nProvider>
      </KeyboardProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#EFF6FF",
  },
  errorContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#EFF6FF",
    padding: 20,
  },
  errorTitle: {
    fontSize: 24,
    fontWeight: "bold",
    color: "#DC2626",
    marginBottom: 16,
  },
  errorMessage: {
    fontSize: 16,
    color: "#374151",
    textAlign: "center",
    lineHeight: 24,
  },
  offlineTitle: {
    fontSize: 18,
    fontWeight: "bold",
    color: "#111827",
    marginBottom: 12,
    textAlign: "center",
  },
  retryButton: {
    marginTop: 24,
    minWidth: 160,
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 8,
    backgroundColor: "#2563EB",
    alignItems: "center",
  },
  retryButtonText: {
    fontSize: 16,
    fontWeight: "600",
    color: "#FFFFFF",
  },
  signOutLink: {
    marginTop: 16,
    padding: 8,
  },
  signOutLinkText: {
    fontSize: 14,
    color: "#6B7280",
  },
});
