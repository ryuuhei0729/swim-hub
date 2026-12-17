/**
 * teamPracticeLogDiff — 練習ログの代理入力の差分計算 (Sprint Contract fix5 D2)
 *
 * 契約 (fix5-checklist.md の「差分計算の契約」):
 *   packages/shared/utils/teamPracticeLogDiff.ts
 *   export interface TeamPracticeLogPayload {
 *     id: string; user_id: string; style: string; swim_category: "Swim" | "Pull" | "Kick";
 *     distance: number; rep_count: number; set_count: number; circle: number | null; note: string | null;
 *     tag_ids: string[]; practice_times: { set_number: number; rep_number: number; time: number }[];
 *   }
 *   export function computeTeamPracticeLogDiff(
 *     loaded: readonly TeamPracticeLogPayload[],   // 開いた時点の、編集できる範囲のログ
 *     current: readonly TeamPracticeLogPayload[],  // 保存しようとしている内容 (同じ範囲)
 *   ): { upserts: TeamPracticeLogPayload[]; deletes: TeamPracticeLogPayload[] }
 *   - upserts: current のうち、loaded に同じ id が無いもの (新規) と、中身が変わったもの。current の順
 *   - deletes: loaded のうち、current に同じ id が無いもの。loaded の順
 *   - 「変わった」の比較では、次を同じとみなす: note の "" と null / tag_ids の並び順 / practice_times の並び順 /
 *     time が 0 以下のタイム (空欄) の有無 / style の大文字小文字 (toStyleCode で揃える)
 *   - circle は 0 と null を区別する (開いたときの値を保つため。OPS-12)
 *
 * 期待値は仕様 (Contract の成功条件) から手で書いている。実装の写しではない。
 */
import { describe, expect, it } from "vitest";
import {
  computeTeamPracticeLogDiff,
  type TeamPracticeLogPayload,
} from "../../utils/teamPracticeLogDiff";

function log(overrides: Partial<TeamPracticeLogPayload> & Pick<TeamPracticeLogPayload, "id" | "user_id">): TeamPracticeLogPayload {
  return {
    style: "Fr",
    swim_category: "Swim",
    distance: 100,
    rep_count: 4,
    set_count: 1,
    circle: 90,
    note: null,
    tag_ids: [],
    practice_times: [],
    ...overrides,
  };
}

const E = log({ id: "log-e", user_id: "user-e", note: "Eのメモ", tag_ids: ["tag-e"], practice_times: [{ set_number: 1, rep_number: 1, time: 75 }] });
const H = log({ id: "log-h", user_id: "user-h", note: "Hの秘密メモ", tag_ids: ["tag-h"], practice_times: [{ set_number: 1, rep_number: 1, time: 76 }] });
const B = log({ id: "log-b", user_id: "user-b", circle: null, practice_times: [{ set_number: 1, rep_number: 1, time: 70 }] });

describe("computeTeamPracticeLogDiff — 変わっていないログは送らない", () => {
  it("何も変えていなければ upserts も deletes も空 (保存しても RPC を呼ばない根拠になる)", () => {
    const diff = computeTeamPracticeLogDiff([E, H, B], [E, H, B].map((l) => ({ ...l })));
    expect(diff.upserts).toEqual([]);
    expect(diff.deletes).toEqual([]);
  });

  it("B のタイムだけ直すと、送るのは B だけ (A・E・H を送らない。OPS-11 / OPS-17)", () => {
    const editedB = { ...B, practice_times: [{ set_number: 1, rep_number: 1, time: 69 }] };
    const diff = computeTeamPracticeLogDiff([E, H, B], [E, H, editedB]);
    expect(diff.upserts).toEqual([editedB]);
    expect(diff.deletes).toEqual([]);
  });

  it("G を足すと、送るのは G の新しいログだけ (E・H は送らない。TEAM-50)", () => {
    const G = log({ id: "new-g", user_id: "user-g", note: "Eのメモ", tag_ids: ["tag-e"], practice_times: [{ set_number: 1, rep_number: 1, time: 80 }] });
    const diff = computeTeamPracticeLogDiff([E, H], [E, G, H]);
    expect(diff.upserts).toEqual([G]);
    expect(diff.deletes).toEqual([]);
  });

  it("note の空文字と null は同じとみなす", () => {
    const diff = computeTeamPracticeLogDiff([log({ id: "l1", user_id: "u1", note: null })], [log({ id: "l1", user_id: "u1", note: "" })]);
    expect(diff.upserts).toEqual([]);
  });

  it("tag_ids・practice_times の並び順の違いは変更とみなさない", () => {
    const loaded = log({
      id: "l1",
      user_id: "u1",
      tag_ids: ["t1", "t2"],
      practice_times: [
        { set_number: 1, rep_number: 1, time: 30 },
        { set_number: 1, rep_number: 2, time: 31 },
      ],
    });
    const current = {
      ...loaded,
      tag_ids: ["t2", "t1"],
      practice_times: [
        { set_number: 1, rep_number: 2, time: 31 },
        { set_number: 1, rep_number: 1, time: 30 },
      ],
    };
    expect(computeTeamPracticeLogDiff([loaded], [current]).upserts).toEqual([]);
  });

  it("time が 0 以下の空欄のマスの有無は変更とみなさない (古い web が保存した time=0 の行)", () => {
    const loaded = log({
      id: "l1",
      user_id: "u1",
      practice_times: [
        { set_number: 1, rep_number: 1, time: 0 },
        { set_number: 1, rep_number: 2, time: 31.5 },
      ],
    });
    const current = { ...loaded, practice_times: [{ set_number: 1, rep_number: 2, time: 31.5 }] };
    expect(computeTeamPracticeLogDiff([loaded], [current]).upserts).toEqual([]);
  });

  it("古い小文字の style (fr) を Fr として読み直しただけなら変更とみなさない", () => {
    const loaded = log({ id: "l1", user_id: "u1", style: "fr" });
    const current = { ...loaded, style: "Fr" };
    expect(computeTeamPracticeLogDiff([loaded], [current]).upserts).toEqual([]);
  });

  it.each([
    ["メモ", { note: "直したメモ" }],
    ["タグ", { tag_ids: ["tag-e", "tag-x"] }],
    ["サークル", { circle: 100 }],
    ["距離", { distance: 50 }],
    ["本数", { rep_count: 5 }],
    ["セット数", { set_count: 2 }],
    ["泳法", { style: "Br" }],
    ["種別", { swim_category: "Kick" as const }],
    ["タイムの値", { practice_times: [{ set_number: 1, rep_number: 1, time: 74.5 }] }],
    ["タイムの追加", { practice_times: [{ set_number: 1, rep_number: 1, time: 75 }, { set_number: 1, rep_number: 2, time: 77 }] }],
    ["タイムを空にする", { practice_times: [] }],
  ])("%s が変わったログは送る", (_label, change) => {
    const current = { ...E, ...change };
    const diff = computeTeamPracticeLogDiff([E, H], [current, H]);
    expect(diff.upserts).toEqual([current]);
    expect(diff.deletes).toEqual([]);
  });
});

describe("computeTeamPracticeLogDiff — サークル 0 と null (OPS-12)", () => {
  it("開いたときに 0 のサークルを 0 のまま返せば変更なし", () => {
    const zero = log({ id: "l0", user_id: "u1", circle: 0 });
    expect(computeTeamPracticeLogDiff([zero], [{ ...zero }]).upserts).toEqual([]);
  });

  it("開いたときに null のサークルを null のまま返せば変更なし", () => {
    const none = log({ id: "ln", user_id: "u1", circle: null });
    expect(computeTeamPracticeLogDiff([none], [{ ...none }]).upserts).toEqual([]);
  });

  it("0 と null は別の値として扱う (0 → null は変更。黙って値を変えない)", () => {
    const zero = log({ id: "l0", user_id: "u1", circle: 0 });
    expect(computeTeamPracticeLogDiff([zero], [{ ...zero, circle: null }]).upserts).toHaveLength(1);
  });
});

describe("computeTeamPracticeLogDiff — 削除 (OPS-15)", () => {
  it("対象から外した E のログだけが deletes に入る (H・B は送らない)", () => {
    const diff = computeTeamPracticeLogDiff([E, H, B], [H, B]);
    expect(diff.deletes).toEqual([E]);
    expect(diff.upserts).toEqual([]);
  });

  it("全員を外すと、読み込んだログが全部 deletes に入る (読み込んだ順)", () => {
    const diff = computeTeamPracticeLogDiff([E, H, B], []);
    expect(diff.deletes.map((l) => l.id)).toEqual(["log-e", "log-h", "log-b"]);
    expect(diff.upserts).toEqual([]);
  });

  it("loaded に無いログは deletes に入らない (編集範囲の外のログは loaded に入れない前提で、触らない)", () => {
    const diff = computeTeamPracticeLogDiff([B], [B]);
    expect(diff.deletes).toEqual([]);
  });

  it("新規・変更・削除が混ざっても、それぞれ1回ずつ (upserts は current の順)", () => {
    const G = log({ id: "new-g", user_id: "user-g" });
    const editedH = { ...H, note: "H のメモを直した" };
    const diff = computeTeamPracticeLogDiff([E, H, B], [G, editedH, B]);
    expect(diff.upserts.map((l) => l.id)).toEqual(["new-g", "log-h"]);
    expect(diff.deletes.map((l) => l.id)).toEqual(["log-e"]);
  });
});

describe("computeTeamPracticeLogDiff — 同じ人の同じメニューが2件 (#n)", () => {
  it("同じ人の2件のログは id で区別し、2件目だけ直せば2件目だけ送る", () => {
    const first = log({ id: "log-b1", user_id: "user-b", practice_times: [{ set_number: 1, rep_number: 1, time: 60 }] });
    const second = log({ id: "log-b2", user_id: "user-b", practice_times: [{ set_number: 1, rep_number: 1, time: 70 }] });
    const editedSecond = { ...second, practice_times: [{ set_number: 1, rep_number: 1, time: 71 }] };
    const diff = computeTeamPracticeLogDiff([first, second], [first, editedSecond]);
    expect(diff.upserts).toEqual([editedSecond]);
    expect(diff.deletes).toEqual([]);
  });
});
