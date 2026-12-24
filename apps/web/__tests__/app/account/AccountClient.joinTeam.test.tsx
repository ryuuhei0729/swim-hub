/**
 * AccountClient — アカウント画面から招待コードで参加したあとの遷移
 * (Sprint Contract「脱退した人の再参加を承認制にする」2026-12-14 Deliverable 7)
 *
 * 参加申請は (新規でも、脱退・除名・却下からの再参加でも) 承認待ちになる。
 * チーム一覧画面 (TeamsClient) と mobile は、参加申請したチームの画面 (承認待ちの表示) をそのまま開く。
 * アカウント画面だけがモーダルを閉じて一覧を取り直すだけで、申請が通ったのか分からなかった。
 * ここでは「参加に成功したら、そのチームの利用者ビュー (/teams/<id>) へ移る」ことを確かめる。
 *
 * 画面の他の部分 (プロフィールカード・設定一覧・各セクション・モーダル) はスタブにする。
 * 参加モーダルは「開いているときに成功ボタンを出す」スタブで、onSuccess(teamId) を呼ぶ契約だけを使う
 * (TeamJoinModal 自体の振る舞いは TeamJoinModal.errorFallback.test.tsx が見る)。
 */
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";

vi.mock("@/i18n/navigation");
vi.mock("@/contexts");

const fullPageRouter = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }));
vi.mock("@/i18n/fullPageNavigation", () => ({
  useFullPageRouter: () => fullPageRouter,
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));

// next/dynamic は React.lazy で包む (読み込み先は下の vi.mock のスタブになる)
vi.mock("next/dynamic", () => ({
  default: (loader: () => Promise<{ default: React.ComponentType<Record<string, unknown>> }>) => {
    const Lazy = React.lazy(loader);
    return function DynamicStub(props: Record<string, unknown>) {
      return (
        <React.Suspense fallback={null}>
          <Lazy {...props} />
        </React.Suspense>
      );
    };
  },
}));

vi.mock("@/components/team/TeamJoinModal", () => ({
  default: ({ isOpen, onSuccess }: { isOpen: boolean; onSuccess: (teamId: string) => void }) =>
    isOpen ? (
      <button type="button" data-testid="stub-join-success" onClick={() => onSuccess("team-9")}>
        join
      </button>
    ) : null,
}));
vi.mock("@/components/team/TeamCreateModal", () => ({ default: () => null }));
vi.mock("@/components/profile/ProfileEditModal", () => ({ default: () => null }));
vi.mock("@/components/settings/AiConnectionsSettings", () => ({ default: () => null }));

vi.mock("@/app/[locale]/(authenticated)/account/_components/AccountProfileCard", () => ({
  default: ({ onJoinTeam }: { onJoinTeam: () => void }) => (
    <button type="button" data-testid="stub-open-join" onClick={onJoinTeam}>
      open join
    </button>
  ),
}));
vi.mock("@/app/[locale]/(authenticated)/account/_components/AccountMenu", () => ({
  default: ({ onLogout }: { onLogout: () => void }) => (
    <button type="button" data-testid="stub-logout" onClick={onLogout}>
      logout
    </button>
  ),
}));
vi.mock("@/app/[locale]/(authenticated)/account/_components/sections/PlanSection", () => ({ default: () => null }));
vi.mock("@/app/[locale]/(authenticated)/account/_components/sections/CalendarSection", () => ({ default: () => null }));
vi.mock("@/app/[locale]/(authenticated)/account/_components/sections/TemplatesSection", () => ({ default: () => null }));
vi.mock("@/app/[locale]/(authenticated)/account/_components/sections/SecuritySection", () => ({ default: () => null }));

vi.mock("@apps/shared/hooks", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("@apps/shared/hooks");
  return {
    ...actual,
    useUserQuery: () => ({
      profile: {
        id: "user-1",
        name: "テスト利用者",
        gender: 0,
        birthday: null,
        bio: null,
        profile_image_path: null,
        google_calendar_enabled: false,
      },
    }),
  };
});
vi.mock("@apps/shared/hooks/queries/teams", () => ({
  useTeamsQuery: () => ({ teams: [] }),
}));
vi.mock("@apps/shared/hooks/queries/practiceLogTemplates", () => ({
  usePracticeLogTemplateCountQuery: () => ({ data: 0 }),
}));

import { useRouter } from "@/i18n/navigation";
import { useAuth } from "@/contexts";
import { buildAuthContext } from "@/__tests__/utils/authContext";
import { renderWithI18n } from "@/__tests__/helpers/teamQueryTestUtils";
import { teamViewHref } from "@/utils/teamView";
import AccountClient from "@/app/[locale]/(authenticated)/account/_client/AccountClient";

describe("AccountClient: 招待コードで参加したあとの遷移 (再参加の承認制)", () => {
  beforeEach(() => {
    vi.mocked(useAuth).mockReturnValue(buildAuthContext({ user: { id: "user-1" } }));
  });

  const openJoinModalAndSucceed = async () => {
    fireEvent.click(screen.getByTestId("stub-open-join"));
    fireEvent.click(await screen.findByTestId("stub-join-success"));
  };

  it("参加に成功すると、申請したチームの利用者ビュー (承認待ちの表示) へ移る", async () => {
    renderWithI18n(<AccountClient initialProfile={null} />);

    await openJoinModalAndSucceed();

    const router = useRouter();
    const expectedHref = teamViewHref("team-9", false);
    await waitFor(() => {
      const navigated = [...vi.mocked(router.push).mock.calls, ...vi.mocked(router.replace).mock.calls];
      expect(navigated).toContainEqual([expectedHref]);
    });
  });

  it("移る先は管理者ビューではない (再参加者は承認待ちの一般メンバー)", async () => {
    renderWithI18n(<AccountClient initialProfile={null} />);

    await openJoinModalAndSucceed();

    const router = useRouter();
    await waitFor(() => {
      expect(
        vi.mocked(router.push).mock.calls.length + vi.mocked(router.replace).mock.calls.length,
      ).toBeGreaterThan(0);
    });
    const navigated = [...vi.mocked(router.push).mock.calls, ...vi.mocked(router.replace).mock.calls];
    expect(navigated).not.toContainEqual([teamViewHref("team-9", true)]);
  });

  it("参加モーダルは閉じる", async () => {
    renderWithI18n(<AccountClient initialProfile={null} />);

    await openJoinModalAndSucceed();

    await waitFor(() => expect(screen.queryByTestId("stub-join-success")).toBeNull());
  });

  it("参加モーダルを開いただけ (成功していない) ではチームへ移らない", async () => {
    renderWithI18n(<AccountClient initialProfile={null} />);

    fireEvent.click(screen.getByTestId("stub-open-join"));
    await screen.findByTestId("stub-join-success");

    const router = useRouter();
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });
});

describe("AccountClient: ログアウト", () => {
  const logout = async (error: unknown) => {
    const auth = buildAuthContext({ user: { id: "user-1" }, signOut: vi.fn(async () => ({ error: error as null })) });
    vi.mocked(useAuth).mockReturnValue(auth);
    renderWithI18n(<AccountClient initialProfile={null} />);
    fireEvent.click(screen.getByTestId("stub-logout"));
    fireEvent.click(await screen.findByTestId("confirm-dialog-confirm-button"));
    await waitFor(() => expect(auth.signOut).toHaveBeenCalledWith({ leavingPage: true }));
  };

  it("ログアウトしたら LP (トップ) へ移る", async () => {
    await logout(null);
    await waitFor(() => expect(fullPageRouter.replace).toHaveBeenCalledWith("/"));
  });

  it("失敗したら移らない", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await logout({ message: "network" });
    await waitFor(() => expect(console.error).toHaveBeenCalled());
    expect(fullPageRouter.replace).not.toHaveBeenCalled();
  });
});
