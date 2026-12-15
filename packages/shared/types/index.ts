// =============================================================================
// 型定義エクスポート - Swim Hub共通パッケージ
// =============================================================================

// 新しいドメイン別型定義（推奨）
export * from "./common";
export * from "./user";
export * from "./practice";
export * from "./record";
export * from "./competition";
export * from "./team";
export * from "./attendance";
export * from "./calendar";
export * from "./supabase-schema";

// UI・フォーム型
export * from "./ui";

// 認証関連型
export * from "./auth";

// 目標管理型
export * from "./goals";

// 練習ログテンプレート型
export * from "./practiceLogTemplate";

// フォーカスポイント型
export * from "./focusPoint";

// チーム大会エントリー代理一括入力型
export * from "./team-entry";

// チームランキング型
export * from "./teamRanking";

// リレーのチーム記録型
export * from "./relayRecord";

// チームリレーランキング型
export * from "./teamRelayRanking";

// チーム管理者向けメンバー目標閲覧型
export * from "./teamMemberGoals";

// 入力画面の目標バッジ用型
export * from "./goalTargets";

// チーム内フィードバック (大会記録へのフィードバック) 型
export * from "./recordFeedback";

// アカウント削除前の有料契約の状況
export * from "./accountDelete";
