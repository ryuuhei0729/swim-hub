"use client";

import { CheckCircleIcon } from "@heroicons/react/24/outline";
import { useTranslations } from "next-intl";
import type { PasswordChecks } from "@apps/shared/utils/validators";

/** パスワードの条件チェックリスト (新規登録・パスワード変更・パスワード再設定で共通) */
export function PasswordRequirementsList({ checks }: { checks: PasswordChecks }) {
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
