/* eslint-disable */
// SwimHub MCP スパイク (フェーズ 0)。本実装ではない。マージしない。
import OAuthProvider, {
  OAuthError,
  type OAuthHelpers,
  type AuthRequest,
} from "@cloudflare/workers-oauth-provider";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

interface Env {
  OAUTH_KV: KVNamespace;
  OAUTH_PROVIDER: OAuthHelpers;
  PUBLIC_ORIGIN: string;
  WEB_AUTHORIZE_URL: string;
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string; // secret (anon は公開鍵だが設定は secret 側に置く)
  BRIDGE_SECRET: string; // web と共有する署名鍵
  ACCESS_TTL_SECONDS: string;
  CHECK_SESSION: string;
}

type SbSession = { access_token: string; refresh_token: string; expires_at: number };
type Props = { userId: string; sb: SbSession };

const enc = new TextEncoder();
const b64u = (buf: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function hmacKey(secret: string, usage: "sign" | "verify") {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [usage]);
}

/** web が作った一回限りのコードを検証する。state に束縛され、署名と期限を持つ */
async function verifyBridgeCode(code: string, state: string, secret: string): Promise<{ th: string; email: string }> {
  const [payload, sig] = code.split(".");
  if (!payload || !sig) throw new Error("bad_code");
  const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret, "verify"), unb64u(sig), enc.encode(payload));
  if (!ok) throw new Error("bad_signature");
  const body = JSON.parse(new TextDecoder().decode(unb64u(payload)));
  if (body.state !== state) throw new Error("state_mismatch");
  if (body.exp < Math.floor(Date.now() / 1000)) throw new Error("expired");
  return { th: body.th, email: body.email };
}

function anonClient(env: Env, accessToken?: string): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : undefined,
  });
}

function ttlFor(env: Env, sb: SbSession): number {
  const remaining = sb.expires_at - Math.floor(Date.now() / 1000) - 30;
  return Math.max(60, Math.min(Number(env.ACCESS_TTL_SECONDS), remaining));
}

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// ---------- /authorize・/callback (defaultHandler) ----------
const defaultHandler: ExportedHandler<Env> = {
  async fetch(req, env) {
    const url = new URL(req.url);
    const oauth = env.OAUTH_PROVIDER;

    if (url.pathname === "/authorize" && req.method === "GET") {
      const authReq = await oauth.parseAuthRequest(req);
      const details = await oauth.describeConsent(authReq);
      const consent = await oauth.beginConsent(authReq);
      consent.headers.set("Content-Type", "text/html; charset=utf-8");
      return new Response(
        `<!doctype html><meta charset="utf-8"><h1>Allow ${esc(details.clientName)}?</h1>
<p>redirect: <b>${esc(details.redirectHost)}</b> scope: ${esc(details.scope.join(" "))}</p>
<form method="post"><input type="hidden" name="handle" value="${esc(consent.handle)}">
<button name="decision" value="approve">Allow</button><button name="decision" value="deny">Deny</button></form>`,
        { headers: consent.headers },
      );
    }

    if (url.pathname === "/authorize" && req.method === "POST") {
      const form = await req.formData();
      const handle = String(form.get("handle"));
      if (form.get("decision") !== "approve") {
        const denied = await oauth.denyConsent(req, handle);
        denied.headers.set("Location", denied.redirectTo);
        return new Response(null, { status: 302, headers: denied.headers });
      }
      const approved = await oauth.approveConsent(req, handle);
      const { state, headers } = await oauth.beginUpstream(approved.request, { headers: approved.headers });
      const to = new URL(env.WEB_AUTHORIZE_URL);
      to.searchParams.set("state", state);
      headers.set("Location", to.toString());
      return new Response(null, { status: 302, headers });
    }

    if (url.pathname === "/callback" && req.method === "GET") {
      const state = url.searchParams.get("state") ?? "";
      const { request: original, headers } = await oauth.finishUpstream(req);
      try {
        const { th } = await verifyBridgeCode(url.searchParams.get("code") ?? "", state, env.BRIDGE_SECRET);
        // Worker 自身が anon キーで verifyOtp する = ブラウザ経由で refresh token が渡らない
        const sbc = anonClient(env);
        const { data, error } = await sbc.auth.verifyOtp({ token_hash: th, type: "magiclink" });
        if (error || !data.session || !data.user) throw new Error("verify_failed:" + error?.message);
        const s = data.session;
        const { redirectTo } = await oauth.completeAuthorization({
          request: original,
          userId: data.user.id,
          metadata: {},
          scope: original.scope,
          props: {
            userId: data.user.id,
            sb: { access_token: s.access_token, refresh_token: s.refresh_token, expires_at: s.expires_at! },
          } satisfies Props,
        });
        headers.set("Location", redirectTo);
        return new Response(null, { status: 302, headers });
      } catch (e) {
        console.log("callback failed:", (e as Error).message);
        headers.set("Location", `${original.redirectUri}?error=access_denied&state=${encodeURIComponent(original.state ?? "")}`);
        return new Response(null, { status: 302, headers });
      }
    }

    if (url.pathname === "/health") return new Response("ok");
    return new Response("not found", { status: 404 });
  },
};

// ---------- /mcp (apiHandler) ----------
function unauthorized(env: Env, description: string): Response {
  return new Response(JSON.stringify({ error: "invalid_token", error_description: description }), {
    status: 401,
    headers: {
      "Content-Type": "application/json",
      "WWW-Authenticate": `Bearer error="invalid_token", error_description="${description}", resource_metadata="${env.PUBLIC_ORIGIN}/.well-known/oauth-protected-resource/mcp"`,
    },
  });
}

const text = (t: string, structured?: Record<string, unknown>, isError = false) => ({
  content: [{ type: "text" as const, text: t }],
  ...(structured ? { structuredContent: structured } : {}),
  ...(isError ? { isError: true } : {}),
});

const accessTokenRef = { token: "", refresh: "" };
function buildServer(sb: SupabaseClient, userId: string) {
  const server = new McpServer({ name: "swimhub-spike", version: "0.0.0" });
  const ann = (readOnly: boolean) => ({ readOnlyHint: readOnly, destructiveHint: false, openWorldHint: false });

  server.registerTool(
    "list_my_records",
    {
      title: "自分の記録を一覧",
      description: "本人の records を新しい順に返す",
      inputSchema: { limit: z.number().int().min(1).max(50).default(5), unfiltered: z.boolean().default(false) },
      annotations: ann(true),
    },
    async ({ limit, unfiltered }) => {
      let q = sb.from("records").select("id,time,pool_type,style_id,created_at").order("created_at", { ascending: false }).limit(limit);
      if (!unfiltered) q = q.eq("user_id", userId); // unfiltered は RLS だけで絞れているかの実測用
      const { data, error } = await q;
      if (error) return text(`error: ${error.code} ${error.message}`, { code: error.code }, true);
      return text(`${data.length} records`, { records: data });
    },
  );

  server.registerTool(
    "create_practice_log",
    {
      title: "練習ログを作成",
      description: "練習 1件・ログ 1件・タイム N件を作る (スパイク最小版)",
      inputSchema: {
        date: z.string(),
        as_user_id: z.string().optional(), // スパイク専用: 他人の ID での書き込みが RLS で拒否されるかの実測
        style: z.string().default("Fr"),
        distance: z.number().int().default(50),
        rep_count: z.number().int().default(1),
        set_count: z.number().int().default(1),
        time_count: z.number().int().min(0).max(100).default(0),
        one_by_one: z.boolean().default(false), // スパイク専用: 1行ずつ INSERT したときの部分保存の実測
      },
      annotations: ann(false),
    },
    async (a) => {
      const uid = a.as_user_id ?? userId;
      const p = await sb.from("practices").insert({ user_id: uid, date: a.date }).select("id").single();
      if (p.error) return text(`error(practices): ${p.error.code} ${p.error.message}`, { code: p.error.code, step: "practices" }, true);
      const l = await sb
        .from("practice_logs")
        .insert({ user_id: uid, practice_id: p.data.id, style: a.style, swim_category: "Swim", rep_count: a.rep_count, set_count: a.set_count, distance: a.distance })
        .select("id")
        .single();
      if (l.error) return text(`error(practice_logs): ${l.error.code} ${l.error.message}`, { code: l.error.code, step: "practice_logs", practice_id: p.data.id }, true);
      const rows = Array.from({ length: a.time_count }, (_, i) => ({
        user_id: uid, practice_log_id: l.data.id, rep_number: (i % a.rep_count) + 1, set_number: Math.floor(i / a.rep_count) + 1, time: 30 + i / 100,
      }));
      let saved = 0;
      if (rows.length) {
        if (a.one_by_one) {
          for (const r of rows) {
            const { error } = await sb.from("practice_times").insert(r);
            if (error) return text(`error(practice_times): ${error.code} ${error.message}`, { code: error.code, hint: error.hint, step: "practice_times", saved_before_error: saved, practice_id: p.data.id, log_id: l.data.id }, true);
            saved++;
          }
        } else {
          const { error } = await sb.from("practice_times").insert(rows);
          if (error) return text(`error(practice_times): ${error.code} ${error.message}`, { code: error.code, hint: error.hint, step: "practice_times", saved_before_error: 0, practice_id: p.data.id, log_id: l.data.id }, true);
          saved = rows.length;
        }
      }
      return text(`saved ${saved} times`, { practice_id: p.data.id, log_id: l.data.id, saved });
    },
  );
  server.registerTool(
    "spike_session_info",
    { title: "スパイク用: Supabase セッションの非秘匿情報", description: "session_id・exp・refresh token の SHA-256 先頭8桁", inputSchema: {}, annotations: ann(true) },
    async () => {
      const claims = JSON.parse(atob(accessTokenRef.token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      const h = b64u(await crypto.subtle.digest("SHA-256", enc.encode(accessTokenRef.refresh))).slice(0, 8);
      return text("info", { sub: claims.sub, role: claims.role, session_id: claims.session_id, exp: claims.exp, amr: claims.amr, refresh_hash: h });
    },
  );
  return server;
}

const apiHandler: ExportedHandler<Env> & { fetch: NonNullable<ExportedHandler<Env>["fetch"]> } = {
  async fetch(req, env, ctx) {
    const props = (ctx as unknown as { props: Props }).props;
    if (env.CHECK_SESSION === "1") {
      // Supabase 側のセッションがまだ生きているか。JWT は署名と exp だけでは失効しないため GoTrue に聞く
      const { error } = await anonClient(env).auth.getUser(props.sb.access_token);
      if (error) {
        console.log("session check failed:", error.status, (error as { code?: string }).code);
        return unauthorized(env, "supabase_session_revoked");
      }
    }
    const sb = anonClient(env, props.sb.access_token);
    accessTokenRef.token = props.sb.access_token; accessTokenRef.refresh = props.sb.refresh_token; // スパイクの debug 用 (リクエスト並行なら競合する)
    const server = buildServer(sb, props.userId);
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    return transport.handleRequest(req);
  },
};

// OAuthProvider は env を構築時に持てないので、リクエストごとに env から設定を組む
export default new OAuthProvider<Env>({
  apiRoute: "/mcp",
  apiHandler: apiHandler as never,
  defaultHandler: defaultHandler as never,
  authorizeEndpoint: "/authorize",
  tokenEndpoint: "/token",
  clientRegistrationEndpoint: "/register",
  scopesSupported: ["mcp:read", "mcp:write"],
  requiredScopes: ["mcp:read"],
  resourceMetadata: {
    resource: "http://localhost:8799/mcp",
    authorization_servers: ["http://localhost:8799"],
  },
  accessTokenTTL: 3000,
  tokenExchangeCallback: async ({ grantType, props, env }) => {
    const p = props as Props;
    if (grantType === "authorization_code") {
      return { accessTokenProps: p, accessTokenTTL: ttlFor(env, p.sb) };
    }
    if (grantType === "refresh_token") {
      const { data, error } = await anonClient(env).auth.refreshSession({ refresh_token: p.sb.refresh_token });
      if (error || !data.session) {
        const transient = !error || error.name === "AuthRetryableFetchError" || (error.status ?? 0) >= 500;
        console.log("supabase refresh failed:", error?.name, error?.status, (error as { code?: string })?.code);
        throw new OAuthError(transient ? "temporarily_unavailable" : "invalid_grant", {
          description: transient ? "upstream unavailable" : "SwimHub session ended",
          statusCode: transient ? 503 : 400,
        });
      }
      const s = data.session;
      const next: Props = { userId: p.userId, sb: { access_token: s.access_token, refresh_token: s.refresh_token, expires_at: s.expires_at! } };
      return { newProps: next, accessTokenProps: next, accessTokenTTL: ttlFor(env, next.sb) };
    }
  },
});
