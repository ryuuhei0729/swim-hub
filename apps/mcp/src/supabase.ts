import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type { Env } from "./env";

/** anon キーのクライアント。accessToken を渡すと、その利用者の JWT でデータを問い合わせる (RLS が本人の権限で効く) */
export function createSupabase(env: Env, accessToken?: string): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : undefined,
  });
}
