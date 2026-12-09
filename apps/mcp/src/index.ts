import OAuthProvider, { OAuthError } from "@cloudflare/workers-oauth-provider";

import { authorize } from "./authorize";
import { callback } from "./callback";
import { refreshSupabaseSession } from "./auth/refresh";
import type { Env, Props } from "./env";
import { handleMcp } from "./mcp";

/** MCP のアクセストークンの寿命 = min(設定値, Supabase の JWT の残り - 30秒)。KV の最小は 60 秒 */
function accessTtl(env: Env, expiresAt: number): number {
  const remaining = expiresAt - Math.floor(Date.now() / 1000) - 30;
  return Math.max(60, Math.min(Number(env.ACCESS_TTL_SECONDS), remaining));
}

const defaultHandler: ExportedHandler<Env> = {
  async fetch(req, env) {
    const { pathname } = new URL(req.url);
    if (pathname === "/authorize" && (req.method === "GET" || req.method === "POST")) return authorize(req, env);
    if (pathname === "/callback" && req.method === "GET") return callback(req, env);
    return new Response("not found", { status: 404 });
  },
};

const apiHandler = {
  fetch: (req: Request, env: Env, ctx: ExecutionContext) => handleMcp(req, env, ctx),
};

// OAuthProvider は env を構築時に持てないので、リクエストごとに env から設定を組む
function createProvider(env: Env): OAuthProvider<Env> {
  return new OAuthProvider<Env>({
    apiRoute: "/mcp",
    apiHandler,
    defaultHandler,
    authorizeEndpoint: "/authorize",
    tokenEndpoint: "/token",
    clientRegistrationEndpoint: "/register",
    scopesSupported: ["mcp:read"],
    requiredScopes: ["mcp:read"],
    resourceMetadata: {
      resource: `${env.PUBLIC_ORIGIN}/mcp`,
      authorization_servers: [env.PUBLIC_ORIGIN],
    },
    accessTokenTTL: Number(env.ACCESS_TTL_SECONDS),
    tokenExchangeCallback: async ({ grantType, props, env: callbackEnv }) => {
      const current = props as Props;
      if (grantType === "authorization_code") {
        return { accessTokenProps: current, accessTokenTTL: accessTtl(callbackEnv, current.sb.expires_at) };
      }
      if (grantType === "refresh_token") {
        const refreshed = await refreshSupabaseSession(callbackEnv, current.sb.refresh_token);
        if (!refreshed.ok) {
          const transient = refreshed.reason === "retry";
          throw new OAuthError(transient ? "temporarily_unavailable" : "invalid_grant", {
            description: transient ? "SwimHub に接続できません" : "SwimHub のセッションが終了しました",
            statusCode: transient ? 503 : 400,
          });
        }
        const next: Props = { userId: current.userId, clientName: current.clientName, sb: refreshed.sb };
        return { newProps: next, accessTokenProps: next, accessTokenTTL: accessTtl(callbackEnv, next.sb.expires_at) };
      }
    },
  });
}

export default {
  fetch: (req: Request, env: Env, ctx: ExecutionContext) => createProvider(env).fetch(req, env, ctx),
} satisfies ExportedHandler<Env>;
