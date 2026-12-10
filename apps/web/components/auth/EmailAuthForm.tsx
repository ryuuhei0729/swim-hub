"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { AuthForm } from "./AuthForm";
import { EmailSignInForm } from "./EmailSignInForm";

export type EmailAuthMode = "login" | "signup";

interface EmailAuthFormProps {
  /** 最初に開く側 */
  initialMode: EmailAuthMode;
  /** 入口へ戻るリンクの行き先 */
  backHref: string;
}

/** メール画面: 上部の「ログイン | 新規登録」で2つのフォームを切り替える (描画するのは選んでいる側だけ) */
export const EmailAuthForm: React.FC<EmailAuthFormProps> = ({ initialMode, backHref }) => {
  const [mode, setMode] = useState<EmailAuthMode>(initialMode);
  // 切り替えても残す。パスワードとエラーは各フォームの中にあるので、切り替えで消える
  const [email, setEmail] = useState("");

  const tEmailAuth = useTranslations("auth.emailAuth");
  const tCommon = useTranslations("common");

  const tabClass = (selected: boolean) =>
    `py-2.5 px-3 text-sm font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-inset focus:ring-blue-500 ${
      selected ? "bg-blue-600 text-white" : "bg-white text-gray-700 hover:bg-gray-50"
    }`;

  return (
    <div className="max-w-md w-full space-y-4 sm:space-y-6 bg-white p-4 sm:p-8 rounded-2xl shadow-xl">
      <div className="text-center">
        <h2 className="text-xl sm:text-2xl font-extrabold text-gray-900">{tEmailAuth("title")}</h2>
      </div>

      <div
        role="tablist"
        className="grid grid-cols-2 rounded-lg border border-gray-300 overflow-hidden"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === "login"}
          data-testid="email-auth-tab-login"
          onClick={() => setMode("login")}
          className={tabClass(mode === "login")}
        >
          {tEmailAuth("tabLogin")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "signup"}
          data-testid="email-auth-tab-signup"
          onClick={() => setMode("signup")}
          className={`${tabClass(mode === "signup")} border-l border-gray-300`}
        >
          {tEmailAuth("tabSignup")}
        </button>
      </div>

      {mode === "login" ? (
        <EmailSignInForm email={email} onEmailChange={setEmail} />
      ) : (
        <AuthForm
          email={email}
          onEmailChange={setEmail}
          onBackToLogin={() => setMode("login")}
        />
      )}

      <div className="text-center pt-2">
        <Link
          href={backHref}
          className="block text-sm font-medium text-blue-600 hover:text-blue-800 transition duration-150 ease-in-out"
          data-testid="back-to-login-options-link"
        >
          {tCommon("back")}
        </Link>
      </div>
    </div>
  );
};
