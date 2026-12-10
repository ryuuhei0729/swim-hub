/**
 * E2Eテスト用の設定ファイル
 * 定数、環境変数、URL等を一元管理
 */
import * as dotenv from "dotenv";
import path from "node:path";

// .envファイルを読み込む
// process.cwd() が swim-hub/ ルート or apps/web/ のどちらでも動くように両方探す
const cwd = process.cwd();
const candidates = [
  cwd,                                // swim-hub/ から実行した場合
  path.resolve(cwd, "apps/web"),      // swim-hub/ → apps/web
  path.resolve(__dirname, "../../.."), // config.ts → apps/web
];

for (const dir of candidates) {
  dotenv.config({ path: path.resolve(dir, ".env.local") });
  dotenv.config({ path: path.resolve(dir, ".env") });
}

/**
 * タイムアウト値（ミリ秒）
 */
export const TIMEOUTS = {
  DEFAULT: 10000, // デフォルトタイムアウト
  LONG: 20000, // 長いタイムアウト
  SHORT: 3000, // 短いタイムアウト
  MODAL_ANIMATION: 1000, // モーダルアニメーション完了待ち
  SPA_RENDERING: 2000, // SPAレンダリング完了待ち（Supabaseデータ取得を含む）
  REDIRECT: 3000, // リダイレクト完了待ち
} as const;

/**
 * 共通セレクタ（複数ページで使用されるもの）
 * data-testidが存在する場合は優先して使用
 * 存在しない場合はCSSセレクタ + :has-text() / :text-is() を使用
 */
export const SELECTORS = {
  // モーダル
  MODAL: '[role="dialog"]',

  // ボタン
  SUBMIT_BUTTON: 'button[type="submit"]',

  // エラーメッセージ
  ERROR_ALERT: ".bg-red-50, .text-red-700",
  SUCCESS_ALERT: ".bg-green-50, .text-green-700",
} as const;

/**
 * URLパス
 *
 * Issue #32 Phase 1-A 以降は localePrefix: 'always' のため、
 * 全 URL に locale プレフィックス (/ja/...) を付与する。
 */
export const URLS = {
  LOGIN: "/ja/login",
  /** メール画面 (ログイン側)。ログインと新規登録は同じ画面のタブで切り替える */
  LOGIN_EMAIL: "/ja/login/email",
  /** メール画面の新規登録側 (旧 /ja/signup/email はここへ恒久リダイレクトされる) */
  SIGNUP_EMAIL: "/ja/login/email?mode=signup",
  DASHBOARD: "/ja/dashboard",
  PRACTICE: "/ja/practice",
  RECORD: "/ja/record",
  ACCOUNT: "/ja/account",
  /** 旧マイページ (/ja/account へリダイレクトされる) */
  MYPAGE: "/ja/mypage",
  TEAMS: "/ja/teams",
  /** 旧設定画面 (/ja/account へリダイレクトされる) */
  SETTINGS: "/ja/settings",
  /** アカウント画面のプラン (旧設定画面のサブスクリプション) */
  ACCOUNT_PLAN: "/ja/account?tab=plan",
} as const;

/**
 * テスト環境の設定
 */
export interface TestEnvironment {
  baseUrl: string;
  credentials: {
    email: string;
    password: string;
  };
  /** 2つ目のアカウント（チーム参加テスト等で使用） */
  secondaryCredentials?: {
    email: string;
    password: string;
  };
}

/**
 * 環境設定クラス
 */
export class EnvConfig {
  /**
   * テスト環境の設定を取得
   * 必要な環境変数が設定されていない場合はエラーを投げる
   */
  static getTestEnvironment(): TestEnvironment {
    // E2E_BASE_URLを取得（後方互換性のためPLAYWRIGHT_BASE_URLとBASE_URLもサポート）
    const baseUrl =
      process.env.E2E_BASE_URL || process.env.PLAYWRIGHT_BASE_URL || process.env.BASE_URL;

    if (!baseUrl) {
      throw new Error(
        "必要な環境変数が設定されていません。\n" +
          "E2E_BASE_URL を設定してください。\n" +
          "例: apps/web/.env.local に以下を追加:\n" +
          "E2E_BASE_URL=http://localhost:3000",
      );
    }

    // E2E_EMAILとE2E_PASSWORDを優先し、後方互換性のためE2E_TEST_EMAILとE2E_TEST_PASSWORDもサポート
    const email = process.env.E2E_EMAIL || process.env.E2E_TEST_EMAIL;
    const password = process.env.E2E_PASSWORD || process.env.E2E_TEST_PASSWORD;

    if (!email || !password) {
      throw new Error(
        "必要な環境変数が設定されていません。\n" +
          "E2E_EMAIL と E2E_PASSWORD を設定してください。\n" +
          "（後方互換性のため E2E_TEST_EMAIL と E2E_TEST_PASSWORD もサポートしています）\n" +
          "例: apps/web/.env.local に以下を追加:\n" +
          "E2E_EMAIL=test@example.com\n" +
          "E2E_PASSWORD=testpassword123",
      );
    }

    // 2つ目のアカウント（オプション）
    const secondaryEmail = process.env.E2E_EMAIL_B;
    const secondaryPassword = process.env.E2E_PASSWORD_B;
    const secondaryCredentials =
      secondaryEmail && secondaryPassword
        ? { email: secondaryEmail, password: secondaryPassword }
        : undefined;

    return {
      baseUrl,
      credentials: { email, password },
      secondaryCredentials,
    };
  }
}
