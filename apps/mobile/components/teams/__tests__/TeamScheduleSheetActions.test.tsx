// =============================================================================
// TeamScheduleSheetActions.test.tsx
// =============================================================================
//
// 予定タブでは、カードに操作 (記録追加・エントリー・代理入力・編集・削除) を置かず、
// カードを押して開く詳細シート (練習: タイム一覧 / 大会: 記録一覧) に置く。
//   [SA-1] 予定タブのカード (showDateBlock) には操作のボタン・アイコンを出さない
//   [SA-2] 練習のシート: 利用者は「記録追加」だけ。管理者は「記録代理入力」だけ (自分の記録の
//          入力は出さない) と見出しの編集・削除。保護者には何も出さない
//   [SA-3] 大会のシート (未来): 利用者・保護者は「エントリー」。管理者は「エントリー代理入力」だけと編集・削除
//   [SA-4] 大会のシート (今日・過去): 利用者は「記録追加」。管理者は「記録代理入力」だけ。保護者には出さない
//   [SA-5] シートの操作は、シートが閉じ終わってから画面を移る / エントリー一覧を開く
//          (閉じ終わる前には移らない。閉じる途中に暗幕などで閉じ直しても操作は消えない。
//          閉じる途中に開き直したら、前の操作は走らない)
//   [SA-6] シートから削除して消えたら、シートを閉じる
//
// シート本体 (データの読み込み) はここでは見ないので、渡された見出しのアクセサリと操作だけを描く
// 簡易版に差し替える。閉じ終わりの通知 (SlideUpModal の onClosed) は自動では呼ばず、
// テストから finishClosing() で呼ぶ (閉じ終わる前と後を分けて確かめるため)。
// =============================================================================

import React from "react";
import { addDays, format, subDays } from "date-fns";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen } from "@testing-library/react";
import { Alert, Pressable, Text } from "react-native";
import { renderWithQuery as render } from "@/__tests__/helpers/testUtils";
import type { Competition, Practice } from "@swim-hub/shared/types";

const mocks = vi.hoisted(() => ({
  isGuardian: false,
  navigate: vi.fn(),
  deletePractice: vi.fn(async () => undefined),
  deleteCompetition: vi.fn(async () => undefined),
  /** いま描いているシートの onClosed (閉じ終わりの通知) */
  onClosed: null as null | (() => void),
  /** いま描いている練習のシートの onClose (暗幕・Android の戻る・×) */
  onClose: null as null | (() => void),
}));

vi.mock("@/hooks/useIsGuardian", () => ({
  useIsGuardian: () => mocks.isGuardian,
}));

vi.mock("@/contexts/AuthProvider", () => ({
  useAuth: vi.fn(() => ({ supabase: {}, user: { id: "u-1" } })),
}));

vi.mock("@react-navigation/native", () => ({
  useNavigation: vi.fn(() => ({ navigate: mocks.navigate })),
}));

vi.mock("@apps/shared/hooks/queries/records", () => ({
  useUpdateCompetitionMutation: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
}));

vi.mock("@apps/shared/hooks/queries/teams", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useDeleteTeamPracticeMutation: () => ({ mutateAsync: mocks.deletePractice, isPending: false }),
  useDeleteTeamCompetitionMutation: () => ({
    mutateAsync: mocks.deleteCompetition,
    isPending: false,
  }),
}));

vi.mock("../TeamPracticeTimesModal", async () => {
  const { useEffect } = await import("react");
  return {
    TeamPracticeTimesModal: ({
      visible,
      onClose,
      onClosed,
      headerAccessory,
      actions,
    }: {
      visible: boolean;
      onClose: () => void;
      onClosed?: () => void;
      headerAccessory?: React.ReactNode;
      actions?: React.ReactNode;
    }) => {
      useEffect(() => {
        mocks.onClosed = onClosed ?? null;
        mocks.onClose = onClose;
      }, [onClosed, onClose]);
      return visible ? (
        <div data-testid="times-sheet">
          {headerAccessory}
          {actions}
        </div>
      ) : null;
    },
  };
});

vi.mock("../TeamCompetitionRecordsModal", async () => {
  const { useEffect } = await import("react");
  return {
    TeamCompetitionRecordsModal: ({
      visible,
      onClosed,
      headerAccessory,
      actions,
    }: {
      visible: boolean;
      onClosed?: () => void;
      headerAccessory?: React.ReactNode;
      actions?: React.ReactNode;
    }) => {
      useEffect(() => {
        mocks.onClosed = onClosed ?? null;
      }, [onClosed]);
      return visible ? (
        <div data-testid="records-sheet">
          {headerAccessory}
          {actions}
        </div>
      ) : null;
    },
  };
});

vi.mock("../TeamCompetitionEntryModal", () => ({
  TeamCompetitionEntryModal: ({ visible }: { visible: boolean }) =>
    visible ? <div data-testid="entry-modal" /> : null,
}));

import { PracticeItem, useTeamPracticeActions } from "../TeamPracticeList";
import { CompetitionItem, useTeamCompetitionActions } from "../TeamCompetitionList";

const noop = () => {};
const today = new Date();
const FUTURE = format(addDays(today, 14), "yyyy-MM-dd");
const PAST = format(subDays(today, 7), "yyyy-MM-dd");

function makePractice(id: string): Practice {
  return {
    id,
    user_id: "admin-1",
    date: FUTURE,
    title: "朝練",
    place: "区民プール",
    note: null,
    team_id: "team-1",
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
  } as unknown as Practice;
}
const practice = makePractice("p-1");

function makeCompetition(date: string): Competition {
  return {
    id: "c-1",
    title: "春季記録会",
    date,
    place: "総合体育館",
    pool_type: 0,
    note: null,
    team_id: "team-1",
    entry_status: "open",
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
  } as unknown as Competition;
}

/** Pressable の読み上げ名 (DOM では accessibilitylabel 属性) で引く */
function byLabel(container: HTMLElement, label: string): HTMLElement | null {
  return container.querySelector(`[accessibilitylabel="${label}"]`);
}

function PracticeHarness({ isAdmin }: { isAdmin: boolean }) {
  const actions = useTeamPracticeActions("team-1", isAdmin);
  return (
    <>
      <Pressable accessibilityLabel="open-sheet" onPress={() => actions.handleOpenTimes(practice)}>
        <Text>open</Text>
      </Pressable>
      <Pressable
        accessibilityLabel="open-other-sheet"
        onPress={() => actions.handleOpenTimes(makePractice("p-2"))}
      >
        <Text>open other</Text>
      </Pressable>
      {actions.modals}
    </>
  );
}

function CompetitionHarness({ isAdmin, date }: { isAdmin: boolean; date: string }) {
  const actions = useTeamCompetitionActions("team-1", isAdmin);
  return (
    <>
      <Pressable
        accessibilityLabel="open-sheet"
        onPress={() => actions.handleOpenRecords(makeCompetition(date))}
      >
        <Text>open</Text>
      </Pressable>
      {actions.modals}
    </>
  );
}

function openSheet(container: HTMLElement, label = "open-sheet") {
  fireEvent.click(byLabel(container, label) as HTMLElement);
}

/** シートの閉じるアニメーション (と iOS のネイティブの dismiss) が終わった通知 */
function finishClosing() {
  act(() => {
    mocks.onClosed?.();
  });
}

beforeEach(() => {
  mocks.isGuardian = false;
  mocks.navigate.mockClear();
  mocks.deletePractice.mockClear();
  mocks.deleteCompetition.mockClear();
  mocks.onClosed = null;
  mocks.onClose = null;
  vi.restoreAllMocks();
});

describe("[SA-1] 予定タブのカードには操作を出さない", () => {
  it("練習カード (管理者): 記録追加・記録代理入力・編集・削除が無い", () => {
    const { container } = render(
      <PracticeItem
        practice={practice}
        isAdmin
        onEdit={noop}
        onDelete={noop}
        onAddLog={noop}
        onOpenTimes={noop}
        isDeleting={false}
        deleteDisabled={false}
        showDateBlock
      />,
    );
    expect(screen.queryByText("記録追加")).toBeNull();
    expect(screen.queryByText("記録代理入力")).toBeNull();
    expect(byLabel(container, "編集")).toBeNull();
    expect(byLabel(container, "削除")).toBeNull();
  });

  it("練習カード (従来の一覧・管理者): 今まで通り記録代理入力・編集・削除がある", () => {
    const { container } = render(
      <PracticeItem
        practice={practice}
        isAdmin
        onEdit={noop}
        onDelete={noop}
        onAddLog={noop}
        onOpenTimes={noop}
        isDeleting={false}
        deleteDisabled={false}
      />,
    );
    expect(screen.getByText("記録代理入力")).toBeDefined();
    expect(byLabel(container, "編集")).not.toBeNull();
    expect(byLabel(container, "削除")).not.toBeNull();
  });

  it("大会カード (管理者・未来): エントリー・編集・削除が無く、受付状態は残る", () => {
    const { container } = render(
      <CompetitionItem
        competition={makeCompetition(FUTURE)}
        teamId="team-1"
        isAdmin
        onEdit={noop}
        onDelete={noop}
        onEntry={noop}
        onRecord={noop}
        onOpenRecords={noop}
        isDeleting={false}
        deleteDisabled={false}
        showDateBlock
      />,
    );
    expect(screen.queryByText("エントリー")).toBeNull();
    expect(byLabel(container, "編集")).toBeNull();
    expect(byLabel(container, "削除")).toBeNull();
    expect(screen.getByText("受付中")).toBeDefined();
  });

  it("大会カード (利用者・過去): 記録追加が無い", () => {
    render(
      <CompetitionItem
        competition={makeCompetition(PAST)}
        teamId="team-1"
        isAdmin={false}
        onEdit={noop}
        onDelete={noop}
        onEntry={noop}
        onRecord={noop}
        onOpenRecords={noop}
        isDeleting={false}
        deleteDisabled={false}
        showDateBlock
      />,
    );
    expect(screen.queryByText("記録追加")).toBeNull();
  });
});

describe("[SA-2] 練習のシートの操作", () => {
  it("利用者: 記録追加だけ (記録代理入力・編集・削除は出さない)", () => {
    const { container } = render(<PracticeHarness isAdmin={false} />);
    openSheet(container);
    expect(screen.getByTestId("times-sheet")).toBeDefined();
    expect(byLabel(container, "記録追加")).not.toBeNull();
    expect(byLabel(container, "記録代理入力")).toBeNull();
    expect(byLabel(container, "編集")).toBeNull();
    expect(byLabel(container, "削除")).toBeNull();
  });

  it("管理者: 記録代理入力と編集・削除だけ (自分の記録追加は出さない)", () => {
    const { container } = render(<PracticeHarness isAdmin />);
    openSheet(container);
    expect(byLabel(container, "記録代理入力")).not.toBeNull();
    expect(byLabel(container, "記録追加")).toBeNull();
    expect(byLabel(container, "編集")).not.toBeNull();
    expect(byLabel(container, "削除")).not.toBeNull();
  });

  it("保護者: 記録追加・記録代理入力は出さない", () => {
    mocks.isGuardian = true;
    const { container } = render(<PracticeHarness isAdmin={false} />);
    openSheet(container);
    expect(screen.getByTestId("times-sheet")).toBeDefined();
    expect(byLabel(container, "記録追加")).toBeNull();
    expect(byLabel(container, "記録代理入力")).toBeNull();
  });
});

describe("[SA-3] 大会のシートの操作 (未来の大会)", () => {
  it("利用者: エントリーだけ", () => {
    const { container } = render(<CompetitionHarness isAdmin={false} date={FUTURE} />);
    openSheet(container);
    expect(byLabel(container, "エントリー")).not.toBeNull();
    expect(byLabel(container, "エントリー代理入力")).toBeNull();
    expect(byLabel(container, "記録追加")).toBeNull();
    expect(byLabel(container, "編集")).toBeNull();
  });

  it("管理者: エントリー代理入力と編集・削除だけ (エントリーは出さない)", () => {
    const { container } = render(<CompetitionHarness isAdmin date={FUTURE} />);
    openSheet(container);
    expect(byLabel(container, "エントリー代理入力")).not.toBeNull();
    expect(byLabel(container, "エントリー")).toBeNull();
    expect(byLabel(container, "編集")).not.toBeNull();
    expect(byLabel(container, "削除")).not.toBeNull();
  });

  it("保護者: エントリー (一覧を見るだけ) は出す", () => {
    mocks.isGuardian = true;
    const { container } = render(<CompetitionHarness isAdmin={false} date={FUTURE} />);
    openSheet(container);
    expect(byLabel(container, "エントリー")).not.toBeNull();
  });
});

describe("[SA-4] 大会のシートの操作 (今日・過去の大会)", () => {
  it("利用者: 記録追加だけ", () => {
    const { container } = render(<CompetitionHarness isAdmin={false} date={PAST} />);
    openSheet(container);
    expect(byLabel(container, "記録追加")).not.toBeNull();
    expect(byLabel(container, "記録代理入力")).toBeNull();
    expect(byLabel(container, "エントリー")).toBeNull();
  });

  it("管理者: 記録代理入力だけ (自分の記録追加は出さない)", () => {
    const { container } = render(<CompetitionHarness isAdmin date={PAST} />);
    openSheet(container);
    expect(byLabel(container, "記録代理入力")).not.toBeNull();
    expect(byLabel(container, "記録追加")).toBeNull();
  });

  it("保護者: 記録追加は出さない", () => {
    mocks.isGuardian = true;
    const { container } = render(<CompetitionHarness isAdmin={false} date={PAST} />);
    openSheet(container);
    expect(screen.getByTestId("records-sheet")).toBeDefined();
    expect(byLabel(container, "記録追加")).toBeNull();
  });
});

describe("[SA-5] シートを閉じ終わってから移る", () => {
  it("練習の記録追加: 閉じ終わる前は移らず、閉じ終わったら自分の練習ログの入力へ", () => {
    const { container } = render(<PracticeHarness isAdmin={false} />);
    openSheet(container);
    fireEvent.click(byLabel(container, "記録追加") as HTMLElement);
    expect(screen.queryByTestId("times-sheet")).toBeNull();
    expect(mocks.navigate).not.toHaveBeenCalled();
    finishClosing();
    expect(mocks.navigate).toHaveBeenCalledWith("PracticeTabForm", {
      practiceId: "p-1",
      teamId: "team-1",
      initialTab: "log",
    });
  });

  it("練習の記録代理入力 (管理者) / 編集 (管理者) の行き先", () => {
    const { container } = render(<PracticeHarness isAdmin />);
    openSheet(container);
    fireEvent.click(byLabel(container, "記録代理入力") as HTMLElement);
    finishClosing();
    expect(mocks.navigate).toHaveBeenLastCalledWith("TeamPracticeLogBulkForm", {
      practiceId: "p-1",
      teamId: "team-1",
    });

    openSheet(container);
    fireEvent.click(byLabel(container, "編集") as HTMLElement);
    expect(mocks.navigate).toHaveBeenCalledTimes(1);
    finishClosing();
    expect(mocks.navigate).toHaveBeenLastCalledWith("PracticeForm", {
      practiceId: "p-1",
      teamId: "team-1",
      origin: "teamAdmin",
    });
  });

  it("大会のエントリー: 閉じ終わる前はエントリー一覧を出さず、閉じ終わったら出す", () => {
    const { container } = render(<CompetitionHarness isAdmin={false} date={FUTURE} />);
    openSheet(container);
    fireEvent.click(byLabel(container, "エントリー") as HTMLElement);
    expect(screen.queryByTestId("records-sheet")).toBeNull();
    expect(screen.queryByTestId("entry-modal")).toBeNull();
    finishClosing();
    expect(screen.getByTestId("entry-modal")).toBeDefined();
  });

  it("大会のエントリー代理入力 / 記録追加 / 記録代理入力 の行き先", () => {
    const future = render(<CompetitionHarness isAdmin date={FUTURE} />);
    openSheet(future.container);
    fireEvent.click(byLabel(future.container, "エントリー代理入力") as HTMLElement);
    finishClosing();
    expect(mocks.navigate).toHaveBeenLastCalledWith("TeamEntryBulkForm", {
      competitionId: "c-1",
      teamId: "team-1",
    });
    future.unmount();

    const pastUser = render(<CompetitionHarness isAdmin={false} date={PAST} />);
    openSheet(pastUser.container);
    fireEvent.click(byLabel(pastUser.container, "記録追加") as HTMLElement);
    finishClosing();
    expect(mocks.navigate).toHaveBeenLastCalledWith("CompetitionTabForm", {
      competitionId: "c-1",
      date: PAST,
      teamId: "team-1",
      initialTab: "record",
    });
    pastUser.unmount();

    const pastAdmin = render(<CompetitionHarness isAdmin date={PAST} />);
    openSheet(pastAdmin.container);
    fireEvent.click(byLabel(pastAdmin.container, "記録代理入力") as HTMLElement);
    finishClosing();
    expect(mocks.navigate).toHaveBeenLastCalledWith("TeamRecordBulkForm", {
      competitionId: "c-1",
      teamId: "team-1",
    });
  });

  it("閉じる途中に暗幕などで閉じ直しても、押した操作は消えない", () => {
    const { container } = render(<PracticeHarness isAdmin={false} />);
    openSheet(container);
    fireEvent.click(byLabel(container, "記録追加") as HTMLElement);
    // 閉じる途中でもシートの onClose は呼ばれうる (暗幕・Android の戻る)
    act(() => {
      mocks.onClose?.();
    });
    finishClosing();
    expect(mocks.navigate).toHaveBeenCalledTimes(1);
  });

  it("閉じる途中に別の練習のシートを開き直したら、前の操作は走らない", () => {
    const { container } = render(<PracticeHarness isAdmin={false} />);
    openSheet(container);
    fireEvent.click(byLabel(container, "記録追加") as HTMLElement);
    const staleOnClosed = mocks.onClosed;
    openSheet(container, "open-other-sheet");
    act(() => {
      staleOnClosed?.();
    });
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
});

describe("[SA-6] シートから削除したら閉じる", () => {
  it("練習: 確認で削除すると削除して、シートを閉じる", async () => {
    const alertSpy = vi.spyOn(Alert, "alert").mockImplementation((_t, _m, buttons) => {
      const destructive = (buttons as { style?: string; onPress?: () => void }[]).find(
        (b) => b.style === "destructive",
      );
      destructive?.onPress?.();
    });
    const { container } = render(<PracticeHarness isAdmin />);
    openSheet(container);
    await act(async () => {
      fireEvent.click(byLabel(container, "削除") as HTMLElement);
    });
    expect(alertSpy).toHaveBeenCalled();
    expect(mocks.deletePractice).toHaveBeenCalledWith({ id: "p-1", teamId: "team-1" });
    expect(screen.queryByTestId("times-sheet")).toBeNull();
  });

  it("練習: 削除の完了を待つ間に別の練習のシートを開いていたら、そのシートは閉じない", async () => {
    let resolveDelete: () => void = () => {};
    mocks.deletePractice.mockImplementationOnce(
      () => new Promise<undefined>((resolve) => (resolveDelete = () => resolve(undefined))),
    );
    vi.spyOn(Alert, "alert").mockImplementation((_t, _m, buttons) => {
      (buttons as { style?: string; onPress?: () => void }[])
        .find((b) => b.style === "destructive")
        ?.onPress?.();
    });
    const { container } = render(<PracticeHarness isAdmin />);
    openSheet(container);
    fireEvent.click(byLabel(container, "削除") as HTMLElement);
    openSheet(container, "open-other-sheet");
    await act(async () => {
      resolveDelete();
    });
    expect(screen.getByTestId("times-sheet")).toBeDefined();
  });

  it("大会: 確認でキャンセルすると削除せず、シートも開いたまま", () => {
    vi.spyOn(Alert, "alert").mockImplementation(() => {});
    const { container } = render(<CompetitionHarness isAdmin date={FUTURE} />);
    openSheet(container);
    fireEvent.click(byLabel(container, "削除") as HTMLElement);
    expect(mocks.deleteCompetition).not.toHaveBeenCalled();
    expect(screen.getByTestId("records-sheet")).toBeDefined();
  });
});
