/**
 * チーム画面 (管理者ビュー) の i18n E2E テスト
 *
 * 旧 /teams-admin/[teamId] (出欠/お知らせ/メンバー/グループ/練習/大会/一括登録/設定 のタブ) は廃止され、
 * /teams/[teamId]?view=admin へリダイレクトされる。今の管理者ビューは:
 *   - タブ: メンバー / 予定 / 出欠 / その他 (利用者ビューと共通。components/team/teamTabDefs.ts)
 *   - ヘッダー: チーム名 (切替)・お知らせ・チーム設定・利用者/管理者スイッチ (TeamViewHeader.tsx)
 *   - タブの上に重ねる画面: お知らせ・チーム設定・ランキング・メンバーの目標・一括登録 (TeamSubScreenView.tsx)
 * この構成で、表示言語 (ja / en) ごとに文言が切り替わること・翻訳漏れが無いことを確かめる。
 *
 * 期待する文言は packages/shared/messages/<locale>.json から読む (文言を変えてもテストを直さずに済み、
 * 「キーが解決されて、その言語の文言が出ている」ことを確かめられる)。
 *
 * 検証観点:
 *   [V-TA-E01] /<locale>/teams/[teamId]?view=admin で <html lang>・タブ名・ヘッダーの文言がその言語
 *   [V-TA-E02] en ではタブ・ヘッダーに日本語が混ざらない
 *   [V-TA-E03] 旧 URL /<locale>/teams-admin/[teamId]?tab=... が /<locale>/teams/[teamId]?view=admin へ移る (ロケールを保つ)
 *   [V-TA-E04] 旧 URL /<locale>/teams-admin が /<locale>/teams (→ チーム画面) へ移る
 *   [V-TA-E05] LanguageSwitcher で ja ↔ en を切り替えると、パス・?view=admin・?tab= を保ったまま文言が変わる
 *   [V-TA-E06] 各タブの管理者向けの文言 (予定の絞り込み・追加ボタン、メンバー/グループ切替、その他のカード) がその言語
 *   [V-TA-E07] 重ねる画面 (お知らせ・チーム設定・ランキング・目標・一括登録) の見出しと「戻る」がその言語
 *   [V-TA-E08] 一般メンバーが ?view=admin で開いても利用者ビューで開き、文言はその言語
 *   [V-TA-E09] どの画面でも MISSING_MESSAGE が出ず、未解決のキー (`teams.mobile.xxx`) が表示されない
 */

import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { EnvConfig } from "../config/config";
import { supabaseLogin } from "../utils/supabase-login";
import {
  TEAM_TABS,
  addApprovedMember,
  canCreateThrowawayUsers,
  clickTab,
  createThrowawayUser,
  createTeamAsUser,
  currentTabParam,
  deleteTeamAsUser,
  deleteThrowawayUser,
  expectActiveTab,
  openTeam,
  subScreen,
  teamTab,
  uniqueName,
  waitForTeamHeader,
  type TeamSubScreen,
  type TeamTab,
  type TestTeam,
  type ThrowawayUser,
} from "../utils/team";

// ---------------------------------------------------------------------------
// 環境変数チェック
// ---------------------------------------------------------------------------

let hasRequiredEnvVars = false;
try {
  EnvConfig.getTestEnvironment();
  hasRequiredEnvVars = true;
} catch (error) {
  console.error("環境変数の検証に失敗しました:", error instanceof Error ? error.message : error);
}

// ---------------------------------------------------------------------------
// 期待する文言 (packages/shared/messages/<locale>.json)
// ---------------------------------------------------------------------------

const LOCALES = ["ja", "en"] as const;
type Locale = (typeof LOCALES)[number];

type Messages = Record<string, unknown>;

const MESSAGES_DIR = path.resolve(__dirname, "../../../../../packages/shared/messages");

function loadMessages(locale: Locale): Messages {
  return JSON.parse(fs.readFileSync(path.join(MESSAGES_DIR, `${locale}.json`), "utf8")) as Messages;
}

const MESSAGES: Record<Locale, Messages> = { ja: loadMessages("ja"), en: loadMessages("en") };

/** `teams.mobile.tabMembers` のようなドット区切りのキーで文言を引く (無ければ投げる) */
function msg(locale: Locale, key: string): string {
  const value = key
    .split(".")
    .reduce<unknown>(
      (node, part) =>
        node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined,
      MESSAGES[locale],
    );
  if (typeof value !== "string") {
    throw new Error(`messages/${locale}.json に ${key} がありません`);
  }
  return value;
}

const TAB_LABEL_KEYS: Record<TeamTab, string> = {
  members: "teams.mobile.tabMembers",
  schedule: "teams.mobile.tabSchedule",
  attendance: "teams.mobile.tabAttendance",
  others: "teams.mobile.tabOthers",
};

/** 重ねる画面の見出し (TeamSubScreenView の TITLE_KEYS と同じ) */
const SUB_SCREEN_TITLE_KEYS: Record<TeamSubScreen, string> = {
  announcements: "teams.mobile.headerAnnouncements",
  settings: "teams.mobile.headerSettings",
  rankings: "teams.mobile.others.rankingsTitle",
  goals: "teams.mobile.others.goalsTitle",
  bulkRegister: "teamsAdmin.tabs.bulkRegister",
};

/** ひらがな・カタカナ・漢字 */
const JAPANESE_PATTERN = /[぀-ヿ㐀-鿿]/;

/** next-intl がキーを解決できなかったときに出す `namespace.key` 形式の文字列 */
const UNRESOLVED_KEY_PATTERN = /\b(?:teams|teamsAdmin|common)\.[A-Za-z]+(?:\.[A-Za-z]+)+\b/;

// ---------------------------------------------------------------------------
// ヘルパー
// ---------------------------------------------------------------------------

/** MISSING_MESSAGE (next-intl の翻訳漏れ) をコンソールから集める */
function collectMissingMessages(page: Page): () => string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (
      (message.type() === "error" || message.type() === "warning") &&
      message.text().includes("MISSING_MESSAGE")
    ) {
      errors.push(message.text());
    }
  });
  return () => errors;
}

/** 翻訳漏れが無いこと (コンソールの MISSING_MESSAGE と、画面に出た未解決のキー) */
async function expectNoMissingMessages(page: Page, getErrors: () => string[]) {
  expect(getErrors(), "MISSING_MESSAGE がコンソールに出た").toEqual([]);
  const bodyText = await page.locator("body").innerText();
  expect(bodyText.match(UNRESOLVED_KEY_PATTERN)?.[0] ?? null, "未解決の翻訳キーが画面に出ている").toBeNull();
}

async function expectHtmlLang(page: Page, locale: Locale) {
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
}

/** タブ名がその言語の文言で並んでいること */
async function expectTabLabels(page: Page, locale: Locale) {
  for (const tab of TEAM_TABS) {
    await expect(teamTab(page, tab)).toContainText(msg(locale, TAB_LABEL_KEYS[tab]));
  }
  if (locale !== "ja") {
    const tabsText = await page.locator("nav[aria-label='Tabs']").innerText();
    expect(tabsText, "タブに日本語が混ざっている").not.toMatch(JAPANESE_PATTERN);
  }
}

/** ヘッダー (切替・お知らせ・チーム設定・表示切替) の文言がその言語であること */
async function expectHeaderLabels(page: Page, locale: Locale, isAdminView: boolean) {
  await expect(page.getByTestId("team-switcher-open")).toHaveAttribute(
    "aria-label",
    msg(locale, "teams.mobile.switcher.openAria"),
  );
  await expect(page.getByTestId("team-header-announcements")).toHaveAttribute(
    "aria-label",
    msg(locale, "teams.mobile.headerAnnouncements"),
  );
  await expect(page.getByTestId("team-header-settings")).toHaveAttribute(
    "aria-label",
    msg(locale, "teams.mobile.headerSettings"),
  );
  const toggle = page.getByTestId("team-admin-view-toggle");
  await expect(toggle).toHaveAttribute("aria-label", msg(locale, "teams.mobile.adminToggle.label"));
  await expect(toggle).toHaveAttribute("aria-checked", String(isAdminView));
  // スイッチの左の「管理者 / 利用者」の表示
  await expect(toggle.locator("xpath=..")).toContainText(
    msg(locale, isAdminView ? "teams.mobile.adminToggle.admin" : "teams.mobile.adminToggle.user"),
  );
}

/** 表示中の LanguageSwitcher で言語を切り替える (フル再ロードされる) */
async function switchLanguage(page: Page, target: Locale) {
  await page.getByTestId("language-switcher-trigger").filter({ visible: true }).first().click();
  await page.getByTestId(`language-switcher-${target}`).filter({ visible: true }).first().click();
  await page.waitForURL((url) => url.pathname.startsWith(`/${target}/`), { timeout: 20_000 });
  await waitForTeamHeader(page);
}

// ---------------------------------------------------------------------------
// テスト
// ---------------------------------------------------------------------------

test.describe("チーム画面 (管理者ビュー) の i18n", () => {
  test.skip(
    !hasRequiredEnvVars,
    "必要な環境変数が設定されていません。E2E_BASE_URL, E2E_EMAIL, E2E_PASSWORD を設定してください。",
  );
  test.setTimeout(90_000);

  /** テストユーザーが管理者のチーム。en で日本語が混ざらないか見るので、チーム名は英数字だけにする */
  let team: TestTeam;
  const throwawayUsers: ThrowawayUser[] = [];

  test.beforeAll(async () => {
    team = await createTeamAsUser(uniqueName("E2E-i18n-admin"));
  });

  test.afterAll(async () => {
    if (team) await deleteTeamAsUser(team.teamId);
    for (const user of throwawayUsers) await deleteThrowawayUser(user.userId);
  });

  test.beforeEach(async ({ page }) => {
    await supabaseLogin(page);
  });

  for (const locale of LOCALES) {
    // [V-TA-E01] [V-TA-E02] [V-TA-E09]
    test(`TC-TA-I18N-001-${locale}: /${locale}/teams/[teamId]?view=admin のタブ名・ヘッダーが ${locale}`, async ({
      page,
    }) => {
      const getErrors = collectMissingMessages(page);
      await openTeam(page, team.teamId, { locale, admin: true });

      await expectHtmlLang(page, locale);
      await expectTabLabels(page, locale);
      await expectHeaderLabels(page, locale, true);
      if (locale !== "ja") {
        const headerText = await page.getByTestId("team-switcher-open").locator("xpath=../../..").innerText();
        expect(headerText, "ヘッダーに日本語が混ざっている").not.toMatch(JAPANESE_PATTERN);
      }
      await expectNoMissingMessages(page, getErrors);
    });

    // [V-TA-E03]
    test(`TC-TA-I18N-002-${locale}: 旧 /${locale}/teams-admin/[teamId] は /${locale}/teams/[teamId]?view=admin へ移る`, async ({
      page,
    }) => {
      // 旧タブの ID も新しいタブへ読み替えられる (practices → 予定)
      await page.goto(`/${locale}/teams-admin/${team.teamId}?tab=practices`);
      await page.waitForURL(
        (url) => url.pathname === `/${locale}/teams/${team.teamId}`,
        { timeout: 20_000 },
      );
      await waitForTeamHeader(page);
      expect(new URL(page.url()).searchParams.get("view")).toBe("admin");
      await expectActiveTab(page, "schedule");
      await expect.poll(() => currentTabParam(page)).toBe("schedule");
      await expectHtmlLang(page, locale);
      await expect(page.getByTestId("team-schedule-add-practice")).toHaveText(
        msg(locale, "teams.practices.addButton"),
        { timeout: 15_000 },
      );
    });

    // [V-TA-E04]
    test(`TC-TA-I18N-003-${locale}: 旧 /${locale}/teams-admin は /${locale}/teams からチーム画面へ移る`, async ({
      page,
    }) => {
      await page.goto(`/${locale}/teams-admin`);
      await page.waitForURL((url) => /^\/[a-z]{2}\/teams\/[0-9a-f-]{36}$/.test(url.pathname), {
        timeout: 20_000,
      });
      expect(new URL(page.url()).pathname.startsWith(`/${locale}/teams/`)).toBe(true);
      await waitForTeamHeader(page);
      await expectHtmlLang(page, locale);
      await expectTabLabels(page, locale);
    });

    // [V-TA-E06] [V-TA-E09]
    test(`TC-TA-I18N-004-${locale}: 管理者ビューの各タブの文言が ${locale}`, async ({ page }) => {
      const getErrors = collectMissingMessages(page);
      await openTeam(page, team.teamId, { locale, admin: true, tab: "members" });

      // メンバー: 「メンバー / グループ」の切替
      await expect(page.getByTestId("team-members-segment-members")).toHaveText(
        msg(locale, "teams.mobile.tabMembers"),
        { timeout: 15_000 },
      );
      await expect(page.getByTestId("team-members-segment-groups")).toHaveText(
        msg(locale, "teams.mobile.tabGroups"),
      );
      await page.getByTestId("team-members-segment-groups").click();
      await expect(page.getByTestId("team-members-segment-groups")).toHaveAttribute(
        "aria-selected",
        "true",
      );

      // 予定: 絞り込みと管理者向けのボタン
      await clickTab(page, "schedule");
      await expect(page.getByTestId("team-schedule-kind-all")).toHaveText(
        msg(locale, "teams.mobile.schedule.filterAll"),
        { timeout: 15_000 },
      );
      await expect(page.getByTestId("team-schedule-kind-practices")).toHaveText(
        msg(locale, "teams.mobile.schedule.filterPractices"),
      );
      await expect(page.getByTestId("team-schedule-kind-competitions")).toHaveText(
        msg(locale, "teams.mobile.schedule.filterCompetitions"),
      );
      await expect(page.getByTestId("team-schedule-past-toggle")).toHaveText(
        msg(locale, "teams.mobile.schedule.filterPast"),
      );
      await expect(page.getByTestId("team-schedule-add-practice")).toHaveText(
        msg(locale, "teams.practices.addButton"),
      );
      await expect(page.getByTestId("team-schedule-add-competition")).toHaveText(
        msg(locale, "teams.competitions.addButton"),
      );
      await expect(page.getByTestId("team-schedule-bulk-register")).toHaveText(
        msg(locale, "teamsAdmin.tabs.bulkRegister"),
      );
      // 新しいチームなので予定は空 (空の案内もその言語)
      await expect(page.getByText(msg(locale, "teams.mobile.schedule.emptyUpcoming"))).toBeVisible({
        timeout: 15_000,
      });

      // 出欠 (管理者ビューは受付管理の表示)
      await clickTab(page, "attendance");
      await expect(page.getByTestId("team-schedule-kind-all")).toHaveCount(0);

      // その他: ランキングと (管理者ビューだけの) メンバーの目標
      await clickTab(page, "others");
      await expect(page.getByTestId("team-others-card-rankings")).toContainText(
        msg(locale, "teams.mobile.others.rankingsTitle"),
        { timeout: 15_000 },
      );
      await expect(page.getByTestId("team-others-card-goals")).toContainText(
        msg(locale, "teams.mobile.others.goalsTitle"),
      );

      await expectNoMissingMessages(page, getErrors);
    });

    // [V-TA-E07] [V-TA-E09]
    test(`TC-TA-I18N-005-${locale}: 重ねる画面の見出しと「戻る」が ${locale}`, async ({ page }) => {
      const getErrors = collectMissingMessages(page);
      await openTeam(page, team.teamId, { locale, admin: true });

      /** 開いた画面の見出し・戻るを確かめて、戻るで閉じる */
      const expectSubScreen = async (screen: TeamSubScreen) => {
        const view = subScreen(page, screen);
        await expect(view).toBeVisible({ timeout: 15_000 });
        await expect(view.getByRole("heading", { level: 2 }).first()).toHaveText(
          msg(locale, SUB_SCREEN_TITLE_KEYS[screen]),
        );
        await expect(view.getByTestId("team-sub-screen-back")).toHaveText(msg(locale, "common.back"));
        // 画面の中身の読み込みが済んでから翻訳漏れを見る
        await page.waitForLoadState("networkidle").catch(() => {});
        await view.getByTestId("team-sub-screen-back").click();
        await expect(view).toHaveCount(0);
      };

      await page.getByTestId("team-header-announcements").click();
      await expectSubScreen("announcements");

      await page.getByTestId("team-header-settings").click();
      await expect(page.getByTestId("team-settings-tab")).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId("team-settings-tab")).toContainText(
        msg(locale, "teams.settingsTab.teamInfoTitle"),
      );
      await expect(page.getByTestId("team-settings-leave")).toHaveText(
        msg(locale, "teams.settingsTab.leaveButton"),
      );
      await expectSubScreen("settings");

      await clickTab(page, "others");
      await page.getByTestId("team-others-card-rankings").click();
      await expectSubScreen("rankings");
      await page.getByTestId("team-others-card-goals").click();
      await expectSubScreen("goals");

      await clickTab(page, "schedule");
      await page.getByTestId("team-schedule-bulk-register").click();
      await expectSubScreen("bulkRegister");

      await expectNoMissingMessages(page, getErrors);
    });
  }

  // [V-TA-E05]
  test("TC-TA-I18N-006: LanguageSwitcher で ja ↔ en を切り替えると、ビューとタブを保ったまま文言が変わる", async ({
    page,
  }) => {
    await openTeam(page, team.teamId, { locale: "ja", admin: true, tab: "schedule" });
    await expectTabLabels(page, "ja");

    await switchLanguage(page, "en");
    const enUrl = new URL(page.url());
    expect(enUrl.pathname).toBe(`/en/teams/${team.teamId}`);
    expect(enUrl.searchParams.get("view")).toBe("admin");
    expect(enUrl.searchParams.get("tab")).toBe("schedule");
    await expectHtmlLang(page, "en");
    await expectTabLabels(page, "en");
    await expectActiveTab(page, "schedule");
    await expectHeaderLabels(page, "en", true);

    await switchLanguage(page, "ja");
    const jaUrl = new URL(page.url());
    expect(jaUrl.pathname).toBe(`/ja/teams/${team.teamId}`);
    expect(jaUrl.searchParams.get("view")).toBe("admin");
    expect(jaUrl.searchParams.get("tab")).toBe("schedule");
    await expectHtmlLang(page, "ja");
    await expectTabLabels(page, "ja");
    await expectActiveTab(page, "schedule");
  });

  // [V-TA-E08]
  test("TC-TA-I18N-007: 一般メンバーが ?view=admin で開くと利用者ビューで開く (ja / en)", async ({
    browser,
  }) => {
    test.skip(
      !canCreateThrowawayUsers(),
      "一般メンバーを用意するにはローカル Supabase (service role キーあり) で実行すること",
    );
    const member = await createThrowawayUser("i18n-member", "E2E i18n member");
    throwawayUsers.push(member);
    await addApprovedMember(team.teamId, member.userId);

    const context = await browser.newContext();
    const memberPage = await context.newPage();
    try {
      await supabaseLogin(memberPage, member);
      for (const locale of LOCALES) {
        const getErrors = collectMissingMessages(memberPage);
        await openTeam(memberPage, team.teamId, { locale, admin: true, tab: "schedule" });
        await expectHtmlLang(memberPage, locale);
        await expectTabLabels(memberPage, locale);
        // 管理者ではないので、スイッチも管理者向けのボタンも出ない
        await expect(memberPage.getByTestId("team-admin-view-toggle")).toHaveCount(0);
        await expect(memberPage.getByTestId("team-schedule-kind-all")).toHaveText(
          msg(locale, "teams.mobile.schedule.filterAll"),
          { timeout: 15_000 },
        );
        await expect(memberPage.getByTestId("team-schedule-add-practice")).toHaveCount(0);
        await expect(memberPage.getByTestId("team-schedule-bulk-register")).toHaveCount(0);
        // その他タブにメンバーの目標 (管理者ビューだけ) は出ない
        await clickTab(memberPage, "others");
        await expect(memberPage.getByTestId("team-others-card-rankings")).toContainText(
          msg(locale, "teams.mobile.others.rankingsTitle"),
        );
        await expect(memberPage.getByTestId("team-others-card-goals")).toHaveCount(0);
        await expectNoMissingMessages(memberPage, getErrors);
      }
    } finally {
      await context.close();
    }
  });
});
