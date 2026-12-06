/**
 * チーム画面 (TeamPageClient) — 利用者 / 管理者 切替・タブの決め方・重ねる画面・承認待ち
 *
 * 利用者 / 管理者 切替
 *   - スイッチを押すと本文の表示 (isAdminView) だけが変わり、ヘッダーは作り直されない
 *   - ページ遷移はせず、URL の ?view= を history.replaceState で書き換える (タブは載せない)
 *   - タブは両ビューで同じなので、開いているタブのまま切り替える
 *   - 管理者ビュー限定の画面 (メンバーの目標・一括登録) は利用者ビューに戻すと閉じる
 *   - ?view=admin でも、管理者でなければ利用者ビューで開く
 *   - 開いたビューを記録する
 *
 * タブ (swimhub-tasks #100)
 *   - ?tab= も保存されたタブも無ければメンバー
 *   - ?tab= があればそれを優先し、旧タブの ID (practices / rankings / settings 等) は読み替える
 *   - 無ければそのチームで最後に開いていたタブ (チームごと)
 *   - 開いているタブをチームごとに覚える
 *
 * 承認待ち (swimhub-tasks #101)
 *   - 承認待ちのチームでは「承認待ち」の案内と再読み込みボタンを出す
 *
 * 招待コード (swimhub-tasks #102)
 *   - ヘッダーには渡さず、チーム設定の中だけに出す
 */
import React, { useEffect } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import messages from "@apps/shared/messages/ja.json";
import TeamPageClient from "@/app/[locale]/(authenticated)/teams/[teamId]/_client/TeamPageClient";
import { useTeamViewStore } from "@/stores/team/teamViewStore";
import type { TeamTabType } from "@/components/team/teamTabDefs";
import type { TeamMembership, TeamWithMembers } from "@apps/shared/types";

const mocks = vi.hoisted(() => ({
  headerMounts: 0,
  headerProps: null as null | Record<string, unknown>,
  bodyProps: [] as Array<{
    isAdminView: boolean;
    activeTab: string;
    attendanceBadgeCount?: number;
    pendingBadgeCount?: number;
    onTabChange: (tab: string) => void;
    onOpenSubScreen: (screen: string) => void;
  }>,
  refresh: vi.fn(),
  search: "",
  badge: { unanswered: 0, pendingMembers: 0 },
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: mocks.refresh }),
}));
vi.mock("@/components/team/TeamViewHeader", () => ({
  default: function MockTeamViewHeader(props: {
    teamName: string;
    isAdminView: boolean;
    onToggleView: () => void;
    onOpenAnnouncements?: () => void;
    onOpenSettings?: () => void;
  }) {
    mocks.headerProps = props as unknown as Record<string, unknown>;
    useEffect(() => {
      mocks.headerMounts += 1;
    }, []);
    return (
      <div>
        <span data-testid="team-name">{props.teamName}</span>
        <span data-testid="view">{props.isAdminView ? "admin" : "member"}</span>
        <button type="button" onClick={props.onToggleView}>
          toggle
        </button>
        {props.onOpenSettings && (
          <button type="button" onClick={props.onOpenSettings}>
            open-settings
          </button>
        )}
      </div>
    );
  },
}));
// 未対応件数のバッジ (所属チーム一覧・未回答・承認待ちの取得) は件数だけを差し替える
vi.mock("@/hooks/useTeamBadgeCounts", () => ({
  useTeamBadgeCounts: () => ({
    total: mocks.badge.unanswered + mocks.badge.pendingMembers,
    byTeam: { "team-heron": mocks.badge },
    countOf: () => mocks.badge,
  }),
}));
vi.mock("@/components/team/TeamSubScreenView", () => ({
  default: (props: { screen: string; onBack: () => void }) => (
    <div>
      <span data-testid="sub-screen">{props.screen}</span>
      <button type="button" onClick={props.onBack}>
        back
      </button>
    </div>
  ),
}));
vi.mock("@/app/[locale]/(authenticated)/teams/[teamId]/_client/TeamDetailClient", () => ({
  default: (props: (typeof mocks.bodyProps)[number]) => {
    mocks.bodyProps.push(props);
    return (
      <div data-testid="body">
        <span data-testid="active-tab">{props.activeTab}</span>
        <span data-testid="body-view">{props.isAdminView ? "admin" : "member"}</span>
      </div>
    );
  },
}));

const team = {
  id: "team-heron",
  name: "サギ水泳部",
  description: null,
  invite_code: "HERON123",
  team_memberships: [],
} as unknown as TeamWithMembers;

function membershipWithRole(role: string) {
  return {
    team_id: "team-heron",
    user_id: "u1",
    role,
    status: "approved",
    is_active: true,
  } as unknown as TeamMembership;
}

function renderPage(
  role: string | null,
  initialAdminView: boolean,
  options: { initialTab?: string; pendingTeamName?: string | null } = {},
) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="ja" messages={messages as unknown as AbstractIntlMessages}>
        <TeamPageClient
          teamId="team-heron"
          initialTeam={options.pendingTeamName !== undefined ? null : team}
          initialMembership={role ? membershipWithRole(role) : null}
          pendingTeamName={options.pendingTeamName}
          initialTab={options.initialTab}
          initialAdminView={initialAdminView}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

const lastBody = () => mocks.bodyProps.at(-1)!;
const changeTab = (tab: TeamTabType) => act(() => lastBody().onTabChange(tab));

beforeEach(() => {
  mocks.headerMounts = 0;
  mocks.headerProps = null;
  mocks.bodyProps = [];
  mocks.refresh.mockReset();
  mocks.search = "";
  mocks.badge = { unanswered: 0, pendingMembers: 0 };
  useTeamViewStore.setState({ lastTeamId: null, byTeam: {} });
  window.history.replaceState(null, "", "/ja/teams/team-heron");
});

describe("TeamPageClient — 利用者 / 管理者 切替", () => {
  it("スイッチで本文の表示だけが切り替わり、ヘッダーはマウントし直さない", () => {
    renderPage("admin", false);
    expect(screen.getByTestId("body-view").textContent).toBe("member");
    expect(screen.getByTestId("view").textContent).toBe("member");

    act(() => screen.getByText("toggle").click());
    expect(screen.getByTestId("body-view").textContent).toBe("admin");
    expect(screen.getByTestId("view").textContent).toBe("admin");

    act(() => screen.getByText("toggle").click());
    expect(screen.getByTestId("body-view").textContent).toBe("member");
    expect(mocks.headerMounts).toBe(1);
  });

  it("ページ遷移せず URL の ?view= を書き換え、開いているタブのまま切り替える (?tab= は残す)", () => {
    renderPage("admin", false);
    changeTab("schedule");

    act(() => screen.getByText("toggle").click());
    expect(window.location.pathname).toBe("/ja/teams/team-heron");
    expect(window.location.search).toBe("?view=admin&tab=schedule");
    expect(screen.getByTestId("active-tab").textContent).toBe("schedule");
  });

  it("管理者ビュー限定の画面 (メンバーの目標) は、利用者ビューに戻すと閉じる", () => {
    renderPage("admin", true);
    act(() => lastBody().onOpenSubScreen("goals"));
    expect(screen.getByTestId("sub-screen").textContent).toBe("goals");

    act(() => screen.getByText("toggle").click());
    expect(screen.queryByTestId("sub-screen")).toBeNull();
    expect(screen.getByTestId("body")).toBeTruthy();
  });

  it("?view=admin でも管理者でなければ利用者ビューで開く", () => {
    renderPage("user", true);
    expect(screen.getByTestId("body-view").textContent).toBe("member");
  });

  it("開いたビューを記録する", () => {
    renderPage("admin", true);
    expect(useTeamViewStore.getState().byTeam["team-heron"]?.adminView).toBe(true);
    act(() => screen.getByText("toggle").click());
    expect(useTeamViewStore.getState().byTeam["team-heron"]?.adminView).toBe(false);
    expect(useTeamViewStore.getState().lastTeamId).toBe("team-heron");
  });
});

describe("TeamPageClient — タブ", () => {
  it("?tab= も保存されたタブも無ければメンバーで開く", () => {
    renderPage("user", false);
    expect(screen.getByTestId("active-tab").textContent).toBe("members");
  });

  it("そのチームで最後に開いていたタブで開く (チームごと)", () => {
    useTeamViewStore.setState({
      byTeam: { "team-heron": { tab: "attendance" }, "team-other": { tab: "others" } },
    });
    renderPage("user", false);
    expect(screen.getByTestId("active-tab").textContent).toBe("attendance");
  });

  it("?tab= があれば保存されたタブより優先する", () => {
    useTeamViewStore.setState({ byTeam: { "team-heron": { tab: "attendance" } } });
    renderPage("user", false, { initialTab: "schedule" });
    expect(screen.getByTestId("active-tab").textContent).toBe("schedule");
  });

  it("旧タブの ?tab= は新しいタブへ読み替える", () => {
    const { unmount } = renderPage("user", false, { initialTab: "practices" });
    expect(screen.getByTestId("active-tab").textContent).toBe("schedule");
    unmount();

    renderPage("user", false, { initialTab: "competitions" });
    expect(screen.getByTestId("active-tab").textContent).toBe("schedule");
  });

  it("旧タブの ?tab=rankings / ?tab=settings は、その画面を重ねて開く", () => {
    const { unmount } = renderPage("user", false, { initialTab: "rankings" });
    expect(screen.getByTestId("sub-screen").textContent).toBe("rankings");
    act(() => screen.getByText("back").click());
    expect(screen.getByTestId("active-tab").textContent).toBe("others");
    unmount();

    renderPage("user", false, { initialTab: "settings" });
    expect(screen.getByTestId("sub-screen").textContent).toBe("settings");
  });

  it("開いているタブをチームごとに覚える", () => {
    renderPage("user", false);
    changeTab("schedule");
    expect(useTeamViewStore.getState().byTeam["team-heron"]?.tab).toBe("schedule");
    changeTab("others");
    expect(useTeamViewStore.getState().byTeam["team-heron"]?.tab).toBe("others");
  });

  it("ヘッダーのチーム設定で設定画面を重ね、「戻る」で閉じる", () => {
    renderPage("user", false);
    act(() => screen.getByText("open-settings").click());
    expect(screen.getByTestId("sub-screen").textContent).toBe("settings");
    act(() => screen.getByText("back").click());
    expect(screen.queryByTestId("sub-screen")).toBeNull();
  });

  it("招待コードはヘッダーに渡さない", () => {
    renderPage("user", false);
    expect(mocks.headerProps).not.toHaveProperty("inviteCode");
  });
});

describe("TeamPageClient — 承認待ちのチーム", () => {
  it("「承認待ち」の案内と再読み込みボタンを出し、タブ・お知らせ・設定は出さない", () => {
    renderPage(null, false, { pendingTeamName: "申請中チーム" });
    expect(screen.getByTestId("team-pending-approval")).toBeTruthy();
    expect(screen.getByText("承認待ち")).toBeTruthy();
    expect(screen.getByTestId("team-name").textContent).toBe("申請中チーム");
    expect(screen.queryByTestId("body")).toBeNull();
    expect(screen.queryByText("open-settings")).toBeNull();

    act(() => screen.getByTestId("team-pending-retry").click());
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it("承認待ちのチームも最後に開いたチームとして記録する", () => {
    renderPage(null, false, { pendingTeamName: "申請中チーム" });
    expect(useTeamViewStore.getState().lastTeamId).toBe("team-heron");
  });
});

describe("TeamPageClient — タブと URL の ?tab= (F11)", () => {
  it("開いたタブを URL の ?tab= に載せる (最初は履歴を積まずに書き換える)", () => {
    const before = window.history.length;
    useTeamViewStore.setState({ byTeam: { "team-heron": { tab: "attendance" } } });
    renderPage("user", false);
    expect(window.location.search).toBe("?tab=attendance");
    expect(window.history.length).toBe(before);
  });

  it("タブを押すと ?tab= を書き換えて履歴に積む (ブラウザの「戻る」で前のタブへ戻れる)", () => {
    renderPage("user", false);
    const before = window.history.length;
    changeTab("schedule");
    expect(window.location.search).toBe("?tab=schedule");
    expect(window.history.length).toBe(before + 1);
  });

  it("「戻る」などで ?tab= が変わったら、そのタブを開く", () => {
    const { rerender } = renderPage("user", false, { initialTab: "schedule" });
    expect(screen.getByTestId("active-tab").textContent).toBe("schedule");

    mocks.search = "tab=attendance";
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <NextIntlClientProvider locale="ja" messages={messages as unknown as AbstractIntlMessages}>
          <TeamPageClient
            teamId="team-heron"
            initialTeam={team}
            initialMembership={membershipWithRole("user")}
            initialTab="schedule"
            initialAdminView={false}
          />
        </NextIntlClientProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByTestId("active-tab").textContent).toBe("attendance");
  });

  it("通知から ?tab=attendance で開いたあと予定タブへ移ると、URL も予定タブになる (再読み込みで出欠に戻らない)", () => {
    window.history.replaceState(null, "", "/ja/teams/team-heron?tab=attendance");
    mocks.search = "tab=attendance";
    renderPage("user", false);
    changeTab("schedule");
    expect(new URLSearchParams(window.location.search).get("tab")).toBe("schedule");
  });

  it("旧 URL の ?tab=settings で開いたら、URL は重ねる下のタブ (メンバー) に書き換える (閉じて再読み込みしても重ねて開かない)", () => {
    window.history.replaceState(null, "", "/ja/teams/team-heron?tab=settings");
    mocks.search = "tab=settings";
    renderPage("user", false);
    expect(screen.getByTestId("sub-screen").textContent).toBe("settings");
    expect(new URLSearchParams(window.location.search).get("tab")).toBe("members");
  });

  it("予定の詳細を開くクエリ (?practice=) はタブを移るときに外す", () => {
    window.history.replaceState(null, "", "/ja/teams/team-heron?tab=schedule&practice=p1");
    mocks.search = "tab=schedule&practice=p1";
    renderPage("user", false);
    changeTab("members");
    expect(window.location.search).toBe("?tab=members");
  });
});

describe("TeamPageClient — 自分で書いた ?tab= を Next が useSearchParams に反映したとき", () => {
  // Next は history.replaceState / pushState のあと、useSearchParams を新しい URL で返して再描画する。
  // それを「リンク・戻るで ?tab= が変わった」と取り違えないこと (StrictMode の二重の effect でも)
  function renderStrict(role: string) {
    const ui = () => (
      <React.StrictMode>
        <QueryClientProvider client={queryClient}>
          <NextIntlClientProvider locale="ja" messages={messages as unknown as AbstractIntlMessages}>
            <TeamPageClient
              teamId="team-heron"
              initialTeam={team}
              initialMembership={membershipWithRole(role)}
              initialAdminView={false}
            />
          </NextIntlClientProvider>
        </QueryClientProvider>
      </React.StrictMode>
    );
    const queryClient = new QueryClient();
    const result = render(ui());
    /** Next と同じく、いまの URL の検索パラメータで描き直す */
    const syncSearchParams = () => {
      mocks.search = window.location.search.replace(/^\?/, "");
      result.rerender(ui());
    };
    return { syncSearchParams };
  }

  it("旧 ?tab=settings で重ねて開いた設定画面は、URL を ?tab=members に正規化したあとも閉じない", () => {
    window.history.replaceState(null, "", "/ja/teams/team-heron?tab=settings");
    mocks.search = "tab=settings";
    const { syncSearchParams } = renderStrict("user");
    expect(screen.getByTestId("sub-screen").textContent).toBe("settings");
    expect(window.location.search).toBe("?tab=members");

    syncSearchParams();
    expect(screen.getByTestId("sub-screen").textContent).toBe("settings");
  });

  it("タブを押したあとの反映ではタブを動かさず、戻る・進むでは前後のタブへ移る", () => {
    window.history.replaceState(null, "", "/ja/teams/team-heron?tab=members");
    mocks.search = "tab=members";
    const { syncSearchParams } = renderStrict("user");

    changeTab("schedule");
    syncSearchParams();
    expect(screen.getByTestId("active-tab").textContent).toBe("schedule");

    // 戻る (Next は前の URL で描き直す)
    window.history.replaceState(null, "", "/ja/teams/team-heron?tab=members");
    syncSearchParams();
    expect(screen.getByTestId("active-tab").textContent).toBe("members");

    // 進む
    window.history.replaceState(null, "", "/ja/teams/team-heron?tab=schedule");
    syncSearchParams();
    expect(screen.getByTestId("active-tab").textContent).toBe("schedule");
  });
});

describe("TeamPageClient — タブのバッジは表示中のビューで対応できるものだけ (F3)", () => {
  beforeEach(() => {
    mocks.badge = { unanswered: 3, pendingMembers: 1 };
  });

  it("利用者ビュー: 出欠タブに自分の未回答、メンバータブには出さない。承認待ちはスイッチの横", () => {
    renderPage("admin", false);
    expect(lastBody().attendanceBadgeCount).toBe(3);
    expect(lastBody().pendingBadgeCount).toBe(0);
    expect(mocks.headerProps?.otherViewBadgeCount).toBe(1);
  });

  it("管理者ビュー: メンバータブに承認待ち、出欠タブには出さない。未回答はスイッチの横", () => {
    renderPage("admin", true);
    expect(lastBody().attendanceBadgeCount).toBe(0);
    expect(lastBody().pendingBadgeCount).toBe(1);
    expect(mocks.headerProps?.otherViewBadgeCount).toBe(3);
  });

  it("切り替えると、バッジも切り替わる", () => {
    renderPage("admin", false);
    act(() => screen.getByText("toggle").click());
    expect(lastBody().attendanceBadgeCount).toBe(0);
    expect(lastBody().pendingBadgeCount).toBe(1);
  });

  it("一般メンバーは出欠タブに未回答だけ。スイッチの横には出さない", () => {
    mocks.badge = { unanswered: 2, pendingMembers: 0 };
    renderPage("user", true);
    expect(lastBody().attendanceBadgeCount).toBe(2);
    expect(mocks.headerProps?.otherViewBadgeCount).toBe(0);
  });
});

describe("TeamPageClient — ダッシュボードの「チームの記録を見る」でビューの好みを上書きしない (F18)", () => {
  it("?practice= でビュー指定なしに開いたときは、利用者ビューで開くが管理者ビューの好みは残す", () => {
    useTeamViewStore.setState({ byTeam: { "team-heron": { adminView: true } } });
    mocks.search = "tab=schedule&practice=p1";
    renderPage("admin", false);
    expect(screen.getByTestId("body-view").textContent).toBe("member");
    expect(useTeamViewStore.getState().byTeam["team-heron"]?.adminView).toBe(true);
    expect(useTeamViewStore.getState().lastTeamId).toBe("team-heron");
  });

  it("そのあとスイッチで切り替えたら記録する", () => {
    useTeamViewStore.setState({ byTeam: { "team-heron": { adminView: true } } });
    mocks.search = "tab=schedule&practice=p1";
    renderPage("admin", false);
    act(() => screen.getByText("toggle").click());
    act(() => screen.getByText("toggle").click());
    expect(useTeamViewStore.getState().byTeam["team-heron"]?.adminView).toBe(false);
  });
});

describe("TeamPageClient — 承認待ちの「再読み込み」(F21)", () => {
  it("再読み込みしてもまだ承認待ちなら、まだ承認されていないことを知らせる", async () => {
    renderPage(null, false, { pendingTeamName: "申請中チーム" });
    expect(screen.getByTestId("team-pending-still-pending").textContent).toBe("");

    await act(async () => {
      screen.getByTestId("team-pending-retry").click();
    });
    expect(screen.getByTestId("team-pending-still-pending").textContent).toContain(
      "まだ承認されていません",
    );
  });
});
