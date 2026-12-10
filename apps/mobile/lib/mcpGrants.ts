import { env } from "@/lib/env";
import { fetchWithTimeout } from "@/lib/fetchWithTimeout";

/** Worker の GET /grants が返す 1 件 (docs/specs/mcp-server.md 15.8) */
export interface McpGrant {
  id: string;
  client_name: string | null;
  created_at: string;
}

export type ListMcpGrantsResult =
  | { ok: true; grants: McpGrant[] }
  | { ok: false; reason: "unauthorized" | "failed" };

export type RevokeMcpGrantResult =
  | { ok: true }
  | { ok: false; reason: "invalid_id" | "not_found" | "unauthorized" | "failed" };

/** 末尾の `/` を除いた Worker の URL (`//grants` にならないように) */
function workerOrigin(): string {
  return env.mcpServerUrl.replace(/\/+$/, "");
}

/** ライブラリが作る grant の id (16 文字の英数字・`-`・`_`)。形が違うものは Worker に送らない */
const GRANT_ID_PATTERN = /^[A-Za-z0-9_-]{16}$/;

export function isMcpGrantId(value: unknown): value is string {
  return typeof value === "string" && GRANT_ID_PATTERN.test(value);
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

/** 本人の連携一覧。access_token は Authorization ヘッダにだけ載せ、ログに出さない */
export async function listMcpGrants(accessToken: string): Promise<ListMcpGrantsResult> {
  let response: Response;
  try {
    response = await fetchWithTimeout(`${workerOrigin()}/grants`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  } catch {
    return { ok: false, reason: "failed" };
  }
  if (response.status === 401) return { ok: false, reason: "unauthorized" };
  if (!response.ok) return { ok: false, reason: "failed" };
  const grants = parseGrants(await response.json().catch(() => null));
  return grants ? { ok: true, grants } : { ok: false, reason: "failed" };
}

/** 本人の連携を 1 件解除する。id の形を確かめてから Worker に送る */
export async function revokeMcpGrant(accessToken: string, grantId: unknown): Promise<RevokeMcpGrantResult> {
  if (!isMcpGrantId(grantId)) return { ok: false, reason: "invalid_id" };
  let response: Response;
  try {
    response = await fetchWithTimeout(`${workerOrigin()}/grants/${grantId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  } catch {
    return { ok: false, reason: "failed" };
  }
  if (response.status === 204) return { ok: true };
  if (response.status === 404) return { ok: false, reason: "not_found" };
  if (response.status === 401) return { ok: false, reason: "unauthorized" };
  return { ok: false, reason: "failed" };
}
