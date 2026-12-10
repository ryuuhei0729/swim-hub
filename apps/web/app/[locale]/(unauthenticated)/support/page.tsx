import {
  QuestionMarkCircleIcon,
  BookOpenIcon,
  ChatBubbleLeftRightIcon,
} from "@heroicons/react/24/outline";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import React from "react";

import { BackButton } from "@/components/ui/BackButton";
import { Link } from "@/i18n/navigation";
import { SITE_URL } from "@/lib/constants";

import { FAQS_EN } from "./faqsEn";
import { FAQS_JA } from "./faqsJa";

// CSP nonce (M-1) 対応: layout.tsx が headers() で nonce を読むようになったため、
// force-static のままだとビルド時に nonce 無しの HTML が事前生成され、JSON-LD が
// CSP でブロックされる (script-src が 'nonce-...' のみで 'unsafe-inline' を含まないため)。
// リクエストごとに正しい nonce を HTML に埋め込むには動的レンダリングが必要。
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "legal.support" });
  return {
    title: t("metaTitle"),
    description: t("metaDesc"),
    alternates: { canonical: `${SITE_URL}/${locale}/support` },
  };
}

export default async function SupportPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const t = await getTranslations("legal.support");
  const faqs = locale === "ja" ? FAQS_JA : FAQS_EN;

  return (
    <div className="min-h-screen bg-blue-50">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        {/* ヘッダー */}
        <div className="mb-8">
          <BackButton />
          <div className="flex items-center mb-4">
            <QuestionMarkCircleIcon className="w-8 h-8 text-blue-600 mr-3" />
            <h1 className="text-3xl font-bold text-gray-900">{t("title")}</h1>
          </div>
          <p className="text-gray-600">{t("headerDescription")}</p>
        </div>

        {/* FAQセクション */}
        <div className="space-y-6">
          {faqs.map((category) => (
            <div key={category.category} className="bg-white rounded-lg shadow-sm p-6">
              <div className="flex items-center mb-4">
                <BookOpenIcon className="w-6 h-6 text-blue-600 mr-2" />
                <h2 className="text-xl font-semibold text-gray-900">{category.category}</h2>
              </div>
              <div className="space-y-4">
                {category.questions.map((faq, index) => (
                  <div key={index} className="border-l-4 border-blue-200 pl-4">
                    <h3 className="text-lg font-medium text-gray-900 mb-2">{faq.q}</h3>
                    <p className="text-gray-700 leading-relaxed">{faq.a}</p>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        {/* お問い合わせセクション */}
        <div className="mt-8 bg-white rounded-lg shadow-sm p-6">
          <div className="flex items-center mb-4">
            <ChatBubbleLeftRightIcon className="w-6 h-6 text-blue-600 mr-2" />
            <h2 className="text-xl font-semibold text-gray-900">{t("stillNotSolved")}</h2>
          </div>
          <p className="text-gray-700 mb-4">{t("stillNotSolvedDesc")}</p>
          <Link
            href="/contact"
            className="inline-flex items-center px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
          >
            {t("contactButton")}
          </Link>
        </div>
      </div>
    </div>
  );
}
