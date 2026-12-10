import type { GrantSummary } from "@cloudflare/workers-oauth-provider";

import { classifySessionError } from "./auth/session";
import type { Env } from "./env";
import { createSupabase } from "./supabase";

// Worker の応答は web (Server Action) とモバイル (ネイティブの fetch) だけが読む。ブラウザから直接は呼ばないので CORS のヘッダは付けない
const JSON_HEADERS = { "Content-Type": "application/json", "Cache-Control": "no-store" };

function json(status: number, body: unknown, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...headers } });
}

function methodNotAllowed(allow: string): Response {
  return json(405, { error: "method_not_allowed" }, { Allow: allow });
}

/**
 * `Authorization: Bearer <Supabase の access_token>` を getUser で確かめ、本人の userId を返す。
 * userId は確かめた JWT からだけ取る (パス・クエリ・ボディからは取らない)。
 */
async function authenticate(req: Request, env: Env): Promise<{ userId: string } | Response> {
  const match = /^Bearer\s+(\S+)$/i.exec(req.headers.get("Authorization") ?? "");
  if (!match?.[1]) return json(401, { error: "invalid_token" });
  const { data, error } = await createSupabase(env).auth.getUser(match[1]);
  if (error) {
    console.error("grants: JWT を確かめられませんでした", error.name, error.status);
    return classifySessionError(error) === "reauth"
      ? json(401, { error: "invalid_token" })
      : json(503, { error: "temporarily_unavailable" }, { "Retry-After": "5" });
  }
  if (!data.user) return json(401, { error: "invalid_token" });
  return { userId: data.user.id };
}

/** 本人の grant をページ送りの最後まで読む */
async function listAll(env: Env, userId: string): Promise<GrantSummary[]> {
  const grants: GrantSummary[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.OAUTH_PROVIDER.listUserGrants(userId, { limit: 1000, cursor });
    grants.push(...page.items);
    cursor = page.cursor;
  } while (cursor);
  return grants;
}

async function clientNameOf(env: Env, grant: GrantSummary, cache: Map<string, string | null>): Promise<string | null> {
  const fromMetadata = (grant.metadata as { clientName?: unknown } | null | undefined)?.clientName;
  if (typeof fromMetadata === "string" && fromMetadata !== "") return fromMetadata;
  if (cache.has(grant.clientId)) return cache.get(grant.clientId) ?? null;
  let name: string | null = null;
  try {
    name = (await env.OAUTH_PROVIDER.lookupClient(grant.clientId))?.clientName || null;
  } catch (e) {
    // クライアントを引けなくても一覧は返す (名前だけ null)
    console.error("grants: クライアント名を引けませんでした", e instanceof Error ? e.name : "unknown");
  }
  cache.set(grant.clientId, name);
  return name;
}

async function listGrants(env: Env, userId: string): Promise<Response> {
  const grants = (await listAll(env, userId)).sort((a, b) => b.createdAt - a.createdAt);
  const cache = new Map<string, string | null>();
  const items = [];
  for (const grant of grants) {
    items.push({
      id: grant.id,
      client_name: await clientNameOf(env, grant, cache),
      created_at: new Date(grant.createdAt * 1000).toISOString(),
    });
  }
  return json(200, { grants: items });
}

async function deleteGrant(env: Env, userId: string, id: string): Promise<Response> {
  // revokeGrant は存在を確かめないので、本人のキー (userId は確かめた JWT から) に grant があるときだけ消す。
  // 一覧 (KV の list) は拠点への反映が遅れることがあるので、キーを直接読む
  const own = await env.OAUTH_KV.get(`grant:${userId}:${id}`);
  if (own === null) return json(404, { error: "not_found" });
  await env.OAUTH_PROVIDER.revokeGrant(id, userId);
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}

/** GET /grants (本人の連携の一覧) と DELETE /grants/:id (解除) */
export async function grants(req: Request, env: Env): Promise<Response> {
  const { pathname } = new URL(req.url);
  const idMatch = /^\/grants\/([^/]+)$/.exec(pathname);
  const isList = pathname === "/grants";
  // id の無い /grants/ はどのメソッドでも 405
  if (!isList && !idMatch) return methodNotAllowed("GET");
  if (isList ? req.method !== "GET" : req.method !== "DELETE") return methodNotAllowed(isList ? "GET" : "DELETE");

  const auth = await authenticate(req, env);
  if (auth instanceof Response) return auth;

  try {
    if (isList) return await listGrants(env, auth.userId);
    // 形の不正な id は KV に問い合わせず 404
    const id = idMatch?.[1] ?? "";
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return json(404, { error: "not_found" });
    return await deleteGrant(env, auth.userId, id);
  } catch (e) {
    console.error("grants が失敗しました", e instanceof Error ? e.name : "unknown");
    return json(503, { error: "temporarily_unavailable" }, { "Retry-After": "5" });
  }
}
