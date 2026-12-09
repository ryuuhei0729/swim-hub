/** request_id から行の id を決めるための名前空間。変えると同じ request_id でも別の id になり、冪等でなくなる */
export const MCP_ID_NAMESPACE = "7f3c1d52-8b6e-4a0f-9d27-5e14c0a9b3d8";

/** RFC 4122 の UUIDv5 (SHA-1)。名前は UTF-8 */
export async function uuidV5(namespace: string, name: string): Promise<string> {
  const ns = namespace.replace(/-/g, "").match(/../g)?.map((h) => parseInt(h, 16)) ?? [];
  const nameBytes = new TextEncoder().encode(name);
  const input = new Uint8Array(ns.length + nameBytes.length);
  input.set(ns);
  input.set(nameBytes, ns.length);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-1", input)).slice(0, 16);
  hash[6] = (hash[6]! & 0x0f) | 0x50;
  hash[8] = (hash[8]! & 0x3f) | 0x80;
  const hex = Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** 親の id (本人 + request_id) と、子の id を決める関数 (通し番号 1 から)。通し番号は種類ごとに分けて数える (ログ → タイム、記録 → ラップ) */
export async function idsFor(userId: string, requestId: string): Promise<{ parentId: string; childId: (n: number) => Promise<string> }> {
  const parentId = await uuidV5(MCP_ID_NAMESPACE, `${userId}:${requestId.toLowerCase()}`);
  return { parentId, childId: (n) => uuidV5(parentId, String(n)) };
}
