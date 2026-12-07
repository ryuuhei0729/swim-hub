/**
 * HeaderNotices (ヘッダーのお知らせ = ベル。チームごとのやること + お知らせ)。
 * 2026-12-06 にダッシュボードのお知らせカード (DashboardNoticesSection) から移した。
 * カードのときの観点 (並び・遷移先・お知らせのポップアップ) を引き継ぎ、
 * 開閉の保存は「見ていない項目があればベルに点を出す」に置き換えた。
 */
import React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import {
  actionItemKey,
  actionItemsCollapseStorageKey,
} from "@apps/shared/utils/dashboardActionItems";
import type { TeamAnnouncement, TeamMembership, Team } from "@apps/shared/types";
import { useAuth } from "@/contexts";
import { usePathname, useRouter } from "@/i18n/navigation";
import { useUIStore } from "@/stores/ui/uiStore";
import { renderWithI18n } from "@/__tests__/utils/render";
import { buildAuthContext } from "@/__tests__/utils/authContext";
import HeaderNotices from "../HeaderNotices";

const mocks = vi.hoisted(() => ({
  unanswered: [] as Array<Record<string, string>>,
  unsubmitted: [] as Array<Record<string, string>>,
  unrecorded: [] as Array<Record<string, string>>,
  announcements: {} as Record<string, TeamAnnouncement[]>,
}));

vi.mock("@/contexts");
vi.mock("@/i18n/navigation");
vi.mock("@apps/shared/hooks/queries/notifications", () => ({
  useUnansweredAttendancesQuery: () => ({ data: mocks.unanswered }),
  useUnsubmittedEntriesQuery: () => ({ data: mocks.unsubmitted }),
}));
vi.mock("@apps/shared/hooks/queries/dashboard", () => ({
  useUnrecordedCompetitionsQuery: () => ({ data: mocks.unrecorded }),
}));
vi.mock("@apps/shared/hooks/queries/announcements", () => ({
  useTeamsAnnouncementsQuery: (_supabase: unknown, teamIds: readonly string[]) =>
    teamIds.map((teamId) => ({ teamId, announcements: mocks.announcements[teamId] ?? [] })),
}));

type Membership = TeamMembership & { team?: Team };

function membership(teamId: string, name: string, status = "approved"): Membership {
  return { team_id: teamId, status, is_active: true, team: { name } } as unknown as Membership;
}

const T1 = membership("t1", "SHスイミング");
const T2 = membership("t2", "別チーム");

function announcement(id: string, teamId = "t1"): TeamAnnouncement {
  return {
    id,
    team_id: teamId,
    title: `お知らせ ${id}`,
    content: `本文 ${id}`,
    created_by: "me",
    is_published: true,
    start_at: null,
    end_at: null,
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
  };
}

const STORAGE_KEY = actionItemsCollapseStorageKey("me");

function renderBell(teams: Membership[] = [T1, T2]) {
  return renderWithI18n(<HeaderNotices teams={teams} />);
}

const bell = () => screen.getByTestId("header-notices-button");
const openPanel = () => {
  fireEvent.click(bell());
  return screen.getByTestId("dashboard-notices");
};

const attendance = (teamId: string, eventId: string) => ({
  teamId,
  teamName: teamId === "t1" ? "SHスイミング" : "別チーム",
  eventId,
  eventType: "practice",
  eventName: "練習",
  eventDate: "2026-11-09",
});

/** a が b より前に描かれているか */
const precedes = (a: HTMLElement, b: HTMLElement) =>
  Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

const clearTodos = () => {
  mocks.unanswered = [];
  mocks.unsubmitted = [];
  mocks.unrecorded = [];
};

beforeEach(() => {
  vi.mocked(useAuth).mockReturnValue(buildAuthContext({ user: { id: "me" } }));
  vi.mocked(usePathname).mockReturnValue("/practice");
  useUIStore.getState().reset();
  window.localStorage.clear();
  mocks.unanswered = [attendance("t1", "p1"), attendance("t1", "p2"), attendance("t2", "p3")];
  mocks.unsubmitted = [
    { teamId: "t1", teamName: "SHスイミング", competitionId: "c-entry", competitionName: "冬季短水路記録会", competitionDate: "2026-12-06" },
  ];
  mocks.unrecorded = [
    { competitionId: "c-record", competitionName: "秋季公認記録会", competitionDate: "2026-11-03" },
  ];
  mocks.announcements = {};
});

describe("HeaderNotices — ベル", () => {
  it("やることの件数をベルに出し、押すまで中身は出さない", () => {
    renderBell();
    expect(screen.getByTestId("header-notices-count")).toHaveTextContent("4");
    expect(bell()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("dashboard-notices")).toBeNull();
  });

  it("やることもお知らせも0件なら、件数も点も出さず、開くと「ありません」と出す", () => {
    clearTodos();
    renderBell();
    expect(screen.queryByTestId("header-notices-count")).toBeNull();
    expect(screen.queryByTestId("header-notices-unseen")).toBeNull();
    expect(within(openPanel()).getByText("新しいお知らせはありません")).toBeInTheDocument();
  });

  it("やることが無くても見ていないお知らせがあれば点を出し、開いたら消して見た項目を保存する", () => {
    clearTodos();
    mocks.announcements = { t1: [announcement("a1")] };
    renderBell();
    expect(screen.getByTestId("header-notices-unseen")).toBeInTheDocument();

    openPanel();

    expect(screen.queryByTestId("header-notices-unseen")).toBeNull();
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)!)).toEqual({
      collapsed: true,
      keys: [actionItemKey.announcement("a1")],
    });
  });

  it("前に見た項目と同じなら点を出さず、見ていないお知らせが届いたら出す", () => {
    clearTodos();
    mocks.announcements = { t1: [announcement("a1")] };
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ collapsed: true, keys: [actionItemKey.announcement("a1")] }),
    );
    const { unmount } = renderBell();
    expect(screen.queryByTestId("header-notices-unseen")).toBeNull();
    unmount();

    mocks.announcements = { t1: [announcement("a1"), announcement("a-new")] };
    renderBell();
    expect(screen.getByTestId("header-notices-unseen")).toBeInTheDocument();
  });

  it("外側を押すか Esc で閉じる", () => {
    renderBell();
    openPanel();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId("dashboard-notices")).toBeNull();

    openPanel();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("dashboard-notices")).toBeNull();
  });
});

describe("HeaderNotices — 中身の並びと遷移先", () => {
  it("チームのやることはそのチームの「{チーム名}のお知らせ」に、出欠の未回答はチームごとに1行で出す", () => {
    renderBell();
    const panel = openPanel();
    expect(within(panel).getByText("やること 4")).toBeInTheDocument();

    const t1 = screen.getByText("SHスイミングのお知らせ");
    const t2 = screen.getByText("別チームのお知らせ");
    const t1Attendance = screen.getByText(/^未回答の出欠あり\s+2件$/);
    const entry = screen.getByText(/冬季短水路記録会/);
    const t2Attendance = screen.getByText(/^未回答の出欠あり\s+1件$/);
    expect(precedes(t1, t1Attendance) && precedes(t1Attendance, t2)).toBe(true);
    expect(precedes(t1, entry) && precedes(entry, t2)).toBe(true);
    expect(precedes(t2, t2Attendance)).toBe(true);

    const link = screen.getByRole("link", { name: /^未回答の出欠あり\s+2件$/ });
    expect(link).toHaveAttribute("href", "/teams/t1?tab=attendance");
    // jsdom は画面の移動ができないので、移動そのものは止めて「押したら閉じる」だけを見る
    link.addEventListener("click", (e) => e.preventDefault());
    fireEvent.click(link);
    expect(screen.queryByTestId("dashboard-notices")).toBeNull();
  });

  it("チームを持たないやること (記録が未入力) は、チームの欄より上に見出しなしで出す", () => {
    renderBell();
    openPanel();
    expect(precedes(screen.getByText(/秋季公認記録会/), screen.getByText("SHスイミングのお知らせ"))).toBe(true);
  });

  it("ほかのページでエントリー・記録入力を押すと、ダッシュボードへ移ってそこで開くよう頼む", () => {
    renderBell();
    openPanel();
    fireEvent.click(screen.getByRole("button", { name: /冬季短水路記録会/ }));
    expect(useUIStore.getState().pendingNoticeAction).toEqual({ type: "entry", competitionId: "c-entry" });
    expect(useRouter().push).toHaveBeenCalledWith("/dashboard");
    expect(screen.queryByTestId("dashboard-notices")).toBeNull();

    openPanel();
    fireEvent.click(screen.getByRole("button", { name: /秋季公認記録会/ }));
    expect(useUIStore.getState().pendingNoticeAction).toEqual({ type: "record", competitionId: "c-record" });
  });

  it("ダッシュボードにいるときは移らずに頼むだけ", () => {
    vi.mocked(usePathname).mockReturnValue("/dashboard");
    renderBell();
    openPanel();
    fireEvent.click(screen.getByRole("button", { name: /秋季公認記録会/ }));
    expect(useUIStore.getState().pendingNoticeAction).toEqual({ type: "record", competitionId: "c-record" });
    expect(useRouter().push).not.toHaveBeenCalled();
  });

  it("お知らせだけのチームも欄を出し、やることの件数は出さない", () => {
    clearTodos();
    mocks.announcements = { t2: [announcement("a1", "t2")] };
    renderBell();
    openPanel();
    expect(screen.getByText("別チームのお知らせ")).toBeInTheDocument();
    expect(screen.getByText("お知らせ a1")).toBeInTheDocument();
    expect(screen.queryByText("SHスイミングのお知らせ")).toBeNull();
    expect(screen.queryByText(/^やること \d/)).toBeNull();
  });

  it("お知らせの行はタイトルだけを出し、押すとポップアップで日時と本文を出す。ポップアップの中を押しても閉じない", () => {
    mocks.announcements = { t1: [announcement("a1")] };
    renderBell();
    openPanel();
    expect(screen.queryByText("本文 a1")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "お知らせ a1" }));

    const detail = screen.getByTestId("announcement-detail-a1");
    expect(within(detail).getByText("本文 a1")).toBeInTheDocument();
    expect(within(detail).getByText(/11月1日/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "お知らせ a1" })).toBeInTheDocument();

    fireEvent.mouseDown(within(detail).getByText("本文 a1"));
    expect(screen.getByTestId("dashboard-notices")).toBeInTheDocument();
    expect(screen.getByTestId("announcement-detail-a1")).toBeInTheDocument();
  });

  it("やることの行は新しい文言で出し、右矢印のアイコンを付けない", () => {
    renderBell();
    openPanel();
    const record = screen.getByRole("button", { name: /秋季公認記録会/ });
    expect(record.textContent).toBe("大会記録の入力を忘れていませんか？　秋季公認記録会 (11月3日)");
    expect(record.querySelectorAll("svg")).toHaveLength(1);
    expect(screen.getByRole("button", { name: /冬季短水路記録会/ }).textContent).toBe(
      "エントリー受付中　冬季短水路記録会 (12月6日)",
    );
  });

  it("承認待ちのチームは対象にしない", () => {
    clearTodos();
    mocks.announcements = { t1: [announcement("a1")] };
    renderBell([membership("t1", "SHスイミング", "pending")]);
    expect(screen.queryByTestId("header-notices-unseen")).toBeNull();
    expect(within(openPanel()).getByText("新しいお知らせはありません")).toBeInTheDocument();
  });

  it("1チーム3件以上なら新しい2件だけを出し、「すべて表示」で残りも出す", () => {
    mocks.announcements = { t1: [announcement("a1"), announcement("a2"), announcement("a3")] };
    renderBell();
    openPanel();
    const group = screen.getByText("SHスイミングのお知らせ").parentElement!.parentElement!;
    expect(within(group).getByText("お知らせ a2")).toBeInTheDocument();
    expect(within(group).queryByText("お知らせ a3")).toBeNull();

    fireEvent.click(within(group).getByRole("button", { name: "すべて表示（3）" }));
    expect(within(group).getByText("お知らせ a3")).toBeInTheDocument();
    fireEvent.click(within(group).getByRole("button", { name: "閉じる" }));
    expect(within(group).queryByText("お知らせ a3")).toBeNull();
  });
});
