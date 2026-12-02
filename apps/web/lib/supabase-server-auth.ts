// =============================================================================
// 認証付きサーバー側Supabaseクライアント
// Server Components用のSupabaseクライアント（@supabase/ssr使用）
// =============================================================================

import { cache } from "react";
import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, UserProfile } from "@swim-hub/shared/types";
import type { SubscriptionInfo, UserPlan } from "@swim-hub/shared/types/auth";
import { toSubscriptionProvider } from "@swim-hub/shared/utils/subscriptionProvider";
import { cookies } from "next/headers";

/**
 * 認証情報を含むサーバー側Supabaseクライアントを作成
 * Server Componentsで使用
 * React.cache()により同一リクエスト内で自動デデュプリケーション
 *
 * @returns 認証情報が設定されたSupabaseクライアント
 */
export const createAuthenticatedServerClient = cache(
  async (): Promise<SupabaseClient<Database>> => {
    const cookieStore = await cookies();

    // 環境変数の検証
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    if (!supabaseUrl || !supabaseAnonKey) {
      const missingVars: string[] = [];
      if (!supabaseUrl) missingVars.push("NEXT_PUBLIC_SUPABASE_URL");
      if (!supabaseAnonKey) missingVars.push("NEXT_PUBLIC_SUPABASE_ANON_KEY");

      throw new Error(`Supabase環境変数が設定されていません: ${missingVars.join(", ")}`);
    }

    // URLの形式検証
    try {
      new URL(supabaseUrl);
    } catch {
      throw new Error(`Invalid NEXT_PUBLIC_SUPABASE_URL: "${supabaseUrl}" is not a valid URL`);
    }

    return createServerClient<Database>(supabaseUrl, supabaseAnonKey, {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            );
          } catch {
            // サーバーコンポーネントではCookie設定ができない場合がある
            // これは正常な動作（読み取り専用コンテキスト）
          }
        },
      },
    });
  },
);

/**
 * サーバー側で認証済みユーザー情報を取得
 * React.cache()により同一リクエスト内で自動デデュプリケーション
 *
 * @returns ユーザー情報、認証されていない場合はnull
 */
export const getServerUser = cache(async () => {
  const supabase = await createAuthenticatedServerClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return null;
  }

  return user;
});

/**
 * サーバー側でサブスクリプション情報を取得
 * React.cache()により同一リクエスト内で自動デデュプリケーション
 *
 * @param userId ユーザーID
 * @returns サブスクリプション情報、取得できない場合はデフォルト値(free)
 */
export const getServerSubscription = cache(
  async (userId: string): Promise<SubscriptionInfo> => {
    const defaultSubscription: SubscriptionInfo = {
      plan: "free",
      status: null,
      cancelAtPeriodEnd: false,
      premiumExpiresAt: null,
      trialEnd: null,
    };

    try {
      const supabase = await createAuthenticatedServerClient();
      const { data, error } = await supabase
        .from("user_subscriptions")
        .select("plan, status, cancel_at_period_end, premium_expires_at, trial_end, provider")
        .eq("id", userId)
        .single();

      if (error || !data) {
        return defaultSubscription;
      }

      return {
        plan: data.plan as UserPlan,
        status: data.status as SubscriptionInfo["status"],
        cancelAtPeriodEnd: (data.cancel_at_period_end as boolean) ?? false,
        premiumExpiresAt: (data.premium_expires_at as string) ?? null,
        trialEnd: (data.trial_end as string) ?? null,
        provider: toSubscriptionProvider(data.provider),
      };
    } catch {
      return defaultSubscription;
    }
  },
);

/**
 * サーバー側でユーザープロフィールを取得
 *
 * @param userId ユーザーID（省略時は現在のユーザー）
 * @returns ユーザープロフィール、取得できない場合はnull
 */
export async function getServerUserProfile(userId?: string): Promise<UserProfile | null> {
  const supabase = await createAuthenticatedServerClient();

  // userIdが指定されていない場合は現在のユーザーを取得
  if (!userId) {
    const user = await getServerUser();
    if (!user) return null;
    userId = user.id;
  }

  const { data, error } = await supabase.from("users").select("*").eq("id", userId).single();

  if (error) {
    // ユーザーが存在しない場合はnullを返す（エラーにはしない）
    if (error.code === "PGRST116") {
      return null;
    }
    throw error;
  }

  return data as unknown as UserProfile;
}
