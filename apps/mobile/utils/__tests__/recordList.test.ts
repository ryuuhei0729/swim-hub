import { describe, expect, it } from "vitest";
import type { Competition, RecordWithDetails, Style } from "@swim-hub/shared/types";
import type { EntryOnlyItem } from "@/utils/entryOnlyFilter";
import {
  buildEventHistory,
  buildRecordListItems,
  groupEventsByStroke,
  groupRecordsByCompetition,
  rankEventsByCount,
} from "../recordList";

const style = (id: number, code: Style["style"], distance: number): Style => ({
  id,
  name_jp: `${distance}m`,
  name: `${distance}${code}`,
  style: code,
  distance,
});
const FR50 = style(1, "Fr", 50);
const FR100 = style(2, "Fr", 100);
const BR50 = style(3, "Br", 50);
const IM200 = style(4, "IM", 200);

const competition = (id: string, date: string, poolType = 1): Competition =>
  ({
    id,
    user_id: "u",
    team_id: null,
    title: id,
    date,
    end_date: null,
    place: "辰巳",
    pool_type: poolType,
    note: null,
    created_at: "",
    updated_at: "",
  }) as Competition;

let seq = 0;
const record = (
  s: Style,
  time: number,
  comp: Competition | null,
  overrides: Partial<RecordWithDetails> = {},
): RecordWithDetails => {
  seq += 1;
  return {
    id: `r${seq}`,
    user_id: "u",
    competition_id: comp?.id ?? null,
    style_id: s.id,
    time,
    note: null,
    is_relaying: false,
    reaction_time: null,
    pool_type: comp?.pool_type ?? 1,
    created_at: `2026-01-01T00:00:${String(seq).padStart(2, "0")}Z`,
    updated_at: "",
    competition: comp,
    style: s,
    split_times: [],
    ...overrides,
  } as RecordWithDetails;
};

const entry = (competitionId: string, date: string, styleName: string): EntryOnlyItem => ({
  entryId: `${competitionId}-${styleName}`,
  competitionId,
  competitionName: competitionId,
  date,
  isTeamCompetition: false,
  styleName,
  entryTime: null,
});

describe("groupRecordsByCompetition / buildRecordListItems", () => {
  it("記録とエントリー済み(記録未登録)の種目を大会ごとにまとめ、新しい大会を先に、月の見出しを入れる", () => {
    const autumn = competition("秋季", "2026-11-18");
    const check = competition("確認用", "2026-11-10");
    const winter = competition("冬季", "2026-12-06", 0);
    const records = [
      record(FR50, 25.73, autumn),
      record(FR100, 56.88, autumn),
      record(IM200, 126.3, check),
      record(FR50, 26.0, winter),
    ];
    const groups = groupRecordsByCompetition(records, [
      entry("来月", "2026-11-15", "100m自由形"),
      entry("来月", "2026-11-15", "50mバタフライ"),
    ]);

    expect(groups.map((g) => [g.key, g.records.length, g.entries.length])).toEqual([
      ["competition-冬季", 1, 0],
      ["competition-秋季", 2, 0],
      ["competition-来月", 0, 2],
      ["competition-確認用", 1, 0],
    ]);
    expect(
      buildRecordListItems(groups).map((item) =>
        item.type === "month"
          ? `month:${item.month}`
          : `${item.key}:${item.isFirstInMonth ? "F" : "-"}${item.isLastInMonth ? "L" : "-"}`,
      ),
    ).toEqual([
      "month:2026-12-01",
      "competition-冬季:FL",
      "month:2026-11-01",
      "competition-秋季:F-",
      "competition-来月:--",
      "competition-確認用:-L",
    ]);
  });

  it("大会に紐づかない一括入力の記録は、登録した日ごとに1つにまとめ、同じ日の大会の後に置く", () => {
    const meet = competition("大会", "2026-11-18");
    const groups = groupRecordsByCompetition(
      [
        record(FR50, 26, null, { created_at: "2026-11-18T03:00:00Z" }),
        record(FR100, 57, null, { created_at: "2026-11-18T04:00:00Z" }),
        record(BR50, 34, meet),
      ],
      [],
    );
    expect(groups.map((g) => [g.isStandalone, g.records.length])).toEqual([
      [false, 1],
      [true, 2],
    ]);
  });
});

describe("rankEventsByCount / groupEventsByStroke", () => {
  it("個人で泳いだ回数が多い順 (リレーの引き継ぎは数えない)、同じ回数なら距離が短い順。引き継ぎだけの種目は後ろに入る", () => {
    const meet = competition("m", "2026-01-01");
    const BR100 = style(6, "Br", 100);
    const records = [
      record(FR100, 57, meet),
      record(FR100, 58, meet),
      record(FR50, 26, meet),
      record(FR50, 27, meet, { is_relaying: true }),
      record(BR50, 34, meet),
      record(IM200, 130, meet),
      record(IM200, 131, meet),
      // 引き継ぎでしか泳いでいない種目
      record(BR100, 65, meet, { is_relaying: true }),
    ];
    const ranked = rankEventsByCount(records);
    expect(ranked.map((e) => [e.style.name, e.count, e.relayCount])).toEqual([
      ["100Fr", 2, 0],
      ["200IM", 2, 0],
      ["50Fr", 1, 1],
      ["50Br", 1, 0],
      ["100Br", 0, 1],
    ]);
    const byStroke = groupEventsByStroke(ranked);
    expect(byStroke.Fr.map((e) => e.style.distance)).toEqual([50, 100]);
    expect(byStroke.Ba).toEqual([]);
  });
});

describe("buildEventHistory", () => {
  const today = new Date(2026, 11, 3);
  const records = () => [
    record(FR50, 26.21, competition("2025夏", "2025-08-03")),
    record(FR50, 25.93, competition("2025秋", "2025-11-16")),
    record(FR50, 25.31, competition("都民", "2026-07-20")),
    record(FR50, 25.73, competition("秋季", "2026-11-18")),
    record(FR50, 24.9, competition("リレー", "2026-10-01"), {
      is_relaying: true,
    }),
    // 1年前より前のリレーの引き継ぎ
    record(FR50, 25.0, competition("2025リレー", "2025-07-01"), {
      is_relaying: true,
    }),
    record(FR50, 24.7, competition("短水路リレー", "2026-10-02", 0), {
      is_relaying: true,
    }),
    record(FR50, 25.0, competition("短水路", "2026-10-02", 0)),
    record(FR100, 56.0, competition("別種目", "2026-09-01")),
  ];

  it("「引き継ぎ」を外すと、その種目・水路の個人の記録だけを新しい順に並べ、ベストと1年前の時点のベストもその中で出す", () => {
    const history = buildEventHistory(records(), FR50.id, 1, false, today);
    expect(history.records.map((r) => r.time)).toEqual([25.73, 25.31, 25.93, 26.21]);
    expect(history.best?.time).toBe(25.31);
    // 2025-12-03 までの記録で一番速いもの (2025-07 のリレー 25.0 は入れない)
    expect(history.bestOneYearAgo).toBe(25.93);
  });

  it("「引き継ぎ」を付けると、リレーの引き継ぎの記録だけを並べ、ベストもその中で出す", () => {
    const history = buildEventHistory(records(), FR50.id, 1, true, today);
    expect(history.records.map((r) => r.time)).toEqual([24.9, 25.0]);
    expect(history.best?.time).toBe(24.9);
    expect(history.bestOneYearAgo).toBe(25.0);
  });

  it("「全て」は長水路と短水路の記録を混ぜて並べる", () => {
    expect(
      buildEventHistory(records(), FR50.id, "all", false, today).records.map((r) => r.time),
    ).toEqual([25.73, 25.0, 25.31, 25.93, 26.21]);
    expect(
      buildEventHistory(records(), FR50.id, "all", true, today).records.map((r) => r.time),
    ).toEqual([24.7, 24.9, 25.0]);
  });

  it("当てはまる記録が無ければ best は null、1年前より前の記録が無ければ1年前の時点のベストは null", () => {
    const only = [record(FR50, 25.5, competition("今年", "2026-06-01"))];
    expect(buildEventHistory(only, FR50.id, 1, false, today).bestOneYearAgo).toBeNull();
    const relay = buildEventHistory(only, FR50.id, 1, true, today);
    expect(relay.records).toEqual([]);
    expect(relay.best).toBeNull();
  });
});
