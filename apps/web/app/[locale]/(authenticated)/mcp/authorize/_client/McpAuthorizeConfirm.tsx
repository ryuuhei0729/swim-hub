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
    <div className="space-y-5">
      <div className="flex items-center gap-3 rounded-xl border border-gray-200 px-4 py-3">
        <span
          aria-hidden="true"
          className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-blue-100 font-bold text-blue-800"
        >
          {email.charAt(0).toUpperCase()}
        </span>
        <div className="min-w-0">
          <p className="text-xs text-gray-500">{t("accountLabel")}</p>
          <p className="wrap-anywhere text-sm font-semibold text-gray-900">{email}</p>
        </div>
      </div>
      {formState && <p className="text-sm text-red-600">{t(formState.error)}</p>}
      {logoutFailed && <p className="text-sm text-red-600">{t("logoutFailed")}</p>}
      <div className="flex flex-col gap-2.5">
        <form action={formAction}>
          <input type="hidden" name="state" value={state} />
          <Button type="submit" loading={pending} disabled={!hydrated} className="h-11 w-full rounded-xl text-sm! font-semibold sm:h-12">
            {t("confirmAction")}
          </Button>
        </form>
        <Button
          type="button"
          variant="outline"
          onClick={handleLogout}
          loading={loggingOut}
          className="h-11 w-full rounded-xl text-sm! font-semibold sm:h-12"
        >
          {t("logoutAndRelogin")}
        </Button>
      </div>
    </div>
  );
}
