import { expect, test, type Page } from "@playwright/test";
import { EnvConfig, URLS } from "../config/config";
import { supabaseLogin } from "../utils/supabase-login";
import {
  TEAM_TABS,
  addApprovedMember,
  canCreateThrowawayUsers,
  clickTab,
  createTeamAsUser,
  createThrowawayUser,
  currentTabParam,
  deleteTeamAsUser,
  deleteThrowawayUser,
  expectActiveTab,
  openTeam,
  subScreen,
  teamTab,
  uniqueName,
  waitForTeamHeader,
  type Credentials,
  type TestTeam,
  type ThrowawayUser,
} from "../utils/team";

/**
 * チーム機能の E2E (チーム画面 /teams/[teamId])
 *
 * 今の構成:
 *   - /teams は一覧ではなく入口。所属チームがあれば最後に開いたチームへリダイレクトし、
 *     所属が無いときだけ「マイチーム」(作成・参加の案内) を出す。
 *   - 別のチームへの切替・作成・参加はヘッダーのチーム名 (team-switcher-open) のメニューから。
 *   - タブは メンバー / 予定 / 出欠 / その他 (両ビュー共通)。管理者ビューは `?view=admin`。
 *   - チーム設定 (チーム情報・招待コード・脱退) はヘッダーの歯車から開く、タブの上に重ねる画面。
 *
 * テスト用のチームは beforeAll でテストユーザー本人のセッションで作り、afterAll で消す。
 * 2 人目のユーザーが要るテストは、E2E_EMAIL_B / E2E_PASSWORD_B があればそれを、無ければ
 * ローカル Supabase の service role で使い捨てユーザーを作って使う (どちらも無ければスキップ)。
 *
 * テストケース:
 * - TC-TEAMS-001: チーム作成 (ヘッダーの切替メニューから)
 * - TC-TEAMS-002: チーム参加 (招待コード → 承認待ち → 管理者が承認 → 正式メンバー)
 * - TC-TEAMS-002-2: チーム参加 (無効な招待コードでエラー)
 * - TC-TEAMS-003: チーム情報編集 (管理者ビューのチーム設定)
 * - TC-TEAMS-004: 最後の管理者は脱退できない
 * - TC-TEAMS-004-2: 一般メンバーの脱退
 * - TC-TEAMS-005: チーム設定にチーム削除は出ない (UI から撤去済み)
 * - TC-TEAMS-006: /teams は所属チームの画面へリダイレクトする
 * - TC-TEAMS-006-2: 所属チームが無いと /teams に作成・参加の案内が出る
 * - TC-TEAMS-007: タブを押すと ?tab= が変わり、ブラウザの「戻る」で前のタブに戻る
 * - TC-TEAMS-008: 旧タブの ID (?tab=settings) はタブの上に重ねる画面で開く
 * - TC-TEAMS-009: 利用者 / 管理者 の表示切替
 */

let hasRequiredEnvVars = false;
let secondaryCredentials: Credentials | undefined;
try {
  secondaryCredentials = EnvConfig.getTestEnvironment().secondaryCredentials;
  hasRequiredEnvVars = true;
} catch (error) {
  console.error("環境変数の検証に失敗しました:", error instanceof Error ? error.message : error);
}

const NO_SECOND_USER_REASON =
  "2 人目のユーザーが要る。E2E_EMAIL_B / E2E_PASSWORD_B を設定するか、ローカル Supabase (service role キーあり) で実行すること";

const UUID_PATTERN = /\/teams\/([0-9a-f-]{36})(?:[?#]|$)/;

function teamIdFromUrl(page: Page): string | null {
  return page.url().match(UUID_PATTERN)?.[1] ?? null;
}

/** チーム名 (ヘッダーの切替ボタン) のメニューを開く */
async function openSwitcherMenu(page: Page) {
  await page.getByTestId("team-switcher-open").click();
  await expect(page.getByRole("menu")).toBeVisible();
}

/** ヘッダーの歯車からチーム設定を開く */
async function openSettings(page: Page) {
  await page.getByTestId("team-header-settings").click();
  await expect(subScreen(page, "settings")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("team-settings-tab")).toBeVisible({ timeout: 15_000 });
}

test.describe("チーム機能のテスト", () => {
  test.skip(!hasRequiredEnvVars, "必要な環境変数が設定されていません。");
  test.setTimeout(90_000);

  /** このファイルのテストで使うチーム (テストユーザーが唯一の管理者) */
  let team: TestTeam;
  /** テスト中に UI から作ったチーム (afterAll で消す) */
  const createdTeamIds: string[] = [];
  /** テスト中に作った使い捨てユーザー (afterAll で消す) */
  const throwawayUsers: ThrowawayUser[] = [];

  test.beforeAll(async () => {
    team = await createTeamAsUser(uniqueName("E2Eチーム機能"));
  });

  test.afterAll(async () => {
    for (const teamId of createdTeamIds) await deleteTeamAsUser(teamId);
    if (team) await deleteTeamAsUser(team.teamId);
    for (const user of throwawayUsers) await deleteThrowawayUser(user.userId);
  });

  /** 2 人目のユーザー (環境変数があればそれ、無ければ使い捨てを作る。どちらも無理なら null) */
  async function getSecondUser(label: string): Promise<Credentials | null> {
    if (secondaryCredentials) return secondaryCredentials;
    if (!canCreateThrowawayUsers()) return null;
    const user = await createThrowawayUser(label, `E2E${label}ユーザー`);
    throwawayUsers.push(user);
    return user;
  }

  test.beforeEach(async ({ page }) => {
    await supabaseLogin(page);
  });

  /**
   * TC-TEAMS-001: チーム作成
   * 所属チームがあると /teams はチーム画面へ送るので、作成はヘッダーの切替メニューから行う。
   */
  test("TC-TEAMS-001: チーム作成", async ({ page }) => {
    await openTeam(page, team.teamId);
    await openSwitcherMenu(page);
    await page.getByTestId("team-switcher-create").click();

    const modal = page.getByTestId("team-create-modal");
    // フォームは next/dynamic で読み込むので、dev サーバーでは初回の表示に時間がかかる
    await expect(modal).toBeVisible({ timeout: 30_000 });
    const teamName = uniqueName("E2Eテストチーム");
    await modal.getByTestId("team-name-input").fill(teamName);
    await modal.getByTestId("team-description-input").fill("E2Eテスト用のチームです");
    await modal.getByTestId("team-create-submit-button").click();

    // 作ったチームの画面へそのまま移る
    await page.waitForURL(
      (url) => UUID_PATTERN.test(url.pathname) && !url.pathname.includes(team.teamId),
      { timeout: 20_000 },
    );
    const newTeamId = teamIdFromUrl(page);
    expect(newTeamId).not.toBeNull();
    createdTeamIds.push(newTeamId!);

    await expect(page.getByTestId("team-switcher-open")).toContainText(teamName, {
      timeout: 15_000,
    });
    for (const tab of TEAM_TABS) {
      await expect(teamTab(page, tab)).toBeVisible();
    }
    // 作成者は管理者なので表示切替スイッチが出る (作成直後は利用者ビュー)
    await expect(page.getByTestId("team-admin-view-toggle")).toHaveAttribute(
      "aria-checked",
      "false",
    );

    // 切替メニューに新しいチームが「管理者」付きで並ぶ
    await openSwitcherMenu(page);
    const option = page.getByTestId(`team-switcher-option-${newTeamId}`);
    await expect(option).toContainText(teamName);
    await expect(option).toContainText("管理者");
    await expect(option).toHaveAttribute("aria-checked", "true");
  });

  /**
   * TC-TEAMS-002: チーム参加（成功）
   * 2 人目のユーザーが招待コードで参加申請 → 承認待ちの案内 → 管理者が承認 → 正式メンバーとしてタブが出る。
   */
  test("TC-TEAMS-002: チーム参加（成功）", async ({ page, browser }) => {
    const secondUser = await getSecondUser("join");
    test.skip(!secondUser, NO_SECOND_USER_REASON);

    // ステップ1: 管理者 (テストユーザー) がチーム設定で招待コードを読む
    await openTeam(page, team.teamId);
    await openSettings(page);
    const inviteCode = await page
      .getByTestId("team-settings-tab")
      .getByRole("textbox", { name: "招待コード" })
      .inputValue();
    expect(inviteCode).toBeTruthy();
    if (team.inviteCode) expect(inviteCode).toBe(team.inviteCode);

    // ステップ2: 2 人目のユーザーが別のブラウザコンテキストで参加申請する
    const contextB = await browser.newContext();
    const pageB = await contextB.newPage();
    try {
      await supabaseLogin(pageB, { ...secondUser!, navigateTo: URLS.TEAMS });
      // 所属チームがあればチーム画面へ送られるので、どちらでも参加モーダルを開けるようにする
      const emptyJoinButton = pageB.getByRole("button", { name: "チームに参加" }).first();
      await expect(emptyJoinButton.or(pageB.getByTestId("team-switcher-open"))).toBeVisible({
        timeout: 30_000,
      });
      if (await emptyJoinButton.isVisible()) {
        await emptyJoinButton.click();
      } else {
        await openSwitcherMenu(pageB);
        await pageB.getByTestId("team-switcher-join").click();
      }

      const joinModal = pageB.getByTestId("team-join-modal");
      await expect(joinModal).toBeVisible();
      await joinModal.getByTestId("team-join-code-input").fill(inviteCode);
      await joinModal.getByTestId("team-join-submit-button").click();

      // 申請したチームの画面が「承認待ち」で開く
      await pageB.waitForURL((url) => url.pathname.includes(`/teams/${team.teamId}`), {
        timeout: 20_000,
      });
      await expect(pageB.getByTestId("team-pending-approval")).toBeVisible({ timeout: 15_000 });
      await expect(teamTab(pageB, "members")).toHaveCount(0);

      // ステップ3: 管理者が管理者ビューのメンバータブで承認する
      await openTeam(page, team.teamId, { admin: true, tab: "members" });
      const pendingSection = page.getByTestId("pending-members-section");
      await expect(pendingSection).toBeVisible({ timeout: 15_000 });
      const approveButton = pendingSection.locator('[data-testid^="pending-member-approve-"]');
      await expect(approveButton).toHaveCount(1, { timeout: 15_000 });
      await approveButton.click();
      const confirmDialog = page.getByRole("dialog");
      await expect(confirmDialog).toBeVisible();
      await confirmDialog.getByRole("button", { name: "承認", exact: true }).click();
      await expect(approveButton).toHaveCount(0, { timeout: 15_000 });

      // ステップ4: 2 人目のユーザーが状態を更新すると、正式メンバーとしてタブが出る
      await pageB.getByTestId("team-pending-retry").click();
      await expect(teamTab(pageB, "members")).toBeVisible({ timeout: 20_000 });
      await expect(pageB.getByTestId("team-pending-approval")).toHaveCount(0);
      // 一般メンバーには表示切替スイッチが出ない
      await expect(pageB.getByTestId("team-admin-view-toggle")).toHaveCount(0);
    } finally {
      await contextB.close();
    }
  });

  /**
   * TC-TEAMS-002-2: チーム参加（失敗）
   * 無効な招待コードでエラー表示
   */
  test("TC-TEAMS-002-2: チーム参加（失敗）", async ({ page }) => {
    await openTeam(page, team.teamId);
    await openSwitcherMenu(page);
    await page.getByTestId("team-switcher-join").click();

    const modal = page.getByTestId("team-join-modal");
    // フォームは next/dynamic で読み込むので、dev サーバーでは初回の表示に時間がかかる
    await expect(modal).toBeVisible({ timeout: 30_000 });
    await modal.getByTestId("team-join-code-input").fill("INVALID-CODE-12345");
    await modal.getByTestId("team-join-submit-button").click();

    await expect(modal.getByTestId("team-join-error")).toBeVisible({ timeout: 10_000 });
    // 失敗したらチームは移らない
    expect(teamIdFromUrl(page)).toBe(team.teamId);

    await modal.getByTestId("team-join-close-button").click();
    await expect(modal).toBeHidden();
  });

  /**
   * TC-TEAMS-003: チーム情報編集
   * 管理者ビューのチーム設定でチーム名を変えると、ヘッダーのチーム名も変わる。
   */
  test("TC-TEAMS-003: チーム情報編集", async ({ page }) => {
    // 利用者ビューのチーム設定には編集ボタンが無い
    await openTeam(page, team.teamId);
    await openSettings(page);
    await expect(page.getByTestId("team-settings-edit-info")).toHaveCount(0);

    await openTeam(page, team.teamId, { admin: true });
    await openSettings(page);
    await page.getByTestId("team-settings-edit-info").click();

    const newName = uniqueName("E2E編集後チーム");
    const nameInput = page.locator("#teamName");
    await expect(nameInput).toHaveValue(team.name);
    await nameInput.fill(newName);
    await page.getByTestId("team-settings-tab").getByRole("button", { name: "保存", exact: true }).click();

    // 表示に戻り、新しい名前が設定画面とヘッダーの両方に出る
    await expect(page.getByTestId("team-settings-edit-info")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("team-settings-tab")).toContainText(newName, { timeout: 15_000 });
    await expect(page.getByTestId("team-switcher-open")).toContainText(newName, {
      timeout: 15_000,
    });
    team = { ...team, name: newName };

    // 再読み込みしても新しい名前のまま (保存されている)
    await openTeam(page, team.teamId);
    await expect(page.getByTestId("team-switcher-open")).toContainText(newName);
  });

  /**
   * TC-TEAMS-004: 最後の管理者は脱退できない
   * 確認ダイアログを出す前に止める (TeamSettingsTab の handleLeaveClick)。
   * ガードは「自分以外にメンバーが残る」ときだけ効く (1 人だけのチームは抜けられる。
   * shared/utils/teamLeaveGuard.ts) ので、一般メンバーを 1 人加えてから確かめる。
   */
  test("TC-TEAMS-004: 最後の管理者は脱退できない", async ({ page }) => {
    test.skip(
      !canCreateThrowawayUsers(),
      "一般メンバーを用意するにはローカル Supabase (service role キーあり) で実行すること",
    );
    const member = await createThrowawayUser("lastadmin", "E2E一般メンバー");
    throwawayUsers.push(member);
    await addApprovedMember(team.teamId, member.userId);

    await openTeam(page, team.teamId);
    await openSettings(page);
    await page.getByTestId("team-settings-leave").click();

    await expect(page.getByTestId("team-settings-tab").getByRole("alert")).toContainText(
      "最後の管理者",
    );
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // まだチームにいる
    expect(teamIdFromUrl(page)).toBe(team.teamId);
  });

  /**
   * TC-TEAMS-004-2: 一般メンバーの脱退
   * 使い捨てユーザーを一般メンバーとして加え、そのユーザーで脱退する。
   */
  test("TC-TEAMS-004-2: 一般メンバーの脱退", async ({ browser }) => {
    test.skip(
      !canCreateThrowawayUsers(),
      "一般メンバーを用意するにはローカル Supabase (service role キーあり) で実行すること",
    );
    const member = await createThrowawayUser("leave", "E2E脱退ユーザー");
    throwawayUsers.push(member);
    await addApprovedMember(team.teamId, member.userId);

    const context = await browser.newContext();
    const memberPage = await context.newPage();
    try {
      await supabaseLogin(memberPage, member);
      await openTeam(memberPage, team.teamId);
      await openSettings(memberPage);
      await memberPage.getByTestId("team-settings-leave").click();

      const confirmDialog = memberPage.getByRole("dialog");
      await expect(confirmDialog).toBeVisible();
      await confirmDialog.getByRole("button", { name: "チームを脱退", exact: true }).click();

      // 所属チームが無くなったので、/teams で作成・参加の案内が出る
      await memberPage.waitForURL((url) => url.pathname.endsWith("/teams"), { timeout: 20_000 });
      await expect(memberPage.getByRole("heading", { name: "マイチーム" })).toBeVisible({
        timeout: 15_000,
      });
    } finally {
      await context.close();
    }
  });

  /**
   * TC-TEAMS-005: チーム設定にチーム削除は出ない
   * チーム削除カードは UI から撤去した (TeamSettingsTab のコメント)。管理者ビューでも出ないこと。
   */
  test("TC-TEAMS-005: チーム設定にチーム削除は出ない", async ({ page }) => {
    await openTeam(page, team.teamId, { admin: true });
    await openSettings(page);
    const settings = page.getByTestId("team-settings-tab");
    await expect(settings.getByTestId("team-settings-leave")).toBeVisible();
    await expect(settings.getByRole("button", { name: /チームを削除/ })).toHaveCount(0);
  });

  /**
   * TC-TEAMS-006: /teams は所属チームの画面へリダイレクトする
   */
  test("TC-TEAMS-006: /teams は所属チームの画面へリダイレクトする", async ({ page }) => {
    await page.goto(URLS.TEAMS);
    await page.waitForURL((url) => UUID_PATTERN.test(url.pathname), { timeout: 20_000 });
    await waitForTeamHeader(page);
    for (const tab of TEAM_TABS) {
      await expect(teamTab(page, tab)).toBeVisible();
    }
    // 一覧画面 (マイチーム) は出ない
    await expect(page.getByRole("heading", { name: "マイチーム" })).toHaveCount(0);
  });

  /**
   * TC-TEAMS-006-2: 所属チームが無いと /teams に作成・参加の案内が出る
   */
  test("TC-TEAMS-006-2: 所属チームが無いと /teams に作成・参加の案内が出る", async ({
    browser,
  }) => {
    test.skip(
      !canCreateThrowawayUsers(),
      "所属チームの無いユーザーを用意するにはローカル Supabase (service role キーあり) で実行すること",
    );
    const user = await createThrowawayUser("noteam", "E2Eチーム無しユーザー");
    throwawayUsers.push(user);

    const context = await browser.newContext();
    const userPage = await context.newPage();
    try {
      await supabaseLogin(userPage, { ...user, navigateTo: URLS.TEAMS });
      await expect(userPage.getByRole("heading", { name: "マイチーム" })).toBeVisible({
        timeout: 20_000,
      });
      await expect(userPage.getByText("参加中のチームがありません")).toBeVisible();
      await expect(userPage.getByRole("button", { name: "チームを作成" }).first()).toBeVisible();
      await expect(userPage.getByRole("button", { name: "チームに参加" }).first()).toBeVisible();
      expect(userPage.url()).toMatch(/\/teams$/);
    } finally {
      await context.close();
    }
  });

  /**
   * TC-TEAMS-007: タブを押すと ?tab= が変わり、ブラウザの「戻る」で前のタブに戻る
   * (タブは pushState で履歴に積む。再読み込みしても開いていたタブのまま)
   */
  test("TC-TEAMS-007: タブの切替が URL (?tab=) と履歴に載る", async ({ page }) => {
    await openTeam(page, team.teamId, { tab: "members" });
    await expectActiveTab(page, "members");
    expect(currentTabParam(page)).toBe("members");

    await clickTab(page, "schedule");
    await clickTab(page, "attendance");

    // 戻る → 予定、もう一度戻る → メンバー
    await page.goBack();
    await expect.poll(() => currentTabParam(page)).toBe("schedule");
    await expectActiveTab(page, "schedule");
    await page.goBack();
    await expect.poll(() => currentTabParam(page)).toBe("members");
    await expectActiveTab(page, "members");

    // 進む → 予定
    await page.goForward();
    await expect.poll(() => currentTabParam(page)).toBe("schedule");
    await expectActiveTab(page, "schedule");

    // 再読み込みしても開いていたタブのまま
    await clickTab(page, "others");
    await page.reload();
    await waitForTeamHeader(page);
    await expectActiveTab(page, "others");
    await expect(page.getByTestId("team-others-tab")).toBeVisible({ timeout: 15_000 });
    expect(currentTabParam(page)).toBe("others");
  });

  /**
   * TC-TEAMS-008: 旧タブの ID (?tab=settings) はタブの上に重ねる画面で開く
   * URL はいま開いているタブ (メンバー) に書き換わるので、閉じてから再読み込みしても重ねて開かない。
   */
  test("TC-TEAMS-008: 旧 ?tab=settings はチーム設定の画面で開く", async ({ page }) => {
    await page.goto(`/ja/teams/${team.teamId}?tab=settings`);
    await waitForTeamHeader(page);
    await expect(subScreen(page, "settings")).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => currentTabParam(page)).toBe("members");

    await page.getByTestId("team-sub-screen-back").click();
    await expect(subScreen(page, "settings")).toHaveCount(0);
    await expectActiveTab(page, "members");

    await page.reload();
    await waitForTeamHeader(page);
    await expectActiveTab(page, "members");
    await expect(subScreen(page, "settings")).toHaveCount(0);
  });

  /**
   * TC-TEAMS-009: 利用者 / 管理者 の表示切替
   * スイッチでページ遷移せずに本文だけを切り替え、URL の `?view=admin` と開いているタブを保つ。
   */
  test("TC-TEAMS-009: 利用者 / 管理者 の表示切替", async ({ page }) => {
    await openTeam(page, team.teamId, { tab: "schedule" });
    const toggle = page.getByTestId("team-admin-view-toggle");
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect(page.getByTestId("team-schedule-add-practice")).toHaveCount(0);

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await expect.poll(() => new URL(page.url()).searchParams.get("view")).toBe("admin");
    expect(currentTabParam(page)).toBe("schedule");
    await expectActiveTab(page, "schedule");
    await expect(page.getByTestId("team-schedule-add-practice")).toBeVisible({ timeout: 15_000 });

    // 管理者ビューのメンバータブには「メンバー / グループ」の切替が出る
    await clickTab(page, "members");
    await expect(page.getByTestId("team-members-segment-groups")).toBeVisible({ timeout: 15_000 });

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect.poll(() => new URL(page.url()).searchParams.get("view")).toBeNull();
    await expect(page.getByTestId("team-members-segment-groups")).toHaveCount(0);
  });
});
