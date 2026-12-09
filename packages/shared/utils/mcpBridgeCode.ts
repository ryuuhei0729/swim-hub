/**
 * web から MCP の Worker へ渡す受け渡しコード。
 * `base64url(payload).base64url(HMAC-SHA256(payload))`。payload は token_hash・state・期限。
 * 1回限りの検証は Worker が KV で行う (docs/specs/mcp-server.md 3章)。
 */

export type McpBridgeCodeInput = {
  tokenHash: string;
  state: string;
  expiresAt: Date;
};

export type McpBridgeCodeResult =
  | { ok: true; tokenHash: string }
  | { ok: false; reason: "malformed" | "bad_signature" | "state_mismatch" | "expired" };

type Payload = { t: string; s: string; e: number };

const encoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) return null;
  try {
    const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(binary, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

function importKey(secret: string, usage: "sign" | "verify"): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [usage]);
}

export async function signMcpBridgeCode(input: McpBridgeCodeInput, secret: string): Promise<string> {
  if (!secret) throw new Error("secret is empty");
  if (!input.tokenHash) throw new Error("tokenHash is empty");
  if (!input.state) throw new Error("state is empty");
  const expiresAtMs = input.expiresAt.getTime();
  if (Number.isNaN(expiresAtMs)) throw new Error("expiresAt is invalid");

  const payload: Payload = { t: input.tokenHash, s: input.state, e: expiresAtMs };
  const body = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign("HMAC", await importKey(secret, "sign"), encoder.encode(body));
  return `${body}.${toBase64Url(new Uint8Array(signature))}`;
}

function parsePayload(bytes: Uint8Array): Payload | null {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (typeof value !== "object" || value === null) return null;
    const { t, s, e } = value as Record<string, unknown>;
    if (typeof t !== "string" || typeof s !== "string" || typeof e !== "number") return null;
    return { t, s, e };
  } catch {
    return null;
  }
}

export async function verifyMcpBridgeCode(
  code: string,
  expected: { state: string; now: Date },
  secret: string,
): Promise<McpBridgeCodeResult> {
  if (!secret) return { ok: false, reason: "bad_signature" };
  const parts = code.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: "malformed" };
  const [body, signatureText] = parts;

  const signature = fromBase64Url(signatureText);
  if (!signature) return { ok: false, reason: "malformed" };

  const valid = await crypto.subtle.verify("HMAC", await importKey(secret, "verify"), signature, encoder.encode(body));
  if (!valid) return { ok: false, reason: "bad_signature" };

  const bodyBytes = fromBase64Url(body);
  const payload = bodyBytes ? parsePayload(bodyBytes) : null;
  if (!payload) return { ok: false, reason: "malformed" };

  if (payload.s !== expected.state) return { ok: false, reason: "state_mismatch" };
  if (expected.now.getTime() >= payload.e) return { ok: false, reason: "expired" };
  return { ok: true, tokenHash: payload.t };
}
