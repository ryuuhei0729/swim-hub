import React, { Suspense } from "react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { createAuthenticatedServerClient } from "@/lib/supabase-server-auth";
import PracticeLogDataLoader from "./_server/PracticeLogDataLoader";
import { FreshServerRender } from "@/components/ui/FreshServerRender";
import PracticeLogLoading from "./loading";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ teamId: string; practiceId: string; locale: string }>;
}): Promise<Metadata> {
  const { practiceId, locale } = await params;
  const t = await getTranslations({ locale, namespace: "teamsAdmin" });
  const supabase = await createAuthenticatedServerClient();
  const { data: practice } = await supabase
    .from("practices")
    .select("title")
    .eq("id", practiceId)
    .single<{ title: string | null }>();

  const pageLabel = t("practiceLog.pageTitle");
  return {
    title: practice?.title
      ? `${practice.title} - ${pageLabel} | SwimHub`
      : `${pageLabel} | SwimHub`,
  };
}

interface PracticeLogPageProps {
  params: Promise<{ teamId: string; practiceId: string }>;
  searchParams: Promise<{ scannerHandoff?: string | string[] }>;
}

/**
 * チーム練習代理入力ページ（Server Component）
 * adminがチームメンバーのPractice_Log/Practice_timeを代理入力する
 */
export default async function PracticeLogPage({ params, searchParams }: PracticeLogPageProps) {
  const [{ teamId, practiceId }, { scannerHandoff }] = await Promise.all([params, searchParams]);
  const scannerHandoffId = Array.isArray(scannerHandoff) ? scannerHandoff[0] : scannerHandoff;

  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-gray-50">
          <div className="p-6 space-y-6">
            <div className="bg-white rounded-lg shadow p-6">
              <div className="animate-pulse">
                <div className="h-8 bg-gray-200 rounded w-1/3 mb-4"></div>
                <div className="h-4 bg-gray-200 rounded w-1/2 mb-2"></div>
                <div className="h-4 bg-gray-200 rounded w-2/3"></div>
              </div>
            </div>
          </div>
        </div>
      }
    >
      {/* 保存した直後に同じ画面を開き直すと、ページ遷移のキャッシュに残った保存前のデータで
          フォームが開き、重複登録や上書きになる。使い回された描画なら最新を取り直す */}
      <FreshServerRender renderId={crypto.randomUUID()} fallback={<PracticeLogLoading />}>
        <PracticeLogDataLoader
          teamId={teamId}
          practiceId={practiceId}
          scannerHandoffId={scannerHandoffId}
        />
      </FreshServerRender>
    </Suspense>
  );
}
