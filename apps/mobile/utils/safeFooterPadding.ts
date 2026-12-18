/**
 * Android Edge-to-Edge 強制下でのフッター系 paddingBottom 計算。
 *
 * 「デザイン上の基準値 (basePadding, 従来の iOS Home Indicator 想定ハードコード)」と
 * 「実機の safe area inset (insetBottom)」の大きい方を採用する。
 * insetBottom が信頼できない値 (NaN・負値) の場合は basePadding にフォールバックする。
 */
export function getSafeFooterPadding(basePadding: number, insetBottom: number): number {
  if (!Number.isFinite(insetBottom) || insetBottom < 0) {
    return basePadding;
  }
  return Math.max(basePadding, insetBottom);
}

/**
 * `contentInsetAdjustmentBehavior="automatic"` を付けた ScrollView / FlatList 用の paddingBottom。
 *
 * iOS はその指定で OS が下端の safe area を contentInset に足すので、base のままにする
 * (ここでも inset を足すと余白が二重になる)。Android にはその仕組みが無く、edge-to-edge で
 * 中身がナビゲーションバーの背後まで描かれるため、getSafeFooterPadding で inset を確保する。
 * タブの外 (MainStack・GuardianStack 直下) の画面のリストに使う。タブ内はタブバーが下端を避ける。
 */
export function getAutoAdjustedFooterPadding(
  basePadding: number,
  insetBottom: number,
  os: string,
): number {
  return os === "android" ? getSafeFooterPadding(basePadding, insetBottom) : basePadding;
}
