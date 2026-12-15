import "server-only";
// =============================================================================
// RevenueCat REST API v2 (Server-side only・読み取りのみ)
// https://www.revenuecat.com/docs/api-v2
//
// キー (REVENUECAT_SECRET_API_KEY) は v2 の Secret API key で、権限は
// customer_information:subscriptions:read だけでよい。v1 のキーは v2 では使えない。
// v2 の解約 (actions/cancel) は Web Billing 専用で Google Play には使えないため、
// ここでは購読を読むだけにし、ストアの契約は利用者自身にストアで解約してもらう。
// =============================================================================

const REVENUECAT_API_ORIGIN = "https://api.revenuecat.com";
/** SwimHub の RevenueCat プロジェクト (アカウントに 1 つだけ。秘密の値ではない) */
const REVENUECAT_PROJECT_ID = "proje74dccf1";
const REQUEST_TIMEOUT_MS = 10_000;
/** next_page をたどる上限。1 人の購読がこれを超えることは無いが、無限に回らないようにする */
const MAX_PAGES = 10;

/**
 * GET /v2/projects/{project_id}/customers/{customer_id}/subscriptions の items の 1 件 (使う項目だけ)
 * https://www.revenuecat.com/docs/api-v2/subscription-data-model
 */
export interface RevenueCatSubscription {
  id: string;
  /** "app_store" | "mac_app_store" | "play_store" | "stripe" | "rc_billing" | "promotional" など */
  store: string;
  /** "trialing" | "active" | "expired" | "in_grace_period" | "in_billing_retry" | "paused" | "unknown" | "incomplete" */
  status: string;
  /** "will_renew" | "will_not_renew" | "will_change_product" | "will_pause" | "requires_price_increase_consent" | "has_already_renewed" */
  auto_renewal_status: string;
  gives_access: boolean;
  environment: "production" | "sandbox";
}

interface SubscriptionListPage {
  items?: RevenueCatSubscription[];
  next_page?: string | null;
}

function getSecretKey(): string {
  const key = process.env.REVENUECAT_SECRET_API_KEY;
  if (!key) {
    throw new Error("REVENUECAT_SECRET_API_KEY が設定されていません");
  }
  return key;
}

/** GET を送る。404 は null を返す (1 ページ目なら、RevenueCat にまだ顧客がいない) */
async function revenueCatGet(url: string): Promise<unknown | null> {
  const response = await fetch(url, {
    method: "GET",
    headers: { Authorization: `Bearer ${getSecretKey()}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`RevenueCat API error: GET ${response.status}`);
  }
  return response.json();
}

/**
 * 顧客の購読をすべて取る。RevenueCat に顧客がいなければ空配列。
 * 一覧を最後まで読めなかったときは throw する。途中までの一覧で判定すると、残りのページにある
 * ストアの自動更新を見落として削除を許してしまう
 */
export async function listRevenueCatSubscriptions(
  appUserId: string,
): Promise<RevenueCatSubscription[]> {
  const subscriptions: RevenueCatSubscription[] = [];
  let url: string | null =
    `${REVENUECAT_API_ORIGIN}/v2/projects/${REVENUECAT_PROJECT_ID}/customers/` +
    `${encodeURIComponent(appUserId)}/subscriptions?limit=100`;

  for (let page = 0; url && page < MAX_PAGES; page++) {
    const body = (await revenueCatGet(url)) as SubscriptionListPage | null;
    if (!body) {
      // 404 を「顧客なし」とみなせるのは 1 ページ目だけ
      if (page === 0) return subscriptions;
      throw new Error("RevenueCat の購読一覧の途中のページが見つかりません");
    }
    if (!Array.isArray(body.items)) {
      throw new Error("RevenueCat の購読一覧の形が想定と違います");
    }
    subscriptions.push(...body.items);
    if (!body.next_page) {
      url = null;
      continue;
    }
    // next_page は "/v2/projects/..." の相対パス。別のホストへは送らない (キーを渡さない)
    const next = new URL(body.next_page, REVENUECAT_API_ORIGIN);
    if (next.origin !== REVENUECAT_API_ORIGIN) {
      throw new Error("RevenueCat の next_page が別のホストを指しています");
    }
    url = next.toString();
  }
  if (url) {
    // 上限まで来てもまだ続く。取りこぼしたまま削除を許さない
    throw new Error("RevenueCat の購読一覧が多すぎます");
  }
  return subscriptions;
}
