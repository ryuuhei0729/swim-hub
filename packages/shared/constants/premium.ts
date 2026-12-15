// =============================================================================
// Premium プラン定数定義
// Free / Premium プランの機能制限値を一元管理する
// =============================================================================

export const FREE_PLAN_LIMITS = {
  /** 1 Record あたりの split_times 最大数 */
  SPLIT_TIMES_PER_RECORD: 3,

  /** 1 PracticeLog あたりの practice_times 最大数 */
  PRACTICE_TIMES_PER_LOG: 18,

  /** 1日あたりのAIトークン使用上限 */
  DAILY_TOKEN_LIMIT: 1,

  /** 画像アップロード可否（Free でも画像は許可。動画のみ Premium 限定） */
  IMAGE_UPLOAD_ENABLED: true,

  /** 動画アップロード可否 */
  VIDEO_UPLOAD_ENABLED: false,
} as const;

/** 練習ログテンプレートの上限 (Premium を含む全員。DB トリガ enforce_practice_log_templates_limit と同じ) */
export const PRACTICE_LOG_TEMPLATE_LIMIT = 10;

export const PREMIUM_PLAN_LIMITS = {
  SPLIT_TIMES_PER_RECORD: Infinity,
  PRACTICE_TIMES_PER_LOG: Infinity,
  IMAGE_UPLOAD_ENABLED: true,
  VIDEO_UPLOAD_ENABLED: true,
} as const;

/** Premium 制限エラーコード */
export const PREMIUM_ERROR_CODE = "PREMIUM_REQUIRED" as const;

/** Premium 制限のフィーチャー名 */
export type PremiumFeature = "image_upload" | "video_upload" | "split_time_limit" | "practice_time_limit";

/** Premium 制限エラーレスポンスの型 */
export interface PremiumRequiredError {
  error: typeof PREMIUM_ERROR_CODE;
  message: string;
  feature: PremiumFeature;
  limit?: number;
  current?: number;
}

// 制限メッセージ文言は i18n (forms.premium.*) で管理する。
// 表示は PremiumBadge (mobile) / 各 API ルートの getTranslations で解決される。
