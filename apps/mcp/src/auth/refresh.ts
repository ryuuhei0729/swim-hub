import type { Env, Props } from "../env";
import { classifyStatus } from "./session";

export type RefreshResult =
  | { ok: true; sb: Props["sb"] }
  | { ok: false; reason: "reauth" | "retry" };

/**
 * Supabase の refresh token でセッションを更新する。
 * supabase-js の refreshSession は一時失敗を数十秒リトライするので使わず、GoTrue を1回だけ呼ぶ
 * (Worker の要求の中で待たない。再試行は AI アプリに任せる)。
 */
export async function refreshSupabaseSession(env: Env, refreshToken: string): Promise<RefreshResult> {
  let res: Response;
  try {
    res = await fetch(`${env.SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: { apikey: env.SUPABASE_ANON_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
  } catch {
    console.error("Supabase の refresh に届きませんでした");
    return { ok: false, reason: "retry" };
  }
  if (!res.ok) {
    console.error("Supabase の refresh が拒否されました", res.status);
    return { ok: false, reason: classifyStatus(res.status) };
  }
  const body = (await res.json().catch(() => null)) as {
    access_token?: unknown;
    refresh_token?: unknown;
    expires_at?: unknown;
    expires_in?: unknown;
  } | null;
  if (typeof body?.access_token !== "string" || typeof body.refresh_token !== "string") {
    console.error("Supabase の refresh の応答が想定の形ではありません");
    return { ok: false, reason: "retry" };
  }
  const expiresAt =
    typeof body.expires_at === "number"
      ? body.expires_at
      : Math.floor(Date.now() / 1000) + (typeof body.expires_in === "number" ? body.expires_in : 0);
  return { ok: true, sb: { access_token: body.access_token, refresh_token: body.refresh_token, expires_at: expiresAt } };
}
