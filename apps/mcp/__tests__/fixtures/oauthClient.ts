// Worker の統合テスト用: MCP クライアント (Claude・ChatGPT) とブラウザの代役。
// Worker の default export の fetch(request, env, ctx) を、プロセスの中で直接呼ぶ。
//
// 流れ (仕様 3章):
//   メタデータの探索 → DCR (/register) → /authorize (同意画面) → 同意の POST → web の /mcp/authorize へ redirect
//   → (web の代役) 受け渡しコードを signMcpBridgeCode で作る → /callback → クライアントの redirect_uri に code
//   → /token (PKCE) → アクセストークン → /mcp (JSON-RPC)
//
// 同意画面の HTML から読むもの (★ QA が決めた。Developer と合わせる):
//   - <form method="post"> の hidden の input をすべて送り返す
//   - 許可は <button name="decision" value="approve">、拒否は <button name="decision" value="deny">

import { createHash, randomBytes } from "node:crypto";

import { createMemoryKv, type MemoryKv } from "./memoryKv";
import { SUPABASE_URL } from "./supabaseHttp";

export const ORIGIN = "https://mcp.swim-hub.app";
export const WEB_AUTHORIZE_URL = "https://swim-hub.app/mcp/authorize";
export const BRIDGE_SECRET = "qa-worker-bridge-secret-0123456789abcdef012345";
export const SUPABASE_ANON_KEY = "qa-anon-key";
export const CLIENT_REDIRECT_URI = "https://client.example/oauth/callback";
export const CLIENT_STATE = "client-state-123";
export const TOKEN_HASH = "qa_token_hash_SBSECRETTOKENHASH";

type WorkerLike = { fetch: (req: Request, env: unknown, ctx: unknown) => Promise<Response> | Response };

export type Env = {
  OAUTH_KV: MemoryKv;
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  BRIDGE_SECRET: string;
  PUBLIC_ORIGIN: string;
  WEB_AUTHORIZE_URL: string;
  ACCESS_TTL_SECONDS: string;
  /** OpenAI のドメイン確認のトークン (PR3b。var が無い環境を再現するため省略できる) */
  OPENAI_APPS_CHALLENGE?: string;
};

export function makeEnv(): Env {
  return {
    OAUTH_KV: createMemoryKv(),
    SUPABASE_URL,
    SUPABASE_ANON_KEY,
    BRIDGE_SECRET,
    PUBLIC_ORIGIN: ORIGIN,
    WEB_AUTHORIZE_URL,
    ACCESS_TTL_SECONDS: "3000",
  };
}

/** Worker の応答を記録しながら呼ぶ。waitUntil に渡された処理は drain() で待つ */
export function makeRunner(worker: WorkerLike, env: Env) {
  const pending: Promise<unknown>[] = [];
  const seen: Array<{ url: string; status: number; headers: Record<string, string>; body: string }> = [];
  const ctx = {
    waitUntil: (p: Promise<unknown>) => {
      pending.push(p.catch(() => undefined));
    },
    passThroughOnException: () => {},
    props: {},
  };
  async function call(req: Request): Promise<Response> {
    const res = await worker.fetch(req, env, ctx);
    const body = await res.clone().text();
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      headers[k] = v;
    });
    for (const c of res.headers.getSetCookie()) headers[`set-cookie:${c.slice(0, 20)}`] = c;
    seen.push({ url: req.url, status: res.status, headers, body });
    return res;
  }
  async function drain() {
    while (pending.length > 0) await pending.shift();
  }
  return { call, drain, seen, ctx };
}

export type Runner = ReturnType<typeof makeRunner>;

// ---------------------------------------------------------------------------
// ブラウザの cookie
// ---------------------------------------------------------------------------
export class CookieJar {
  private jar = new Map<string, string>();
  absorb(res: Response) {
    for (const raw of res.headers.getSetCookie()) {
      const [pair, ...attrs] = raw.split(";");
      const eq = (pair ?? "").indexOf("=");
      if (eq < 0) continue;
      const name = (pair ?? "").slice(0, eq).trim();
      const value = (pair ?? "").slice(eq + 1).trim();
      const expired = attrs.some((a) => /^\s*max-age=0\s*$/i.test(a) || /^\s*expires=thu, 01 jan 1970/i.test(a));
      if (expired || value === "") this.jar.delete(name);
      else this.jar.set(name, value);
    }
  }
  header(): string {
    return [...this.jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

// ---------------------------------------------------------------------------
// 同意画面の HTML
// ---------------------------------------------------------------------------
function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([a-zA-Z_:-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    out[(m[1] ?? "").toLowerCase()] = decodeEntities(m[3] ?? m[4] ?? m[5] ?? "");
  }
  return out;
}

export function parseConsentForm(html: string): { action: string | null; fields: URLSearchParams; buttons: Array<Record<string, string>> } {
  const formTag = /<form\b[^>]*>/i.exec(html)?.[0];
  if (!formTag) throw new Error(`同意画面に <form> が無い: ${html.slice(0, 300)}`);
  const fields = new URLSearchParams();
  for (const m of html.matchAll(/<input\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    if ((a.type ?? "").toLowerCase() === "hidden" && a.name) fields.append(a.name, a.value ?? "");
  }
  const buttons = [...html.matchAll(/<button\b[^>]*>/gi)].map((m) => attrs(m[0]));
  return { action: attrs(formTag).action ?? null, fields, buttons };
}

// ---------------------------------------------------------------------------
// OAuth の流れ
// ---------------------------------------------------------------------------
export type ClientInfo = { clientId: string; verifier: string; challenge: string; scope: string | null };

export async function registerClient(runner: Runner, clientName = "QA Test Client"): Promise<ClientInfo> {
  const meta = await runner.call(new Request(`${ORIGIN}/.well-known/oauth-protected-resource/mcp`));
  const metaJson = (await meta.json()) as { scopes_supported?: string[] };
  const scope = metaJson.scopes_supported && metaJson.scopes_supported.length > 0 ? metaJson.scopes_supported.join(" ") : null;
  const reg = await runner.call(
    new Request(`${ORIGIN}/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: clientName,
        redirect_uris: [CLIENT_REDIRECT_URI],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      }),
    }),
  );
  if (reg.status >= 300) throw new Error(`/register が ${reg.status}: ${await reg.text()}`);
  const { client_id } = (await reg.json()) as { client_id: string };
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { clientId: client_id, verifier, challenge, scope };
}

export function authorizeUrl(client: ClientInfo): string {
  const q = new URLSearchParams({
    response_type: "code",
    client_id: client.clientId,
    redirect_uri: CLIENT_REDIRECT_URI,
    code_challenge: client.challenge,
    code_challenge_method: "S256",
    state: CLIENT_STATE,
    resource: `${ORIGIN}/mcp`,
  });
  if (client.scope) q.set("scope", client.scope);
  return `${ORIGIN}/authorize?${q.toString()}`;
}

/** 同意画面を開き、許可 (または拒否) を送る。web へ送られた redirect と web 用の state を返す */
export async function consent(
  runner: Runner,
  client: ClientInfo,
  jar: CookieJar,
  decision: "approve" | "deny" = "approve",
): Promise<{ consentHtml: string; consentResponse: Response; afterConsent: Response; webState: string | null }> {
  const page = await runner.call(new Request(authorizeUrl(client), { headers: { cookie: jar.header() } }));
  jar.absorb(page);
  const consentHtml = await page.clone().text();
  if (page.status !== 200) {
    return { consentHtml, consentResponse: page, afterConsent: page, webState: null };
  }
  const form = parseConsentForm(consentHtml);
  const button = form.buttons.find((b) => b.name === "decision" && b.value === decision);
  if (!button) throw new Error(`同意画面に <button name="decision" value="${decision}"> が無い`);
  form.fields.set("decision", decision);
  const action = new URL(form.action ?? "/authorize", `${ORIGIN}/authorize`).toString();
  const res = await runner.call(
    new Request(action, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", cookie: jar.header() },
      body: form.fields.toString(),
      redirect: "manual",
    }),
  );
  jar.absorb(res);
  const location = res.headers.get("location");
  const webState = location && location.startsWith(WEB_AUTHORIZE_URL) ? new URL(location).searchParams.get("state") : null;
  return { consentHtml, consentResponse: page, afterConsent: res, webState };
}

/** web の代役: ログイン済みの本人に対して受け渡しコードを作り、Worker の /callback の URL を返す */
export async function webIssueCallbackUrl(
  webState: string,
  overrides: Partial<{ tokenHash: string; state: string; expiresAt: Date; secret: string }> = {},
): Promise<string> {
  // 本物の署名関数を使う (テストの中で署名を書き直さない)。読み込みは使う時点にし、同意画面までの検証は署名関数が無くても動くようにする
  const { signMcpBridgeCode } = await import("../../../../packages/shared/utils/mcpBridgeCode");
  const code = await signMcpBridgeCode(
    {
      tokenHash: overrides.tokenHash ?? TOKEN_HASH,
      state: overrides.state ?? webState,
      expiresAt: overrides.expiresAt ?? new Date(Date.now() + 300_000),
    },
    overrides.secret ?? BRIDGE_SECRET,
  );
  return `${ORIGIN}/callback?${new URLSearchParams({ code, state: webState }).toString()}`;
}

export async function getCallback(runner: Runner, url: string, jar: CookieJar): Promise<Response> {
  const res = await runner.call(new Request(url, { headers: { cookie: jar.header() }, redirect: "manual" }));
  jar.absorb(res);
  return res;
}

export async function exchangeCode(runner: Runner, client: ClientInfo, code: string): Promise<Response> {
  return runner.call(
    new Request(`${ORIGIN}/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: CLIENT_REDIRECT_URI,
        client_id: client.clientId,
        code_verifier: client.verifier,
        resource: `${ORIGIN}/mcp`,
      }).toString(),
    }),
  );
}

export async function refreshTokens(runner: Runner, client: ClientInfo, refreshToken: string): Promise<Response> {
  return runner.call(
    new Request(`${ORIGIN}/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: client.clientId,
        resource: `${ORIGIN}/mcp`,
      }).toString(),
    }),
  );
}

export type Tokens = { access_token: string; refresh_token: string; expires_in: number; token_type: string };

/** 最初から最後まで通して、MCP のトークンを得る */
export async function fullAuthorization(runner: Runner, clientName?: string) {
  const client = await registerClient(runner, clientName);
  const jar = new CookieJar();
  const c = await consent(runner, client, jar);
  if (!c.webState) throw new Error(`同意の後に web (${WEB_AUTHORIZE_URL}) へ redirect されなかった: ${c.afterConsent.status} ${c.afterConsent.headers.get("location")}`);
  const callbackUrl = await webIssueCallbackUrl(c.webState);
  const cb = await getCallback(runner, callbackUrl, jar);
  const loc = cb.headers.get("location");
  if (!loc || !loc.startsWith(CLIENT_REDIRECT_URI)) throw new Error(`/callback がクライアントへ戻さなかった: ${cb.status} ${loc}`);
  const code = new URL(loc).searchParams.get("code");
  if (!code) throw new Error(`/callback の戻り先に code が無い: ${loc}`);
  const tokenRes = await exchangeCode(runner, client, code);
  if (tokenRes.status !== 200) throw new Error(`/token が ${tokenRes.status}: ${await tokenRes.text()}`);
  const tokens = (await tokenRes.json()) as Tokens;
  return { client, jar, tokens, callbackUrl, webState: c.webState, consentHtml: c.consentHtml };
}

// ---------------------------------------------------------------------------
// MCP (JSON-RPC over Streamable HTTP)
// ---------------------------------------------------------------------------
let rpcId = 0;

export async function mcpRequest(runner: Runner, accessToken: string | null, method: string, params: unknown = {}): Promise<Response> {
  rpcId += 1;
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": "2025-06-18",
  };
  if (accessToken !== null) headers.authorization = `Bearer ${accessToken}`;
  return runner.call(
    new Request(`${ORIGIN}/mcp`, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: rpcId, method, params }) }),
  );
}

/** JSON でも SSE でも、JSON-RPC の応答を取り出す */
export async function rpcBody(res: Response): Promise<{ result?: Record<string, unknown>; error?: { code: number; message: string } }> {
  const text = await res.text();
  if ((res.headers.get("content-type") ?? "").includes("text/event-stream")) {
    const data = text
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trim())
      .filter((l) => l.length > 0);
    const last = data[data.length - 1];
    if (!last) throw new Error(`SSE に data が無い: ${text}`);
    return JSON.parse(last);
  }
  return JSON.parse(text);
}

export async function callToolOverHttp(runner: Runner, accessToken: string, name: string, args: Record<string, unknown> = {}) {
  const res = await mcpRequest(runner, accessToken, "tools/call", { name, arguments: args });
  return { res, status: res.status, body: res.status === 200 ? await rpcBody(res.clone()) : null };
}
