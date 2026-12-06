// 週次レポートのページ (swim-hub Web の /{locale}/weekly-report/{week_start}) の署名付きリンク。
// Edge Function weekly-report が署名してメールに載せ、Web のページが検証する。
// 鍵は WEEKLY_REPORT_VIEW_SECRET (Edge Function の secret と Web の Worker の secret に同じ値を置く)。
// Web からも import するので、Deno 専用の import や Deno のグローバルを使わない (Web Crypto だけを使う)。

const encoder = new TextEncoder();

function importKey(secret: string, usage: "sign" | "verify"): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    usage,
  ]);
}

// 署名の対象に用途の接頭辞を付け、同じ鍵が別の用途に流用されても署名を使い回せないようにする
function message(weekStart: string): Uint8Array<ArrayBuffer> {
  return encoder.encode(`weekly-report-view:${weekStart}`);
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  try {
    const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    // 末尾の文字の使われないビットだけが違う文字列 (同じバイト列になる) は、別の署名として弾く
    return toBase64Url(bytes) === value ? bytes : null;
  } catch {
    return null;
  }
}

export async function signWeekStart(secret: string, weekStart: string): Promise<string> {
  const key = await importKey(secret, "sign");
  return toBase64Url(new Uint8Array(await crypto.subtle.sign("HMAC", key, message(weekStart))));
}

/** 署名が正しければ true。比較は crypto.subtle.verify に任せる (定数時間) */
export async function verifyWeekStart(secret: string, weekStart: string, signature: string): Promise<boolean> {
  const bytes = fromBase64Url(signature);
  if (bytes === null) return false;
  const key = await importKey(secret, "verify");
  return crypto.subtle.verify("HMAC", key, bytes, message(weekStart));
}
