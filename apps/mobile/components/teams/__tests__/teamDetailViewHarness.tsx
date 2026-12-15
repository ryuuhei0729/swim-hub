// =============================================================================
// teamDetailViewHarness.tsx
// TeamDetailView (チームタブの中身) を render するテストの共通モック。
// =============================================================================
//
// このファイルを import するだけで、下記モジュールが vi.mock される。
//
//   @/contexts/AuthProvider            共通モック。user-1 でログイン済み
//   @apps/shared/hooks/queries/teams   useTeamsQuery は teamId ごとのチームを返す。
//                                      harness.nonAdminTeamIds に入れたチームでは一般メンバー、
//                                      harness.membersLoading が true の間は members が未取得、
//                                      harness.pendingApprovalTeamIds に入れたチームは承認待ち。
//                                      harness.pendingWithStaleAdminTeamIds に入れたチームは承認待ちだが、
//                                      脱退前のチーム・メンバー (自分が管理者) がキャッシュに残っている
//                                      (React Query は再取得が失敗しても前回の data を残すため。再参加の承認制)
//   ../TeamMemberList ほかタブの中身    どのタブが出ているか分かるマーカー (MEMBERS_MARKER 等) を描く。
//                                      予定・その他タブは管理者ビューかどうかもマーカーに出す
//                                      (SCHEDULE_MARKER:admin / SCHEDULE_MARKER:user など)
//   @react-navigation/native           navigate を harness.navigate に渡す (ヘッダーの 🔔 / ⚙)
//   @/providers/ToastProvider          success を harness.toastSuccess に渡す (管理者ビュー切替の通知)
//
// TeamTabs は検証対象 (タブの並び・管理者ビューでも数が変わらないこと) なので実物を使う。
// バレル (@/components/teams) は group-management 経由で react-native-gesture-handler を
// 読み込みパースできないため、TeamDetailView が import する個別ファイルをモックしている。
//
// 🚨 テストファイル側で上記モジュールを vi.mock し直してはいけない (黙って無効になる。
//    screenHarnesses.test.ts が検出する)。挙動を変えたいときは harness にプロパティを足す。
//
// このファイルは `import { TeamDetailView } from "../TeamDetailView"` より前に import する。

import React from "react";
import { vi } from "vitest";

const harness = vi.hoisted(() => ({
  refetch: vi.fn(),
  // このセットに含まれる teamId は非管理者メンバーとして扱う
  nonAdminTeamIds: new Set<string>(),
  // true の間はメンバー情報が未取得 (管理者かどうかがまだ分からない) として返す
  membersLoading: false,
  // このセットに含まれる teamId は承認待ち (useTeamsQuery が PENDING_APPROVAL エラーを返す)
  pendingApprovalTeamIds: new Set<string>(),
  // このセットに含まれる teamId は承認待ちの PENDING_APPROVAL エラーを返しつつ、
  // 脱退前の currentTeam と members (自分が admin) を残して返す
  pendingWithStaleAdminTeamIds: new Set<string>(),
  navigate: vi.fn(),
  toastSuccess: vi.fn(),
}));

// 共通モック (contexts/__mocks__/AuthProvider.tsx)。既定で user-1 がログイン済み
// チーム関連のバッジ件数 (下のタブバーの「チーム」バッジの内訳) はこのテストの観点外なので 0 件にする
vi.mock("@/hooks/useTeamBadgeCounts", () => ({
  useTeamBadgeCounts: () => ({
    total: 0,
    byTeam: {},
    countOf: () => ({ unanswered: 0, pendingMembers: 0 }),
  }),
}));

vi.mock("@/contexts/AuthProvider");

vi.mock("@apps/shared/hooks/queries/teams", () => ({
  useTeamsQuery: (_supabase: unknown, options?: { teamId?: string }) => {
    const teamId = options?.teamId ?? "team-1";
    const isAdmin = !harness.nonAdminTeamIds.has(teamId);
    if (harness.pendingWithStaleAdminTeamIds.has(teamId)) {
      return {
        currentTeam: { id: teamId, name: "脱退前のチーム", description: null, invite_code: null },
        members: [{ user_id: "user-1", role: "admin" }],
        announcements: [],
        isLoading: false,
        isError: true,
        error: new Error("PENDING_APPROVAL"),
        refetch: harness.refetch,
      };
    }
    if (harness.pendingApprovalTeamIds.has(teamId)) {
      return {
        currentTeam: undefined,
        members: undefined,
        announcements: undefined,
        isLoading: false,
        isError: true,
        error: new Error("PENDING_APPROVAL"),
        refetch: harness.refetch,
      };
    }
    return {
      currentTeam: {
        id: teamId,
        name: teamId === "team-1" ? "テストチーム" : "テストチーム2",
        description: null,
        invite_code: null,
      },
      members: harness.membersLoading ? undefined : [{ user_id: "user-1", role: isAdmin ? "admin" : "member" }],
      announcements: [],
      isLoading: false,
      isError: false,
      error: null,
      refetch: harness.refetch,
    };
  },
  useListPendingMembersQuery: () => ({ data: [] }),
}));

vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: harness.navigate, goBack: vi.fn() }),
}));

vi.mock("@/providers/ToastProvider", () => ({
  useToast: () => ({
    show: vi.fn(),
    success: harness.toastSuccess,
    error: vi.fn(),
    info: vi.fn(),
  }),
}));

// メンバー詳細の管理操作 (権限変更・泳者区分・削除) を出すかも分かるように、
// isCurrentUserAdmin が true のときだけ MEMBER_ADMIN_CONTROLS_MARKER を描く (swimhub-tasks #67)
vi.mock("../TeamMemberList", () => ({
  TeamMemberList: ({ isCurrentUserAdmin }: { isCurrentUserAdmin: boolean }) => (
    <>
      <span>MEMBERS_MARKER</span>
      {isCurrentUserAdmin && <span>MEMBER_ADMIN_CONTROLS_MARKER</span>}
    </>
  ),
}));
vi.mock("../PendingMembersSection", () => ({
  PendingMembersSection: () => <span>PENDING_MEMBERS_MARKER</span>,
}));
// 出欠タブは管理者ビューかどうかで表示が切り替わる (同じ部品に isAdminView を渡す)
vi.mock("../attendance/TeamAttendanceTab", () => ({
  TeamAttendanceTab: ({ isAdminView }: { isAdminView: boolean }) => (
    <span>{isAdminView ? "ADMIN_ATTENDANCE_MARKER" : "MY_ATTENDANCE_MARKER"}</span>
  ),
}));
vi.mock("../group-management", () => ({ TeamGroupManagement: () => <span>GROUPS_MARKER</span> }));
vi.mock("../TeamScheduleList", () => ({
  TeamScheduleList: ({ isAdmin }: { isAdmin: boolean }) => (
    <span>{`SCHEDULE_MARKER:${isAdmin ? "admin" : "user"}`}</span>
  ),
}));
vi.mock("../TeamOthersTab", () => ({
  TeamOthersTab: ({ isAdminView }: { isAdminView: boolean }) => (
    <span>{`OTHERS_MARKER:${isAdminView ? "admin" : "user"}`}</span>
  ),
}));

export { harness };
