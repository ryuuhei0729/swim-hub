import type { SubscriptionProvider } from "../types/auth";

/**
 * user_subscriptions.provider の値を SubscriptionProvider に直す。
 *
 * DB の値は 20261201000009 で "revenuecat" に揃った (旧綴り "revenucat" はトリガが直す)。
 * 古いキャッシュなどから旧綴りが届いても同じ扱いにし、知らない値は null (契約元不明) にする。
 * `as` のキャストで DB の値と型の食い違いを隠さないための関数。
 */
export function toSubscriptionProvider(value: unknown): SubscriptionProvider | null {
  if (value === "stripe") return "stripe";
  if (value === "revenuecat" || value === "revenucat") return "revenuecat";
  return null;
}
