// @vitest-environment jsdom
/**
 * 目標フォームの破棄確認 (#90) — 「新しい大会」に切り替えただけでは変更とみなさない
 *
 * 修正前は比較値に competitionMode と newCompetition (切り替えた時点で null 以外) を入れていたので、
 * 何も入力せずに「新しい大会」を押して閉じるだけで「変更を破棄しますか？」が出ていた。
 */
import { describe, expect, it } from "vitest";
import { format } from "date-fns";
import { goalCompetitionForDiscard } from "@/app/[locale]/(authenticated)/goals/_components/shared/useDiscardConfirm";

const blank = () => ({
  title: "",
  date: format(new Date(), "yyyy-MM-dd"),
  endDate: "",
  place: "",
  poolType: 0,
});

describe("goalCompetitionForDiscard", () => {
  it("「新しい大会」に切り替えただけ (初期値のまま) なら、開いた時点の大会を選んだままと同じ値", () => {
    expect(goalCompetitionForDiscard("new", "", blank(), "c-1")).toEqual(
      goalCompetitionForDiscard("existing", "c-1", blank(), "c-1"),
    );
  });

  it.each([
    ["大会名", { title: "県大会" }],
    ["場所", { place: "市民プール" }],
    ["終了日", { endDate: "2099-01-02" }],
    ["水路", { poolType: 1 }],
    ["開始日", { date: "2099-01-01" }],
  ])("新しい大会の%sを入力したら変更とみなす", (_label, patch) => {
    expect(goalCompetitionForDiscard("new", "", { ...blank(), ...patch }, "c-1")).not.toEqual({
      existing: "c-1",
    });
  });

  it("既存の大会を選び直したら変更とみなす", () => {
    expect(goalCompetitionForDiscard("existing", "c-2", blank(), "c-1")).not.toEqual({ existing: "c-1" });
  });
});
