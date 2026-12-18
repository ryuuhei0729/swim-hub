/**
 * タブのアイコン名。ネイティブは同じ名前の PNG (assets/icons/tabs) を使う。
 * JS 描画は Feather で描く (Feather に無い waves は activity で代える)
 */
export type TabFeatherIcon = "home" | "waves" | "award" | "users" | "target";

/**
 * タブ 1 つぶんの見た目。プラットフォームごとの option に変換するのは
 * `tabBar.tsx` (JS 描画) / `tabBar.native.tsx` (ネイティブ) の `tabScreenOptions`。
 */
export interface TabVisual {
  label: string;
  /** JS 描画のタブボタンに付く testID (ナビゲーション統合テストが参照する) */
  testID: string;
  feather: TabFeatherIcon;
  /** タブアイコンに重ねる件数バッジ。undefined なら出さない */
  badge?: string;
}
