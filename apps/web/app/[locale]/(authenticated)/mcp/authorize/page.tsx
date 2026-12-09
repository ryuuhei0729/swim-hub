import type { Metadata } from "next";
import Image from "next/image";
import { getTranslations } from "next-intl/server";

import { getServerUser } from "@/lib/supabase-server-auth";
import McpAuthorizeConfirm from "./_client/McpAuthorizeConfirm";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "mcpAuthorize" });
  return { title: `${t("pageTitle")} | SwimHub` };
}

/**
 * ログイン画面と同じ見た目の1枚のカード (淡い青の背景・白い角丸のカード・SwimHub のアイコン)。
 * オンボーディングと同じく、アプリの枠 (ヘッダー・サイドバー) の上に全画面で重ねる
 */
function McpCard({ title, lead, children }: { title: string; lead?: string; children?: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-blue-50 px-4 py-12">
      <div className="w-full max-w-md space-y-5 rounded-2xl bg-white p-6 shadow-xl sm:p-8">
        <div className="flex flex-col items-center gap-3 text-center">
          <Image src="/favicon.png" alt="SwimHub" width={56} height={56} className="rounded-[14px]" />
          <h1 className="text-balance text-xl font-extrabold text-gray-900 sm:text-2xl">{title}</h1>
          {lead && <p className="text-xs text-gray-600 sm:text-sm">{lead}</p>}
        </div>
        {children}
      </div>
    </div>
  );
}

function Notice({ title, message }: { title: string; message: string }) {
  return (
    <McpCard title={title}>
      <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
        {message}
      </p>
    </McpCard>
  );
}

/**
 * MCP サーバ (apps/mcp) の同意の後に開かれる確認画面 (Server Component)。
 * ここでは何も発行しない (GET で開くだけで連携が進まないように)。
 * 「連携する」を押すと Server Action (actions.ts) が受け渡しコードを作って Worker の /callback へ戻す。
 */
export default async function McpAuthorizePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ state?: string | string[] }>;
}) {
  const { locale } = await params;
  const { state } = await searchParams;
  const t = await getTranslations({ locale, namespace: "mcpAuthorize" });

  const user = await getServerUser();
  if (!user) return <Notice title={t("pageTitle")} message={t("linkFailed")} />;
  if (typeof state !== "string" || state.trim() === "") return <Notice title={t("pageTitle")} message={t("invalidState")} />;
  if (!user.email) return <Notice title={t("pageTitle")} message={t("noEmail")} />;

  return (
    <McpCard title={t("confirmMessage")} lead={t("confirmLead")}>
      <McpAuthorizeConfirm
        email={user.email}
        state={state}
        authorizePath={`/${locale}/mcp/authorize?state=${encodeURIComponent(state)}`}
      />
    </McpCard>
  );
}
