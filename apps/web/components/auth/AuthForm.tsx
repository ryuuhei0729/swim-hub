"use client";

import { useMemo, useState } from "react";
import { CheckCircleIcon } from "@heroicons/react/24/outline";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { useAuth } from "@/contexts";
import BirthdayInput from "@/components/ui/BirthdayInput";
import { validatePassword, type PasswordChecks } from "@/utils/passwordValidator";

interface AuthFormProps {
  /** メールアドレスはログイン側と共有するので、親が持つ */
  email: string;
  onEmailChange: (email: string) => void;
  /** 確認メールの案内の「ログインに戻る」 */
  onBackToLogin: () => void;
}

/** メール画面の新規登録側 */
export const AuthForm: React.FC<AuthFormProps> = ({ email, onEmailChange, onBackToLogin }) => {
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
  const tLegal = useTranslations("auth.legal");

  const passwordValidation = useMemo(() => validatePassword(password), [password]);

  const { signUp } = useAuth();

  type AuthError = {
    status?: number;
    code?: string;
    message?: string;
    error_description?: string;
    error?: string;
  };

  const formatAuthError = (err: unknown): string => {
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
    return process.env.NODE_ENV === "development"
      ? `${tErrors("unexpected")}: ${errMsg}${statusText}`
      : tErrors("unexpected");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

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

    setLoading(true);
    setError(null);
    setMessage(null);

    try {
      const { error } = await signUp(email, password, name, gender, birthday || undefined);
      if (error) {
        setError(formatAuthError(error));
      } else {
        setMessage(t("success.emailConfirmation"));
      }
    } catch {
      setError(tErrors("unexpected"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6">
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
          <button
            type="button"
            onClick={onBackToLogin}
            data-testid="back-to-login-button"
            className="mt-3 inline-block text-sm text-blue-600 underline hover:text-blue-800"
          >
            {t("emailAuth.backToLogin")}
          </button>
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
                onChange={(e) => onEmailChange(e.target.value)}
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
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="pl-10 mt-1 block w-full rounded-lg border border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 sm:text-sm py-3 px-3 transition duration-150 ease-in-out"
                placeholder={tFields("password")}
                minLength={6}
              />
            </div>
            <div className="mt-2">
              <PasswordRequirementsList checks={passwordValidation.checks} />
            </div>
          </div>
        </div>

        <div className="mt-6">
          <button
            type="submit"
            disabled={loading}
            className="group relative w-full flex justify-center py-3 px-4 border border-transparent text-sm font-medium rounded-lg text-white bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transform transition duration-150 ease-in-out hover:scale-[1.02] shadow-md"
            data-testid="signup-button"
          >
            {loading ? tCommon("processing") : t("emailAuth.submitSignup")}
          </button>
        </div>
      </form>

      <p className="text-center text-xs text-gray-500 leading-relaxed" data-testid="auth-legal-notice">
        {tLegal("agreePrefix")}
        <Link href="/terms" className="text-blue-600 underline hover:text-blue-800">
          {tLegal("termsOfService")}
        </Link>
        {tLegal("conjunction")}
        <Link href="/privacy" className="text-blue-600 underline hover:text-blue-800">
          {tLegal("privacyPolicy")}
        </Link>
        {tLegal("agreeSuffix")}
      </p>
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
