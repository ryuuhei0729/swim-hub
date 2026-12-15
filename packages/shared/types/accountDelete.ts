/**
 * アカウント削除の前に確かめる、有料契約の状況 (GET /api/account/delete/preview の応答)。
 * web・mobile の削除画面が、契約の経路に応じた案内を出すのに使う。
 */
export interface AccountDeletePreview {
  /** false のときは削除できない (App Store の自動更新が有効)。DELETE も同じ条件で拒否する */
  canDelete: boolean;
  /** 削除すると解約される契約の経路。空なら解約するものは無い */
  cancelsOnDelete: AccountDeleteCancelRoute[];
  /** App Store の自動更新が有効な契約がある。先に App Store で解約してもらう必要がある */
  appStoreAutoRenewing: boolean;
  /** iOS でサブスクリプションの管理画面を開く URL */
  appStoreManagementUrl: string;
}

export type AccountDeleteCancelRoute = "stripe" | "google_play";

/** DELETE /api/account/delete が契約まわりで返すエラーの code */
export const ACCOUNT_DELETE_ERROR_CODES = [
  "APP_STORE_SUBSCRIPTION_ACTIVE",
  "SUBSCRIPTION_CANCEL_FAILED",
  /** 有料契約は解約済みで、その後のアカウント削除が失敗した。もう一度削除すれば進む */
  "DELETE_FAILED_AFTER_SUBSCRIPTION_CANCEL",
] as const;
export type AccountDeleteErrorCode = (typeof ACCOUNT_DELETE_ERROR_CODES)[number];

export const APP_STORE_SUBSCRIPTIONS_URL = "https://apps.apple.com/account/subscriptions";
