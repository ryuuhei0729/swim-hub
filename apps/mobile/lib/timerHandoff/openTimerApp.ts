import { Linking, Platform } from "react-native";

export const TIMER_APP_STORE_URL = "https://apps.apple.com/app/id6759323295";

/** 本体へ戻るリンク。timer は returnUrl がこれと完全一致するときだけ要求を受け付ける */
export function buildTimerResultUrl(requestId: string): string {
  return `swimhub://timer-result/${requestId}`;
}

/** swimhubtimer://measure?requestId={uuid}&distance={number?}&returnUrl={encoded} */
export function buildTimerMeasureUrl(params: { requestId: string; distance?: number | null }): string {
  const query = [`requestId=${encodeURIComponent(params.requestId)}`];
  if (params.distance != null) query.push(`distance=${encodeURIComponent(String(params.distance))}`);
  query.push(`returnUrl=${encodeURIComponent(buildTimerResultUrl(params.requestId))}`);
  return `swimhubtimer://measure?${query.join("&")}`;
}

/**
 * SwimHub Timer を開く。canOpenURL は使わず (ネイティブ設定の LSApplicationQueriesSchemes を
 * 足さないため)、openURL を試して失敗したらフォールバックする。
 * iOS は App Store の timer のページを開く。Android は (未公開なので) ストアを開かず unavailable を返す。
 */
export async function openTimerMeasure(params: {
  requestId: string;
  distance?: number | null;
}): Promise<"opened" | "app_store" | "unavailable"> {
  try {
    await Linking.openURL(buildTimerMeasureUrl(params));
    return "opened";
  } catch {
    if (Platform.OS !== "ios") return "unavailable";
    try {
      await Linking.openURL(TIMER_APP_STORE_URL);
      return "app_store";
    } catch {
      return "unavailable";
    }
  }
}
