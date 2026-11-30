import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from "react";
import { Alert, Linking } from "react-native";
import { claimOAuthCode } from "@ryuuhei0729/swimhub-oauth/mobile";
import { supabase, clearMmkvCaches } from "@/lib/supabase";
import {
  initRevenueCat,
  loginRevenueCat,
  logoutRevenueCat,
  addCustomerInfoListener,
} from "@/lib/revenucat";
import type { Database } from "@swim-hub/shared/types";
import type { AuthState, AuthContextType, SubscriptionInfo } from "@swim-hub/shared/types/auth";
import type { SupabaseClient } from "@supabase/supabase-js";
import { bindQueryCacheOwner, clearQueryCache } from "@/providers/QueryProvider";
import { onlineManager } from "@tanstack/react-query";
import { isNetworkError } from "@apps/shared/utils/networkError";
import { toSubscriptionProvider } from "@apps/shared/utils/subscriptionProvider";
import {
  loadCachedOnboardingCompleted,
  saveCachedOnboardingCompleted,
} from "@/lib/onboardingCache";
import i18n from "@/i18n";
import { saveLastLoginMethod } from "@/lib/lastLoginMethod";
import { loadCachedIsGuardian, saveCachedIsGuardian } from "@/lib/guardianCache";
import {
  extractTokensFromUrl,
  oauthSessionGuard,
  consumeCalendarConnectPending,
  localizeOAuthErrorCode,
} from "@/lib/google-auth";
import { saveGoogleCalendarRefreshToken } from "@/lib/google-calendar-api";
import {
  isEmailAuthCallback,
  hasCalendarConnectFlowFlag,
  extractTokenHashFromUrl,
} from "@/lib/auth-deep-link";
import { localizeAuthError } from "@/utils/authErrorLocalizer";
import { env } from "@/lib/env";

/**
 * Mobile 固有の AuthState 拡張
 * onboardingCompleted: null = 取得中, false = 未完了, true = 完了
 * isGuardian: null = 取得中, true = 保護者アカウント (保護者版の画面を出す), false = 通常
 * guardianCheckOffline: 圏外で保護者かどうかを確定できず、通常版も出せない (isGuardian は null のまま)。
 *   画面は「確認できませんでした・再試行」を出す。電波が戻ると自動で問い合わせ直す
 *
 * TODO: packages/shared/types/auth.ts の AuthState に onboardingCompleted が追加されたら
 *       このローカル拡張を削除し、共通型を参照するように変更すること。
 */
type MobileAuthState = AuthState & {
  onboardingCompleted: boolean | null;
  isGuardian: boolean | null;
  guardianCheckOffline: boolean;
};

type MobileAuthContextType = AuthContextType & {
  onboardingCompleted: boolean | null;
  isGuardian: boolean | null;
  guardianCheckOffline: boolean;
  /** 保護者かどうかの確認をやり直す (guardianCheckOffline の画面の「再試行」) */
  retryGuardianCheck: () => void;
  updateOnboardingCompleted: (value: boolean) => Promise<{ error: Error | null }>;
  getAccessToken: () => Promise<string | null>;
};

const AuthContext = createContext<MobileAuthContextType | undefined>(undefined);

/**
 * コールドスタート復帰時（Android で Custom Tabs 操作中にアプリプロセスが kill され、
 * ディープリンクがコールドスタートとして届いたケース）に、
 * Googleカレンダー連携の provider_refresh_token 保存を取りこぼさず完了させる。
 * useGoogleAuth の warm path と同じ API 呼び出し (saveGoogleCalendarRefreshToken) を使い、
 * 成否を Alert でユーザーに明示する（サイレント失敗を防ぐ）。
 */
const completeCalendarConnectRecovery = async (
  accessToken: string,
  providerRefreshToken: string | null,
): Promise<void> => {
  if (!providerRefreshToken) {
    // Supabase の設定や flow type によっては provider_refresh_token が
    // 付与されないことがあるため、サイレントに握りつぶさず再試行を促す
    Alert.alert(
      i18n.t("common.alertErrorTitle"),
      i18n.t("auth.mobile.googleCalendarPermissionDenied"),
    );
    return;
  }

  const saveResult = await saveGoogleCalendarRefreshToken(accessToken, providerRefreshToken);

  if (!saveResult.success) {
    const message = saveResult.error
      ? localizeAuthError(saveResult.error)
      : i18n.t("auth.mobile.calendarConnectionSaveFailed");
    Alert.alert(
      i18n.t("common.alertErrorTitle"),
      message,
    );
    return;
  }

  Alert.alert(i18n.t("common.notice"), i18n.t("auth.mobile.calendarConnectionSuccess"));
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [authState, setAuthState] = useState<MobileAuthState>({
    user: null,
    session: null,
    loading: true,
    subscription: null,
    onboardingCompleted: null,
    isGuardian: null,
    guardianCheckOffline: false,
  });

  // signOut (依存なしの useCallback) から今の値を読むための ref
  const isGuardianRef = useRef(false);
  useEffect(() => {
    // 保護者でないと確定するまで (null = 確認中・圏外で確認できない) は保護者として扱う。
    // 「アカウントを確認できませんでした」画面からのログアウトで全端末を締め出さないため
    isGuardianRef.current = authState.isGuardian !== false;
  }, [authState.isGuardian]);

  // サブスクリプション情報を Supabase から直接取得（Web と同じパターン）
  // API 経由だと Bearer token の有効期限切れで 401 になる問題があったため、
  // Supabase クライアントを直接使う（token refresh が内蔵されている）
  const fetchSubscription = useCallback(
    async (userId: string): Promise<SubscriptionInfo | null> => {
      if (!supabase) return null;
      try {
        const { data, error } = (await supabase
          .from("user_subscriptions")
          .select("plan, status, cancel_at_period_end, premium_expires_at, trial_end, provider")
          .eq("id", userId)
          .single()) as {
          data: {
            plan: string;
            status: string | null;
            cancel_at_period_end: boolean | null;
            premium_expires_at: string | null;
            trial_end: string | null;
            provider: string | null;
          } | null;
          error: unknown;
        };
        if (error || !data) return null;
        return {
          plan: data.plan as "free" | "premium",
          status: data.status as SubscriptionInfo["status"],
          cancelAtPeriodEnd: data.cancel_at_period_end ?? false,
          premiumExpiresAt: data.premium_expires_at ?? null,
          trialEnd: data.trial_end ?? null,
          provider: toSubscriptionProvider(data.provider),
        };
      } catch {
        return null;
      }
    },
    [],
  );

  // オンボーディング完了状態を users テーブルから取得
  // completed: 取得できた値 (取得失敗時は null)
  // networkError: 失敗の原因が通信 (圏外・タイムアウト) かどうか
  const fetchOnboardingCompleted = useCallback(
    async (userId: string): Promise<{ completed: boolean | null; networkError: boolean }> => {
      if (!supabase) return { completed: null, networkError: false };
      try {
        const { data, error } = await supabase
          .from("users")
          .select("onboarding_completed")
          .eq("id", userId)
          .single();
        if (error || !data) {
          return { completed: null, networkError: isNetworkError(error) };
        }
        return {
          completed: (data as { onboarding_completed: boolean }).onboarding_completed,
          networkError: false,
        };
      } catch (err) {
        return { completed: null, networkError: isNetworkError(err) };
      }
    },
    [],
  );

  // オンボーディング完了状態を DB に保存し、ローカル state を更新
  const updateOnboardingCompleted = useCallback(
    async (value: boolean): Promise<{ error: Error | null }> => {
      if (!supabase) {
        return { error: new Error(i18n.t("common.app.supabaseClientNotInitialized")) };
      }
      if (!authState.user) {
        return { error: new Error("User not authenticated") };
      }
      try {
        const { error } = await supabase
          .from("users")
          .update({ onboarding_completed: value })
          .eq("id", authState.user.id);
        if (error) {
          return { error: new Error(error.message) };
        }
        setAuthState((prev) => ({ ...prev, onboardingCompleted: value }));
        void saveCachedOnboardingCompleted(authState.user.id, value);
        return { error: null };
      } catch (err) {
        console.error("updateOnboardingCompleted error:", err);
        return { error: err instanceof Error ? err : new Error("Unknown error") };
      }
    },
    [authState.user],
  );

  // 最新の access_token を取得（有効期限切れ・期限切れ間近の場合はリフレッシュを試みる）
  const getAccessToken = useCallback(async (): Promise<string | null> => {
    if (!supabase) return null;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        // セッション自体がない、または access_token がない場合はリフレッシュを試みる
        const { data: { session: refreshed } } = await supabase.auth.refreshSession();
        return refreshed?.access_token ?? null;
      }
      // expires_at が設定されている場合のみ有効期限チェックを行う
      if (session.expires_at !== undefined) {
        const now = Math.floor(Date.now() / 1000);
        const isExpiredOrExpiringSoon = session.expires_at - now < 60;
        if (isExpiredOrExpiringSoon) {
          const { data: { session: refreshed } } = await supabase.auth.refreshSession();
          return refreshed?.access_token ?? null;
        }
      }
      return session.access_token;
    } catch {
      return null;
    }
  }, []);

  // サブスクリプション情報を再取得（外部から呼び出し可能）
  const refreshSubscription = useCallback(async () => {
    if (!authState.user?.id) return;
    const sub = await fetchSubscription(authState.user.id);
    if (sub !== null) {
      setAuthState((prev) => ({ ...prev, subscription: sub }));
    }
  }, [authState.user, fetchSubscription]);

  // ログイン
  const signIn = useCallback(async (email: string, password: string) => {
    if (!supabase) {
      return {
        data: null,
        error: new Error(
          i18n.t("common.app.supabaseClientNotInitialized"),
        ) as import("@supabase/supabase-js").AuthError,
      };
    }
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        return { data: null, error: error as import("@supabase/supabase-js").AuthError };
      }

      await saveLastLoginMethod("email");
      return { data: data ? { user: data.user, session: data.session } : null, error: null };
    } catch (error) {
      console.error("Sign in error:", error);
      return { data: null, error: error as import("@supabase/supabase-js").AuthError };
    }
  }, []);

  // サインアップ
  const signUp = useCallback(async (
    email: string,
    password: string,
    name?: string,
    gender?: number,
    birthday?: string,
  ) => {
    if (!supabase) {
      return {
        data: null,
        error: new Error(
          i18n.t("common.app.supabaseClientNotInitialized"),
        ) as import("@supabase/supabase-js").AuthError,
      };
    }
    try {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            name: name || "",
            // web (apps/web/contexts/AuthProvider.tsx) と同じく user metadata に入れる
            gender: gender ?? 0,
            birthday: birthday || null,
          },
          // 確認メールの戻り先は web の /api/auth/callback (パスワード再設定・メール変更と同じ。#65)。
          // custom scheme (swimhub://) に token_hash を載せると、Android では同じスキームを
          // 登録した別のアプリに横取りされうる (token_hash はそれだけで verifyOtp に使える)。
          // 確認はブラウザで完了するので、アプリには戻ってログインしてもらう
          emailRedirectTo: `${env.webApiUrl}/api/auth/callback`,
        },
      });

      if (error) {
        return { data: null, error: error as import("@supabase/supabase-js").AuthError };
      }

      // Supabase は Confirm Email 有効時、登録済みメールでも error を返さず
      // identities が空配列の user を返す（メール列挙攻撃対策のデフォルト挙動）。
      // 確認メールも実際には送信されないため、ユーザーに明示的に伝える。
      if (data?.user && (data.user.identities?.length ?? 0) === 0) {
        const alreadyRegisteredError = Object.assign(
          new Error(i18n.t("common.app.emailAlreadyRegistered")),
          { status: 422, code: "user_already_exists" },
        ) as import("@supabase/supabase-js").AuthError;
        return { data: null, error: alreadyRegisteredError };
      }

      return { data: data ? { user: data.user, session: data.session } : null, error: null };
    } catch (error) {
      console.error("Sign up error:", error);
      return { data: null, error: error as import("@supabase/supabase-js").AuthError };
    }
  }, []);

  // OAuthログイン（Google / Apple）
  const signInWithOAuth = useCallback(
    async (
      provider: "google" | "apple",
      options?: { redirectTo?: string; scopes?: string; queryParams?: Record<string, string> },
    ) => {
      if (!supabase) {
        return {
          error: new Error(
            i18n.t("common.app.supabaseClientNotInitialized"),
          ) as import("@supabase/supabase-js").AuthError,
        };
      }
      try {
        const { error } = await supabase.auth.signInWithOAuth({
          provider,
          options: {
            redirectTo: options?.redirectTo,
            scopes: options?.scopes,
            queryParams: options?.queryParams || {
              access_type: "offline",
              prompt: "consent",
            },
          },
        });

        if (error) {
          return { error: error as import("@supabase/supabase-js").AuthError };
        }

        return { error: null };
      } catch (error) {
        console.error("OAuth sign in error:", error);
        return { error: error as import("@supabase/supabase-js").AuthError };
      }
    },
    [],
  );

  // ログアウト
  const signOut = useCallback(async () => {
    if (!supabase) {
      return {
        error: new Error(
          i18n.t("common.app.supabaseClientNotInitialized"),
        ) as import("@supabase/supabase-js").AuthError,
      };
    }
    try {
      await logoutRevenueCat();

      // 保護者アカウントは複数の保護者が同じアカウントでログインして使う。
      // 既定の global だと全端末のセッションが無効になり、1人のログアウトで全員が
      // 締め出されるため、この端末だけログアウトする。
      const { error } = await supabase.auth.signOut(
        isGuardianRef.current ? { scope: "local" } : undefined,
      );
      if (error) {
        await supabase.auth.signOut({ scope: "local" });
      }
    } catch {
      try {
        await supabase.auth.signOut({ scope: "local" });
      } catch (localError) {
        console.error("Sign out error:", localError);
        return { error: localError as import("@supabase/supabase-js").AuthError };
      }
    } finally {
      setAuthState((prev) => ({ ...prev, subscription: null }));
      clearMmkvCaches();

      clearQueryCache();

      try {
        const [
          { usePracticeFormStore },
          { usePracticeFilterStore },
          { usePracticeTimeStore },
          { useRecordStore },
        ] = await Promise.all([
          import("@/stores/practiceFormStore"),
          import("@/stores/practiceFilterStore"),
          import("@/stores/practiceTimeStore"),
          import("@/stores/recordStore"),
        ]);

        usePracticeFormStore.getState().reset();
        usePracticeFilterStore.getState().reset();
        usePracticeTimeStore.getState().reset();
        useRecordStore.getState().reset();
      } catch {
        // ストアがまだ読み込まれていない場合は無視
      }
    }
    return { error: null };
  }, []);

  // パスワードリセット
  const resetPassword = useCallback(async (email: string) => {
    if (!supabase) {
      return {
        data: null,
        error: new Error(
          i18n.t("common.app.supabaseClientNotInitialized"),
        ) as import("@supabase/supabase-js").AuthError,
      };
    }
    try {
      // アプリにはパスワード再設定のディープリンク画面が無いため、web と同じく
      // web の /api/auth/callback を戻り先にする（token_hash を検証し、type=recovery から
      // web の /update-password へ進める）。戻り先を省くと Supabase の Site URL が使われ、
      // web の中継が token_hash を転送しないため再設定できない
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${env.webApiUrl}/api/auth/callback`,
      });

      if (error) {
        return { data: null, error: error as import("@supabase/supabase-js").AuthError };
      }

      return { data: null, error: null };
    } catch (error) {
      console.error("Password reset error:", error);
      return { data: null, error: error as import("@supabase/supabase-js").AuthError };
    }
  }, []);

  // パスワード更新
  const updatePassword = useCallback(async (newPassword: string) => {
    if (!supabase) {
      return {
        data: null,
        error: new Error(
          i18n.t("common.app.supabaseClientNotInitialized"),
        ) as import("@supabase/supabase-js").AuthError,
      };
    }
    try {
      const { data, error } = await supabase.auth.updateUser({
        password: newPassword,
      });

      if (error) {
        return { data: null, error: error as import("@supabase/supabase-js").AuthError };
      }

      return { data: data ? { user: data.user } : null, error: null };
    } catch (error) {
      console.error("Password update error:", error);
      return { data: null, error: error as import("@supabase/supabase-js").AuthError };
    }
  }, []);

  // プロフィール更新
  const updateProfile = useCallback(
    async (updates: Partial<import("@swim-hub/shared/types").UserProfile>) => {
      if (!supabase) {
        return {
          error: new Error(
            i18n.t("common.app.supabaseClientNotInitialized"),
          ) as import("@supabase/supabase-js").AuthError,
        };
      }
      try {
        if (!authState.user) {
          return {
            error: new Error(
              "User not authenticated",
            ) as unknown as import("@supabase/supabase-js").AuthError,
          };
        }

        const { error } = await supabase.from("users").update(updates).eq("id", authState.user.id);

        if (error) {
          return { error: error as unknown as import("@supabase/supabase-js").AuthError };
        }

        return { error: null };
      } catch (error) {
        console.error("Profile update error:", error);
        return { error: error as unknown as import("@supabase/supabase-js").AuthError };
      }
    },
    [authState.user],
  );

  // RevenueCat 初期化
  useEffect(() => {
    initRevenueCat();
  }, []);

  // RevenueCat 顧客情報変更リスナー（購入・更新時にサブスクリプション情報を再取得）
  useEffect(() => {
    if (!authState.user) return;

    const removeListener = addCustomerInfoListener(async () => {
      if (authState.user) {
        const sub = await fetchSubscription(authState.user.id);
        if (sub !== null) {
          setAuthState((prev) => ({ ...prev, subscription: sub }));
        }
      }
    });

    return removeListener;
  }, [authState.user, fetchSubscription]);

  // 通信できずにオンボーディング状態を確定できなかったユーザー ID。
  // 電波が戻ったら問い合わせ直す (下の onlineManager 購読)。
  const onboardingRevalidateUserIdRef = useRef<string | null>(null);

  /**
   * オンボーディング状態を決める。
   *
   * 1. 端末に覚えている値があれば先に反映する (圏外・低速回線でも起動を待たせない)
   * 2. サーバーに問い合わせ、取れたらその値で上書きして覚え直す
   * 3. 通信で失敗したときは覚えている値を使う。覚えていない場合も、ログイン状態が
   *    残っている利用者はほぼ確実にオンボーディング済みなので「完了」として扱い、
   *    電波が戻ったら問い合わせ直す (未完了だった場合はそこでオンボーディングに切り替わる)
   * 4. 通信以外の理由で失敗したとき (users 行が無い等) は従来どおり「未完了」
   */
  const resolveOnboardingCompleted = useCallback(
    async (userId: string, isCurrent: () => boolean) => {
      const cached = await loadCachedOnboardingCompleted(userId);
      if (!isCurrent()) return;
      if (cached !== null) {
        setAuthState((prev) =>
          prev.onboardingCompleted === null ? { ...prev, onboardingCompleted: cached } : prev,
        );
      }

      const { completed, networkError } = await fetchOnboardingCompleted(userId);
      if (!isCurrent()) return;

      if (completed !== null) {
        onboardingRevalidateUserIdRef.current = null;
        setAuthState((prev) => ({ ...prev, onboardingCompleted: completed }));
        void saveCachedOnboardingCompleted(userId, completed);
        return;
      }

      if (networkError) {
        onboardingRevalidateUserIdRef.current = userId;
        setAuthState((prev) => ({ ...prev, onboardingCompleted: cached ?? true }));
        return;
      }

      onboardingRevalidateUserIdRef.current = null;
      setAuthState((prev) => ({ ...prev, onboardingCompleted: false }));
    },
    [fetchOnboardingCompleted],
  );

  // 通信できずに保護者かどうかを確定できなかったユーザー ID (電波が戻ったら問い合わせ直す)
  const guardianRevalidateUserIdRef = useRef<string | null>(null);

  /**
   * 保護者アカウントかどうかを決める (resolveOnboardingCompleted と同じ流れ)。
   * 通信で失敗したときは覚えている値を使い、電波が戻ったら問い合わせ直す。
   * 覚えている値が無いときは、この端末でオンボーディングの完了を覚えていれば通常扱いにする
   * (保護者はオンボーディングをしない = この端末で通常の画面を使ってきた人)。それも無ければ
   * 通常版を出さずに待ち (isGuardian は null のまま)、「確認できませんでした」を出す。
   * 以前は通常扱いにしていたため、初回起動が圏外の保護者に通常版の画面が出ていた。
   * 通信以外の失敗 (RPC が無い等) は通常扱い。
   * どの場合も書き込みは DB 側で拒否されるので、ここは画面の出し分けだけを決める。
   */
  const resolveIsGuardian = useCallback(
    async (userId: string, isCurrent: () => boolean) => {
      const cached = await loadCachedIsGuardian(userId);
      if (!isCurrent()) return;
      if (cached !== null) {
        setAuthState((prev) =>
          prev.isGuardian === null ? { ...prev, isGuardian: cached } : prev,
        );
      }

      const applyNetworkFallback = async () => {
        const fallback =
          cached ?? ((await loadCachedOnboardingCompleted(userId)) === true ? false : null);
        if (!isCurrent()) return;
        guardianRevalidateUserIdRef.current = userId;
        setAuthState((prev) => ({
          ...prev,
          isGuardian: fallback,
          guardianCheckOffline: fallback === null,
        }));
      };

      if (!supabase) return;
      try {
        const { data, error } = await supabase.rpc("is_guardian_account");
        if (!isCurrent()) return;
        if (!error) {
          const isGuardian = data === true;
          guardianRevalidateUserIdRef.current = null;
          setAuthState((prev) => ({ ...prev, isGuardian, guardianCheckOffline: false }));
          void saveCachedIsGuardian(userId, isGuardian);
          return;
        }
        if (isNetworkError(error)) {
          await applyNetworkFallback();
          return;
        }
        console.error("is_guardian_account failed:", error);
      } catch (err) {
        if (!isCurrent()) return;
        if (isNetworkError(err)) {
          await applyNetworkFallback();
          return;
        }
        console.error("is_guardian_account failed:", err);
      }
      guardianRevalidateUserIdRef.current = null;
      setAuthState((prev) => ({
        ...prev,
        isGuardian: cached ?? false,
        guardianCheckOffline: false,
      }));
    },
    [],
  );

  // user が変わったらサブスクリプション + オンボーディング状態 + 保護者かどうかを取得
  useEffect(() => {
    if (authState.user) {
      const userId = authState.user.id;
      let isCurrent = true;
      fetchSubscription(userId).then((sub) => {
        if (sub !== null) {
          setAuthState((prev) => ({ ...prev, subscription: sub }));
        }
      });
      void resolveOnboardingCompleted(userId, () => isCurrent);
      void resolveIsGuardian(userId, () => isCurrent);
      return () => {
        isCurrent = false;
      };
    }
    onboardingRevalidateUserIdRef.current = null;
    guardianRevalidateUserIdRef.current = null;
    setAuthState((prev) => ({
      ...prev,
      subscription: null,
      onboardingCompleted: null,
      isGuardian: null,
      guardianCheckOffline: false,
    }));
    return undefined;
  }, [authState.user, fetchSubscription, resolveOnboardingCompleted, resolveIsGuardian]);

  // RevenueCat には、保護者でないと分かってからログインする。保護者アカウントは複数の保護者が
  // 同じ ID を共有するので、ログインすると各端末 (それぞれの Apple ID / Google アカウント) の
  // 購入がこの ID に寄ってしまいうる。課金の画面も保護者版には無い
  const currentUserId = authState.user?.id ?? null;
  const resolvedIsGuardian = authState.isGuardian;
  useEffect(() => {
    if (!currentUserId) return;
    if (resolvedIsGuardian === false) {
      void loginRevenueCat(currentUserId);
    } else if (resolvedIsGuardian === true) {
      // 以前の版で保護者のままログインしていた場合に備えて、匿名に戻しておく
      void logoutRevenueCat();
    }
  }, [currentUserId, resolvedIsGuardian]);

  // 「確認できませんでした」の画面の「再試行」
  const currentUserIdRef = useRef<string | null>(null);
  useEffect(() => {
    currentUserIdRef.current = currentUserId;
  }, [currentUserId]);
  const retryGuardianCheck = useCallback(() => {
    const userId = currentUserIdRef.current;
    if (!userId) return;
    void resolveIsGuardian(userId, () => currentUserIdRef.current === userId);
  }, [resolveIsGuardian]);

  // 圏外で確定できなかったオンボーディング状態を、電波が戻ったときに問い合わせ直す
  useEffect(() => {
    if (!currentUserId) return undefined;
    let isCurrent = true;
    const unsubscribe = onlineManager.subscribe((online) => {
      if (!online) return;
      if (onboardingRevalidateUserIdRef.current === currentUserId) {
        void resolveOnboardingCompleted(currentUserId, () => isCurrent);
      }
      if (guardianRevalidateUserIdRef.current === currentUserId) {
        void resolveIsGuardian(currentUserId, () => isCurrent);
      }
    });
    return () => {
      isCurrent = false;
      unsubscribe();
    };
  }, [currentUserId, resolveOnboardingCompleted, resolveIsGuardian]);

  useEffect(() => {
    let isMounted = true;

    // Supabaseクライアントが初期化されていない場合の処理
    if (!supabase) {
      console.error(i18n.t("common.app.supabaseClientNotInitialized"));
      setAuthState({
        user: null,
        session: null,
        loading: false,
        subscription: null,
        onboardingCompleted: null,
        isGuardian: null,
        guardianCheckOffline: false,
      });
      return;
    }

    let initialSessionReceived = false;

    const forceResolve = () => {
      if (isMounted && !initialSessionReceived) {
        initialSessionReceived = true;
        console.error("認証初期化タイムアウト — loading を強制解除");
        setAuthState((prev) => (prev.loading ? { ...prev, loading: false } : prev));
      }
    };

    // 最終安全弁: 10秒後には必ず loading を解除する
    const hardTimeoutId = setTimeout(forceResolve, 10000);

    // 5秒以内に INITIAL_SESSION が来なければ getSession() でフォールバック
    const timeoutId = setTimeout(async () => {
      if (!isMounted || initialSessionReceived) return;
      console.warn("INITIAL_SESSION タイムアウト — getSession() でフォールバック");
      try {
        const { data: { session } } = await supabase!.auth.getSession();
        if (isMounted && !initialSessionReceived) {
          initialSessionReceived = true;
          clearTimeout(hardTimeoutId);
          if (session?.user) bindQueryCacheOwner(session.user.id);
          setAuthState((prev) => ({
            ...prev,
            user: session?.user ?? null,
            session,
            loading: false,
          }));
        }
      } catch (err) {
        console.error("getSession フォールバック失敗:", err);
        forceResolve();
      }
    }, 5000);

    // 認証状態の変更を監視 — セッション情報のみ反映し、サブスクリプション取得は useEffect に委譲
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!isMounted) return;

      initialSessionReceived = true;
      clearTimeout(timeoutId);
      clearTimeout(hardTimeoutId);

      // 保存済みキャッシュが別のユーザーのものなら、画面に出す前に捨てる
      if (session?.user) bindQueryCacheOwner(session.user.id);

      setAuthState((prev) => ({
        ...prev,
        user: session?.user ?? null,
        session,
        loading: false,
        subscription: session?.user ? prev.subscription : null,
      }));

      // ログアウト時は全てのキャッシュをクリア（セキュリティとデータ整合性のため）
      if (event === "SIGNED_OUT") {
        logoutRevenueCat().catch((err) => {
          console.warn("RevenueCat ログアウト失敗:", err);
        });

        clearQueryCache();

        Promise.all([
          import("@/stores/practiceFormStore"),
          import("@/stores/practiceFilterStore"),
          import("@/stores/practiceTimeStore"),
          import("@/stores/recordStore"),
        ])
          .then(
            ([
              { usePracticeFormStore },
              { usePracticeFilterStore },
              { usePracticeTimeStore },
              { useRecordStore },
            ]) => {
              usePracticeFormStore.getState().reset();
              usePracticeFilterStore.getState().reset();
              usePracticeTimeStore.getState().reset();
              useRecordStore.getState().reset();
            },
          )
          .catch((error) => {
            console.warn("ストアのリセットに失敗:", error);
          });
      }
    });

    // ---- グローバルディープリンクハンドラ ----
    // メール確認リンクはメールアプリから直接タップされるため Linking で受け取る必要がある。
    //
    // ここには二重処理を防ぐガードが2つあり、守る対象が異なるため併存させている:
    //
    // 1. oauthSessionGuard (このすぐ下) = **時間窓ガード**。openAuthSessionAsync 実行中は
    //    URL 種別 (PKCE の code / implicit のフラグメント) を問わず全ディープリンクを
    //    ブロックし、warm path (useGoogleAuth / IdentityLinkSettings) に処理を委ねる。
    //    implicit フロー (フラグメントのトークン) はこのガードでしか守れない。
    // 2. claimOAuthCode (後段の code 交換部分) = **code 単位の恒久的 idempotency ガード**。
    //    時間窓が閉じた後に重複配信された古い Linking イベントや、プロセス kill からの
    //    コールドスタート復帰でも、同一 code の二重交換を防ぐ。PKCE の code 経路にのみ効く。
    //
    // 1 だけでは時間窓の外を守れず、2 だけでは implicit フローを守れないため、両方必要。

    const handleDeepLink = async (url: string) => {
      if (!isMounted) return;
      if (!isEmailAuthCallback(url)) return;
      // OAuth (openAuthSessionAsync) 進行中はスキップ (上記1: 時間窓ガード)
      if (oauthSessionGuard.active) return;
      if (!supabase) return;

      // 新形式: Supabase メールテンプレートの token_hash + type
      // (isEmailAuthCallback が type=recovery を除外済みのため、ここに来るのは
      // signup / email_change / email / magiclink のいずれか)
      const tokenHashResult = extractTokenHashFromUrl(url);
      if (tokenHashResult) {
        const { error: otpError } = await supabase.auth.verifyOtp({
          type: tokenHashResult.type,
          token_hash: tokenHashResult.tokenHash,
        });
        if (!isMounted) return;
        if (otpError) {
          Alert.alert(
            i18n.t("common.alertErrorTitle"),
            i18n.t("auth.supabaseErrors.invalidToken"),
          );
          return;
        }
        // 成功時は onAuthStateChange が発火し自動でルート切替する
        return;
      }

      // Android の Custom Tabs は別プロセスで開くため、Googleカレンダー連携の同意画面
      // 操作中にアプリプロセスが kill され、このハンドラにコールドスタートとして
      // 届くケースがある。永続フラグはあくまで「カレンダー連携中に中断した可能性がある」
      // という手がかりに過ぎず、TTL(10分)内に無関係な認証コールバック(メール確認・
      // 通常のGoogleログインのコールドスタート)が届くケースもあるため、
      // 必ず URL 自体の証跡(flow=calendar-connect クエリ、または
      // provider_refresh_token フラグメント)と AND で判定する。
      const isPendingFlagSet = await consumeCalendarConnectPending();

      const tokens = extractTokensFromUrl(url, { includeProviderTokens: true });

      // PKCE 移行後、provider_refresh_token は URL (フラグメント) には現れず
      // exchangeCodeForSession のセッション結果にのみ含まれる想定のため、
      // ここでの判定は hasCalendarConnectFlowFlag が主たる根拠になる。
      // tokens.providerRefreshToken は implicit フォールバック経路のための保険として残す。
      const isCalendarConnectRecovery =
        isPendingFlagSet && (hasCalendarConnectFlowFlag(url) || !!tokens.providerRefreshToken);

      if (tokens.error) {
        if (!isMounted) return;
        Alert.alert(
          i18n.t("common.alertErrorTitle"),
          isCalendarConnectRecovery
            ? i18n.t("auth.mobile.googleCalendarPermissionDenied")
            : i18n.t("auth.supabaseErrors.tokenExpired"),
        );
        return;
      }

      // PKCE: クエリの認可コードを優先して exchangeCodeForSession で交換する。
      // code_verifier は AsyncStorage に保存されているが、コールドスタートで
      // 既に消費/期限切れの場合は AuthPKCECodeVerifierMissingError 等が
      // error として返る（例外は投げない）ため、ここで通常のエラー表示に倒す。
      //
      // 同一 code が useGoogleAuth / IdentityLinkSettings (warm path) にも届きうる
      // (Android で Custom Tabs 復帰が新規 Intent になった場合や、ブラウザ表示中に
      // プロセスが kill されコールドスタートした場合)。claimOAuthCode (共有パッケージ)
      // で「最初に処理を claim した側だけが交換する」を保証し、負けた側は無条件で
      // 成功扱いにはせず、勝った側の実際の交換結果を待って同期する。
      if (tokens.code) {
        const claim = claimOAuthCode(tokens.code);

        if (!claim.claimed) {
          const otherResult = await claim.result;
          if (!isMounted) return;
          if (!otherResult.success) {
            Alert.alert(
              i18n.t("common.alertErrorTitle"),
              isCalendarConnectRecovery
                ? i18n.t("auth.mobile.googleCalendarPermissionDenied")
                : localizeOAuthErrorCode("code_exchange_failed"),
            );
          }
          // 成功時は勝った側 (warm path) が既にセッション確立・カレンダー保存まで
          // 完了させている。session はここでは得られないため何もしない。
          return;
        }

        type ExchangeCodeResult = Awaited<ReturnType<typeof supabase.auth.exchangeCodeForSession>>;
        let exchangeData: ExchangeCodeResult["data"] | null = null;
        let exchangeError: ExchangeCodeResult["error"] | null = null;
        try {
          const { data, error } = await supabase.auth.exchangeCodeForSession(tokens.code);
          exchangeData = data;
          exchangeError = error;
        } catch (exchangeException) {
          claim.resolve({ success: false });
          throw exchangeException;
        }
        const exchangedSession = exchangeData?.session ?? null;

        if (!isMounted) {
          claim.resolve({ success: !exchangeError && !!exchangedSession });
          return;
        }

        if (exchangeError || !exchangedSession) {
          claim.resolve({ success: false });
          Alert.alert(
            i18n.t("common.alertErrorTitle"),
            isCalendarConnectRecovery
              ? i18n.t("auth.mobile.googleCalendarPermissionDenied")
              : i18n.t("auth.supabaseErrors.invalidToken"),
          );
          return;
        }

        claim.resolve({ success: true });

        // コールドスタート復帰でカレンダー連携が中断していた場合、
        // provider_refresh_token の保存をここで完了させる（取りこぼし防止）。
        // isCalendarConnectRecovery が false の場合（無関係な認証コールバックへの
        // 誤爆判定回避）は、通常のメール確認/ログイン処理のみで完了する。
        if (isCalendarConnectRecovery) {
          await completeCalendarConnectRecovery(
            exchangedSession.access_token,
            exchangedSession.provider_refresh_token ?? null,
          );
        }
        // 成功時は onAuthStateChange が発火し自動でルート切替する
        return;
      }

      // implicit フォールバック (flowType が pkce でない/フラグメント形式で返ってきた場合)
      if (tokens.accessToken && tokens.refreshToken) {
        const { error: sessionError } = await supabase.auth.setSession({
          access_token: tokens.accessToken,
          refresh_token: tokens.refreshToken,
        });
        // setSession 完了後にマウント状態を確認してから UI 操作
        if (!isMounted) return;
        if (sessionError) {
          Alert.alert(
            i18n.t("common.alertErrorTitle"),
            i18n.t("auth.supabaseErrors.invalidToken"),
          );
          return;
        }

        // コールドスタート復帰でカレンダー連携が中断していた場合、
        // provider_refresh_token の保存をここで完了させる（取りこぼし防止）。
        // isCalendarConnectRecovery が false の場合（無関係な認証コールバックへの
        // 誤爆判定回避）は、通常のメール確認/ログイン処理のみで完了する。
        if (isCalendarConnectRecovery) {
          await completeCalendarConnectRecovery(tokens.accessToken, tokens.providerRefreshToken);
        }
        // 成功時は onAuthStateChange が発火し自動でルート切替する
        return;
      }

      if (!isMounted) return;
      // code / access_token / refresh_token いずれも取れなかった場合
      if (isCalendarConnectRecovery) {
        // カレンダー連携中断からの復帰なのにトークンが無い場合もサイレントに
        // 握りつぶさず、再試行を促すエラーを表示する
        Alert.alert(
          i18n.t("common.alertErrorTitle"),
          i18n.t("auth.mobile.googleCalendarPermissionDenied"),
        );
        return;
      }
      Alert.alert(
        i18n.t("common.alertErrorTitle"),
        i18n.t("auth.mobile.tokensNotReceived"),
      );
    };

    // コールドスタート: アプリが閉じた状態からリンクで起動したケース
    Linking.getInitialURL().then((url) => {
      if (url) handleDeepLink(url);
    }).catch(() => {
      // getInitialURL の失敗はウォームスタートで補完されるため無視する
    });

    // ウォームスタート: アプリが起動中にリンクをタップしたケース
    const linkingSubscription = Linking.addEventListener("url", ({ url }) => {
      handleDeepLink(url);
    });

    // クリーンアップ関数
    return () => {
      isMounted = false;
      clearTimeout(timeoutId);
      clearTimeout(hardTimeoutId);
      subscription.unsubscribe();
      linkingSubscription.remove();
    };
  }, []);

  // supabaseがnullの場合のフォールバック（実際には使用されない）
  const value: MobileAuthContextType = {
    ...authState,
    supabase: supabase || ({} as SupabaseClient<Database>),
    signIn,
    signUp,
    signInWithOAuth,
    signOut,
    resetPassword,
    updatePassword,
    updateProfile,
    refreshSubscription,
    isAuthenticated: !!authState.user,
    updateOnboardingCompleted,
    getAccessToken,
    retryGuardianCheck,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = (): MobileAuthContextType => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};
