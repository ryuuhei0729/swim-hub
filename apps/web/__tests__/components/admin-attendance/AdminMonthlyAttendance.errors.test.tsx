// @vitest-environment jsdom
/**
 * 管理者の出欠 (受付状況の管理) — 一括変更の確認・失敗の出し方 (F6)
 *
 *   - 一括変更も 1 件ずつの変更と同じく、変える前に確認を出す (やめたら何もしない)
 *   - 一括変更の失敗はモーダルの中に出す (ページ側だけだとモーダルの裏に隠れる)
 *   - 管理者のエラーは何が失敗したかを出し、閉じられる。取得に失敗したら再試行できる
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { TeamEvent } from "@swim-hub/shared/types";
import { renderWithI18n } from "@/__tests__/helpers/teamQueryTestUtils";
import { BulkChangeModal } from "@/components/admin-attendance/BulkChangeModal";

const mocks = vi.hoisted(() => ({
  admin: {
    events: [] as TeamEvent[],
    loading: false,
    error: null as string | null,
    clearError: vi.fn(),
    savingEventIds: new Set<string>(),
    loadFutureEvents: vi.fn(),
    changeStatus: vi.fn(),
  },
}));

vi.mock("@/contexts", () => ({ useAuth: () => ({ supabase: {}, user: { id: "admin-1" } }) }));
vi.mock("@/hooks/useAdminAttendance", () => ({ useAdminAttendance: () => mocks.admin }));
vi.mock("@/hooks/useAttendanceModal", () => ({
  useAttendanceModal: () => ({
    isOpen: false,
    selectedEvent: null,
    attendanceData: [],
    teamMembers: [],
    loading: false,
    openModal: vi.fn(),
    closeModal: vi.fn(),
  }),
}));
vi.mock("@/hooks/useMemberAnswerEditor", () => ({ useMemberAnswerEditor: () => vi.fn() }));
vi.mock("@/components/admin-attendance/AttendanceStatusModal", () => ({
  AttendanceStatusModal: () => null,
}));

import AdminMonthlyAttendance from "@/components/team/AdminMonthlyAttendance";

const event = (id: string, date: string): TeamEvent =>
  ({
    id,
    type: "practice",
    date,
    title: `練習 ${id}`,
    place: null,
    attendance_status: "open",
  }) as unknown as TeamEvent;

const EVENTS = [event("p1", "2026-12-01"), event("p2", "2026-12-02")];

let confirmSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
  mocks.admin.events = EVENTS;
  mocks.admin.error = null;
  mocks.admin.loading = false;
  mocks.admin.clearError.mockReset();
  mocks.admin.loadFutureEvents.mockReset();
  mocks.admin.changeStatus.mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
});

function selectAll() {
  for (const checkbox of screen.getAllByRole("checkbox")) fireEvent.click(checkbox);
}

describe("BulkChangeModal", () => {
  it("変える前に件数を添えて確認を出し、やめたら変更しない", () => {
    confirmSpy.mockReturnValue(false);
    const onBulkUpdate = vi.fn().mockResolvedValue(true);
    renderWithI18n(
      <BulkChangeModal isOpen events={EVENTS} onClose={vi.fn()} onBulkUpdate={onBulkUpdate} />,
    );
    selectAll();
    fireEvent.click(screen.getByRole("button", { name: "締切にする" }));

    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining("2件"));
    expect(onBulkUpdate).not.toHaveBeenCalled();
  });

  it("確認で OK なら変更する", async () => {
    const onBulkUpdate = vi.fn().mockResolvedValue(true);
    renderWithI18n(
      <BulkChangeModal isOpen events={EVENTS} onClose={vi.fn()} onBulkUpdate={onBulkUpdate} />,
    );
    selectAll();
    fireEvent.click(screen.getByRole("button", { name: "受付中にする" }));

    await waitFor(() => expect(onBulkUpdate).toHaveBeenCalledWith(new Set(["p1", "p2"]), "open"));
  });

  it("失敗はモーダルの中に出し、閉じられる", () => {
    const onDismissError = vi.fn();
    renderWithI18n(
      <BulkChangeModal
        isOpen
        events={EVENTS}
        onClose={vi.fn()}
        onBulkUpdate={vi.fn()}
        error="一括更新に失敗しました"
        onDismissError={onDismissError}
      />,
    );
    const alert = screen.getByTestId("bulk-change-error");
    expect(alert).toHaveTextContent("一括更新に失敗しました");
    // モーダル自体の「閉じる」とは別の、エラーの「閉じる」
    fireEvent.click(within(alert).getByRole("button", { name: "閉じる" }));
    expect(onDismissError).toHaveBeenCalled();
  });
});

describe("AdminMonthlyAttendance のエラー", () => {
  it("保存の失敗は何が失敗したかを出し、閉じられる", () => {
    mocks.admin.error = "出欠ステータスの保存に失敗しました";
    renderWithI18n(<AdminMonthlyAttendance teamId="team-1" />);

    const alert = screen.getByTestId("admin-attendance-error");
    expect(alert).toHaveTextContent("出欠ステータスの保存に失敗しました");
    fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
    expect(mocks.admin.clearError).toHaveBeenCalled();
  });

  it("一覧の取得に失敗して何も出せないときは、再試行できる", () => {
    mocks.admin.events = [];
    mocks.admin.error = "イベント情報の取得に失敗しました";
    renderWithI18n(<AdminMonthlyAttendance teamId="team-1" />);

    expect(screen.getByRole("alert")).toHaveTextContent("イベント情報の取得に失敗しました");
    mocks.admin.loadFutureEvents.mockClear();
    fireEvent.click(screen.getByTestId("admin-attendance-retry"));
    expect(mocks.admin.loadFutureEvents).toHaveBeenCalledTimes(1);
  });
});
