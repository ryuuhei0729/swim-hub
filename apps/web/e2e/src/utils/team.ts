import { expect, type Locator, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { addDays, format } from "date-fns";

/**
 * チーム画面 (/teams/[teamId]) の E2E 用ヘルパー。
 *
 * ■ なぜ一覧のカードからチームを探さないのか
 *   /teams は所属チームがあれば最後に開いたチーム (/teams/[teamId]) へリダイレクトする入口になり、
 *   チームカード (`a[href^="/teams/"]`) の一覧はもう無い。カードを数える書き方だと teamId が
 *   必ず null になり、「チームが無いのでスキップ」のまま素通しする (false green) 。
 *   そこで、テスト用のチームはテストユーザー本人のセッションで Supabase に直接作り
 *   (アプリの TeamCoreAPI.createTeam と同じ insert)、終わったら削除する。
 *   作れなければ beforeAll が失敗する = テストは落ちる。
 *
 * ■ 画面の構成 (components/team/teamTabDefs.ts)
 *   タブは メンバー / 予定 / 出欠 / その他 の 4 つで、利用者ビューと管理者ビュー (`?view=admin`) 共通。
 *   お知らせ・チーム設定・ランキング・目標・一括登録はタブの上に重ねる画面 (`team-sub-screen-<screen>`)。
 *   開いているタブは URL の `?tab=` に載る。
 */

// ---------------------------------------------------------------------------
// 接続先・認証情報
// ---------------------------------------------------------------------------

/** ローカル Supabase CLI の既定の anon キー (playwright.config.ts / supabase-login.ts と同じ) */
const DEFAULT_LOCAL_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";

export interface Credentials {
  email: string;
  password: string;
}

function getSupabaseUrl(): string {
  return process.env.NEXT_PUBLIC_SUPABASE_URL || "http://127.0.0.1:54321";
}

function getAnonKey(): string {
  return process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || DEFAULT_LOCAL_ANON_KEY;
}

/** メインのテストユーザー (supabaseLogin() の既定と同じ解決順) */
export function primaryCredentials(): Credentials {
  return {
    email: process.env.E2E_EMAIL || process.env.E2E_TEST_EMAIL || "e2e-test@swimhub.com",
    password: process.env.E2E_PASSWORD || process.env.E2E_TEST_PASSWORD || "E2ETest123!",
  };
}

/** そのユーザー本人のセッションで Supabase クライアントを作る (RLS が効く。アプリと同じ権限) */
export async function signInAsUser(
  credentials: Credentials = primaryCredentials(),
): Promise<{ client: SupabaseClient; userId: string }> {
  const client = createClient(getSupabaseUrl(), getAnonKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.signInWithPassword(credentials);
  if (error || !data.user) {
    throw new Error(
      `テスト用の Supabase ログインに失敗しました (${credentials.email}): ${error?.message ?? "user なし"}`,
    );
  }
  return { client, userId: data.user.id };
}

// ---------------------------------------------------------------------------
// テスト用チームの作成・削除 (テストユーザー本人のセッションで行う)
// ---------------------------------------------------------------------------

export interface TestTeam {
  teamId: string;
  name: string;
  inviteCode: string | null;
}

/**
 * テストユーザーを管理者とするチームを作る (TeamCoreAPI.createTeam と同じ 2 段の insert)。
 * 失敗したら投げる (呼び出し側の beforeAll / テストを落とす)。
 */
export async function createTeamAsUser(
  name: string,
  credentials: Credentials = primaryCredentials(),
): Promise<TestTeam> {
  const { client, userId } = await signInAsUser(credentials);
  const { data: team, error: teamError } = await client
    .from("teams")
    .insert({ name, description: "E2E テスト用のチーム", created_by: userId })
    .select("id, name, invite_code")
    .single<{ id: string; name: string; invite_code: string | null }>();
  if (teamError || !team) {
    throw new Error(`テスト用チームの作成に失敗しました: ${teamError?.message ?? "行なし"}`);
  }
  const { error: membershipError } = await client.from("team_memberships").insert({
    team_id: team.id,
    user_id: userId,
    role: "admin",
    status: "approved",
    is_active: true,
    joined_at: format(new Date(), "yyyy-MM-dd"),
  });
  if (membershipError) {
    throw new Error(`テスト用チームの管理者登録に失敗しました: ${membershipError.message}`);
  }
  return { teamId: team.id, name: team.name, inviteCode: team.invite_code };
}

/**
 * テスト用チームを削除する (後片付け。失敗しても投げずに警告だけ出す)。
 * delete_team_preserving_records は練習を個人の練習として残すので、
 * テストで作った練習・大会は先に消してからチームを消す (テストユーザーの個人データを汚さない)。
 */
export async function deleteTeamAsUser(
  teamId: string,
  credentials: Credentials = primaryCredentials(),
): Promise<void> {
  try {
    const { client } = await signInAsUser(credentials);
    await client.from("practices").delete().eq("team_id", teamId);
    await client.from("competitions").delete().eq("team_id", teamId);
    const { data, error } = await client.rpc("delete_team_preserving_records", {
      p_team_id: teamId,
    });
    if (error || (data && (data as { success?: boolean }).success === false)) {
      console.warn("テスト用チームの削除に失敗しました:", error?.message ?? data);
    }
  } catch (error) {
    console.warn("テスト用チームの削除に失敗しました:", (error as Error).message);
  }
}

/** チームの大会を 1 件作る (日付は今日からの日数で指定。明日以降ならエントリー受付の対象になる) */
export async function createTeamCompetitionAsUser(
  teamId: string,
  title: string,
  daysFromToday: number,
  credentials: Credentials = primaryCredentials(),
): Promise<string> {
  const { client, userId } = await signInAsUser(credentials);
  const { data, error } = await client
    .from("competitions")
    .insert({
      user_id: userId,
      team_id: teamId,
      title,
      date: format(addDays(new Date(), daysFromToday), "yyyy-MM-dd"),
      pool_type: 0,
    })
    .select("id")
    .single<{ id: string }>();
  if (error || !data) {
    throw new Error(`テスト用の大会の作成に失敗しました: ${error?.message ?? "行なし"}`);
  }
  return data.id;
}

// ---------------------------------------------------------------------------
// 使い捨てユーザー (ローカル Supabase の service role でだけ作る)
// ---------------------------------------------------------------------------

/** service role を使ってよい接続先か (ローカル Supabase のみ。リモート・本番では絶対に使わない) */
function isLocalSupabase(): boolean {
  try {
    const { hostname } = new URL(getSupabaseUrl());
    return hostname === "127.0.0.1" || hostname === "localhost";
  } catch {
    return false;
  }
}

function serviceRoleClient(): SupabaseClient | null {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key || !isLocalSupabase()) return null;
  return createClient(getSupabaseUrl(), key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** 使い捨てユーザーを作れるか (ローカル Supabase で service role キーがあるときだけ) */
export function canCreateThrowawayUsers(): boolean {
  return serviceRoleClient() !== null;
}

export interface ThrowawayUser extends Credentials {
  userId: string;
}

/**
 * 使い捨てのテストユーザーを作る (メールは `e2e-<prefix>-<時刻>@swimhub.com`。
 * reset-test-data.js の削除対象パターンに合わせてある)。オンボーディングは完了済みにする。
 */
export async function createThrowawayUser(prefix: string, name: string): Promise<ThrowawayUser> {
  const admin = serviceRoleClient();
  if (!admin) {
    throw new Error("使い捨てユーザーはローカル Supabase (service role キーあり) でしか作れません");
  }
  const email = `e2e-${prefix}-${Date.now()}@swimhub.com`;
  const password = "E2ETest123!";
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { name },
  });
  if (error || !data.user) {
    throw new Error(`使い捨てユーザーの作成に失敗しました: ${error?.message ?? "user なし"}`);
  }
  // handle_new_user トリガーが public.users を作る。オンボーディングへ飛ばされないよう完了済みにする
  const { error: profileError } = await admin
    .from("users")
    .update({ name, onboarding_completed: true })
    .eq("id", data.user.id);
  if (profileError) {
    throw new Error(`使い捨てユーザーのプロフィール更新に失敗しました: ${profileError.message}`);
  }
  return { email, password, userId: data.user.id };
}

/** 使い捨てユーザーを消す (後片付け。失敗しても投げない) */
export async function deleteThrowawayUser(userId: string): Promise<void> {
  const admin = serviceRoleClient();
  if (!admin) return;
  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error) console.warn("使い捨てユーザーの削除に失敗しました:", error.message);
}

/** 既存のチームに一般メンバー (承認済み) として加える (service role。ローカルのみ) */
export async function addApprovedMember(teamId: string, userId: string): Promise<void> {
  const admin = serviceRoleClient();
  if (!admin) {
    throw new Error("メンバーの追加はローカル Supabase (service role キーあり) でしかできません");
  }
  const { error } = await admin.from("team_memberships").insert({
    team_id: teamId,
    user_id: userId,
    role: "user",
    status: "approved",
    is_active: true,
    joined_at: format(new Date(), "yyyy-MM-dd"),
  });
  if (error) throw new Error(`メンバーの追加に失敗しました: ${error.message}`);
}

// ---------------------------------------------------------------------------
// 画面操作
// ---------------------------------------------------------------------------

export const TEAM_TABS = ["members", "schedule", "attendance", "others"] as const;
export type TeamTab = (typeof TEAM_TABS)[number];

export type TeamSubScreen = "announcements" | "settings" | "rankings" | "goals" | "bulkRegister";

export interface TeamUrlOptions {
  locale?: string;
  /** 管理者ビュー (`?view=admin`) */
  admin?: boolean;
  /** `?tab=` (旧タブの ID も渡せる) */
  tab?: string;
}

export function teamUrl(teamId: string, options: TeamUrlOptions = {}): string {
  const { locale = "ja", admin = false, tab } = options;
  const params = new URLSearchParams();
  if (admin) params.set("view", "admin");
  if (tab) params.set("tab", tab);
  const query = params.toString();
  return `/${locale}/teams/${teamId}${query ? `?${query}` : ""}`;
}

export function teamTab(page: Page, tab: TeamTab): Locator {
  return page.getByTestId(`team-tab-${tab}`);
}

export function subScreen(page: Page, screen: TeamSubScreen): Locator {
  return page.getByTestId(`team-sub-screen-${screen}`);
}

/** チーム画面のヘッダー (チーム名 = 切替ボタン) が出るまで待つ */
export async function waitForTeamHeader(page: Page): Promise<void> {
  await expect(page.getByTestId("team-switcher-open")).toBeVisible({ timeout: 30_000 });
}

/**
 * チーム画面を開き、タブが出るまで待つ。
 * ハイドレーション前にクリックすると取りこぼすので、URL の `?tab=` が正規化される
 * (TeamPageClient の effect が走った) ところまで待つ。
 */
export async function openTeam(
  page: Page,
  teamId: string,
  options: TeamUrlOptions = {},
): Promise<void> {
  await page.goto(teamUrl(teamId, options));
  await waitForTeamHeader(page);
  await expect(teamTab(page, "members")).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => currentTabParam(page), { timeout: 15_000 }).not.toBeNull();
}

/** URL の `?tab=` の値 */
export function currentTabParam(page: Page): string | null {
  return new URL(page.url()).searchParams.get("tab");
}

/** そのタブが選ばれている (aria-selected) こと */
export async function expectActiveTab(page: Page, tab: TeamTab): Promise<void> {
  await expect(teamTab(page, tab)).toHaveAttribute("aria-selected", "true", { timeout: 15_000 });
}

/** タブを押し、選ばれて URL の `?tab=` が変わるまで待つ */
export async function clickTab(page: Page, tab: TeamTab): Promise<void> {
  await teamTab(page, tab).click();
  await expectActiveTab(page, tab);
  await expect.poll(() => currentTabParam(page), { timeout: 10_000 }).toBe(tab);
}

/** 一意なテスト用の名前 */
export function uniqueName(prefix: string): string {
  return `${prefix}_${Date.now()}`;
}
