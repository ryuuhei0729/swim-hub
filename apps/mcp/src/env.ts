import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";

/** secret は SUPABASE_URL・SUPABASE_ANON_KEY・BRIDGE_SECRET の3つだけ */
export interface Env {
  OAUTH_KV: KVNamespace;
  OAUTH_PROVIDER: OAuthHelpers;
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  BRIDGE_SECRET: string;
  PUBLIC_ORIGIN: string;
  WEB_AUTHORIZE_URL: string;
  ACCESS_TTL_SECONDS: string;
  /** OpenAI のドメイン確認のトークン。空か無ければルートは 404 */
  OPENAI_APPS_CHALLENGE?: string;
}

/** MCP のトークンに暗号化して持たせるもの (Supabase の MCP 専用セッション) */
export type Props = {
  userId: string;
  clientName: string;
  sb: { access_token: string; refresh_token: string; expires_at: number };
};
