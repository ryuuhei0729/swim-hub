import type { Metadata } from "next";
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

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-2xl p-4 sm:p-6">
      <div className="rounded-lg bg-white p-6 shadow text-gray-800" role="alert">
        {children}
      </div>
    </div>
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
  if (!user) return <Notice>{t("linkFailed")}</Notice>;
  if (typeof state !== "string" || state.trim() === "") return <Notice>{t("invalidState")}</Notice>;
  if (!user.email) return <Notice>{t("noEmail")}</Notice>;

  return (
    <Notice>
      <McpAuthorizeConfirm
        email={user.email}
        state={state}
        authorizePath={`/${locale}/mcp/authorize?state=${encodeURIComponent(state)}`}
      />
    </Notice>
  );
}
