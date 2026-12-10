import { SparklesIcon } from "@heroicons/react/24/outline";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import React from "react";

import { BackButton } from "@/components/ui/BackButton";
import { Link } from "@/i18n/navigation";
import { SITE_URL } from "@/lib/constants";

import { getAiPageCopy } from "./content";

export const revalidate = 3600; // 1時間ごとに再生成

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "legal.ai" });
  return {
    title: t("metaTitle"),
    description: t("metaDesc"),
    alternates: { canonical: `${SITE_URL}/${locale}/ai` },
  };
}

const LINK_CLASS = "text-blue-600 hover:text-blue-800 underline";

export default async function AiPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getTranslations("legal.ai");
  const c = getAiPageCopy(locale);

  return (
    <div className="min-h-screen bg-blue-50">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        {/* ヘッダー */}
        <div className="mb-8">
          <BackButton />
          <div className="flex items-center mb-4">
            <SparklesIcon className="w-8 h-8 text-blue-600 mr-3" />
            <h1 className="text-3xl font-bold text-gray-900">{t("title")}</h1>
          </div>
          <p className="text-gray-600">{c.intro}</p>
        </div>

        <div className="space-y-6">
          <section className="bg-white rounded-lg shadow-sm p-6">
            <h2 className="text-xl font-semibold text-gray-900 mb-4">{c.canDoTitle}</h2>
            <ul className="list-disc list-inside space-y-2 text-gray-700 ml-4">
              {c.canDo.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>

          <section className="bg-white rounded-lg shadow-sm p-6">
            <h2 className="text-xl font-semibold text-gray-900 mb-4">{c.connectTitle}</h2>
            <p className="text-gray-700 leading-relaxed mb-4">{c.connectIntro}</p>
            <div className="space-y-4">
              <div className="border-l-4 border-blue-200 pl-4">
                <h3 className="text-lg font-medium text-gray-900 mb-2">{c.claudeTitle}</h3>
                <ol className="list-decimal list-inside space-y-1 text-gray-700">
                  {c.claudeSteps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </div>
              <div className="border-l-4 border-blue-200 pl-4">
                <h3 className="text-lg font-medium text-gray-900 mb-2">{c.chatgptTitle}</h3>
                <ol className="list-decimal list-inside space-y-1 text-gray-700">
                  {c.chatgptSteps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </div>
              <div className="border-l-4 border-blue-200 pl-4">
                <h3 className="text-lg font-medium text-gray-900 mb-2">{c.otherTitle}</h3>
                <p className="text-gray-700 leading-relaxed">{c.otherLead}</p>
                <p
                  data-testid="ai-other-prompt"
                  className="mt-2 rounded-md border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-800 select-all break-words"
                >
                  {c.otherPrompt}
                </p>
              </div>
            </div>
            <p className="text-sm text-gray-500 mt-4">{c.connectNote}</p>
          </section>

          <section className="bg-white rounded-lg shadow-sm p-6">
            <h2 className="text-xl font-semibold text-gray-900 mb-4">{c.toolsTitle}</h2>
            <p className="text-gray-700 leading-relaxed mb-4">{c.toolsIntro}</p>
            {/* 狭い幅では行ごとに縦に積む (ツール名・できること・種類)。sm 以上は表 */}
            <table className="w-full text-left text-sm text-gray-700">
              <thead className="hidden sm:table-header-group">
                <tr className="border-b border-gray-200 text-gray-900">
                  <th className="py-2 pr-4 font-medium">{c.toolHeaders.name}</th>
                  <th className="py-2 pr-4 font-medium">{c.toolHeaders.summary}</th>
                  <th className="py-2 font-medium whitespace-nowrap">{c.toolHeaders.kind}</th>
                </tr>
              </thead>
              <tbody className="block sm:table-row-group">
                {c.tools.map((tool) => (
                  <tr
                    key={tool.name}
                    className="block sm:table-row border-b border-gray-100 py-2 sm:py-0 align-top"
                  >
                    <td className="block sm:table-cell sm:py-2 sm:pr-4 font-mono text-xs break-all sm:whitespace-nowrap sm:break-normal">
                      {tool.name}
                    </td>
                    <td className="block sm:table-cell sm:py-2 sm:pr-4">{tool.summary}</td>
                    <td className="block sm:table-cell sm:py-2 text-gray-500 sm:text-gray-700 sm:whitespace-nowrap">
                      {c.kindLabels[tool.kind]}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="bg-white rounded-lg shadow-sm p-6">
            <h2 className="text-xl font-semibold text-gray-900 mb-4">{c.examplesTitle}</h2>
            <div className="space-y-4">
              {c.examples.map((example) => (
                <div key={example.title} className="border-l-4 border-blue-200 pl-4">
                  <h3 className="text-lg font-medium text-gray-900 mb-2">{example.title}</h3>
                  <p className="text-gray-700 leading-relaxed">{example.prompt}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="bg-white rounded-lg shadow-sm p-6">
            <h2 className="text-xl font-semibold text-gray-900 mb-4">{c.dataTitle}</h2>
            <ul className="list-disc list-inside space-y-2 text-gray-700 ml-4">
              {c.dataItems.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <p className="text-gray-700 mt-4">
              {c.privacyLinkPrefix}
              <Link href="/privacy" className={LINK_CLASS}>
                {c.privacyLinkLabel}
              </Link>
              {c.privacyLinkMiddle}
              <Link href="/terms" className={LINK_CLASS}>
                {c.termsLinkLabel}
              </Link>
              {c.privacyLinkSuffix}
            </p>
          </section>

          <section className="bg-white rounded-lg shadow-sm p-6">
            <h2 className="text-xl font-semibold text-gray-900 mb-4">{c.limitsTitle}</h2>
            <ul className="list-disc list-inside space-y-2 text-gray-700 ml-4">
              {c.limits.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>

          <section className="bg-white rounded-lg shadow-sm p-6">
            <h2 className="text-xl font-semibold text-gray-900 mb-4">{c.disconnectTitle}</h2>
            <ul className="list-disc list-inside space-y-2 text-gray-700 ml-4">
              {c.disconnectItems.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <p className="text-gray-700 mt-4">
              {c.contactPrefix}
              <Link href="/contact" className={LINK_CLASS}>
                {c.contactLinkLabel}
              </Link>
              {c.contactMiddle}
              <Link href="/support" className={LINK_CLASS}>
                {c.supportLinkLabel}
              </Link>
              {c.contactSuffix}
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
