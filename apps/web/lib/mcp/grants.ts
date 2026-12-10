import "server-only";

/** Worker の GET /grants が返す 1 件 (docs/specs/mcp-server.md 15.8) */
export interface McpGrant {
  id: string;
  client_name: string | null;
  created_at: string;
}

export type ListMcpGrantsResult =
  | { ok: true; grants: McpGrant[] }
  | { ok: false; reason: "not_configured" | "unauthorized" | "failed" };

export type RevokeMcpGrantResult =
  | { ok: true }
  | { ok: false; reason: "invalid_id" | "not_found" | "not_configured" | "unauthorized" | "failed" };

/** ライブラリが作る grant の id (16 文字の英数字・`-`・`_`)。形が違うものは Worker に送らない */
const GRANT_ID_PATTERN = /^[A-Za-z0-9_-]{16}$/;

const REQUEST_TIMEOUT_MS = 10_000;

export function isMcpGrantId(value: unknown): value is string {
  return typeof value === "string" && GRANT_ID_PATTERN.test(value);
}

/** 環境変数 MCP_CALLBACK_URL の origin。未設定・不正なら null (値をログやエラーに出さない) */
function resolveWorkerOrigin(callbackUrl: string | undefined): string | null {
  if (!callbackUrl) return null;
  try {
    return new URL(callbackUrl).origin;
  } catch {
    return null;
  }
}

function parseGrants(body: unknown): McpGrant[] | null {
  if (typeof body !== "object" || body === null || !("grants" in body) || !Array.isArray(body.grants)) {
    return null;
  }
  const grants: McpGrant[] = [];
  for (const item of body.grants as unknown[]) {
    if (typeof item !== "object" || item === null) return null;
    const { id, client_name, created_at } = item as Record<string, unknown>;
    if (typeof id !== "string" || typeof created_at !== "string") return null;
    if (client_name !== null && typeof client_name !== "string") return null;
    grants.push({ id, client_name, created_at });
  }
  return grants;
}

/** 本人の連携一覧。access_token は Authorization ヘッダにだけ載せる */
export async function listMcpGrants(input: {
  callbackUrl: string | undefined;
  accessToken: string;
}): Promise<ListMcpGrantsResult> {
  const origin = resolveWorkerOrigin(input.callbackUrl);
  if (!origin) return { ok: false, reason: "not_configured" };

  let response: Response;
  try {
    response = await fetch(`${origin}/grants`, {
      headers: { Authorization: `Bearer ${input.accessToken}` },
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    console.error("MCP の連携一覧の取得に失敗しました (通信エラー)");
    return { ok: false, reason: "failed" };
  }
  if (response.status === 401) return { ok: false, reason: "unauthorized" };
  if (!response.ok) {
    console.error(`MCP の連携一覧の取得に失敗しました (HTTP ${response.status})`);
    return { ok: false, reason: "failed" };
  }
  const grants = parseGrants(await response.json().catch(() => null));
  if (!grants) {
    console.error("MCP の連携一覧の応答の形が想定と違います");
    return { ok: false, reason: "failed" };
  }
  return { ok: true, grants };
}

/** 本人の連携を 1 件解除する。id の形を確かめてから Worker に送る */
export async function revokeMcpGrant(input: {
  callbackUrl: string | undefined;
  accessToken: string;
  grantId: unknown;
}): Promise<RevokeMcpGrantResult> {
  if (!isMcpGrantId(input.grantId)) return { ok: false, reason: "invalid_id" };
  const origin = resolveWorkerOrigin(input.callbackUrl);
  if (!origin) return { ok: false, reason: "not_configured" };

  let response: Response;
  try {
    response = await fetch(`${origin}/grants/${input.grantId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${input.accessToken}` },
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    console.error("MCP の連携の解除に失敗しました (通信エラー)");
    return { ok: false, reason: "failed" };
  }
  if (response.status === 204) return { ok: true };
  if (response.status === 404) return { ok: false, reason: "not_found" };
  if (response.status === 401) return { ok: false, reason: "unauthorized" };
  console.error(`MCP の連携の解除に失敗しました (HTTP ${response.status})`);
  return { ok: false, reason: "failed" };
}
