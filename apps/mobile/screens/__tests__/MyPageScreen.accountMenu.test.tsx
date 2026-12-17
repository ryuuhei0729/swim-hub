// =============================================================================
// MyPageScreen.accountMenu.test.tsx
// =============================================================================
// 2026-11-09 にマイページと設定をまとめ、タブを「アカウント」にした。
// 上にプロフィールカード、下に一覧 (プラン / カレンダー / 練習ログテンプレート /
// ログインとセキュリティ / 規約 / お問い合わせ・タイムレベル判定 / ログアウト) を置き、各行から詳細画面へ進む。
// - 一覧の行と右側の値 (プラン名・連携中のカレンダー・テンプレート件数) が出ること
// - 行を押すと対応する stack 画面へ進むこと
// - 旧ヘッダーの「設定」ボタンは無くなったこと
// =============================================================================

import { QueryClient } from "@tanstack/react-query";
import { act, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Alert, type AlertButton } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTableDispatchSupabase } from "./utils/tableSupabaseMock";
import { createWrapper, harness, USER_ID } from "./myPageScreenHarness";
import { MyPageScreen } from "../MyPageScreen";

// react-native のモックは testID をそのまま DOM 属性に落とす
configure({ testIdAttribute: "testID" });

function renderScreen(user: Record<string, unknown> = {}) {
  const supabaseMock = createTableDispatchSupabase({
    userId: USER_ID,
    tables: {
      users: { data: { id: USER_ID, name: "テストユーザー", gender: 0, ...user } },
    },
  });
  harness.supabase = supabaseMock.client;
  harness.getMyTeams.mockResolvedValue([]);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(<MyPageScreen />, { wrapper: createWrapper(queryClient) });
}

describe("MyPageScreen — アカウントタブの一覧", () => {
  beforeEach(() => {
    harness.navigate.mockClear();
    harness.subscription = null;
    harness.isGuardian = false;
  });

  it("見出しは「アカウント」で、旧ヘッダーの「設定」ボタンは無い", async () => {
    renderScreen();
    expect(await screen.findByText("テストユーザー")).toBeTruthy();
    expect(screen.getByText("アカウント")).toBeTruthy();
    expect(screen.queryByLabelText("設定画面を開く")).toBeNull();
  });

  it("プロフィールカードに編集ボタンと、生年月日がなくても性別が出る", async () => {
    renderScreen();
    expect(await screen.findByText("テストユーザー")).toBeTruthy();
    expect(screen.getByText("プロフィールを編集")).toBeTruthy();
    expect(screen.getByText("男性")).toBeTruthy();
  });

  it("一覧の行がそろっていて、無料ユーザーのプランは Free、カレンダーは未連携と出る", async () => {
    renderScreen();
    expect(await screen.findByText("テストユーザー")).toBeTruthy();
    for (const label of [
      "プラン",
      "カレンダー",
      "練習ログテンプレート",
      "ログインとセキュリティ",
      "利用規約",
      "プライバシーポリシー",
      "お問い合わせ",
      "タイムレベル判定",
      "ログアウト",
    ]) {
      expect(screen.getByText(label), label).toBeTruthy();
    }
    expect(screen.getByText("Free")).toBeTruthy();
    expect(screen.getByText("未連携")).toBeTruthy();
  });

  it("Premium のときはプランの値が Premium、Google カレンダー連携中なら Google と出る", async () => {
    harness.subscription = { plan: "premium", status: "active", premiumExpiresAt: null };
    renderScreen({ google_calendar_enabled: true });
    expect(await screen.findByText("テストユーザー")).toBeTruthy();
    expect(screen.getByText("Premium")).toBeTruthy();
    expect(await screen.findByText("Google")).toBeTruthy();
  });

  it("支払い失敗 (past_due) のときはプランの値を Free ではなく支払い未完了と出す", async () => {
    harness.subscription = { plan: "premium", status: "past_due", premiumExpiresAt: null };
    renderScreen();
    expect(await screen.findByText("テストユーザー")).toBeTruthy();
    expect(screen.getByText("Premium（支払い未完了）")).toBeTruthy();
    expect(screen.queryByText("Free")).toBeNull();
  });

  it("お問い合わせとタイムレベル判定は web のページを外部リンクで開く (規約と同じ)", async () => {
    renderScreen();
    expect(await screen.findByText("テストユーザー")).toBeTruthy();
    expect(screen.getByTestId("account-row-contact").getAttribute("accessibilityhint")).toBe(
      "https://swim-hub.app/contact",
    );
    expect(screen.getByTestId("account-row-time-level").getAttribute("accessibilityhint")).toBe(
      "https://swim-hub.app/time-level",
    );
  });

  it("各行を押すと、対応する画面へ進む", async () => {
    renderScreen();
    expect(await screen.findByText("テストユーザー")).toBeTruthy();

    fireEvent.click(screen.getByTestId("account-row-plan"));
    expect(harness.navigate).toHaveBeenLastCalledWith("AccountPlan");
    fireEvent.click(screen.getByTestId("account-row-calendar"));
    expect(harness.navigate).toHaveBeenLastCalledWith("AccountCalendar");
    fireEvent.click(screen.getByTestId("account-row-templates"));
    expect(harness.navigate).toHaveBeenLastCalledWith("PracticeLogTemplates");
    fireEvent.click(screen.getByTestId("account-row-security"));
    expect(harness.navigate).toHaveBeenLastCalledWith("AccountSecurity");
  });
});

// docs/specs/mcp-server.md 15.8 の「PR3c (mobile)」: アカウント設定に「AI と連携」の行。保護者アカウントには行を出さない
describe("MyPageScreen — 「AI と連携」の行 (MCP PR3c)", () => {
  beforeEach(() => {
    harness.navigate.mockClear();
    harness.subscription = null;
    harness.isGuardian = false;
  });

  it("本人のアカウントには「AI と連携」の行があり、押すと AccountAiConnections へ進む", async () => {
    renderScreen();
    expect(await screen.findByText("テストユーザー")).toBeTruthy();
    const row = screen.getByTestId("account-row-ai");
    expect(row.textContent).toContain("AI と連携");
    fireEvent.click(row);
    expect(harness.navigate).toHaveBeenLastCalledWith("AccountAiConnections");
  });

  it("保護者アカウントには「AI と連携」の行を出さない (他の行は出る)", async () => {
    harness.isGuardian = true;
    renderScreen();
    expect(await screen.findByText("テストユーザー")).toBeTruthy();
    expect(screen.getByTestId("account-row-calendar")).toBeTruthy();
    expect(screen.queryByTestId("account-row-ai")).toBeNull();
    expect(screen.queryByText("AI と連携")).toBeNull();
  });

  it("保護者かどうかの判定中 (null) は本人として扱い、行を出す (useIsGuardian と同じ)", async () => {
    harness.isGuardian = null;
    renderScreen();
    expect(await screen.findByText("テストユーザー")).toBeTruthy();
    expect(screen.getByTestId("account-row-ai")).toBeTruthy();
  });
});

// =============================================================================
// プロフィールが出せない画面でもログアウトできる (2026-12-17)
// オフラインで未取得の全画面エラー・「プロフィールが見つかりません」の画面にはログアウトの行が無く、
// 別のユーザーに替えられなかった。どちらの画面にもログアウトの行を出し、押すと確認のうえ signOut を呼ぶ
// =============================================================================
describe("MyPageScreen — プロフィールが出せない画面のログアウト", () => {
  function renderWithUsers(users: { data: unknown; error?: unknown }) {
    const supabaseMock = createTableDispatchSupabase({ userId: USER_ID, tables: { users } });
    harness.supabase = supabaseMock.client;
    harness.getMyTeams.mockResolvedValue([]);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(<MyPageScreen />, { wrapper: createWrapper(queryClient) });
  }

  /** ログアウトの行を押し、確認の「ログアウト」(destructive) を押す */
  async function logoutViaRow() {
    fireEvent.click(screen.getByTestId("account-logout"));
    const call = vi.mocked(Alert.alert).mock.calls.at(-1)!; // 直前に行を押したので確認が出ている
    const buttons = call[2] as AlertButton[];
    await act(async () => {
      await buttons.find((b) => b.style === "destructive")?.onPress?.();
    });
  }

  beforeEach(() => {
    harness.navigate.mockClear();
    harness.subscription = null;
    harness.isGuardian = false;
    harness.signOut.mockClear();
    vi.mocked(Alert.alert).mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("プロフィールの取得に失敗した全画面エラーでも、ログアウトの行が出て、押すとログアウトする", async () => {
    renderWithUsers({ data: null, error: { message: "データの取得に失敗しました", code: "" } });
    await waitFor(() => expect(screen.getByTestId("account-logout")).toBeTruthy());
    // 全画面エラー (再試行のボタンがある) で、「見つかりません」の画面ではない
    expect(screen.getByText("データの取得に失敗しました")).toBeTruthy();
    expect(screen.queryByText("プロフィールが見つかりません")).toBeNull();
    expect(screen.queryByText("プロフィールを編集")).toBeNull();
    expect(screen.getByText("ログアウト")).toBeTruthy();

    await logoutViaRow();
    expect(harness.signOut).toHaveBeenCalledTimes(1);
  });

  it("「プロフィールが見つかりません」の画面でも、ログアウトの行が出て、押すとログアウトする", async () => {
    renderWithUsers({ data: null, error: null });
    expect(await screen.findByText("プロフィールが見つかりません")).toBeTruthy();
    expect(screen.getByTestId("account-logout")).toBeTruthy();

    await logoutViaRow();
    expect(harness.signOut).toHaveBeenCalledTimes(1);
  });

  it("確認で「キャンセル」を押したらログアウトしない", async () => {
    renderWithUsers({ data: null, error: null });
    expect(await screen.findByText("プロフィールが見つかりません")).toBeTruthy();
    fireEvent.click(screen.getByTestId("account-logout"));
    const buttons = vi.mocked(Alert.alert).mock.calls.at(-1)![2] as AlertButton[]; // 直前に行を押した
    act(() => buttons.find((b) => b.style === "cancel")?.onPress?.());
    expect(harness.signOut).not.toHaveBeenCalled();
  });
});
