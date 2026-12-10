"use server";

import {
  listMcpGrants,
  revokeMcpGrant,
  type ListMcpGrantsResult,
  type RevokeMcpGrantResult,
} from "@/lib/mcp/grants";
import { createAuthenticatedServerClient, getServerUser } from "@/lib/supabase-server-auth";

/** ログイン済みの本人の access_token (サーバーのセッションから取る。ブラウザには返さない) */
async function getAccessToken(): Promise<string | null> {
  const user = await getServerUser();
  if (!user) return null;
  const supabase = await createAuthenticatedServerClient();
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

export async function listMcpGrantsAction(): Promise<ListMcpGrantsResult> {
  const accessToken = await getAccessToken();
  if (!accessToken) return { ok: false, reason: "unauthorized" };
  return listMcpGrants({ callbackUrl: process.env.MCP_CALLBACK_URL, accessToken });
}

export async function revokeMcpGrantAction(grantId: string): Promise<RevokeMcpGrantResult> {
  const accessToken = await getAccessToken();
  if (!accessToken) return { ok: false, reason: "unauthorized" };
  return revokeMcpGrant({ callbackUrl: process.env.MCP_CALLBACK_URL, accessToken, grantId });
}
