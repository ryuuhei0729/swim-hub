import "server-only";
// =============================================================================
// RevenueCat REST API v1 (Server-side only)
// https://www.revenuecat.com/docs/api-v1
// =============================================================================

const REVENUECAT_API_BASE = "https://api.revenuecat.com/v1";
const REQUEST_TIMEOUT_MS = 10_000;

/**
 * GET /subscribers/{app_user_id} の subscriber.subscriptions の 1 件
 * https://www.revenuecat.com/docs/api-v1/customer-info-model
 */
export interface RevenueCatSubscription {
  /** "app_store" | "mac_app_store" | "play_store" | "amazon" | "stripe" | "promotional" など */
  store: string;
  /** ISO 8601。無期限 (null) もある */
  expires_date: string | null;
  grace_period_expires_date: string | null;
  /** 自動更新の停止を検知した日時。null なら自動更新が続く */
  unsubscribe_detected_at: string | null;
  refunded_at: string | null;
  /** Google Play の cancel に渡す ID (App Store では数値で返ることがある) */
  store_transaction_id: string | number;
  is_sandbox: boolean;
}

export interface RevenueCatSubscriber {
  subscriptions: Record<string, RevenueCatSubscription>;
}

function getSecretKey(): string {
  const key = process.env.REVENUECAT_SECRET_API_KEY;
  if (!key) {
    throw new Error("REVENUECAT_SECRET_API_KEY が設定されていません");
  }
  return key;
}

async function revenueCatRequest(path: string, method: "GET" | "POST"): Promise<unknown> {
  const response = await fetch(`${REVENUECAT_API_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${getSecretKey()}`,
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`RevenueCat API error: ${method} ${response.status}`);
  }
  return response.json();
}

/** 顧客の購読一覧を取る。顧客がまだ無ければ RevenueCat が作る (Get or Create Customer) */
export async function getRevenueCatSubscriber(appUserId: string): Promise<RevenueCatSubscriber> {
  const body = (await revenueCatRequest(
    `/subscribers/${encodeURIComponent(appUserId)}`,
    "GET",
  )) as {
    subscriber?: { subscriptions?: Record<string, RevenueCatSubscription> };
  };
  return { subscriptions: body.subscriber?.subscriptions ?? {} };
}

/** Google Play の購読の自動更新を止める。期限までは有効で、返金はしない */
export async function cancelGooglePlaySubscription(
  appUserId: string,
  storeTransactionId: string,
): Promise<void> {
  await revenueCatRequest(
    `/subscribers/${encodeURIComponent(appUserId)}/subscriptions/${encodeURIComponent(storeTransactionId)}/cancel`,
    "POST",
  );
}
