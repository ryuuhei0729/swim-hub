"use client";

import React, { useState } from "react";
import { useTranslations } from "next-intl";
import { useAuth } from "@/contexts";
import { useRouter } from "@/i18n/navigation";
import Button from "@/components/ui/Button";

interface OtherAccountNoticeProps {
  message: string;
  email: string;
  /** ログアウト後に戻る取り込み画面のパス (locale 付き) */
  handoffPath: string;
}

/** 別のアカウントで解析された結果を開いたとき。今のアカウントを出し、ログアウトして入り直せるようにする */
export default function OtherAccountNotice({ message, email, handoffPath }: OtherAccountNoticeProps) {
  const t = useTranslations("scannerHandoff");
  const { signOut } = useAuth();
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);
  const [failed, setFailed] = useState(false);

  const handleLogout = async () => {
    setLoggingOut(true);
    setFailed(false);
    const { error } = await signOut();
    if (error) {
      console.error("ログアウトエラー:", error);
      setLoggingOut(false);
      setFailed(true);
      return;
    }
    // ログイン後に同じ取り込み画面へ戻る (redirect_to は同一オリジンの相対パスだけ)
    router.replace(`/login?redirect_to=${encodeURIComponent(handoffPath)}`);
  };

  return (
    <div className="space-y-4">
      <p>{message}</p>
      {email && <p className="text-sm text-gray-600">{t("currentAccount", { email })}</p>}
      {failed && <p className="text-sm text-red-600">{t("logoutFailed")}</p>}
      <Button type="button" variant="outline" onClick={handleLogout} loading={loggingOut}>
        {t("logoutAndRelogin")}
      </Button>
    </div>
  );
}
