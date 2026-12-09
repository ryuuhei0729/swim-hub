import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { issueBridgeCode } from "@/lib/mcp/issueBridgeCode";
import { createAdminClient } from "@/lib/supabase-server";
import { getServerUser } from "@/lib/supabase-server-auth";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "mcpAuthorize" });
  return { title: `${t("pageTitle")} | SwimHub` };
}

const REASON_MESSAGE_KEYS = {
  invalid_state: "invalidState",
  no_email: "noEmail",
  link_failed: "linkFailed",
} as const;

/**
 * MCP サーバ (apps/mcp) の同意の後に開かれる本人確認のページ (Server Component)。
 * ログイン済みの本人から受け渡しコードを作り、Worker の固定の /callback へ戻す。
 * 戻り先は環境変数の MCP_CALLBACK_URL だけで、query からは受け取らない。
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
  const callbackUrl = process.env.MCP_CALLBACK_URL;
  const secret = process.env.MCP_BRIDGE_SECRET;
  if (!user || !callbackUrl || !secret) {
    if (user) console.error("MCP_CALLBACK_URL・MCP_BRIDGE_SECRET が設定されていません");
    return <Notice>{t("linkFailed")}</Notice>;
  }

  const result = await issueBridgeCode(
    {
      user: { id: user.id, email: user.email },
      state: typeof state === "string" ? state : null,
      now: new Date(),
    },
    { admin: createAdminClient(), secret, callbackUrl },
  );
  if (!result.ok) {
    return <Notice>{t(REASON_MESSAGE_KEYS[result.reason])}</Notice>;
  }
  redirect(result.redirectTo);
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
