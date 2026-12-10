import OAuthProvider, { OAuthError } from "@cloudflare/workers-oauth-provider";

import { authorize } from "./authorize";
import { callback } from "./callback";
import { favicon, FAVICON_PATHS, home } from "./favicon";
import { grants } from "./grants";
import { MCP_SCOPE } from "./scope";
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
    const isRead = req.method === "GET" || req.method === "HEAD";
    if (FAVICON_PATHS.has(pathname) && isRead) return favicon(req);
    if (pathname === "/" && isRead) return home();
    if (pathname === "/authorize" && (req.method === "GET" || req.method === "POST")) return authorize(req, env);
    if (pathname === "/callback" && req.method === "GET") return callback(req, env);
    if (pathname === "/grants" || pathname.startsWith("/grants/")) return grants(req, env);
    if (pathname === "/.well-known/openai-apps-challenge" && req.method === "GET") {
      // OpenAI のドメイン確認。トークンだけをそのまま返す (var が空か無ければ 404)
      const token = env.OPENAI_APPS_CHALLENGE?.trim();
      return token
        ? new Response(token, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } })
        : new Response("not found", { status: 404 });
    }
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
    scopesSupported: [MCP_SCOPE],
    requiredScopes: [MCP_SCOPE],
    // 使っている間は連携を延ばし、30日使わなければ切れる。DCR のクライアントの登録 (既定 90日) は、
    // /token が成功するたびにライブラリが残りの半分を切ったら延ばすので、既定のままにする
    refreshTokenIdleTTL: 30 * 24 * 60 * 60,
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
