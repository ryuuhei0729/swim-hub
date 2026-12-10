/**
 * ログインと新規登録の入口を1画面にまとめる (S web) — E2E
 *
 * 仕様: docs/specs/auth-entry.md (2-1 入口・2-2 メール画面・3 S web・5 成功条件)
 *
 *   TC-AE-001 入口 (5ロケール): タイトル「<アプリ名>へようこそ」・共通アカウントの案内・
 *             Apple → Google → メールの順・「〜で続ける」・同意文。/signup へのリンクが無い。MISSING_MESSAGE が出ない
 *   TC-AE-002 「メールアドレスで続ける」で /login/email がログイン側で開き、ブラウザの戻るで /login に戻る (成功条件 4・13)
 *   TC-AE-003 メール画面: 切り替えるとメールは残り、パスワードとエラーは消える (成功条件 5)
 *   TC-AE-004 redirect_to を 入口 → メール画面 → 両方の側 → 戻る の全てで引き継ぐ (成功条件 14)
 *   TC-AE-005 ?error=access_denied で入口にエラーを出す (今の出し方のまま)
 *   TC-AE-006 旧 URL /signup・/signup/email が5ロケールで 308 で /login・/login/email?mode=signup へ。
 *             クエリを保つ。sitemap に /signup が無い (成功条件 15)
 *   TC-AE-007 Apple・Google を押すと、redirect_to を載せて OAuth の認可へ進む (成功条件 3・14。プロバイダの手前で止める)
 *   TC-AE-008 メール画面 (5ロケール・両側) で MISSING_MESSAGE が出ない (成功条件 19)
 *   --- 以下は E2E_EMAIL / E2E_PASSWORD が要る ---
 *   TC-AE-010 メールでログイン → /dashboard (成功条件 6)
 *   TC-AE-011 redirect_to (locale 付き・二重 locale) 付きでログイン → その先 (旧 TC-LR-015 / 015b)
 *   TC-AE-012 新規登録側に切り替えてからログイン側に戻ってログインしても redirect_to の先へ (成功条件 14)
 *   TC-AE-013 ログイン済みで /login・/login/email に来るとダッシュボードへ (成功条件 13)
 *   TC-AE-014 登録済みのメールで新規登録すると「既に登録されています」(成功条件 8)
 *
 * 2026-12-10: 旧 login-redesign.spec.ts (Google → Apple → メール、/signup への誘導リンク。大半が skip の骨組み)
 * を置き換えた。旧 TC-LR-003・015・015b は TC-AE-004・011 に移した。
 *
 * 確認メールの案内の後の「ログインに戻る」は、ローカルの Supabase がメール確認を省く (登録してすぐセッションが付く)
 * ため E2E では再現できない。ユニット (__tests__/components/auth/signup-email-confirmation.test.tsx の V-02) で見る。
 */

import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { EnvConfig, URLS } from "../config/config";
import { supabaseLogin } from "../utils/supabase-login";

// ---------------------------------------------------------------------------
// 環境
// ---------------------------------------------------------------------------

let hasRequiredEnvVars = false;
let testEnv: ReturnType<typeof EnvConfig.getTestEnvironment> | null = null;
try {
  testEnv = EnvConfig.getTestEnvironment();
  hasRequiredEnvVars = true;
} catch {
  // 認証情報が要らないテストは個別に skip しない
}

const LOCALES = ["ja", "en", "zh", "ko", "de"] as const;
type Locale = (typeof LOCALES)[number];

// 期待する文言は packages/shared/messages/<locale>.json から読む (i18n-teams-admin.spec.ts と同じ)
type Messages = Record<string, unknown>;
const MESSAGES_DIR = path.resolve(__dirname, "../../../../../packages/shared/messages");
const cache = new Map<Locale, Messages>();
function messages(locale: Locale): Messages {
  if (!cache.has(locale)) {
    cache.set(locale, JSON.parse(fs.readFileSync(path.join(MESSAGES_DIR, `${locale}.json`), "utf8")) as Messages);
  }
  return cache.get(locale)!;
}
function msg(locale: Locale, key: string): string {
  const value = key
    .split(".")
    .reduce<unknown>((node, k) => (node && typeof node === "object" ? (node as Messages)[k] : undefined), messages(locale));
  if (typeof value !== "string") throw new Error(`messages/${locale}.json に ${key} がありません`);
  return value;
}

function collectMissingMessages(page: Page): () => string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" && m.text().includes("MISSING_MESSAGE")) errors.push(m.text());
  });
  return () => errors;
}

async function isBefore(page: Page, firstTestId: string, secondTestId: string): Promise<boolean> {
  return page.evaluate(
    ([a, b]) => {
      const first = document.querySelector(`[data-testid="${a}"]`);
      const second = document.querySelector(`[data-testid="${b}"]`);
      if (!first || !second) return false;
      return Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
    },
    [firstTestId, secondTestId],
  );
}

const LOGIN_EMAIL_URL = `${URLS.LOGIN}/email`;

// ---------------------------------------------------------------------------
// TC-AE-001 入口
// ---------------------------------------------------------------------------

test.describe("TC-AE-001 入口 (/{locale}/login)", () => {
  for (const locale of LOCALES) {
    test(`${locale}: タイトル・案内・ボタンの並びと文言・同意文。/signup へのリンクは無い`, async ({ page }) => {
      const missing = collectMissingMessages(page);
      await page.goto(`/${locale}/login`);
      await page.waitForLoadState("networkidle");

      await expect(page.getByRole("heading", { name: msg(locale, "auth.entry.title") })).toBeVisible();
      await expect(page.getByText(msg(locale, "auth.entry.crossAppNotice"))).toBeVisible();

      const apple = page.getByTestId("apple-signin-button");
      const google = page.getByTestId("google-signin-button");
      const email = page.getByTestId("email-signin-button");
      await expect(apple).toHaveText(msg(locale, "auth.entry.withApple"));
      await expect(google).toHaveText(msg(locale, "auth.entry.withGoogle"));
      await expect(email).toHaveText(msg(locale, "auth.entry.withEmail"));
      expect(await isBefore(page, "apple-signin-button", "google-signin-button")).toBe(true);
      expect(await isBefore(page, "google-signin-button", "email-signin-button")).toBe(true);

      // 画面の上から下へも同じ順に並ぶ (CSS の order で入れ替わっていない)
      const [a, g, e] = await Promise.all([apple.boundingBox(), google.boundingBox(), email.boundingBox()]);
      expect(a!.y).toBeLessThan(g!.y);
      expect(g!.y).toBeLessThan(e!.y);

      const legal = page.getByTestId("auth-legal-notice");
      await expect(legal).toBeVisible();
      await expect(legal.locator(`a[href="/${locale}/terms"]`)).toBeVisible();
      await expect(legal.locator(`a[href="/${locale}/privacy"]`)).toBeVisible();

      await expect(page.locator('a[href*="/signup"]')).toHaveCount(0);
      await expect(page.getByTestId("signup-link")).toHaveCount(0);
      // 見出しは「<アプリ名>へようこそ」の1つだけ (「アカウント作成」「ログイン」の題は無い)
      await expect(page.getByRole("heading")).toHaveCount(1);

      expect(missing()).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------------------
// TC-AE-002 入口 → メール画面 → ブラウザの戻る
// ---------------------------------------------------------------------------

test.describe("TC-AE-002 入口からメール画面へ", () => {
  test("「メールアドレスで続ける」で /ja/login/email がログイン側で開き、ブラウザの戻るで /ja/login に戻る", async ({ page }) => {
    await page.goto(URLS.LOGIN);
    await page.waitForLoadState("networkidle");
    await page.getByTestId("email-signin-button").click();
    await page.waitForURL((url) => url.pathname === "/ja/login/email");

    await expect(page.getByRole("heading", { name: msg("ja", "auth.emailAuth.title") })).toBeVisible();
    await expect(page.getByRole("tab", { name: msg("ja", "auth.emailAuth.tabLogin") })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tab", { name: msg("ja", "auth.emailAuth.tabSignup") })).toHaveAttribute("aria-selected", "false");
    await expect(page.getByTestId("login-button")).toBeVisible();
    await expect(page.getByTestId("signup-name-input")).toHaveCount(0);

    await page.goBack();
    await page.waitForURL((url) => url.pathname === "/ja/login");
    await expect(page.getByTestId("email-signin-button")).toBeVisible();
  });

  test("メール画面の戻るリンクで入口に戻る", async ({ page }) => {
    await page.goto(LOGIN_EMAIL_URL);
    await page.waitForLoadState("networkidle");
    await page.getByTestId("back-to-login-options-link").click();
    await page.waitForURL((url) => url.pathname === "/ja/login");
  });

  test("?mode=signup のときだけ新規登録側で開く", async ({ page }) => {
    await page.goto(`${LOGIN_EMAIL_URL}?mode=signup`);
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("email-auth-tab-signup")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("signup-name-input")).toBeVisible();

    await page.goto(`${LOGIN_EMAIL_URL}?mode=other`);
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("email-auth-tab-login")).toHaveAttribute("aria-selected", "true");
  });
});

// ---------------------------------------------------------------------------
// TC-AE-003 切り替え
// ---------------------------------------------------------------------------

test.describe("TC-AE-003 ログイン | 新規登録 の切り替え", () => {
  test("メールアドレスは残り、パスワードとエラーは消える", async ({ page }) => {
    await page.goto(LOGIN_EMAIL_URL);
    await page.waitForLoadState("networkidle");

    await page.getByTestId("email-input").fill("switch-test@example.com");
    await page.getByTestId("password-input").fill("Secret123!");
    await page.getByTestId("email-auth-tab-signup").click();

    await expect(page.getByTestId("email-auth-tab-signup")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("email-input")).toHaveValue("switch-test@example.com");
    await expect(page.getByTestId("password-input")).toHaveValue("");

    // 名前を空のまま送ると、今と同じ検証のメッセージが出る
    await page.getByTestId("password-input").fill("Test1234!");
    await page.getByTestId("signup-button").click();
    const nameRequired = page.getByText(msg("ja", "auth.validation.nameRequired"));
    await expect(nameRequired).toBeVisible();

    await page.getByTestId("email-auth-tab-login").click();
    await expect(nameRequired).toHaveCount(0);
    await expect(page.getByTestId("email-input")).toHaveValue("switch-test@example.com");
    await expect(page.getByTestId("password-input")).toHaveValue("");

    await page.getByTestId("email-auth-tab-signup").click();
    await expect(nameRequired).toHaveCount(0);
  });

  test("新規登録側にパスワードの条件の一覧と同意文がある。ログイン側に「パスワードを忘れた方」がある", async ({ page }) => {
    await page.goto(`${LOGIN_EMAIL_URL}?mode=signup`);
    await page.waitForLoadState("networkidle");
    await expect(page.getByText(msg("ja", "auth.passwordRequirements.title"))).toBeVisible();
    await expect(page.getByTestId("auth-legal-notice")).toBeVisible();
    await expect(page.getByTestId("forgot-password-link")).toHaveCount(0);

    await page.getByTestId("email-auth-tab-login").click();
    await page.getByTestId("forgot-password-link").click();
    await page.waitForURL((url) => url.pathname === "/ja/reset-password");
  });
});

// ---------------------------------------------------------------------------
// TC-AE-004 redirect_to の引き継ぎ
// ---------------------------------------------------------------------------

test.describe("TC-AE-004 redirect_to の引き継ぎ", () => {
  test("入口 → メール画面 → 新規登録側 → 戻る の全てで redirect_to を保ち、二重 locale にならない", async ({ page }) => {
    const rt = "/ja/account";
    await page.goto(`${URLS.LOGIN}?redirect_to=${encodeURIComponent(rt)}`);
    await page.waitForLoadState("networkidle");

    await page.getByTestId("email-signin-button").click();
    await page.waitForURL((url) => url.pathname === "/ja/login/email");
    let url = new URL(page.url());
    expect(url.searchParams.get("redirect_to")).toBe(rt);
    expect(url.searchParams.get("mode")).toBeNull();

    await page.getByTestId("email-auth-tab-signup").click();
    const back = page.getByTestId("back-to-login-options-link");
    const backHref = new URL((await back.getAttribute("href")) ?? "", page.url());
    expect(backHref.pathname).toBe("/ja/login");
    expect(backHref.searchParams.get("redirect_to")).toBe(rt);

    await back.click();
    await page.waitForURL((u) => u.pathname === "/ja/login");
    url = new URL(page.url());
    expect(url.searchParams.get("redirect_to")).toBe(rt);
  });
});

// ---------------------------------------------------------------------------
// TC-AE-005 URL のエラー
// ---------------------------------------------------------------------------

test.describe("TC-AE-005 ?error= のエラー表示 (今の出し方のまま)", () => {
  test("?error=access_denied で入口にエラーを出す", async ({ page }) => {
    await page.goto(`${URLS.LOGIN}?error=access_denied`);
    await page.waitForLoadState("networkidle");
    await expect(page.getByText(msg("ja", "auth.errorMap.accessDenied"))).toBeVisible();
  });

  test("?error が無ければエラーを出さない", async ({ page }) => {
    await page.goto(URLS.LOGIN);
    await page.waitForLoadState("networkidle");
    await expect(page.getByText(msg("ja", "auth.errorMap.accessDenied"))).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------
// TC-AE-006 旧 URL の恒久リダイレクトと sitemap
// ---------------------------------------------------------------------------

test.describe("TC-AE-006 旧 URL /signup・/signup/email", () => {
  for (const locale of LOCALES) {
    test(`${locale}: /signup は 308 で /login へ、/signup/email は 308 で /login/email?mode=signup へ (クエリを保つ)`, async ({
      page,
    }) => {
      const rt = encodeURIComponent(`/${locale}/account`);

      const res1 = await page.request.get(`/${locale}/signup?redirect_to=${rt}`, { maxRedirects: 0 });
      expect(res1.status()).toBe(308);
      const to1 = new URL(res1.headers()["location"]!, "http://localhost");
      expect(to1.pathname).toBe(`/${locale}/login`);
      expect(to1.searchParams.get("redirect_to")).toBe(`/${locale}/account`);

      const res2 = await page.request.get(`/${locale}/signup/email?redirect_to=${rt}`, { maxRedirects: 0 });
      expect(res2.status()).toBe(308);
      const to2 = new URL(res2.headers()["location"]!, "http://localhost");
      expect(to2.pathname).toBe(`/${locale}/login/email`);
      expect(to2.searchParams.get("mode")).toBe("signup");
      expect(to2.searchParams.get("redirect_to")).toBe(`/${locale}/account`);
    });
  }

  test("ブラウザで /ja/signup/email を開くと、メール画面の新規登録側が出る", async ({ page }) => {
    await page.goto("/ja/signup/email");
    await page.waitForURL((url) => url.pathname === "/ja/login/email");
    await expect(page.getByTestId("email-auth-tab-signup")).toHaveAttribute("aria-selected", "true");
  });

  test("sitemap.xml に /signup が無く、/login はある", async ({ page }) => {
    const res = await page.request.get("/sitemap.xml");
    expect(res.ok()).toBe(true);
    const xml = await res.text();
    expect(xml).not.toMatch(/\/(ja|en|zh|ko|de)\/signup[<"/]/);
    expect(xml).toMatch(/\/ja\/login</);
  });
});

// ---------------------------------------------------------------------------
// TC-AE-007 OAuth (プロバイダの手前で止める)
// ---------------------------------------------------------------------------

test.describe("TC-AE-007 Apple・Google は redirect_to を載せて OAuth の認可へ進む", () => {
  for (const provider of ["apple", "google"] as const) {
    test(`${provider}: 認可 URL の redirect_to に、入口の redirect_to が入っている`, async ({ page }) => {
      let authorizeUrl: URL | null = null;
      await page.route("**/auth/v1/authorize**", async (route) => {
        authorizeUrl = new URL(route.request().url());
        await route.abort();
      });

      await page.goto(`${URLS.LOGIN}?redirect_to=${encodeURIComponent("/ja/scanner-import/abc")}`);
      await page.waitForLoadState("networkidle");
      await page.getByTestId(`${provider}-signin-button`).click();
      await expect.poll(() => authorizeUrl?.toString() ?? null, { timeout: 10000 }).not.toBeNull();

      const url = authorizeUrl as unknown as URL;
      expect(url.searchParams.get("provider")).toBe(provider);
      // AuthProvider が組み立てる redirect_to (オンボーディング経由で元の URL へ) の中に、入口の redirect_to がある
      const returnTo = decodeURIComponent(decodeURIComponent(url.searchParams.get("redirect_to") ?? ""));
      expect(returnTo).toContain("redirect_to=/ja/scanner-import/abc");
    });
  }
});

// ---------------------------------------------------------------------------
// TC-AE-008 メール画面の MISSING_MESSAGE
// ---------------------------------------------------------------------------

test.describe("TC-AE-008 メール画面 (5ロケール・両側) の文言", () => {
  for (const locale of LOCALES) {
    test(`${locale}: タブ・ボタンがそのロケールの文言で、MISSING_MESSAGE が出ない`, async ({ page }) => {
      const missing = collectMissingMessages(page);
      await page.goto(`/${locale}/login/email`);
      await page.waitForLoadState("networkidle");
      expect(await page.getAttribute("html", "lang")).toBe(locale);
      await expect(page.getByTestId("email-auth-tab-login")).toHaveText(msg(locale, "auth.emailAuth.tabLogin"));
      await expect(page.getByTestId("email-auth-tab-signup")).toHaveText(msg(locale, "auth.emailAuth.tabSignup"));
      await expect(page.getByTestId("login-button")).toHaveText(msg(locale, "auth.emailAuth.submitLogin"));

      await page.getByTestId("email-auth-tab-signup").click();
      await expect(page.getByTestId("signup-button")).toHaveText(msg(locale, "auth.emailAuth.submitSignup"));

      expect(missing()).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------------------
// 認証情報が要るもの
// ---------------------------------------------------------------------------

test.describe("メールでログイン (E2E_EMAIL / E2E_PASSWORD)", () => {
  test.skip(() => !hasRequiredEnvVars, "E2E_EMAIL, E2E_PASSWORD が未設定");

  async function loginOnEmailPage(page: Page, query = "") {
    await page.goto(`${LOGIN_EMAIL_URL}${query}`);
    await page.waitForLoadState("networkidle");
    await page.getByTestId("email-input").fill(testEnv!.credentials.email);
    await page.getByTestId("password-input").fill(testEnv!.credentials.password);
    await page.getByTestId("login-button").click();
  }

  test("TC-AE-010: 正しい組でログインすると /ja/dashboard へ", async ({ page }) => {
    await loginOnEmailPage(page);
    await page.waitForURL((url) => url.pathname === "/ja/dashboard", { timeout: 25000 });
  });

  test("TC-AE-010b: 誤った組ではエラーを出してメール画面に留まり、もう一度押せる", async ({ page }) => {
    await page.goto(LOGIN_EMAIL_URL);
    await page.waitForLoadState("networkidle");
    await page.getByTestId("email-input").fill(testEnv!.credentials.email);
    await page.getByTestId("password-input").fill("wrong-password-123456");
    await page.getByTestId("login-button").click();
    await expect(page.getByText(msg("ja", "auth.errors.invalidCredentials"))).toBeVisible({ timeout: 10000 });
    expect(new URL(page.url()).pathname).toBe("/ja/login/email");
    await expect(page.getByTestId("login-button")).toBeEnabled();
  });

  // 旧 TC-LR-015 / 015b (二重 locale プレフィックスの 404 の回帰)
  for (const rt of ["/ja/account", "/ja/ja/account"]) {
    test(`TC-AE-011: redirect_to=${rt} 付きでログインすると /ja/account に着く (/ja/ja/ にならない)`, async ({ page }) => {
      await loginOnEmailPage(page, `?redirect_to=${encodeURIComponent(rt)}`);
      // "**/account**" だと /ja/ja/account にも当たるので pathname の完全一致で待つ
      await page.waitForURL((url) => url.pathname === "/ja/account", { timeout: 25000 });
    });
  }

  test("TC-AE-012: 新規登録側に切り替えてからログイン側に戻ってログインしても redirect_to の先へ着く", async ({ page }) => {
    await page.goto(`${URLS.LOGIN}?redirect_to=${encodeURIComponent("/ja/account")}`);
    await page.waitForLoadState("networkidle");
    await page.getByTestId("email-signin-button").click();
    await page.waitForURL((url) => url.pathname === "/ja/login/email");
    await page.getByTestId("email-auth-tab-signup").click();
    await page.getByTestId("email-input").fill(testEnv!.credentials.email);
    await page.getByTestId("email-auth-tab-login").click();
    await expect(page.getByTestId("email-input")).toHaveValue(testEnv!.credentials.email);
    await page.getByTestId("password-input").fill(testEnv!.credentials.password);
    await page.getByTestId("login-button").click();
    await page.waitForURL((url) => url.pathname === "/ja/account", { timeout: 25000 });
  });

  test("TC-AE-013: ログイン済みで /ja/login・/ja/login/email に来るとダッシュボードへ送られる", async ({ page }) => {
    await supabaseLogin(page, { email: testEnv!.credentials.email, password: testEnv!.credentials.password });
    for (const p of [URLS.LOGIN, LOGIN_EMAIL_URL, `${LOGIN_EMAIL_URL}?mode=signup`]) {
      await page.goto(p);
      await page.waitForURL((url) => url.pathname === "/ja/dashboard", { timeout: 25000 });
    }
  });

  test("TC-AE-014: 登録済みのメールで新規登録すると「既に登録されています」と出る (#96)", async ({ page }) => {
    await page.goto(`${LOGIN_EMAIL_URL}?mode=signup`);
    await page.waitForLoadState("networkidle");
    await page.getByTestId("signup-name-input").fill("E2E 登録済み");
    await page.getByTestId("email-input").fill(testEnv!.credentials.email);
    await page.getByTestId("password-input").fill("Test1234!");
    await page.getByTestId("signup-button").click();
    await expect(page.getByText(msg("ja", "auth.supabaseErrors.userAlreadyRegisteredWithHint"))).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByText(msg("ja", "auth.success.emailConfirmTitle"))).toHaveCount(0);
  });
});
