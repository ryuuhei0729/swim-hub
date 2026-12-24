"use client";

import React, { useState, useCallback, useEffect } from "react";
import { useTranslations } from "next-intl";
import { useFullPageRouter } from "@/i18n/fullPageNavigation";
import { ExclamationTriangleIcon } from "@heroicons/react/24/outline";
import { useAuth } from "@/contexts";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { toUserFacingMessage } from "@swim-hub/shared/utils/userFacingError";
import {
  blockedByStorePreview,
  storeCancelNotice,
  type AccountDeleteErrorCode,
  type AccountDeletePreview,
} from "@swim-hub/shared/types/accountDelete";

export default function AccountDeleteSettings() {
  const t = useTranslations("settings.accountDelete");
  const tErrors = useTranslations("settings.accountDelete.errors");
  const { session, signOut } = useAuth();
  // 退会後はページを読み直す (このユーザーの画面のキャッシュを残さない)
  const router = useFullPageRouter();
  const [showConfirm, setShowConfirm] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 削除前の契約の状況。取れなかったとき (null) も削除は押せる (サーバーが同じ検査をして拒否する)
  const [preview, setPreview] = useState<AccountDeletePreview | null>(null);
  const accessToken = session?.access_token;

  useEffect(() => {
    if (!accessToken) return;
    const controller = new AbortController();
    fetch("/api/account/delete/preview", {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) return;
        setPreview((await response.json()) as AccountDeletePreview);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        console.error("契約状況の取得に失敗しました:", err);
      });
    return () => controller.abort();
  }, [accessToken]);

  const storeNotice = storeCancelNotice(preview);

  const handleDeleteAccount = useCallback(async () => {
    setIsDeleting(true);
    setError(null);

    try {
      const response = await fetch("/api/account/delete", {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${session?.access_token}`,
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
          setError(tErrors("cancelFailed"));
          setIsDeleting(false);
          return;
        }
        if (data.code === "DELETE_FAILED_AFTER_SUBSCRIPTION_CANCEL") {
          // 解約は済んでいる。もう一度削除すれば進む
          setError(tErrors("deleteFailedAfterCancel"));
          setIsDeleting(false);
          return;
        }
        throw new Error(data.error || tErrors("deleteFailed"));
      }

      // ローカルセッション・キャッシュをクリア
      await signOut({ leavingPage: true });

      // LP (トップ) へ。消えたアカウントの画面に「戻る」で戻れないよう、履歴を残さない
      router.replace("/");
    } catch (err) {
      setError(toUserFacingMessage(err, tErrors("genericFailed")));
      setIsDeleting(false);
    }
  }, [session, signOut, router, tErrors]);

  return (
    <>
      <div className="bg-white rounded-lg shadow p-4 sm:p-6">
        <div className="flex items-center gap-2 mb-2">
          <ExclamationTriangleIcon className="h-5 w-5 text-red-600" />
          <h2 className="text-lg font-semibold text-gray-900">{t("title")}</h2>
        </div>
        <p className="text-sm text-gray-600 mb-4">{t("description")}</p>
        {error && (
          <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-md text-sm text-red-700">
            {error}
          </div>
        )}
        {storeNotice ? (
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-md" role="alert">
            <p className="text-sm font-medium text-amber-900">
              {t(`${storeNotice.messageKey}.title`)}
            </p>
            <p className="mt-1 text-sm text-amber-800">{t(`${storeNotice.messageKey}.message`)}</p>
            <a
              href={storeNotice.managementUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-block px-4 py-2 text-sm font-medium text-white bg-amber-600 hover:bg-amber-700 rounded-md transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-amber-500"
            >
              {t(`${storeNotice.messageKey}.openSubscriptionSettings`)}
            </a>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setShowConfirm(true)}
            disabled={isDeleting}
            className="px-4 py-2 text-sm font-medium text-red-600 bg-white border border-red-300 hover:bg-red-50 rounded-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-red-500"
            tabIndex={0}
            role="button"
            aria-label={t("deleteButton")}
          >
            {isDeleting ? t("deleting") : t("deleteButton")}
          </button>
        )}
      </div>

      <ConfirmDialog
        isOpen={showConfirm}
        onConfirm={() => {
          setShowConfirm(false);
          handleDeleteAccount();
        }}
        onCancel={() => setShowConfirm(false)}
        title={t("confirmDialog.title")}
        message={`${t("confirmDialog.message")} ${t("paidSubscriptionNote")}`}
        confirmLabel={t("confirmDialog.confirmLabel")}
        cancelLabel={t("confirmDialog.cancelLabel")}
        variant="danger"
      />
    </>
  );
}
