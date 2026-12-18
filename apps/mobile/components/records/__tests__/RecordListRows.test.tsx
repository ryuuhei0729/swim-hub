/**
 * 大会タブ「すべて」の 1 大会分の行 (CompetitionRow)。2026-12-03 ユーザーと決めた形:
 * 日付と大会名は 1 回だけ出し、その大会の記録を種目ごとに並べる。
 * (旧 RecordItem のテストが見ていた、一括入力の表示・水路・リレーの印もここで引き継ぐ)
 * 水路は色付きの印 (PoolBadge)、リレーの引き継ぎはタイムの末尾に R (2026-12-03 ユーザー指定)
 */
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Competition, RecordWithDetails } from "@swim-hub/shared/types";
import type { EntryOnlyItem } from "@/utils/entryOnlyFilter";
import { groupRecordsByCompetition } from "@/utils/recordList";

// ベスト差のバッジは記録の候補を取りに行く (BestTimeBadge のテストで見る)。ここでは置き場所だけ
vi.mock("../BestTimeBadge", () => ({
  default: ({ recordId }: { recordId: string }) => <span data-testid={`best-${recordId}`} />,
}));

import { CompetitionRow, EventRecordRow } from "../RecordListRows";

const comp = (overrides: Partial<Competition> = {}): Competition =>
  ({
    id: "comp-1",
    user_id: "u",
    team_id: null,
    title: "秋季記録会",
    date: "2026-11-18",
    end_date: null,
    place: "辰巳",
    pool_type: 1,
    note: null,
    created_at: "",
    updated_at: "",
    ...overrides,
  }) as Competition;

const record = (
  id: string,
  name_jp: string,
  time: number,
  competition: Competition | null,
  overrides: Partial<RecordWithDetails> = {},
): RecordWithDetails =>
  ({
    id,
    user_id: "u",
    competition_id: competition?.id ?? null,
    style_id: 1,
    time,
    note: null,
    is_relaying: false,
    reaction_time: null,
    pool_type: competition?.pool_type ?? 1,
    created_at: "2026-11-18T03:00:00Z",
    updated_at: "",
    competition,
    style: { id: 1, name_jp, name: "50Fr", style: "Fr", distance: 50 },
    split_times: [],
    ...overrides,
  }) as RecordWithDetails;

function renderRow(records: RecordWithDetails[], entries: EntryOnlyItem[] = []) {
  const [group] = groupRecordsByCompetition(records, entries);
  const onRecordPress = vi.fn();
  const onEntryPress = vi.fn();
  render(
    <CompetitionRow
      group={group!}
      isFirstInMonth
      isLastInMonth
      feedbackSummaries={undefined}
      onRecordPress={onRecordPress}
      onEntryPress={onEntryPress}
    />,
  );
  return { onRecordPress, onEntryPress };
}

describe("CompetitionRow", () => {
  it("大会名・場所と水路の印は1回だけ出し、記録ごとに種目・タイム・ベスト差を並べ、押した記録で開く", () => {
    const meet = comp();
    const { onRecordPress } = renderRow([
      record("r1", "50m 自由形", 25.73, meet),
      record("r2", "100m 自由形", 56.88, meet),
    ]);

    expect(screen.getAllByText(/秋季記録会/)).toHaveLength(1);
    expect(screen.getByText(/· 辰巳/)).toBeTruthy();
    expect(screen.getAllByText("長水路")).toHaveLength(1);
    expect(screen.getByText("25.73")).toBeTruthy();
    expect(screen.getByText("56.88")).toBeTruthy();
    expect(screen.getByTestId("best-r1")).toBeTruthy();
    expect(screen.getByTestId("best-r2")).toBeTruthy();

    fireEvent.click(screen.getByText("56.88").closest("button")!);
    expect(onRecordPress).toHaveBeenCalledWith(expect.objectContaining({ id: "r2" }));
  });

  it("大会名が未入力なら「大会」と出す", () => {
    renderRow([record("r1", "50m 自由形", 25.73, comp({ title: null }))]);
    expect(screen.getByText(/^大会/)).toBeTruthy();
  });

  it("リレーの引き継ぎの記録は、タイムの末尾に R を付ける", () => {
    const meet = comp();
    renderRow([
      record("r1", "50m 自由形", 25.73, meet),
      record("r2", "100m 自由形", 57.12, meet, { is_relaying: true }),
    ]);
    expect(screen.getByText("57.12", { exact: false }).textContent).toBe("57.12 R");
    expect(screen.getByText("25.73").textContent).toBe("25.73");
  });

  it("大会に紐づかない一括入力の記録は「(一括入力)」と出し、水路は記録ごとに添える", () => {
    renderRow([
      record("r1", "50m 自由形", 26.1, null, { pool_type: 0 }),
      record("r2", "100m 自由形", 57.5, null, { pool_type: 1 }),
    ]);
    expect(screen.getByText(/\(一括入力\)/)).toBeTruthy();
    expect(screen.getAllByText("短水路")).toHaveLength(1);
    expect(screen.getAllByText("長水路")).toHaveLength(1);
  });

  it("エントリー済みで記録がまだ無い大会は、種目ごとに「記録を入力」を出し、押すとその大会で開く", () => {
    const entries: EntryOnlyItem[] = [
      {
        entryId: "e1",
        competitionId: "comp-9",
        competitionName: "来月の大会",
        date: "2026-11-15",
        isTeamCompetition: false,
        styleName: "100m自由形",
        entryTime: null,
      },
      {
        entryId: "e2",
        competitionId: "comp-9",
        competitionName: "来月の大会",
        date: "2026-11-15",
        isTeamCompetition: false,
        styleName: "50mバタフライ",
        entryTime: null,
      },
    ];
    const { onEntryPress } = renderRow([], entries);

    expect(screen.getAllByText(/来月の大会/)).toHaveLength(1);
    expect(screen.getAllByText("記録を入力 ›")).toHaveLength(2);
    fireEvent.click(screen.getAllByText("記録を入力 ›")[1]!.closest("button")!);
    expect(onEntryPress).toHaveBeenCalledWith(expect.objectContaining({ entryId: "e2" }));
  });
});

/**
 * 種目を選んだときの 1 行 (EventRecordRow)。2026-12-18 ユーザー指定で、水路の印を大会名の直後から外し、
 * 水路・タイム・ベスト差をそれぞれ縦にそろう列にした。列の配置は jsdom では見られない
 * (変更前も大会名と印は兄弟の要素だったので、要素の親子では区別できない) ので、ここでは中身と押したときの動きを見る。
 * 列がそろうかはシミュレータで確かめる
 */
describe("EventRecordRow", () => {
  function renderEventRow(r: RecordWithDetails) {
    const onRecordPress = vi.fn();
    render(<EventRecordRow record={r} isFirst isLast onRecordPress={onRecordPress} />);
    return { onRecordPress };
  }

  it("大会名・水路 (省略しない)・タイム・ベスト差を出し、押した記録で開く", () => {
    const { onRecordPress } = renderEventRow(
      record("r1", "100m 自由形", 57.74, comp({ title: "東京都春季水泳競技大会", pool_type: 0 })),
    );

    const name = screen.getByText("東京都春季水泳競技大会");
    expect(screen.getByText("短水路")).toBeTruthy();
    expect(screen.getByText("57.74")).toBeTruthy();
    expect(screen.getByTestId("best-r1")).toBeTruthy();

    fireEvent.click(name.closest("button")!);
    expect(onRecordPress).toHaveBeenCalledWith(expect.objectContaining({ id: "r1" }));
  });

  it("長水路の記録は「長水路」、大会に紐づかない記録は「(一括入力)」と出す", () => {
    renderEventRow(record("r1", "100m 自由形", 63.15, null, { pool_type: 1 }));
    expect(screen.getByText("(一括入力)")).toBeTruthy();
    expect(screen.getByText("長水路")).toBeTruthy();
  });

  it("リレーの引き継ぎの記録は、タイムの末尾に R を付ける", () => {
    renderEventRow(record("r1", "100m 自由形", 57.12, comp(), { is_relaying: true }));
    expect(screen.getByText("57.12", { exact: false }).textContent).toBe("57.12 R");
  });
});
