/** Header: ログアウトしたら LP (トップ) へ移る */
import React from "react";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/i18n/navigation");
vi.mock("@/contexts");
const fullPageRouter = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }));
vi.mock("@/i18n/fullPageNavigation", () => ({ useFullPageRouter: () => fullPageRouter }));
vi.mock("@/components/layout/HeaderNotices", () => ({ default: () => null }));
vi.mock("@apps/shared/hooks", () => ({ useUserQuery: () => ({ profile: { name: "テスト利用者" } }) }));
vi.mock("@apps/shared/hooks/queries/teams", () => ({ useTeamsQuery: () => ({ teams: [] }) }));

import { buildAuthContext } from "@/__tests__/utils/authContext";
import { renderWithI18n } from "@/__tests__/utils/render";
import Header from "@/components/layout/Header";
import { useAuth } from "@/contexts";

describe("Header のログアウト", () => {
  it("LP (トップ) へページごと移る", async () => {
    const auth = buildAuthContext();
    vi.mocked(useAuth).mockReturnValue(auth);
    renderWithI18n(<Header onMenuClick={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /テスト利用者/ }));
    fireEvent.click(screen.getByTestId("logout-button"));
    fireEvent.click(await screen.findByTestId("confirm-dialog-confirm-button"));

    await waitFor(() => expect(fullPageRouter.replace).toHaveBeenCalledWith("/"));
    expect(auth.signOut).toHaveBeenCalledWith({ leavingPage: true });
  });
});
