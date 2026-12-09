import { AuthApiError, AuthSessionMissingError } from "@supabase/supabase-js";

/** HTTP の状態から。4xx は再認可が要る (reauth)。5xx・429 は再試行でよい (retry) */
export function classifyStatus(status: number): "reauth" | "retry" {
  return status >= 400 && status < 500 && status !== 429 ? "reauth" : "retry";
}

/**
 * Supabase のセッションのエラーを、再認可が要るもの (reauth) と再試行でよいもの (retry) に分ける。
 * 4xx の認証エラーとセッション消失は reauth。通信失敗・5xx・429・正体不明は retry
 * (一時的な障害で再ログインを強いない。本当に失効していれば次の呼び出しで 4xx が返る)。
 */
export function classifySessionError(err: unknown): "reauth" | "retry" {
  if (err instanceof AuthSessionMissingError) return "reauth";
  if (err instanceof AuthApiError) return classifyStatus(err.status);
  return "retry";
}
