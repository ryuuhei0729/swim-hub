"use client";

import { useMemo, useState } from "react";
import { CheckCircleIcon } from "@heroicons/react/24/outline";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { useAuth } from "@/contexts";
import BirthdayInput from "@/components/ui/BirthdayInput";
import { validatePassword, type PasswordChecks } from "@/utils/passwordValidator";

interface AuthFormProps {
  mode?: "signin" | "signup";
  onSuccess?: () => void;
  showOAuth?: boolean;
}

export const AuthForm: React.FC<AuthFormProps> = ({ mode = "signin", onSuccess, showOAuth = true }) => {
  const [formMode, setFormMode] = useState(mode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [gender, setGender] = useState<number>(0);
  const [birthday, setBirthday] = useState("");
  /** 生年月日に「存在しない日付」などのエラーが出ているか (エラーのときの birthday は "") */
  const [birthdayHasError, setBirthdayHasError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const t = useTranslations("auth");
  const tFields = useTranslations("auth.fields");
  const tValidation = useTranslations("auth.validation");
  const tErrors = useTranslations("auth.errors");
  const tCommon = useTranslations("common");

  const passwordValidation = useMemo(() => validatePassword(password), [password]);

  const { signIn, signUp, signInWithOAuth } = useAuth();

  type AuthError = {
    status?: number;
    code?: string;
    message?: string;
    error_description?: string;
    error?: string;
  };

  const formatAuthError = (err: unknown, action: "signin" | "signup"): string => {
    const errorObj: AuthError = err && typeof err === "object" ? (err as AuthError) : {};
    const status = typeof errorObj.status === "number" ? errorObj.status : undefined;
    const statusText = status ? ` [status: ${status}]` : "";
    const errMsg =
      (typeof errorObj.message === "string" ? errorObj.message : null) ||
      (typeof errorObj.error_description === "string" ? errorObj.error_description : null) ||
      (typeof errorObj.error === "string" ? errorObj.error : null) ||
      tErrors("unexpected");

    // エラーメッセージの翻訳と補足ヒント
    if (typeof errMsg === "string") {
      const msg = errMsg.toLowerCase();

      // ログイン認証エラーの処理
      if (action === "signin") {
        // 認証関連エラーは全て同じメッセージで統一する (メールの登録有無・確認済みかを出し分けない)
        if (msg.includes("invalid") && (msg.includes("credentials") || msg.includes("email"))) {
          return tErrors("invalidCredentials");
        }
        if (msg.includes("email not confirmed")) {
          return tErrors("invalidCredentials");
        }
        if (msg.includes("too many requests")) {
          return tErrors("tooManyRequests");
        }
      }

      // サインアップエラーの処理
      if (action === "signup") {
        // 登録済みメールアドレス: AuthProvider 側で identities=[] を検出して error 化している。
        // 確認メールは届かないので、登録済みであることをはっきり伝える (mobile と同じ)。
        // ログインと違ってここではアカウントの有無を伏せない。公開の signup API の応答
        // (identities が空かどうか) から誰でも同じことを判定できるので、UI で伏せても列挙の
        // 対策にならないため (#96 の方針)。代わりに次にすることを案内する: パスワードで
        // ログインするか、Google / Apple だけで登録したメールならそのボタンからログインする
        if (errorObj.code === "user_already_exists" || msg.includes("user already registered")) {
          return t("supabaseErrors.userAlreadyRegisteredWithHint");
        }
        // パスワード強度エラーの検出を拡張
        const weakPwdRegex = /\b(pass(word)?).*(weak|too short|at least|characters)\b/i;
        if (
          (msg.includes("password") && msg.includes("weak")) ||
          msg.includes("too short") ||
          (msg.includes("at least") && msg.includes("characters")) ||
          (msg.includes("minimum") && msg.includes("characters")) ||
          weakPwdRegex.test(errMsg)
        ) {
          return tErrors("weakPassword");
        }
      }

      // 共通エラーの処理
      if (msg.includes("captcha")) {
        return tErrors("captchaRequired");
      }
      if (msg.includes("rate limit") || status === 429) {
        return tErrors("rateLimitExceeded");
      }
      if (msg.includes("network") || msg.includes("connection")) {
        return tErrors("networkError");
      }
    }

    // デフォルトのエラーメッセージ
    if (action === "signin" && process.env.NODE_ENV !== "development") {
      // 署名情報を隠すため、プロダクションでは非開示の汎用文言を返す
      return tErrors("invalidCredentials");
    }
    return process.env.NODE_ENV === "development"
      ? `${tErrors("unexpected")}: ${errMsg}${statusText}`
      : tErrors("unexpected");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (formMode === "signup") {
      if (!name.trim()) {
        setError(tValidation("nameRequired"));
        return;
      }
      // 生年月日は任意だが、エラーが出たまま登録すると生年月日が保存されないので止める (#132)
      if (birthdayHasError) {
        setError(tValidation("birthdayInvalid"));
        return;
      }
      const checks = passwordValidation.checks;
      if (!checks.minLength) {
        setError(tValidation("passwordMinLength"));
        return;
      }
      if (!checks.lowercase) {
        setError(tValidation("passwordLowercase"));
        return;
      }
      if (!checks.uppercase) {
        setError(tValidation("passwordUppercase"));
        return;
      }
      if (!checks.digit) {
        setError(tValidation("passwordDigit"));
        return;
      }
      if (!checks.symbol) {
        setError(tValidation("passwordSymbol"));
        return;
      }
    }

    setLoading(true);
    setError(null);
    setMessage(null);

    try {
      if (formMode === "signin") {
        const { error } = await signIn(email, password);
        if (error) {
          setError(formatAuthError(error, "signin"));
        } else {
          onSuccess?.();
        }
      } else {
        const { error } = await signUp(email, password, name, gender, birthday || undefined);
        if (error) {
          setError(formatAuthError(error, "signup"));
        } else {
          setMessage(t("success.emailConfirmation"));
        }
      }
    } catch {
      setError(tErrors("unexpected"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-md w-full space-y-4 sm:space-y-6 md:space-y-8 bg-white p-4 sm:p-8 md:p-10 rounded-2xl shadow-xl transform transition-all duration-300">
      <div className="text-center">
        <h2 className="text-xl sm:text-2xl md:text-3xl font-extrabold text-gray-900 mb-2">
          {formMode === "signin" ? t("signin.title") : t("signup.title")}
        </h2>
        <p className="text-xs sm:text-sm text-gray-600">
          {formMode === "signin" ? t("signin.subtitle") : t("signup.subtitle")}
        </p>
      </div>

      {error && !message && (
        <div className="mb-4 p-4 bg-red-50 border border-red-200 text-red-700 rounded-lg">
          <div className="flex items-start">
            <svg
              className="w-5 h-5 text-red-400 mt-0.5 mr-3 shrink-0"
              fill="currentColor"
              viewBox="0 0 20 20"
            >
              <path
                fillRule="evenodd"
                d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z"
                clipRule="evenodd"
              />
            </svg>
            <div className="whitespace-pre-line text-sm leading-relaxed">{error}</div>
          </div>
        </div>
      )}

      {message && (
        <div className="mb-4 p-4 bg-green-50 border border-green-200 text-green-700 rounded-lg">
          <div className="flex items-start">
            <svg
              className="w-5 h-5 text-green-400 mt-0.5 mr-3 shrink-0"
              fill="currentColor"
              viewBox="0 0 20 20"
            >
              <path
                fillRule="evenodd"
                d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z"
                clipRule="evenodd"
              />
            </svg>
            <div>
              <p className="font-medium">{t("success.emailConfirmTitle")}</p>
              <p className="mt-1 text-sm">{message}</p>
            </div>
          </div>
          <Link
            href="/login"
            className="mt-3 inline-block text-sm text-blue-600 underline hover:text-blue-800"
          >
            {t("backToLogin")}
          </Link>
        </div>
      )}

      {!message && (
      <>
      <form
        onSubmit={handleSubmit}
        className="mt-4 sm:mt-6 space-y-4 sm:space-y-6"
        data-testid="auth-form"
      >
        <div className="space-y-4 sm:space-y-5">
          {formMode === "signup" && (
            <>
              <div>
                <label htmlFor="name" className="block text-sm font-medium text-gray-700 mb-1">
                  {tFields("name")}
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                    <svg
                      className="h-5 w-5 text-gray-400"
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 20 20"
                      fill="currentColor"
                    >
                      <path
                        fillRule="evenodd"
                        d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z"
                        clipRule="evenodd"
                      />
                    </svg>
                  </div>
                  <input
                    type="text"
                    id="name"
                    data-testid="signup-name-input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="pl-10 mt-1 block w-full rounded-lg border border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 sm:text-sm py-3 px-3 transition duration-150 ease-in-out"
                    placeholder={tFields("namePlaceholder")}
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  {tFields("gender")}
                </label>
                <div
                  className="mt-1 grid grid-cols-2 rounded-lg border border-gray-300 overflow-hidden"
                  role="group"
                  aria-label={tFields("gender")}
                >
                  <button
                    type="button"
                    onClick={() => setGender(0)}
                    aria-pressed={gender === 0}
                    className={`py-3 px-3 text-sm transition-colors ${
                      gender === 0 ? "bg-blue-600 text-white" : "bg-white text-gray-700 hover:bg-gray-50"
                    }`}
                  >
                    {tFields("genderMale")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setGender(1)}
                    aria-pressed={gender === 1}
                    className={`py-3 px-3 text-sm transition-colors border-l border-gray-300 ${
                      gender === 1 ? "bg-blue-600 text-white" : "bg-white text-gray-700 hover:bg-gray-50"
                    }`}
                  >
                    {tFields("genderFemale")}
                  </button>
                </div>
              </div>
              <div>
                <BirthdayInput
                  label={tFields("birthday")}
                  value={birthday}
                  onChange={(date) => setBirthday(date)}
                  onErrorChange={setBirthdayHasError}
                />
              </div>
            </>
          )}

          <div>
            <label htmlFor="email" className="block text-sm font-medium text-gray-700 mb-1">
              {tFields("email")}
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <svg
                  className="h-5 w-5 text-gray-400"
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                >
                  <path d="M2.003 5.884L10 9.882l7.997-3.998A2 2 0 0016 4H4a2 2 0 00-1.997 1.884z" />
                  <path d="M18 8.118l-8 4-8-4V14a2 2 0 002 2h12a2 2 0 002-2V8.118z" />
                </svg>
              </div>
              <input
                type="email"
                id="email"
                data-testid="email-input"
                required
                autoFocus
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="pl-10 mt-1 block w-full rounded-lg border border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 sm:text-sm py-3 px-3 transition duration-150 ease-in-out"
                placeholder="your@email.com"
              />
            </div>
          </div>

          <div>
            <label htmlFor="password" className="block text-sm font-medium text-gray-700 mb-1">
              {tFields("password")}
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <svg
                  className="h-5 w-5 text-gray-400"
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                >
                  <path
                    fillRule="evenodd"
                    d="M5 9V7a5 5 0 0110 0v2a2 2 0 012 2v5a2 2 0 01-2 2H5a2 2 0 01-2-2v-5a2 2 0 012-2zm8-2v2H7V7a3 3 0 016 0z"
                    clipRule="evenodd"
                  />
                </svg>
              </div>
              <input
                type="password"
                id="password"
                data-testid="password-input"
                required
                autoComplete={formMode === "signin" ? "current-password" : "new-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="pl-10 mt-1 block w-full rounded-lg border border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 sm:text-sm py-3 px-3 transition duration-150 ease-in-out"
                placeholder={tFields("password")}
                minLength={6}
              />
            </div>
            {formMode === "signup" && (
              <div className="mt-2">
                <PasswordRequirementsList checks={passwordValidation.checks} />
              </div>
            )}
          </div>
        </div>

        <div className="mt-6">
          <button
            type="submit"
            disabled={loading}
            className="group relative w-full flex justify-center py-3 px-4 border border-transparent text-sm font-medium rounded-lg text-white bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transform transition duration-150 ease-in-out hover:scale-[1.02] shadow-md"
            data-testid={formMode === "signin" ? "login-button" : "signup-button"}
          >
            {loading
              ? tCommon("processing")
              : formMode === "signin"
                ? t("signin.submitButton")
                : t("signup.submitButton")}
          </button>
        </div>
      </form>

      {showOAuth && (
        <>
          <div className="relative mt-6">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-gray-300"></div>
            </div>
            <div className="relative flex justify-center text-sm">
              <span className="px-2 bg-white text-gray-500">{t("orSeparator")}</span>
            </div>
          </div>

          <div className="mt-6">
            <button
              type="button"
              onClick={async () => {
                setLoading(true);
                setError(null);
                try {
                  const { error } = await signInWithOAuth("google", {
                    queryParams: {
                      access_type: "offline",
                      prompt: "consent",
                    },
                  });
                  if (error) {
                    setError(tErrors("googleFailed"));
                  }
                } finally {
                  setLoading(false);
                }
              }}
              disabled={loading}
              className="w-full flex items-center justify-center gap-3 py-3 px-4 border border-gray-300 rounded-lg text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transition duration-150 ease-in-out"
            >
              <svg className="w-5 h-5" viewBox="0 0 24 24">
                <path
                  fill="#4285F4"
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                />
                <path
                  fill="#EA4335"
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                />
              </svg>
              {formMode === "signin" ? t("googleSignin") : t("googleSignup")}
            </button>
          </div>

          <div className="mt-3">
            <button
              type="button"
              onClick={async () => {
                setLoading(true);
                setError(null);
                try {
                  const { error } = await signInWithOAuth("apple");
                  if (error) {
                    setError(tErrors("appleFailed"));
                  }
                } finally {
                  setLoading(false);
                }
              }}
              disabled={loading}
              className="w-full flex items-center justify-center gap-3 py-3 px-4 rounded-lg text-sm font-medium text-white bg-black hover:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-gray-500 disabled:opacity-50 disabled:cursor-not-allowed transition duration-150 ease-in-out"
            >
              <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
                <path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09l.01-.01zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z" />
              </svg>
              {formMode === "signin" ? t("appleSignin") : t("appleSignup")}
            </button>
          </div>
        </>
      )}

      <div className="text-center mt-6">
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => setFormMode(formMode === "signin" ? "signup" : "signin")}
            className="text-indigo-600 hover:text-indigo-800 text-sm font-medium transition duration-150 ease-in-out"
            data-testid="toggle-auth-mode-button"
          >
            {formMode === "signin" ? t("switchToSignup") : t("switchToSignin")}
          </button>
          {formMode === "signin" && (
            <div>
              <Link
                href="/reset-password"
                className="text-sm text-gray-600 hover:text-indigo-600 transition duration-150 ease-in-out"
                data-testid="forgot-password-link"
              >
                {t("forgotPassword")}
              </Link>
            </div>
          )}
        </div>
      </div>
      </>
      )}
    </div>
  );
};

function PasswordRequirementsList({ checks }: { checks: PasswordChecks }) {
  const t = useTranslations("auth.passwordRequirements");
  const items: { key: keyof PasswordChecks; label: string }[] = [
    { key: "minLength", label: t("minLength") },
    { key: "lowercase", label: t("lowercase") },
    { key: "uppercase", label: t("uppercase") },
    { key: "digit", label: t("digit") },
    { key: "symbol", label: t("symbol") },
  ];
  return (
    <div className="space-y-1 rounded-lg border border-gray-200 bg-gray-50 p-3">
      <p className="text-xs font-medium text-gray-600">{t("title")}</p>
      <ul className="space-y-1">
        {items.map(({ key, label }) => {
          const met = checks[key];
          return (
            <li
              key={key}
              className={`flex items-center gap-2 text-xs ${
                met ? "text-emerald-600" : "text-gray-500"
              }`}
            >
              {met ? (
                <CheckCircleIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <span
                  aria-hidden="true"
                  className="h-4 w-4 shrink-0 rounded-full border border-gray-300"
                />
              )}
              <span>{label}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
