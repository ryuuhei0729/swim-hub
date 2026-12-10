import { expect, test, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { EnvConfig, URLS } from "../config/config";
import { generateTestEmail, generateTestPassword } from "../utils/test-data";

/**
 * 認証フローのE2Eテスト
 *
 * テストケース:
 * - TC-AUTH-001: ログイン成功
 * - TC-AUTH-002: ログイン失敗
 * - TC-AUTH-003: ログアウト
 * - TC-AUTH-004: 未認証アクセス制御
 * - TC-AUTH-005: サインアップ
 * - TC-AUTH-006: パスワードリセット
 * - TC-AUTH-007a: メール画面のログイン | 新規登録 の切り替え
 * - TC-AUTH-007b: 入口から新規登録へ (行き来のリンクは無く、メール画面のタブで切り替える)
 *
 * 2026-12-10 (docs/specs/auth-entry.md): 入口を /login の1画面にまとめ、/signup・/signup/email を消した。
 * 新規登録は /login/email の新規登録側 (?mode=signup) で行う。入口とメール画面の詳しい E2E は auth-entry.spec.ts。
 */

/**
 * ログインヘルパー関数
 */
async function loginWithCredentials(page: Page, email: string, password: string) {
  await page.goto(`${URLS.LOGIN}/email`);
  await page.waitForLoadState("networkidle");

  await page.waitForSelector('[data-testid="email-input"]', { timeout: 10000 });
  await page.fill('[data-testid="email-input"]', email);
  await page.fill('[data-testid="password-input"]', password);
  await page.click('[data-testid="login-button"]');
}

// テスト開始前に環境変数を検証
let hasRequiredEnvVars = false;
let testEnv: ReturnType<typeof EnvConfig.getTestEnvironment> | null = null;
try {
  testEnv = EnvConfig.getTestEnvironment();
  hasRequiredEnvVars = true;
} catch (error) {
  console.error("環境変数の検証に失敗しました:", error instanceof Error ? error.message : error);
}

/** TC-AUTH-005 がサインアップで作ったユーザー (afterEach で削除する) */
const signedUpEmails: string[] = [];

async function deleteSignedUpUsers() {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey || signedUpEmails.length === 0) return;
  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL || "http://127.0.0.1:54321",
    serviceKey,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
  const { data } = await admin.auth.admin.listUsers({ perPage: 1000 });
  for (const email of signedUpEmails.splice(0)) {
    const user = data?.users?.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (!user) continue;
    const { error } = await admin.auth.admin.deleteUser(user.id);
    if (error) console.warn(`サインアップ用ユーザーの削除に失敗: ${email}`, error.message);
  }
}

test.describe("認証フローのテスト", () => {
  test.afterEach(async () => {
    await deleteSignedUpUsers();
  });

  // 環境変数が不足している場合はテストスイートをスキップ
  test.skip(
    !hasRequiredEnvVars,
    "必要な環境変数が設定されていません。E2E_BASE_URL, E2E_EMAIL, E2E_PASSWORD を設定してください。",
  );

  /**
   * TC-AUTH-001: ログイン成功
   * 正しい認証情報でログイン→ダッシュボードへ遷移
   */
  test("TC-AUTH-001: ログイン成功", async ({ page }) => {
    if (!testEnv) throw new Error("テスト環境が設定されていません");

    // ステップ1: ログインページに移動
    await page.goto(`${URLS.LOGIN}/email`);
    await page.waitForLoadState("networkidle");

    // ステップ2: ログインフォームが表示されることを確認
    await page.waitForSelector('[data-testid="email-input"]', { timeout: 10000 });
    await expect(page.locator('[data-testid="email-input"]')).toBeVisible();
    await expect(page.locator('[data-testid="password-input"]')).toBeVisible();
    await expect(page.locator('[data-testid="login-button"]')).toBeVisible();

    // ステップ3: 正しい認証情報を入力
    await page.fill('[data-testid="email-input"]', testEnv.credentials.email);
    await page.fill('[data-testid="password-input"]', testEnv.credentials.password);

    // ステップ4: ログインボタンをクリック
    await page.click('[data-testid="login-button"]');

    // ステップ5: ダッシュボードのカレンダーが表示されることを確認
    await page.waitForSelector('[data-testid="calendar"]', { timeout: 15000 });
    await expect(page.locator('[data-testid="calendar"]')).toBeVisible();
  });

  /**
   * TC-AUTH-002: ログイン失敗
   * 間違ったパスワードでエラーメッセージ表示
   */
  test("TC-AUTH-002: ログイン失敗", async ({ page }) => {
    if (!testEnv) throw new Error("テスト環境が設定されていません");

    // ステップ1: ログインページに移動
    await page.goto(`${URLS.LOGIN}/email`);
    await page.waitForLoadState("networkidle");

    // ステップ2: 間違った認証情報を入力
    await page.waitForSelector('[data-testid="email-input"]', { timeout: 10000 });
    await page.fill('[data-testid="email-input"]', testEnv.credentials.email);
    await page.fill('[data-testid="password-input"]', "wrong-password-123");

    // ステップ3: ログインボタンをクリック
    await page.click('[data-testid="login-button"]');

    // ステップ4: エラーメッセージが表示されることを確認
    await page.waitForSelector(".bg-red-50", { timeout: 10000 });
    const errorMessage = page.locator(".bg-red-50");
    await expect(errorMessage).toBeVisible();

    // ステップ5: ログインページに留まっていることを確認
    expect(page.url()).toContain("/ja/login");
  });

  /**
   * TC-AUTH-003: ログアウト
   * ログアウト→ログイン画面へリダイレクト
   */
  test("TC-AUTH-003: ログアウト", async ({ page }) => {
    if (!testEnv) throw new Error("テスト環境が設定されていません");

    // 前提条件: ログイン状態にする
    await loginWithCredentials(page, testEnv.credentials.email, testEnv.credentials.password);
    await page.waitForURL("**/dashboard", { timeout: 15000 });
    await page.waitForLoadState("networkidle");

    // ステップ1: ヘッダーのユーザーメニューボタンをクリック
    // デスクトップ版のユーザーメニューボタン（rounded-fullクラスを持つボタン）を選択。
    // 2026-12-06 (#360) からヘッダーにお知らせのボタン (header-notices-button) も rounded-full で並ぶので除く
    // (CI ではこのテストが skip されるため、ローカルでだけ strict mode violation で落ちていた)
    const userMenuButton = page.locator('header button.rounded-full:not([data-testid="header-notices-button"])');
    await userMenuButton.click();
    await page.waitForTimeout(500); // ドロップダウンが開くのを待つ

    // ステップ2: ログアウトボタンをクリック (確認ダイアログが開く)
    const logoutButton = page.locator('[data-testid="logout-button"]').first();
    await logoutButton.click();

    // ステップ3: 確認ダイアログでログアウト確定
    const confirmButton = page.locator('[data-testid="confirm-dialog-confirm-button"]');
    await confirmButton.waitFor({ state: "visible", timeout: 5000 });
    await confirmButton.click();
    await page.waitForURL("**/login", { timeout: 15000 });

    // ステップ3: ログインページにリダイレクトされることを確認
    expect(page.url()).toContain("/ja/login");

    // ステップ4: ログインページ (OAuth 優先) のメールログイン導線が表示されることを確認
    // ※ メール/パスワードフォーム自体は /login/email に分離された
    await page.waitForSelector('[data-testid="email-signin-button"]', { timeout: 10000 });
    await expect(page.locator('[data-testid="email-signin-button"]')).toBeVisible();
  });

  /**
   * TC-AUTH-004: 未認証アクセス制御
   * 未認証ユーザーが保護ページにアクセス→ログイン画面へリダイレクト
   */
  test("TC-AUTH-004: 未認証アクセス制御", async ({ page }) => {
    // ステップ1: ログインせずにダッシュボードに直接アクセス
    await page.goto(URLS.DASHBOARD);

    // ステップ2: ログインページにリダイレクトされることを確認
    await page.waitForURL("**/login**", { timeout: 15000 });
    expect(page.url()).toContain("/ja/login");

    // ステップ3: 他の保護ページでも同様にリダイレクトされることを確認
    await page.goto(URLS.MYPAGE);
    await page.waitForURL("**/login**", { timeout: 15000 });
    expect(page.url()).toContain("/ja/login");
  });

  /**
   * TC-AUTH-005: サインアップ
   * 新規ユーザー登録フロー
   */
  test("TC-AUTH-005: サインアップ", async ({ page }) => {
    // ステップ1: メール画面の新規登録側に移動 (旧 /signup/email)
    await page.goto(URLS.SIGNUP_EMAIL);
    await page.waitForLoadState("networkidle");

    // ステップ2: サインアップフォームが表示されることを確認
    await page.waitForSelector('[data-testid="email-input"]', { timeout: 10000 });
    await expect(page.locator('[data-testid="signup-name-input"]')).toBeVisible();
    await expect(page.locator('[data-testid="email-input"]')).toBeVisible();
    await expect(page.locator('[data-testid="password-input"]')).toBeVisible();
    await expect(page.locator('[data-testid="signup-button"]')).toBeVisible();

    // ステップ3: 新規ユーザー情報を入力
    const testEmail = generateTestEmail("e2e-signup");
    signedUpEmails.push(testEmail);
    const testPassword = generateTestPassword("E2ESignup");

    await page.fill('[data-testid="signup-name-input"]', "E2Eテストユーザー");
    await page.fill('[data-testid="email-input"]', testEmail);
    await page.fill('[data-testid="password-input"]', testPassword);

    // ステップ4: サインアップボタンをクリック
    await page.click('[data-testid="signup-button"]');

    // ステップ5: 新規ユーザーは onboarding_completed=false のため、オンボーディングに遷移する
    await page.waitForURL("**/ja/onboarding**", { timeout: 15000 });
    expect(page.url()).toContain("/ja/onboarding");
    await expect(page.getByRole("heading", { level: 1, name: /ようこそ/ })).toBeVisible({
      timeout: 15000,
    });
  });

  /**
   * TC-AUTH-006: パスワードリセット
   * パスワードリセットメール送信フロー
   */
  test("TC-AUTH-006: パスワードリセット", async ({ page }) => {
    if (!testEnv) throw new Error("テスト環境が設定されていません");

    // ステップ1: ログインページに移動
    await page.goto(`${URLS.LOGIN}/email`);
    await page.waitForLoadState("networkidle");

    // ステップ2: パスワードリセットリンクをクリック
    const resetLink = page.locator('[data-testid="forgot-password-link"]');
    await resetLink.waitFor({ state: "visible", timeout: 10000 });
    await resetLink.click();

    // ステップ3: パスワードリセットページに遷移することを確認
    await page.waitForURL("**/reset-password**", { timeout: 10000 });
    expect(page.url()).toContain("/ja/reset-password");

    // ステップ4: メールアドレス入力フォームが表示されることを確認
    const emailInput = page
      .locator('input[type="email"], [data-testid="reset-email-input"]')
      .first();
    await emailInput.waitFor({ state: "visible", timeout: 10000 });
    await expect(emailInput).toBeVisible();

    // ステップ5: メールアドレスを入力してリセットメールを送信
    await emailInput.fill(testEnv.credentials.email);

    const submitButton = page
      .locator('button[type="submit"], [data-testid="reset-submit-button"]')
      .first();
    await submitButton.click();

    // ステップ6: 送信成功メッセージが表示されることを確認
    const successMessage = page.locator('[data-testid="reset-success-message"]');
    await successMessage.waitFor({ state: "visible", timeout: 10000 });
    await expect(successMessage).toBeVisible();
  });

  /**
   * TC-AUTH-007a: メール画面のログイン | 新規登録 の切り替え
   * タブで切り替えると、メールアドレスは残り、パスワードは消える
   */
  test("TC-AUTH-007a: メール画面のログイン | 新規登録 の切り替え", async ({ page }) => {
    // ステップ1: メール画面の新規登録側に移動
    await page.goto(URLS.SIGNUP_EMAIL);
    await page.waitForLoadState("networkidle");

    // ステップ2: 新規登録のフォームが表示されることを確認
    await page.waitForSelector('[data-testid="signup-button"]', { timeout: 10000 });
    await expect(page.locator('[data-testid="email-auth-tab-signup"]')).toHaveAttribute("aria-selected", "true");
    await page.fill('[data-testid="email-input"]', "toggle@example.com");
    await page.fill('[data-testid="password-input"]', "Test1234!");

    // ステップ3: ログインのタブに切り替える
    await page.click('[data-testid="email-auth-tab-login"]');

    // ステップ4: ログインのフォームに切り替わり、メールは残り、パスワードは消える
    await expect(page.locator('[data-testid="login-button"]')).toBeVisible({ timeout: 5000 });
    await expect(page.locator('[data-testid="signup-name-input"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="email-input"]')).toHaveValue("toggle@example.com");
    await expect(page.locator('[data-testid="password-input"]')).toHaveValue("");

    // ステップ5: 新規登録のタブに戻す
    await page.click('[data-testid="email-auth-tab-signup"]');

    // ステップ6: 新規登録のフォームに戻る
    await expect(page.locator('[data-testid="signup-button"]')).toBeVisible({ timeout: 5000 });
    await expect(page.locator('[data-testid="signup-name-input"]')).toBeVisible();
    await expect(page.locator('[data-testid="email-input"]')).toHaveValue("toggle@example.com");

    // 旧 AuthForm のモード切り替えボタンは無い
    await expect(page.locator('[data-testid="toggle-auth-mode-button"]')).toHaveCount(0);
  });

  /**
   * TC-AUTH-007b: 入口から新規登録へ
   * 入口・メール画面に「アカウントをお持ちでない方」のリンクは無く、メール画面のタブで新規登録に移る
   */
  test("TC-AUTH-007b: 入口から新規登録へ (行き来のリンクは無く、タブで切り替える)", async ({ page }) => {
    // ステップ1: 入口に移動
    await page.goto(URLS.LOGIN);
    await page.waitForLoadState("networkidle");

    // ステップ2: 新規登録への行き来のリンクが無いことを確認
    await expect(page.locator('a[href*="/signup"]')).toHaveCount(0);
    await expect(page.getByRole("link", { name: "アカウントをお持ちでない方はこちら" })).toHaveCount(0);

    // ステップ3: 「メールアドレスで続ける」でメール画面のログイン側が開く
    await page.click('[data-testid="email-signin-button"]');
    await page.waitForURL((url) => url.pathname === "/ja/login/email", { timeout: 10000 });
    await expect(page.locator('[data-testid="email-auth-tab-login"]')).toHaveAttribute("aria-selected", "true");
    await expect(page.locator('a[href*="/signup"]')).toHaveCount(0);

    // ステップ4: 新規登録のタブで新規登録のフォームが出る
    await page.click('[data-testid="email-auth-tab-signup"]');
    await expect(page.locator('[data-testid="signup-name-input"]')).toBeVisible({ timeout: 5000 });
  });
});
