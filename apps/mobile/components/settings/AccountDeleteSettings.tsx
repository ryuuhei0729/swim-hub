import React, { useState, useCallback, useEffect } from "react";
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  ActivityIndicator,
  Alert,
  Linking,
} from "react-native";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/contexts/AuthProvider";
import { env } from "@/lib/env";
import { toUserFacingMessage } from "@apps/shared/utils/userFacingError";
import {
  blockedByStorePreview,
  storeCancelNotice,
  type AccountDeleteErrorCode,
  type AccountDeletePreview,
} from "@apps/shared/types";
import { cardSurface } from "@/constants/theme";
import { fetchWithTimeout } from "@/lib/fetchWithTimeout";

const WEB_API_URL = env.webApiUrl;

/**
 * アカウント削除設定コンポーネント
 * 設定画面でアカウントの完全削除を行う
 */
export const AccountDeleteSettings: React.FC = () => {
  const { t } = useTranslation();
  const { session, signOut } = useAuth();
  const [isDeleting, setIsDeleting] = useState(false);
  // 削除前の契約の状況。取れなかったとき (null) も削除は押せる (サーバーが同じ検査をして拒否する)
  const [preview, setPreview] = useState<AccountDeletePreview | null>(null);
  const accessToken = session?.access_token;

  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;
    fetchWithTimeout(`${WEB_API_URL}/api/account/delete/preview`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
      .then(async (response) => {
        if (!response.ok || cancelled) return;
        setPreview((await response.json()) as AccountDeletePreview);
      })
      .catch((err: unknown) => {
        console.error("契約状況の取得に失敗しました:", err);
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken]);

  const storeNotice = storeCancelNotice(preview);
  const managementUrl = storeNotice?.managementUrl;

  const openSubscriptionSettings = useCallback(() => {
    if (!managementUrl) return;
    Linking.openURL(managementUrl).catch((err: unknown) => {
      console.error("サブスクリプション管理画面を開けませんでした:", err);
    });
  }, [managementUrl]);

  const handleDelete = useCallback(async () => {
    if (!session?.access_token) {
      Alert.alert(t("common.alertErrorTitle"), t("settings.accountDelete.authNotFound"));
      return;
    }

    setIsDeleting(true);
    try {
      const response = await fetchWithTimeout(`${WEB_API_URL}/api/account/delete`, {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
      });

      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as {
          error?: string;
          code?: AccountDeleteErrorCode;
        };
        if (
          data.code === "APP_STORE_SUBSCRIPTION_ACTIVE" ||
          data.code === "GOOGLE_PLAY_SUBSCRIPTION_ACTIVE"
        ) {
          // 画面を開いたあとに契約が変わったとき。削除ボタンを案内に切り替える
          setPreview(blockedByStorePreview(data.code));
          setIsDeleting(false);
          return;
        }
        if (data.code === "SUBSCRIPTION_CANCEL_FAILED") {
          setIsDeleting(false);
          Alert.alert(t("common.error"), t("settings.accountDelete.errors.cancelFailed"));
          return;
        }
        if (data.code === "DELETE_FAILED_AFTER_SUBSCRIPTION_CANCEL") {
          // 解約は済んでいる。もう一度削除すれば進む
          setIsDeleting(false);
          Alert.alert(t("common.error"), t("settings.accountDelete.errors.deleteFailedAfterCancel"));
          return;
        }
        throw new Error(data.error || t("settings.accountDelete.errors.deleteFailed"));
      }

      // ローカルセッション・キャッシュ・ストアをクリア
      // signOut後、AppNavigatorがAuthStackに自動遷移する
      await signOut();
    } catch (err) {
      setIsDeleting(false);
      Alert.alert(
        t("common.error"),
        toUserFacingMessage(err, t("settings.accountDelete.errors.deleteFailed")),
      );
    }
  }, [session, signOut, t]);

  const handlePress = useCallback(() => {
    Alert.alert(
      t("settings.accountDelete.mobileConfirmTitle"),
      `${t("settings.accountDelete.mobileConfirmMessage")} ${t("settings.accountDelete.paidSubscriptionNote")}`,
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("settings.accountDelete.confirmDialog.confirmLabel"),
          style: "destructive",
          onPress: handleDelete,
        },
      ],
    );
  }, [handleDelete, t]);

  return (
    <View style={styles.container}>
      <Text style={styles.title}>{t("settings.accountDelete.title")}</Text>
      <Text style={styles.description}>{t("settings.accountDelete.description")}</Text>
      {storeNotice ? (
        <View style={styles.notice}>
          <Text style={styles.noticeTitle}>
            {t(`settings.accountDelete.${storeNotice.messageKey}.title`)}
          </Text>
          <Text style={styles.noticeMessage}>
            {t(`settings.accountDelete.${storeNotice.messageKey}.message`)}
          </Text>
          <Pressable
            style={styles.noticeButton}
            onPress={openSubscriptionSettings}
            accessibilityRole="button"
            accessibilityLabel={t(
              `settings.accountDelete.${storeNotice.messageKey}.openSubscriptionSettings`,
            )}
          >
            <Text style={styles.noticeButtonText}>
              {t(`settings.accountDelete.${storeNotice.messageKey}.openSubscriptionSettings`)}
            </Text>
          </Pressable>
        </View>
      ) : (
          <Pressable
            style={[styles.deleteButton, isDeleting && styles.deleteButtonDisabled]}
            onPress={handlePress}
            disabled={isDeleting}
            accessibilityRole="button"
            accessibilityLabel={t("settings.accountDelete.deleteButtonAriaLabel")}
            accessibilityHint={t("settings.accountDelete.deleteButtonAriaHint")}
          >
            {isDeleting ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={styles.deleteButtonText}>{t("settings.accountDelete.deleteButton")}</Text>
            )}
          </Pressable>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    ...cardSurface,
    padding: 16,
  },
  title: {
    fontSize: 16,
    fontWeight: "600",
    color: "#111827",
    marginBottom: 8,
  },
  description: {
    fontSize: 14,
    color: "#6B7280",
    marginBottom: 16,
    lineHeight: 20,
  },
  deleteButton: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 8,
    backgroundColor: "#DC2626",
    alignItems: "center",
  },
  deleteButtonDisabled: {
    backgroundColor: "#F87171",
    opacity: 0.6,
  },
  notice: {
    padding: 12,
    borderRadius: 8,
    backgroundColor: "#FFFBEB",
    borderWidth: 1,
    borderColor: "#FCD34D",
    gap: 6,
  },
  noticeTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: "#78350F",
  },
  noticeMessage: {
    fontSize: 13,
    color: "#92400E",
    lineHeight: 19,
  },
  noticeButton: {
    marginTop: 6,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 8,
    backgroundColor: "#D97706",
    alignItems: "center",
  },
  noticeButtonText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#FFFFFF",
  },
  deleteButtonText: {
    fontSize: 16,
    fontWeight: "600",
    color: "#FFFFFF",
  },
});
