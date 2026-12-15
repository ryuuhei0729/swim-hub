import "server-only";
// =============================================================================
// アカウント削除と有料契約 (Sprint Contract v2 D8)
//
// 削除の前に、契約の経路ごとに次のことをする。
// - Stripe: Stripe 側の契約の一覧を見て、有効なものを即時解約する
// - Google Play: RevenueCat 経由で自動更新を止める (返金しない)
// - App Store: サーバーから解約できない。自動更新が有効なら削除を拒否する
//
// 経路は user_subscriptions に保存せず、削除のたびに RevenueCat に問い合わせて判定する。
// RevenueCat の購読には store が付いており (customer-info-model の subscriptions[].store)、
// 保存済みの値が古い・無い既存の行にも使え、3 アプリ共通の Webhook を変えずに済む。
// =============================================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import type Stripe from "stripe";
import {
  APP_STORE_SUBSCRIPTIONS_URL,
  type AccountDeleteCancelRoute,
  type AccountDeletePreview,
} from "@swim-hub/shared/types/accountDelete";
import { getStripe } from "@/lib/stripe";
import {
  cancelGooglePlaySubscription,
  getRevenueCatSubscriber,
  type RevenueCatSubscription,
} from "@/lib/revenuecat";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Stripe の契約のうち、もう請求が起きない状態 (これ以外は解約の対象) */
const STRIPE_ENDED_STATUSES: ReadonlySet<Stripe.Subscription.Status> = new Set([
  "canceled",
  "incomplete_expired",
]);
const APP_STORE_STORES: ReadonlySet<string> = new Set(["app_store", "mac_app_store"]);

export interface AccountSubscriptionPlan {
  stripeSubscriptionIds: string[];
  /** 自動更新が続いている Google Play の購読の store_transaction_id */
  googlePlayTransactionIds: string[];
  appStoreAutoRenewing: boolean;
}

interface SubscriptionRow {
  provider: string | null;
  provider_environment: string | null;
  stripe_customer_id: string | null;
}

function hasRevenueCatTrace(row: SubscriptionRow | null): boolean {
  if (!row) return false;
  // "revenucat" は旧綴り (20261201000009 で直るまでの値)
  return (
    row.provider_environment !== null ||
    row.provider === "revenuecat" ||
    row.provider === "revenucat"
  );
}

function isStillValid(sub: RevenueCatSubscription, now: number): boolean {
  if (sub.refunded_at) return false;
  const expiresAt = Math.max(
    sub.expires_date ? Date.parse(sub.expires_date) : Number.POSITIVE_INFINITY,
    sub.grace_period_expires_date ? Date.parse(sub.grace_period_expires_date) : 0,
  );
  return expiresAt > now;
}

async function findStripeSubscriptionIds(
  userId: string,
  row: SubscriptionRow | null,
): Promise<string[]> {
  // Stripe と関係の無いユーザー (無料のまま) では Stripe を呼ばない
  if (!row || (row.provider !== "stripe" && !row.stripe_customer_id)) return [];

  const stripe = getStripe();
  let customerId = row.stripe_customer_id;
  if (!customerId) {
    // Search API の query に埋め込むので UUID 形式を確かめる (portal ルートと同じ)
    if (!UUID_REGEX.test(userId)) throw new Error("不正なユーザーIDです");
    const customers = await stripe.customers.search({
      query: `metadata["supabase_user_id"]:"${userId}"`,
    });
    customerId = customers.data[0]?.id ?? null;
  }
  if (!customerId) return [];

  const subscriptions = await stripe.subscriptions.list({
    customer: customerId,
    status: "all",
    limit: 100,
  });
  return subscriptions.data.filter((s) => !STRIPE_ENDED_STATUSES.has(s.status)).map((s) => s.id);
}

/**
 * 削除前の契約の状況を調べる。Stripe・RevenueCat のどちらかの問い合わせに失敗したら throw する
 * (呼び出し側は、解約の状況が分からないまま削除してはいけない)。
 */
export async function inspectAccountSubscriptions(
  adminClient: SupabaseClient,
  userId: string,
): Promise<AccountSubscriptionPlan> {
  const { data, error } = await adminClient
    .from("user_subscriptions")
    .select("provider, provider_environment, stripe_customer_id")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  const row = data as SubscriptionRow | null;

  const stripeSubscriptionIds = await findStripeSubscriptionIds(userId, row);

  const googlePlayTransactionIds: string[] = [];
  let appStoreAutoRenewing = false;
  // 行の status や provider だけでは判断しない。行は 3 アプリ (swim-hub・Timer・Scanner) で 1 ユーザー 1 行なので、
  // 別アプリの EXPIRATION で expired に上書きされたり、後から Stripe で契約して provider が変わったりしても、
  // App Store の自動更新が残っていることがある。
  // RevenueCat の Webhook は必ず provider_environment を書き、Stripe の Webhook はそれを消さない。
  // そのため provider_environment があるか provider が revenuecat なら、RevenueCat の課金の履歴があり得る。
  // 履歴が無いユーザーでは、問い合わせると RevenueCat に顧客が作られるので呼ばない
  if (hasRevenueCatTrace(row)) {
    const { subscriptions } = await getRevenueCatSubscriber(userId);
    const now = Date.now();
    for (const sub of Object.values(subscriptions)) {
      if (!isStillValid(sub, now)) continue;
      // unsubscribe_detected_at があれば自動更新は止まっている (期限が来れば終わる)
      const autoRenewing = !sub.unsubscribe_detected_at;
      if (!autoRenewing) continue;
      if (APP_STORE_STORES.has(sub.store)) {
        appStoreAutoRenewing = true;
      } else if (sub.store === "play_store") {
        googlePlayTransactionIds.push(String(sub.store_transaction_id));
      }
    }
  }

  return {
    stripeSubscriptionIds,
    googlePlayTransactionIds,
    appStoreAutoRenewing,
  };
}

export function toAccountDeletePreview(plan: AccountSubscriptionPlan): AccountDeletePreview {
  const cancelsOnDelete: AccountDeleteCancelRoute[] = [];
  if (plan.stripeSubscriptionIds.length > 0) cancelsOnDelete.push("stripe");
  if (plan.googlePlayTransactionIds.length > 0) cancelsOnDelete.push("google_play");
  return {
    canDelete: !plan.appStoreAutoRenewing,
    cancelsOnDelete,
    appStoreAutoRenewing: plan.appStoreAutoRenewing,
    appStoreManagementUrl: APP_STORE_SUBSCRIPTIONS_URL,
  };
}

/** Stripe は即時解約、Google Play は自動更新の停止。1 件でも失敗したら throw する */
export async function cancelAccountSubscriptions(
  userId: string,
  plan: AccountSubscriptionPlan,
): Promise<void> {
  if (plan.stripeSubscriptionIds.length > 0) {
    const stripe = getStripe();
    for (const id of plan.stripeSubscriptionIds) {
      await stripe.subscriptions.cancel(id);
    }
  }
  for (const transactionId of plan.googlePlayTransactionIds) {
    await cancelGooglePlaySubscription(userId, transactionId);
  }
}
