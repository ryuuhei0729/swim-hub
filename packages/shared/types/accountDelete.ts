/**
 * アカウント削除の前に確かめる、有料契約の状況 (GET /api/account/delete/preview の応答)。
 * web・mobile の削除画面が、契約の経路に応じた案内を出すのに使う。
 */
export interface AccountDeletePreview {
  /** false のときは削除できない (App Store か Google Play の自動更新が有効)。DELETE も同じ条件で拒否する */
  canDelete: boolean;
  /** 削除すると解約される契約の経路。空なら解約するものは無い */
  cancelsOnDelete: AccountDeleteCancelRoute[];
  /** App Store の自動更新が有効な契約がある。先に App Store で解約してもらう必要がある */
  appStoreAutoRenewing: boolean;
  /** iOS でサブスクリプションの管理画面を開く URL */
  appStoreManagementUrl: string;
  /** Google Play の自動更新が有効な契約がある。先に Google Play で解約してもらう必要がある */
  googlePlayAutoRenewing: boolean;
  /** Google Play の定期購入の管理画面を開く URL */
  googlePlayManagementUrl: string;
}

/** 削除と同時にサーバーが解約する契約の経路 (ストアの契約はサーバーから解約しない) */
export type AccountDeleteCancelRoute = "stripe";

/** DELETE /api/account/delete が契約まわりで返すエラーの code */
export const ACCOUNT_DELETE_ERROR_CODES = [
  "APP_STORE_SUBSCRIPTION_ACTIVE",
  "GOOGLE_PLAY_SUBSCRIPTION_ACTIVE",
  "SUBSCRIPTION_CANCEL_FAILED",
  /** 有料契約は解約済みで、その後のアカウント削除が失敗した。もう一度削除すれば進む */
  "DELETE_FAILED_AFTER_SUBSCRIPTION_CANCEL",
] as const;
export type AccountDeleteErrorCode = (typeof ACCOUNT_DELETE_ERROR_CODES)[number];

export const APP_STORE_SUBSCRIPTIONS_URL = "https://apps.apple.com/account/subscriptions";
export const GOOGLE_PLAY_SUBSCRIPTIONS_URL = "https://play.google.com/store/account/subscriptions";

/**
 * DELETE が 409 で「ストアの自動更新が有効」を返したときに、画面を切り替えるための preview。
 * 画面を開いたあとにストアで契約したとき (preview が古いとき) に使う
 */
export function blockedByStorePreview(
  code: "APP_STORE_SUBSCRIPTION_ACTIVE" | "GOOGLE_PLAY_SUBSCRIPTION_ACTIVE",
): AccountDeletePreview {
  return {
    canDelete: false,
    cancelsOnDelete: [],
    appStoreAutoRenewing: code === "APP_STORE_SUBSCRIPTION_ACTIVE",
    appStoreManagementUrl: APP_STORE_SUBSCRIPTIONS_URL,
    googlePlayAutoRenewing: code === "GOOGLE_PLAY_SUBSCRIPTION_ACTIVE",
    googlePlayManagementUrl: GOOGLE_PLAY_SUBSCRIPTIONS_URL,
  };
}

/**
 * 削除の代わりに出す、ストアでの解約の案内。App Store を先に出す (両方あれば、解約して開き直すと Google Play が出る)。
 * 文言のキーは settings.accountDelete.{appStoreActive|googlePlayActive}.*
 */
export function storeCancelNotice(
  preview: AccountDeletePreview | null,
): { messageKey: "appStoreActive" | "googlePlayActive"; managementUrl: string } | null {
  if (preview?.appStoreAutoRenewing) {
    return {
      messageKey: "appStoreActive",
      managementUrl: preview.appStoreManagementUrl || APP_STORE_SUBSCRIPTIONS_URL,
    };
  }
  if (preview?.googlePlayAutoRenewing) {
    return {
      messageKey: "googlePlayActive",
      managementUrl: preview.googlePlayManagementUrl || GOOGLE_PLAY_SUBSCRIPTIONS_URL,
    };
  }
  return null;
}
