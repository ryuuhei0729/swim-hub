"use client";

import React, { useActionState, useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { useAuth } from "@/contexts";
import { useRouter } from "@/i18n/navigation";
import Button from "@/components/ui/Button";
import { issueMcpBridgeCode, type McpAuthorizeFormState } from "../actions";

const subscribeNothing = () => () => {};

interface McpAuthorizeConfirmProps {
  email: string;
  state: string;
  /** ログアウト後に戻る確認画面のパス (locale・query 付き) */
  authorizePath: string;
}

/** どのアカウントで AI 連携するかを見せ、押したときだけ連携を進める。別のアカウントに切り替えるログアウトも置く */
export default function McpAuthorizeConfirm({ email, state, authorizePath }: McpAuthorizeConfirmProps) {
  const t = useTranslations("mcpAuthorize");
  const { signOut } = useAuth();
  const router = useRouter();
  const [formState, formAction, pending] = useActionState<McpAuthorizeFormState, FormData>(issueMcpBridgeCode, null);
  // hydration が終わるまで [連携する] を押せなくする。前に押すと素の form POST になり、
  // Server Action の redirect (外部の MCP の Worker) が CSP の form-action 'self' で止められうる
  const hydrated = useSyncExternalStore(subscribeNothing, () => true, () => false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutFailed, setLogoutFailed] = useState(false);

  const handleLogout = async () => {
    setLoggingOut(true);
    setLogoutFailed(false);
    const { error } = await signOut();
    if (error) {
      console.error("ログアウトエラー:", error);
      setLoggingOut(false);
      setLogoutFailed(true);
      return;
    }
    router.replace(`/login?redirect_to=${encodeURIComponent(authorizePath)}`);
  };

  return (
    <div className="space-y-4">
      <p>{t("confirmMessage", { email })}</p>
      {formState && <p className="text-sm text-red-600">{t(formState.error)}</p>}
      {logoutFailed && <p className="text-sm text-red-600">{t("logoutFailed")}</p>}
      <form action={formAction}>
        <input type="hidden" name="state" value={state} />
        <Button type="submit" loading={pending} disabled={!hydrated}>
          {t("confirmAction")}
        </Button>
      </form>
      <Button type="button" variant="outline" onClick={handleLogout} loading={loggingOut}>
        {t("logoutAndRelogin")}
      </Button>
    </div>
  );
}
