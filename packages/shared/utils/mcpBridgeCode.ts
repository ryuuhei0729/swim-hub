/**
 * web から MCP の Worker へ渡す受け渡しコード。
 * `base64url(iv).base64url(AES-GCM(payload))`。payload は token_hash・state・期限の JSON。
 * 鍵は BRIDGE_SECRET から HKDF-SHA256 で導く。token_hash は暗号文の中にあり、BRIDGE_SECRET を持つ Worker だけが取り出せる
 * (URL・ブラウザの履歴・ログには平文で出ない)。AES-GCM の認証タグが改ざんを検出する。
 * 同じコードで使えるのは、ライブラリの upstream トランザクション (state) の1回と、GoTrue の token_hash の1回
 * (docs/specs/mcp-server.md 3章)。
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

const IV_BYTES = 12;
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

async function deriveKey(secret: string, usage: "encrypt" | "decrypt"): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", encoder.encode(secret), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: encoder.encode("swim-hub mcp bridge code v1") },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    [usage],
  );
}

export async function signMcpBridgeCode(input: McpBridgeCodeInput, secret: string): Promise<string> {
  if (!secret) throw new Error("secret is empty");
  if (!input.tokenHash) throw new Error("tokenHash is empty");
  if (!input.state) throw new Error("state is empty");
  const expiresAtMs = input.expiresAt.getTime();
  if (Number.isNaN(expiresAtMs)) throw new Error("expiresAt is invalid");

  const payload: Payload = { t: input.tokenHash, s: input.state, e: expiresAtMs };
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await deriveKey(secret, "encrypt"),
    encoder.encode(JSON.stringify(payload)),
  );
  return `${toBase64Url(iv)}.${toBase64Url(new Uint8Array(ciphertext))}`;
}

function parsePayload(bytes: ArrayBuffer): Payload | null {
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

  const iv = fromBase64Url(parts[0]);
  const ciphertext = fromBase64Url(parts[1]);
  if (!iv || !ciphertext || iv.length !== IV_BYTES) return { ok: false, reason: "malformed" };

  let plaintext: ArrayBuffer;
  try {
    plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, await deriveKey(secret, "decrypt"), ciphertext);
  } catch {
    return { ok: false, reason: "bad_signature" };
  }
  const payload = parsePayload(plaintext);
  if (!payload) return { ok: false, reason: "malformed" };

  if (payload.s !== expected.state) return { ok: false, reason: "state_mismatch" };
  if (expected.now.getTime() >= payload.e) return { ok: false, reason: "expired" };
  return { ok: true, tokenHash: payload.t };
}
