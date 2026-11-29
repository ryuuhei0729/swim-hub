import { expect, test, type Page } from "@playwright/test";
import { EnvConfig } from "../config/config";
import { supabaseLogin } from "../utils/supabase-login";
import {
  createTeamAsUser,
  createTeamCompetitionAsUser,
  currentTabParam,
  deleteTeamAsUser,
  expectActiveTab,
  openTeam,
  subScreen,
  uniqueName,
  type TestTeam,
} from "../utils/team";

/**
 * チーム画面「予定」タブの E2E (練習と大会をまとめた一覧)
 *
 * 旧構成の「練習」「大会」タブ (`text=チーム練習記録` 等) はもう無い。予定タブは
 * components/team/TeamSchedule.tsx で、絞り込み (すべて / 練習 / 大会 + 過去) と、
 * 管理者ビュー (`?view=admin`) でだけ出る 練習記録追加 / 大会追加 / 一括登録 を持つ。
 *
 * テスト用のチームは beforeAll でテストユーザー本人のセッションで作る (作れなければ落ちる)。
 * 予定が空の新しいチームから始めるので、件数や表示を決め打ちで確かめられる。
 *
 * テストケース:
 * - TC-SCHED-004: 予定一覧の表示と絞り込み (利用者ビュー)
 * - TC-SCHED-004-2: 旧タブの URL (?tab=practices / competitions) が予定タブで開く
 * - TC-SCHED-001: 練習の追加 (管理者ビュー)
 * - TC-SCHED-001-2: 大会の追加 (管理者ビュー)
 * - TC-SCHED-002: 練習の編集
 * - TC-SCHED-003: 練習・大会の削除
 * - TC-SCHED-005: エントリー管理モーダル (明日以降の大会)
 * - TC-SCHED-006: 一括登録の画面を開いて戻る
 */

let hasRequiredEnvVars = false;
try {
  EnvConfig.getTestEnvironment();
  hasRequiredEnvVars = true;
} catch (error) {
  console.error("環境変数の検証に失敗しました:", error instanceof Error ? error.message : error);
}

/** 予定タブの練習カード (タイトルで絞る) */
function practiceCard(page: Page, title: string) {
  return page.getByTestId("team-practice-card").filter({ hasText: title });
}

/** 予定タブの大会カード (aria-label「{title}の記録を閲覧」で引く) */
function competitionCard(page: Page, title: string) {
  return page.getByRole("button", { name: `${title}の記録を閲覧` });
}

test.describe("スケジュール管理のテスト (予定タブ)", () => {
  test.skip(!hasRequiredEnvVars, "必要な環境変数が設定されていません。");
  // 練習の追加 → 編集 → 削除 を順に確かめるので直列に流す
  test.describe.configure({ mode: "serial" });
  test.setTimeout(90_000);

  let team: TestTeam;
  /** beforeAll で作る、1 週間後の大会 (エントリー受付の対象) */
  const futureCompetitionTitle = uniqueName("E2E未来大会");
  /** TC-SCHED-001 で作り、002 / 003 で使う練習 */
  const practiceTitle = uniqueName("E2E練習");
  const editedPracticeTitle = `${practiceTitle}_編集後`;
  /** TC-SCHED-001-2 で作り、003 で消す大会 */
  const competitionTitle = uniqueName("E2E大会");

  test.beforeAll(async () => {
    team = await createTeamAsUser(uniqueName("E2E予定チーム"));
    await createTeamCompetitionAsUser(team.teamId, futureCompetitionTitle, 7);
  });

  test.afterAll(async () => {
    if (team) await deleteTeamAsUser(team.teamId);
  });

  test.beforeEach(async ({ page }) => {
    await supabaseLogin(page);
  });

  /**
   * TC-SCHED-004: 予定一覧の表示と絞り込み (利用者ビュー)
   */
  test("TC-SCHED-004: 予定一覧の表示と絞り込み（利用者ビュー）", async ({ page }) => {
    await openTeam(page, team.teamId, { tab: "schedule" });
    await expectActiveTab(page, "schedule");

    // 既定は「すべて」・過去はオフ。1 週間後の大会が出る
    await expect(page.getByTestId("team-schedule-kind-all")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("team-schedule-past-toggle")).toHaveAttribute(
      "aria-checked",
      "false",
    );
    await expect(competitionCard(page, futureCompetitionTitle)).toBeVisible({ timeout: 15_000 });

    // 利用者ビューには追加・一括登録のボタンが無い
    await expect(page.getByTestId("team-schedule-add-practice")).toHaveCount(0);
    await expect(page.getByTestId("team-schedule-add-competition")).toHaveCount(0);
    await expect(page.getByTestId("team-schedule-bulk-register")).toHaveCount(0);

    // 「練習」に絞ると大会は消え、空の案内が出る
    await page.getByTestId("team-schedule-kind-practices").click();
    await expect(page.getByTestId("team-schedule-kind-practices")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(competitionCard(page, futureCompetitionTitle)).toHaveCount(0);
    await expect(page.getByText("今後の練習はありません")).toBeVisible();

    // 「大会」に絞ると戻ってくる
    await page.getByTestId("team-schedule-kind-competitions").click();
    await expect(competitionCard(page, futureCompetitionTitle)).toBeVisible();

    // 「過去」をオンにすると今日以降の大会は消え、過去の空の案内が出る
    await page.getByTestId("team-schedule-past-toggle").click();
    await expect(page.getByTestId("team-schedule-past-toggle")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await expect(competitionCard(page, futureCompetitionTitle)).toHaveCount(0);
    await expect(page.getByText("過去の大会はありません")).toBeVisible({ timeout: 15_000 });
  });

  /**
   * TC-SCHED-004-2: 旧タブの URL が予定タブで開く
   * 記録入力ページの「戻る」や通知が `?tab=practices` / `?tab=competitions` を指しているため。
   */
  test("TC-SCHED-004-2: 旧タブの URL (?tab=practices / competitions) が予定タブで開く", async ({
    page,
  }) => {
    for (const legacyTab of ["practices", "competitions"]) {
      await openTeam(page, team.teamId, { tab: legacyTab });
      await expectActiveTab(page, "schedule");
      // URL も新しいタブの ID に書き換わる
      await expect.poll(() => currentTabParam(page)).toBe("schedule");
      await expect(competitionCard(page, futureCompetitionTitle)).toBeVisible({ timeout: 15_000 });
    }
  });

  /**
   * TC-SCHED-001: 練習の追加 (管理者ビュー)
   */
  test("TC-SCHED-001: スケジュール作成（練習記録追加）", async ({ page }) => {
    await openTeam(page, team.teamId, { admin: true, tab: "schedule" });
    await expect(page.getByTestId("team-admin-view-toggle")).toHaveAttribute(
      "aria-checked",
      "true",
    );

    await page.getByTestId("team-schedule-add-practice").click();
    const modal = page.getByTestId("practice-form-modal");
    // フォームは next/dynamic で読み込むので、dev サーバーでは初回の表示に時間がかかる
    await expect(modal).toBeVisible({ timeout: 30_000 });

    // 日付は既定で今日 (= 今日以降の一覧に出る)。タイトルだけ入れて保存する
    await modal.getByTestId("practice-title").fill(practiceTitle);
    await modal.getByTestId("save-practice-button").click();
    await expect(modal).toBeHidden({ timeout: 15_000 });

    const card = practiceCard(page, practiceTitle);
    await expect(card).toBeVisible({ timeout: 15_000 });
    // 管理者ビューのカードには 記録代理入力・編集・削除 が出る
    await expect(card.getByTestId("team-practice-log-input-button")).toBeVisible();
    await expect(card.getByTestId("team-practice-edit-button")).toBeVisible();
    await expect(card.getByTestId("team-practice-delete-button")).toBeVisible();
  });

  /**
   * TC-SCHED-001-2: 大会の追加 (管理者ビュー)
   */
  test("TC-SCHED-001-2: スケジュール作成（大会追加）", async ({ page }) => {
    await openTeam(page, team.teamId, { admin: true, tab: "schedule" });

    await page.getByTestId("team-schedule-add-competition").click();
    const modal = page.getByTestId("competition-form-modal");
    // フォームは next/dynamic で読み込むので、dev サーバーでは初回の表示に時間がかかる
    await expect(modal).toBeVisible({ timeout: 30_000 });

    await modal.getByTestId("competition-title").fill(competitionTitle);
    await modal.getByTestId("competition-save-button").click();
    await expect(modal).toBeHidden({ timeout: 15_000 });

    const card = competitionCard(page, competitionTitle);
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card.getByTestId("team-competition-edit-button")).toBeVisible();
    await expect(card.getByTestId("team-competition-delete-button")).toBeVisible();
  });

  /**
   * TC-SCHED-002: 練習の編集
   */
  test("TC-SCHED-002: スケジュール編集（練習記録編集）", async ({ page }) => {
    await openTeam(page, team.teamId, { admin: true, tab: "schedule" });

    const card = practiceCard(page, practiceTitle);
    await expect(card, "TC-SCHED-001 で追加した練習が一覧に無い").toBeVisible({
      timeout: 15_000,
    });
    await card.getByTestId("team-practice-edit-button").click();

    const modal = page.getByTestId("practice-form-modal");
    // フォームは next/dynamic で読み込むので、dev サーバーでは初回の表示に時間がかかる
    await expect(modal).toBeVisible({ timeout: 30_000 });
    const titleInput = modal.getByTestId("practice-title");
    // 編集フォームには今の値が入っている
    await expect(titleInput).toHaveValue(practiceTitle);
    await titleInput.fill(editedPracticeTitle);
    await modal.getByTestId("update-practice-button").click();
    await expect(modal).toBeHidden({ timeout: 15_000 });

    await expect(practiceCard(page, editedPracticeTitle)).toBeVisible({ timeout: 15_000 });
    // 編集前のタイトルだけのカードは残らない (編集後のタイトルは編集前を部分文字列に含むので完全一致で見る)
    await expect(
      page.getByTestId("team-practice-card").getByText(practiceTitle, { exact: true }),
    ).toHaveCount(0);
  });

  /**
   * TC-SCHED-003: 練習・大会の削除
   */
  test("TC-SCHED-003: スケジュール削除", async ({ page }) => {
    await openTeam(page, team.teamId, { admin: true, tab: "schedule" });

    // 練習
    const practice = practiceCard(page, editedPracticeTitle);
    await expect(practice, "TC-SCHED-002 で編集した練習が一覧に無い").toBeVisible({
      timeout: 15_000,
    });
    await practice.getByTestId("team-practice-delete-button").click();
    const confirm = page.getByTestId("confirm-dialog");
    await expect(confirm).toBeVisible();
    await confirm.getByTestId("confirm-delete-button").click();
    await expect(confirm).toBeHidden({ timeout: 15_000 });
    await expect(practiceCard(page, editedPracticeTitle)).toHaveCount(0, { timeout: 15_000 });

    // 大会
    const competition = competitionCard(page, competitionTitle);
    await expect(competition, "TC-SCHED-001-2 で追加した大会が一覧に無い").toBeVisible();
    await competition.getByTestId("team-competition-delete-button").click();
    await expect(confirm).toBeVisible();
    await confirm.getByTestId("confirm-delete-button").click();
    await expect(confirm).toBeHidden({ timeout: 15_000 });
    await expect(competitionCard(page, competitionTitle)).toHaveCount(0, { timeout: 15_000 });

    // 消していない大会は残っている
    await expect(competitionCard(page, futureCompetitionTitle)).toBeVisible();
  });

  /**
   * TC-SCHED-005: エントリー管理モーダル
   * 明日以降の大会のカードには「エントリー」が出て、押すとエントリー管理モーダルが開く。
   */
  test("TC-SCHED-005: エントリー管理モーダル", async ({ page }) => {
    await openTeam(page, team.teamId, { tab: "schedule" });

    const card = competitionCard(page, futureCompetitionTitle);
    await expect(card).toBeVisible({ timeout: 15_000 });
    await card.getByRole("button", { name: "エントリー" }).click();

    const modal = page.getByTestId("team-competition-entry-modal");
    await expect(modal).toBeVisible({ timeout: 15_000 });
    await expect(modal).toContainText(futureCompetitionTitle);

    await modal.getByTestId("team-competition-entry-close-button").click();
    await expect(modal).toBeHidden();
  });

  /**
   * TC-SCHED-006: 一括登録の画面を開いて戻る (管理者ビュー)
   * 一括登録はタブではなく、予定タブの上に重ねて開く画面。
   */
  test("TC-SCHED-006: 一括登録の画面を開いて予定タブへ戻る", async ({ page }) => {
    await openTeam(page, team.teamId, { admin: true, tab: "schedule" });

    await page.getByTestId("team-schedule-bulk-register").click();
    await expect(subScreen(page, "bulkRegister")).toBeVisible({ timeout: 15_000 });
    // 重ねた画面ではタブを隠す
    await expect(page.getByTestId("team-tab-schedule")).toHaveCount(0);

    await page.getByTestId("team-sub-screen-back").click();
    await expect(subScreen(page, "bulkRegister")).toHaveCount(0);
    await expectActiveTab(page, "schedule");
  });
});
