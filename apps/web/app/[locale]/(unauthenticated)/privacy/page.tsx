import { ShieldCheckIcon } from "@heroicons/react/24/outline";
import { formatDate } from "@apps/shared/utils/date";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import React from "react";

import { BackButton } from "@/components/ui/BackButton";
import type { Locale } from "@/i18n/routing";
import { SITE_URL } from "@/lib/constants";

import { PrivacyBodyEn } from "./PrivacyBodyEn";
import { PrivacyBodyJa } from "./PrivacyBodyJa";

export const revalidate = 3600; // 1時間ごとに再生成

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "legal.privacy" });
  return {
    title: t("metaTitle"),
    description: t("metaDesc"),
    alternates: { canonical: `${SITE_URL}/${locale}/privacy` },
  };
}

export default async function PrivacyPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const t = await getTranslations("legal.privacy");
  return (
    <div className="min-h-screen bg-blue-50">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        {/* ヘッダー */}
        <div className="mb-8">
          <BackButton />
          <div className="flex items-center mb-4">
            <ShieldCheckIcon className="w-8 h-8 text-blue-600 mr-3" />
            <h1 className="text-3xl font-bold text-gray-900">{t("title")}</h1>
          </div>
          <p className="text-sm text-gray-500">
            {t("lastUpdated")}: {formatDate(new Date("2026-12-10"), "long", locale as Locale)}
          </p>
        </div>

        {/* コンテンツ */}
        <div className="bg-white rounded-lg shadow-sm p-8 space-y-8">
          {locale === "ja" ? <PrivacyBodyJa /> : <PrivacyBodyEn />}
        </div>
      </div>
    </div>
  );
}
