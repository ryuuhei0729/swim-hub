/**
 * リレーの組を relay_record_legs の紐付けで見分ける (buildStyleEntriesFromExisting の Phase 0)
 *
 * 以前は records の created_at の並び (!relaying, relaying, relaying, relaying) だけで
 * 見分けていた。1レグだけ INSERT し直した組 (保存の途中失敗・別セッションの削除で INSERT に
 * 切り替えた行) は並びが崩れ、メドレーリレーのレグが個人種目の行として出てリレー画面が空になる。
 * relay_records があればその紐付けを正とし、無い組だけ従来の並びで見分ける。
 */
import { describe, expect, it } from "vitest";
import {
  buildStyleEntriesFromExisting,
  toRelayLegRecordIds,
  type ExistingRecord,
} from "../../app/[locale]/(authenticated)/teams/[teamId]/competitions/[competitionId]/records/_client/buildStyleEntries";

const STYLES = [
  { id: 2, name_jp: "自由形50m", distance: 50 },
  { id: 9, name_jp: "平泳ぎ50m", distance: 50 },
  { id: 13, name_jp: "背泳ぎ50m", distance: 50 },
  { id: 17, name_jp: "バタフライ50m", distance: 50 },
];

const rec = (id: string, styleId: number, isRelaying: boolean, time = 30): ExistingRecord => ({
  id,
  user_id: `u-${id}`,
  style_id: styleId,
  time,
  is_relaying: isRelaying,
  note: null,
  split_times: [],
  users: { id: `u-${id}`, name: id },
});

describe("buildStyleEntriesFromExisting — relay_record_legs の紐付け", () => {
  it("並びが崩れたメドレーリレー (第2泳者だけ後から INSERT し直した) も、紐付けがあればリレーとしてまとまる", () => {
    // created_at 順: 背(第1) 平(第2の古い行は消えた) → バタ(第3) 自(第4) → 個人の平泳ぎ → 平(第2・再作成)
    const records = [
      rec("back", 13, false),
      rec("fly", 17, true),
      rec("free", 2, true),
      rec("solo-breast", 9, false),
      rec("breast", 9, true),
    ];

    // 紐付けが無いと、並びではリレーに見えずメドレーのレグが個人種目の行として出る
    const withoutLinks = buildStyleEntriesFromExisting(records, STYLES);
    expect(withoutLinks.some((entry) => entry.relayEventId)).toBe(false);

    const withLinks = buildStyleEntriesFromExisting(records, STYLES, [
      ["back", "breast", "fly", "free"],
    ]);
    const relay = withLinks.find((entry) => entry.relayEventId);
    expect(relay?.relayEventId).toBe("relay_4x50_medley");
    expect(relay?.memberRecords.map((mr) => mr.id)).toEqual(["back", "breast", "fly", "free"]);
    // 個人の平泳ぎはリレーに取られず個人種目に残る
    const breast = withLinks.find((entry) => !entry.relayEventId && entry.styleId === 9);
    expect(breast?.memberRecords.map((mr) => mr.id)).toEqual(["solo-breast"]);
  });

  it("紐付けのレグが欠けている (record_id が NULL・読み込んだ records に無い) 組は、従来の並びで見分ける", () => {
    const records = [rec("a", 2, false), rec("b", 2, true), rec("c", 2, true), rec("d", 2, true)];
    const entries = buildStyleEntriesFromExisting(records, STYLES, [["a", null, "c", "d"]]);
    const relay = entries.find((entry) => entry.relayEventId);
    expect(relay?.memberRecords.map((mr) => mr.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("紐付けのある組と無い組が混ざっても、両方ともリレーになり、組は created_at 順に並ぶ", () => {
    const records = [
      rec("x0", 2, false),
      rec("x1", 2, true),
      rec("x2", 2, true),
      rec("x3", 2, true),
      rec("y0", 2, false),
      rec("y1", 2, true),
      rec("y2", 2, true),
      rec("y3", 2, true),
    ];
    const entries = buildStyleEntriesFromExisting(records, STYLES, [["y0", "y1", "y2", "y3"]]);
    const relays = entries.filter((entry) => entry.relayEventId);
    expect(relays.map((entry) => entry.memberRecords[0]?.id)).toEqual(["x0", "y0"]);
  });

  it("toRelayLegRecordIds は leg_index 順に並べ、record_id が無いレグは null にする", () => {
    expect(
      toRelayLegRecordIds([
        {
          id: "relay-1",
          relay_record_legs: [
            { record_id: "c", leg_index: 2 },
            { record_id: "a", leg_index: 0 },
            { record_id: null, leg_index: 1 },
            { record_id: "d", leg_index: 3 },
          ],
        },
      ]),
    ).toEqual([["a", null, "c", "d"]]);
    expect(toRelayLegRecordIds(null)).toEqual([]);
  });
});
