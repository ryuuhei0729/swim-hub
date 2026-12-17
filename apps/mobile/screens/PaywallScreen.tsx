/**
 * ペイウォール画面
 * RevenueCat の offerings から月額/年額プランを表示し、購入・リストアを行う
 */
import React, { useState, useEffect, useCallback } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  StyleSheet,
  ScrollView,
  Linking,
  Platform,
} from "react-native";
import { getTrialDaysRemaining } from "@apps/shared/utils/trialDays";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather, Ionicons } from "@expo/vector-icons";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import type { PurchasesPackage } from "react-native-purchases";
import { useTranslation } from "react-i18next";
import { getOfferings, purchasePackage, restorePurchases } from "@/lib/revenucat";
import { useAuth } from "@/contexts/AuthProvider";
import type { MainStackParamList } from "@/navigation/types";
import { PlanComparisonTable } from "@/components/shared/PlanComparisonTable";
import { useToast } from "@/providers/ToastProvider";

type BillingPeriod = "monthly" | "annual";

export const PaywallScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>();
  // Duo (閉じた状態) の右端の縦のステータスバー・戻るボタンと「閉じる」が重ならないよう、右の safe area の内側に置く
  const { right: rightInset } = useSafeAreaInsets();
  const { subscription, refreshSubscription } = useAuth();
  const { t } = useTranslation();
  const toast = useToast();

  const [loadingOfferings, setLoadingOfferings] = useState(true);
  const [purchasing, setPurchasing] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [selectedPeriod, setSelectedPeriod] = useState<BillingPeriod>("annual");
  const [monthlyPackage, setMonthlyPackage] = useState<PurchasesPackage | null>(null);
  const [annualPackage, setAnnualPackage] = useState<PurchasesPackage | null>(null);
  const [offeringsError, setOfferingsError] = useState(false);

  // トライアル済みかどうか
  const hasTrialed = subscription?.trialEnd !== null && subscription?.trialEnd !== undefined;
  // 現在トライアル中かどうか
  const isTrialing = subscription?.status === "trialing";
  // トライアル残日数 (web の SubscriptionSettings と同じ関数。最終日は「残り1日」)
  const trialDaysRemaining = isTrialing ? (getTrialDaysRemaining(subscription?.trialEnd) ?? 0) : 0;

  // オファリングを取得
  const fetchOfferings = useCallback(async () => {
    setLoadingOfferings(true);
    setOfferingsError(false);
    try {
      const offerings = await getOfferings();
      const current = offerings?.current;
      if (current) {
        setMonthlyPackage(current.monthly ?? null);
        setAnnualPackage(current.annual ?? null);
      } else {
        setOfferingsError(true);
      }
    } catch (err) {
      console.error("オファリング取得エラー:", err);
      setOfferingsError(true);
    } finally {
      setLoadingOfferings(false);
    }
  }, []);

  useEffect(() => {
    fetchOfferings();
  }, [fetchOfferings]);

  // 年額プランの割引率を計算
  const annualSavingsPercent = (() => {
    if (!monthlyPackage || !annualPackage) return 0;
    const monthlyAnnualized = monthlyPackage.product.price * 12;
    const annualPrice = annualPackage.product.price;
    if (monthlyAnnualized <= 0) return 0;
    return Math.round(((monthlyAnnualized - annualPrice) / monthlyAnnualized) * 100);
  })();

  const hasPackages = monthlyPackage !== null || annualPackage !== null;

  // 購入処理
  const handlePurchase = async () => {
    const pkg = selectedPeriod === "monthly" ? monthlyPackage : annualPackage;
    if (!pkg) return;

    setPurchasing(true);
    try {
      const info = await purchasePackage(pkg);
      if (info) {
        await refreshSubscription();
        // ペイウォールはモーダル表示なので、閉じてからトーストを出す (開いたままだと隠れる)
        navigation.goBack();
        toast.success(t("paywallMobile.purchaseSuccessMessage"));
      }
    } catch (err) {
      Alert.alert(t("common.error"), t("paywallMobile.purchaseFailed"));
      console.error("購入エラー:", err);
    } finally {
      setPurchasing(false);
    }
  };

  // リストア処理
  const handleRestore = async () => {
    setRestoring(true);
    try {
      await restorePurchases();
      await refreshSubscription();
      navigation.goBack();
      toast.success(t("paywallMobile.restoreSuccessMessage"));
    } catch (err) {
      Alert.alert(t("common.error"), t("paywallMobile.restoreFailed"));
      console.error("リストアエラー:", err);
    } finally {
      setRestoring(false);
    }
  };

  if (loadingOfferings) {
    return (
      <SafeAreaView style={styles.container} edges={["bottom", "left", "right"]}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#2563EB" />
        </View>
      </SafeAreaView>
    );
  }

  // すでに Premium
  const isPremium =
    subscription?.plan === "premium" &&
    (subscription?.status === "active" || subscription?.status === "trialing");
  if (isPremium) {
    return (
      <SafeAreaView style={styles.container} edges={["bottom", "left", "right"]}>
        <TouchableOpacity
          style={[styles.closeButton, { right: 16 + rightInset }]}
          onPress={() => navigation.goBack()}
          accessibilityRole="button"
          accessibilityLabel={t("paywallMobile.closeAria")}
        >
          <Feather name="x" size={22} color="#374151" />
        </TouchableOpacity>
        <View style={styles.loadingContainer}>
          <Text style={{ fontSize: 16, color: "#374151" }}>{t("paywallMobile.alreadyPremium")}</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={["bottom", "left", "right"]}>
      {/* 閉じるボタン */}
      <TouchableOpacity
        style={[styles.closeButton, { right: 16 + rightInset }]}
        onPress={() => navigation.goBack()}
        accessibilityRole="button"
        accessibilityLabel={t("common.aria.close")}
      >
        <Feather name="x" size={22} color="#374151" />
      </TouchableOpacity>

      <ScrollView contentContainerStyle={styles.content}>
        {/* ヘッダー */}
        <View style={styles.header}>
          <Ionicons name="star" size={40} color="#F59E0B" />
          <Text style={styles.title}>{t("paywallMobile.title")}</Text>
          <Text style={styles.subtitle}>{t("paywallMobile.subtitle")}</Text>
        </View>

        {/* トライアル中の表示 */}
        {isTrialing && (
          <View style={styles.trialBanner}>
            <Text style={styles.trialBannerText}>
              {t("paywallMobile.trialDaysRemaining", { days: trialDaysRemaining })}
            </Text>
          </View>
        )}

        {/* プラン比較表 */}
        <View style={styles.comparisonSection}>
          <PlanComparisonTable
            currentPlan={(subscription?.plan ?? "free") as "free" | "premium"}
          />
        </View>

        {/* パッケージ取得エラー */}
        {!loadingOfferings && !hasPackages && (
          <View style={styles.noPackagesContainer}>
            <Text style={styles.noPackagesText}>
              {offeringsError
                ? t("paywallMobile.fetchPlansFailedShort")
                : t("paywallMobile.noPlansAvailable")}
            </Text>
            <TouchableOpacity style={styles.retryButton} onPress={fetchOfferings}>
              <Text style={styles.retryButtonText}>{t("common.retry")}</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* プラン選択 */}
        <View style={styles.plansContainer}>
          {/* 年額プラン */}
          {annualPackage && (
            <TouchableOpacity
              style={[
                styles.planCard,
                selectedPeriod === "annual" && styles.planCardSelected,
              ]}
              onPress={() => setSelectedPeriod("annual")}
              activeOpacity={0.7}
            >
              <View style={styles.planHeader}>
                <View style={styles.planRadio}>
                  {selectedPeriod === "annual" && <View style={styles.planRadioInner} />}
                </View>
                <View style={styles.planInfo}>
                  <View style={styles.planTitleRow}>
                    <Text style={styles.planTitle}>{t("paywallMobile.annualPlan")}</Text>
                    {annualSavingsPercent > 0 && (
                      <View style={styles.savingsBadge}>
                        <Text style={styles.savingsBadgeText}>
                          {t("paywallMobile.savingsLabel", { percent: annualSavingsPercent })}
                        </Text>
                      </View>
                    )}
                  </View>
                  <Text style={styles.planPrice}>
                    {t("paywallMobile.pricePerYear", { price: annualPackage.product.priceString })}
                  </Text>
                  <Text style={styles.planSubprice}>
                    {t("paywallMobile.pricePerMonthApprox", {
                      price: (annualPackage.product.price / 12).toFixed(0),
                      currency: annualPackage.product.currencyCode,
                    })}
                  </Text>
                </View>
              </View>
            </TouchableOpacity>
          )}

          {/* 月額プラン */}
          {monthlyPackage && (
            <TouchableOpacity
              style={[
                styles.planCard,
                selectedPeriod === "monthly" && styles.planCardSelected,
              ]}
              onPress={() => setSelectedPeriod("monthly")}
              activeOpacity={0.7}
            >
              <View style={styles.planHeader}>
                <View style={styles.planRadio}>
                  {selectedPeriod === "monthly" && <View style={styles.planRadioInner} />}
                </View>
                <View style={styles.planInfo}>
                  <Text style={styles.planTitle}>{t("paywallMobile.monthlyPlan")}</Text>
                  <Text style={styles.planPrice}>
                    {t("paywallMobile.pricePerMonth", { price: monthlyPackage.product.priceString })}
                  </Text>
                </View>
              </View>
            </TouchableOpacity>
          )}
        </View>

        {/* 購入ボタン */}
        {hasPackages && (
          <TouchableOpacity
            style={[styles.purchaseButton, purchasing && styles.purchaseButtonDisabled]}
            onPress={handlePurchase}
            disabled={purchasing}
          >
            {purchasing ? (
              <ActivityIndicator color="#ffffff" />
            ) : (
              <Text style={styles.purchaseButtonText}>
                {!hasTrialed ? t("paywallMobile.trialStart") : t("paywallMobile.premiumStart")}
              </Text>
            )}
          </TouchableOpacity>
        )}

        {!hasTrialed && (
          <Text style={styles.trialNote}>
            {t("paywallMobile.trialNote")}
          </Text>
        )}

        <Text style={styles.cancelNote}>
          {Platform.OS === "android"
            ? t("paywallMobile.cancelNoteAndroid")
            : t("paywallMobile.cancelNote")}
        </Text>

        {/* リストアボタン */}
        <TouchableOpacity
          style={styles.restoreButton}
          onPress={handleRestore}
          disabled={restoring}
        >
          {restoring ? (
            <ActivityIndicator color="#2563EB" size="small" />
          ) : (
            <Text style={styles.restoreButtonText}>{t("settings.mobile.restoreButton")}</Text>
          )}
        </TouchableOpacity>

        {/* 利用規約・プライバシーポリシー */}
        <View style={styles.legalLinks}>
          <Text
            style={styles.legalLink}
            onPress={() => Linking.openURL("https://swim-hub.app/terms")}
          >
            {t("settings.mobile.termsLink")}
          </Text>
          <Text style={styles.legalDivider}> | </Text>
          <Text
            style={styles.legalLink}
            onPress={() => Linking.openURL("https://swim-hub.app/privacy")}
          >
            {t("settings.mobile.privacyLink")}
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#F9FAFB",
  },
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  closeButton: {
    position: "absolute",
    top: 56,
    right: 16,
    zIndex: 10,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "#F3F4F6",
    justifyContent: "center",
    alignItems: "center",
  },
  content: {
    padding: 24,
    paddingTop: 60,
  },
  header: {
    alignItems: "center",
    marginBottom: 24,
  },
  title: {
    fontSize: 24,
    fontWeight: "bold",
    color: "#111827",
    marginTop: 12,
  },
  subtitle: {
    fontSize: 15,
    color: "#6B7280",
    marginTop: 8,
    textAlign: "center",
  },
  trialBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#ECFDF5",
    borderRadius: 8,
    padding: 10,
    marginBottom: 16,
    gap: 6,
  },
  trialBannerText: {
    fontSize: 14,
    color: "#059669",
    fontWeight: "600",
  },
  comparisonSection: {
    marginBottom: 24,
  },
  plansContainer: {
    gap: 12,
    marginBottom: 24,
  },
  planCard: {
    backgroundColor: "#ffffff",
    borderRadius: 12,
    padding: 16,
    borderWidth: 2,
    borderColor: "#E5E7EB",
  },
  planCardSelected: {
    borderColor: "#2563EB",
    backgroundColor: "#EFF6FF",
  },
  planHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  planRadio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: "#D1D5DB",
    justifyContent: "center",
    alignItems: "center",
  },
  planRadioInner: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: "#2563EB",
  },
  planInfo: {
    flex: 1,
  },
  planTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  planTitle: {
    fontSize: 16,
    fontWeight: "600",
    color: "#111827",
  },
  savingsBadge: {
    backgroundColor: "#FEF3C7",
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  savingsBadgeText: {
    fontSize: 12,
    fontWeight: "bold",
    color: "#92400E",
  },
  planPrice: {
    fontSize: 18,
    fontWeight: "bold",
    color: "#111827",
    marginTop: 2,
  },
  planSubprice: {
    fontSize: 13,
    color: "#6B7280",
    marginTop: 2,
  },
  purchaseButton: {
    backgroundColor: "#2563EB",
    height: 52,
    borderRadius: 12,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 8,
  },
  purchaseButtonDisabled: {
    opacity: 0.6,
  },
  purchaseButtonText: {
    color: "#ffffff",
    fontSize: 17,
    fontWeight: "bold",
  },
  trialNote: {
    fontSize: 12,
    color: "#9CA3AF",
    textAlign: "center",
    lineHeight: 18,
    marginBottom: 16,
  },
  restoreButton: {
    height: 44,
    justifyContent: "center",
    alignItems: "center",
  },
  restoreButtonText: {
    color: "#2563EB",
    fontSize: 14,
    fontWeight: "600",
  },
  cancelNote: {
    fontSize: 12,
    color: "#9CA3AF",
    textAlign: "center",
    lineHeight: 18,
    marginBottom: 16,
  },
  legalLinks: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    marginTop: 8,
    paddingBottom: 24,
  },
  legalLink: {
    fontSize: 12,
    color: "#2563EB",
    fontWeight: "500",
  },
  legalDivider: {
    fontSize: 12,
    color: "#D1D5DB",
  },
  noPackagesContainer: {
    alignItems: "center",
    paddingVertical: 32,
    gap: 12,
  },
  noPackagesText: {
    fontSize: 14,
    color: "#6B7280",
    textAlign: "center",
  },
  retryButton: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#2563EB",
  },
  retryButtonText: {
    color: "#2563EB",
    fontSize: 14,
    fontWeight: "600",
  },
});
