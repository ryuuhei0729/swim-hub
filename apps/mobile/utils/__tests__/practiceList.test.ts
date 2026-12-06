import { describe, expect, it } from "vitest";
import type { PracticeLogWithTags, PracticeTag, PracticeWithLogs } from "@swim-hub/shared/types";
import {
  buildPracticeListItems,
  buildTaggedLogGroups,
  getLogAverage,
  groupPracticesByDay,
  rankTagsByUsage,
} from "../practiceList";

const tag = (id: string, name: string): PracticeTag => ({
  id,
  user_id: "u",
  name,
  color: "#2563EB",
  created_at: "",
  updated_at: "",
});
const GOAL = tag("t-goal", "ゴールセット");
const MAIN = tag("t-main", "メイン");
const KICK = tag("t-kick", "キック");
const UNUSED = tag("t-unused", "使っていない");

const log = (id: string, tags: PracticeTag[] = [], times: number[] = []): PracticeLogWithTags => ({
  id,
  user_id: "u",
  practice_id: "p",
  style: "Fr",
  swim_category: "Swim",
  rep_count: 4,
  set_count: 1,
  distance: 100,
  circle: 90,
  note: null,
  created_at: "",
  updated_at: "",
  practice_times: times.map((time, i) => ({
    id: `${id}-t${i}`,
    user_id: "u",
    practice_log_id: id,
    set_number: 1,
    rep_number: i + 1,
    time,
    created_at: "",
  })),
  practice_log_tags: tags.map((t) => ({
    practice_tag_id: t.id,
    practice_tags: t,
  })),
});

const practice = (
  id: string,
  date: string,
  logs: PracticeLogWithTags[],
  createdAt = "2026-01-01T00:00:00Z",
): PracticeWithLogs => ({
  id,
  user_id: "u",
  date,
  title: id,
  place: null,
  note: null,
  created_at: createdAt,
  updated_at: createdAt,
  practice_logs: logs,
});

describe("groupPracticesByDay", () => {
  it("新しい日が先、同じ日の中は登録順 (朝練 → 夕練) にまとめ、重複した練習は1つにする", () => {
    const morning = practice("朝練", "2026-11-28", [], "2026-11-28T06:00:00Z");
    const evening = practice("夕練", "2026-11-28", [], "2026-11-28T18:00:00Z");
    const older = practice("先週", "2026-11-20", []);
    const newer = practice("今月", "2026-12-02", []);

    const groups = groupPracticesByDay([older, evening, newer, morning, evening]);

    expect(groups.map((g) => g.date)).toEqual(["2026-12-02", "2026-11-28", "2026-11-20"]);
    expect(groups[1]!.practices.map((p) => p.id)).toEqual(["朝練", "夕練"]);
  });
});

describe("buildPracticeListItems", () => {
  it("月が変わるところに見出しを入れ、月のカードの最初と最後の行に印を付ける", () => {
    const groups = groupPracticesByDay([
      practice("a", "2026-12-02", []),
      practice("b", "2026-11-30", []),
      practice("c", "2026-11-28", []),
    ]);
    const items = buildPracticeListItems(groups);

    expect(
      items.map((item) =>
        item.type === "month"
          ? `month:${item.month}`
          : `day:${item.group.date}:${item.isFirstInMonth ? "F" : "-"}${item.isLastInMonth ? "L" : "-"}`,
      ),
    ).toEqual([
      "month:2026-12-01",
      "day:2026-12-02:FL",
      "month:2026-11-01",
      "day:2026-11-30:F-",
      "day:2026-11-28:-L",
    ]);
  });
});

describe("rankTagsByUsage", () => {
  it("使われたタグだけを、使われた回数 (メニューの件数) が多い順に並べる", () => {
    const practices = [
      practice("p1", "2026-12-02", [log("l1", [GOAL, MAIN]), log("l2", [KICK])]),
      practice("p2", "2026-11-25", [log("l3", [GOAL])]),
      practice("p3", "2026-11-18", [log("l4", [GOAL, KICK])]),
    ];
    expect(rankTagsByUsage(practices, [UNUSED, MAIN, KICK, GOAL]).map((t) => t.name)).toEqual([
      "ゴールセット",
      "キック",
      "メイン",
    ]);
  });
});

describe("buildTaggedLogGroups", () => {
  const withStyle = (l: PracticeLogWithTags, style: string) => ({
    ...l,
    style,
  });

  it("そのタグが付いたメニューだけを種目ごとにまとめ、まとまりの中は新しい日が先", () => {
    const practices = [
      practice("old", "2026-11-18", [log("l-old", [GOAL])]),
      practice("new", "2026-12-02", [log("l-new", [GOAL, MAIN]), log("l-kick", [KICK])]),
      practice("mid", "2026-11-25", [log("l-mid", [MAIN])]),
    ];
    expect(
      buildTaggedLogGroups(practices, GOAL.id).map((g) => [g.key, g.rows.map((r) => r.log.id)]),
    ).toEqual([["Fr-Swim", ["l-new", "l-old"]]]);
  });

  it("種目のまとまりはメニューの数が多い順、同じ数なら最近泳いだ順。古い小文字の種目も同じ種目にまとめる", () => {
    const practices = [
      practice("d1", "2026-12-02", [withStyle(log("fly-1", [GOAL]), "Fly")]),
      practice("d2", "2026-11-30", [withStyle(log("ba-1", [GOAL]), "Ba")]),
      practice("d3", "2026-11-25", [log("fr-1", [GOAL]), withStyle(log("fr-2", [GOAL]), "fr")]),
    ];
    expect(
      buildTaggedLogGroups(practices, GOAL.id).map((g) => [g.key, g.rows.map((r) => r.log.id)]),
    ).toEqual([
      ["Fr-Swim", ["fr-1", "fr-2"]],
      ["Fly-Swim", ["fly-1"]],
      ["Ba-Swim", ["ba-1"]],
    ]);
  });

  it("同じ種目でも Swim / Pull / Kick が違えば別のまとまりにする", () => {
    const practices = [
      practice("d1", "2026-12-02", [
        { ...log("kick-1", [GOAL]), swim_category: "Kick" as const },
        log("swim-1", [GOAL]),
      ]),
      practice("d2", "2026-11-25", [{ ...log("kick-2", [GOAL]), swim_category: "Kick" as const }]),
    ];
    expect(
      buildTaggedLogGroups(practices, GOAL.id).map((g) => [
        g.style,
        g.category,
        g.rows.map((r) => r.log.id),
      ]),
    ).toEqual([
      ["Fr", "Kick", ["kick-1", "kick-2"]],
      ["Fr", "Swim", ["swim-1"]],
    ]);
  });
});

describe("getLogAverage", () => {
  it("記録された本の平均。タイムが無ければ null", () => {
    expect(getLogAverage(log("a", [], [68, 70, 0]))).toBe(69);
    expect(getLogAverage(log("b"))).toBeNull();
  });
});
