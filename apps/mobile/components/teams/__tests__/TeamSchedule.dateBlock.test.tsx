// =============================================================================
// TeamSchedule.dateBlock.test.tsx
// =============================================================================
//
// 予定タブの日付は出欠タブと同じ見せ方にする。
//   [DB-1] 月ごとの見出しで区切る (今後は古い月から、過去は新しい月から)
//   [DB-2] 練習カード: 左端に日と曜日を出し、カードの中の日付の行は出さない。
//          上の行には日付の代わりに練習名を出す (名前が無ければ「練習」)
//   [DB-3] 大会カード: 左端に日と曜日を出し、カードの中の日付の行は出さない
//   [DB-4] 左端の日付は、スクリーンリーダーに完全な日付 (例: 2099年3月21日(土)) で読ませる
//   [DB-5] 管理者の大会カード: 受付状態のプルダウンを開いている間にタイトルを押すと、
//          メニューを閉じるだけで記録一覧は開かない (予定タブではタイトルの段がプルダウンの
//          背景より前に来るため、カード側で同じ動きにしている)
//   どれも showDateBlock を渡さない従来の一覧 (チーム練習一覧・大会一覧) では
//   今まで通り日付の行が出ることを対で確かめる。
// =============================================================================

import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithQuery as render } from "@/__tests__/helpers/testUtils";
import type { Competition, Practice } from "@swim-hub/shared/types";
import { formatDate } from "@apps/shared/utils/date";

const mocks = vi.hoisted(() => ({
  practices: [] as unknown[],
  competitions: [] as unknown[],
}));

// 共通の react-i18next モック (vitest.setup.ts) は文字列しか返さず、曜日の配列
// (common.datePicker.weekdays を returnObjects で引く) が取れない。曜日の表示を確かめるため、
// このファイルだけ ja.json の値をそのまま (配列も) 返す t に差し替える
vi.mock("react-i18next", async () => {
  const ja = (await import("@apps/shared/messages/ja.json")).default as Record<string, unknown>;
  const t = (key: string, options?: Record<string, unknown>): unknown => {
    let cur: unknown = ja;
    for (const part of key.split(".")) {
      if (cur && typeof cur === "object" && part in (cur as Record<string, unknown>)) {
        cur = (cur as Record<string, unknown>)[part];
      } else {
        return key;
      }
    }
    if (typeof cur !== "string") return options?.returnObjects ? cur : key;
    return cur.replace(/\{(\w+)\}/g, (match, name: string) =>
      options && name in options ? String(options[name]) : match,
    );
  };
  return {
    useTranslation: () => ({ t, i18n: { language: "ja", changeLanguage: vi.fn() } }),
    Trans: ({ children }: { children?: React.ReactNode }) => children ?? null,
    initReactI18next: { type: "3rdParty", init: () => {} },
  };
});

vi.mock("@/contexts/AuthProvider", () => ({
  useAuth: vi.fn(() => ({ supabase: {}, user: { id: "u-1" } })),
}));

vi.mock("@react-navigation/native", () => ({
  useNavigation: vi.fn(() => ({ navigate: vi.fn() })),
}));

vi.mock("@apps/shared/hooks/queries/records", () => ({
  useUpdateCompetitionMutation: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
}));

vi.mock("@apps/shared/hooks/queries/teams", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTeamPracticesQuery: () => ({
    data: mocks.practices,
    isSuccess: true,
    isError: false,
    isLoading: false,
    refetch: vi.fn(),
  }),
  useTeamCompetitionsQuery: () => ({
    data: mocks.competitions,
    isSuccess: true,
    isError: false,
    isLoading: false,
    refetch: vi.fn(),
  }),
}));

import { PracticeItem } from "../TeamPracticeList";
import { CompetitionItem } from "../TeamCompetitionList";
import { TeamScheduleList } from "../TeamScheduleList";

const noop = () => {};

function makePractice(id: string, date: string, title: string | null): Practice {
  return {
    id,
    user_id: "admin-1",
    date,
    title,
    place: "区民プール",
    note: null,
    team_id: "team-1",
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
  } as unknown as Practice;
}

function makeCompetition(id: string, date: string, title: string): Competition {
  return {
    id,
    title,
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

function renderPracticeItem(practice: Practice, showDateBlock?: boolean) {
  return render(
    <PracticeItem
      practice={practice}
      isAdmin={false}
      onEdit={noop}
      onDelete={noop}
      onAddLog={noop}
      onOpenTimes={noop}
      isDeleting={false}
      deleteDisabled={false}
      showDateBlock={showDateBlock}
    />,
  );
}

function renderCompetitionItem(competition: Competition, showDateBlock?: boolean) {
  return render(
    <CompetitionItem
      competition={competition}
      teamId="team-1"
      isAdmin={false}
      onEdit={noop}
      onDelete={noop}
      onEntry={noop}
      onRecord={noop}
      onOpenRecords={noop}
      isDeleting={false}
      deleteDisabled={false}
      showDateBlock={showDateBlock}
    />,
  );
}

// 2099-03-15 は日曜、2099-03-21 は土曜
const SUNDAY = "2099-03-15";
const SATURDAY = "2099-03-21";

describe("[DB-2] 練習カードの日付", () => {
  it("showDateBlock: 左端に日と曜日を出し、日付の行の代わりに練習名を出す", () => {
    renderPracticeItem(makePractice("p-1", SUNDAY, "朝練"), true);

    expect(screen.getByText("15")).toBeDefined();
    expect(screen.getByText("日")).toBeDefined();
    expect(screen.queryByText(formatDate(SUNDAY, "shortWithWeekday", "ja"))).toBeNull();
    // 練習名は上の行に 1 回だけ出す (本文側には重ねて出さない)
    expect(screen.getAllByText("朝練")).toHaveLength(1);
  });

  it("showDateBlock: 練習名が無ければ「練習」を出す", () => {
    renderPracticeItem(makePractice("p-1", SUNDAY, null), true);

    expect(screen.getByText("練習")).toBeDefined();
  });

  it("showDateBlock なし (チーム練習一覧): 今まで通り日付の行を出し、左端の日付は出さない", () => {
    renderPracticeItem(makePractice("p-1", SUNDAY, "朝練"));

    expect(screen.getByText(formatDate(SUNDAY, "shortWithWeekday", "ja"))).toBeDefined();
    expect(screen.queryByText("15")).toBeNull();
  });
});

describe("[DB-3] 大会カードの日付", () => {
  it("showDateBlock: 左端に日と曜日を出し、カードの中の日付の行は出さない", () => {
    renderCompetitionItem(makeCompetition("c-1", SATURDAY, "春季記録会"), true);

    expect(screen.getByText("21")).toBeDefined();
    expect(screen.getByText("土")).toBeDefined();
    expect(screen.queryByText(formatDate(SATURDAY, "longWithWeekday", "ja"))).toBeNull();
    expect(screen.getByText("春季記録会")).toBeDefined();
  });

  it("showDateBlock なし (大会一覧): 今まで通り日付の行を出し、左端の日付は出さない", () => {
    renderCompetitionItem(makeCompetition("c-1", SATURDAY, "春季記録会"));

    expect(screen.getByText(formatDate(SATURDAY, "longWithWeekday", "ja"))).toBeDefined();
    expect(screen.queryByText("21")).toBeNull();
  });
});

describe("[DB-4] 左端の日付の読み上げ", () => {
  it("練習・大会とも、日付ブロックの読み上げ名を完全な日付にする", () => {
    const practiceView = renderPracticeItem(makePractice("p-1", SUNDAY, "朝練"), true);
    expect(
      practiceView.container.querySelector(
        `[accessibilitylabel="${formatDate(SUNDAY, "longWithWeekday", "ja")}"]`,
      ),
    ).not.toBeNull();
    practiceView.unmount();

    const competitionView = renderCompetitionItem(makeCompetition("c-1", SATURDAY, "春季記録会"), true);
    expect(
      competitionView.container.querySelector(
        `[accessibilitylabel="${formatDate(SATURDAY, "longWithWeekday", "ja")}"]`,
      ),
    ).not.toBeNull();
  });
});

describe("[DB-5] 管理者の大会カードのプルダウン", () => {
  it("開いている間にタイトルを押すとメニューを閉じるだけ。閉じてから押すと記録一覧を開く", () => {
    const onOpenRecords = vi.fn();
    const view = render(
      <CompetitionItem
        competition={makeCompetition("c-1", SATURDAY, "春季記録会")}
        teamId="team-1"
        isAdmin
        onEdit={noop}
        onDelete={noop}
        onEntry={noop}
        onRecord={noop}
        onOpenRecords={onOpenRecords}
        isDeleting={false}
        deleteDisabled={false}
        showDateBlock
      />,
    );
    const q = (label: string) =>
      view.container.querySelector(`[accessibilitylabel^="${label}"]`) as HTMLElement | null;

    const badge = q("エントリー受付状況");
    expect(badge).not.toBeNull();
    fireEvent.click(badge as HTMLElement);
    expect(screen.getByText("受付前")).toBeDefined();

    const title = q("春季記録会 の記録一覧を表示");
    expect(title).not.toBeNull();
    fireEvent.click(title as HTMLElement);
    expect(onOpenRecords).not.toHaveBeenCalled();
    expect(screen.queryByText("受付前")).toBeNull();

    fireEvent.click(title as HTMLElement);
    expect(onOpenRecords).toHaveBeenCalledTimes(1);
  });
});

describe("[DB-1] 予定タブの月見出し", () => {
  beforeEach(() => {
    mocks.practices = [
      makePractice("p-feb", "2099-02-05", "2月の練習"),
      makePractice("p-jan", "2099-01-10", "1月の練習"),
    ];
    mocks.competitions = [makeCompetition("c-jan", "2099-01-20", "1月の大会")];
  });

  it("今後の予定を月ごとの見出しで区切り、古い月から並べる", () => {
    const { container } = render(<TeamScheduleList teamId="team-1" isAdmin={false} />);
    const text = container.textContent ?? "";

    const jan = formatDate(new Date(2099, 0, 1), "yearMonth", "ja");
    const feb = formatDate(new Date(2099, 1, 1), "yearMonth", "ja");
    expect(screen.getByText(jan)).toBeDefined();
    expect(screen.getByText(feb)).toBeDefined();

    const order = [jan, "1月の練習", "1月の大会", feb, "2月の練習"].map((s) => text.indexOf(s));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});
