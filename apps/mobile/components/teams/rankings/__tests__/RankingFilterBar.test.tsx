/**
 * RankingFilterBar (mobile) — 絞り込みのスイッチ + 「詳細」シート
 *
 * 対象: apps/mobile/components/teams/rankings/RankingFilterBar.tsx (+ SegmentedSwitch.tsx)
 *
 * 旧 `RankingFilterSheet.test.tsx` (下からのシートで draft を編集し「適用」で渡す方式) の
 * 観点のうち、新しい部品に移るものをここで見る。
 *
 *   [FB-01] 性別・水路・種目・距離は常に見え、期間・対象・集計は「詳細」シートの中
 *   [V-M11] 選択肢の網羅と並び (種目 canonical 5 + リレー2 / 長水路で 25m 無し /
 *           水路 = 短水路→長水路 / 性別 = 男子→女子 / 対象 = 狭い→広い / 期間 = 渡された順)
 *   [V-M10'] 押したらすぐ onChange (旧: draft → 適用)。1回押すと1回、全軸を持った state が渡る
 *   [V-M12] 種目を変えると同距離を維持し、無ければその種目の最短距離へ
 *   [V-M13] 単一選択: 選択中を押しても onChange しない / 各グループでちょうど1つ選ばれている
 *   [V-M14] allCompetitions の注意書き (シート内) / 期間の年度注記 (shouldShowFiscalYearNote)
 *   [V-M16] 種目は1つの radiogroup に7択。リレーでは 対象・集計 が同時に消え、期間は残る
 *   [V-P2-72] 長水路で距離を1つも持たない種目のスイッチを出さない (水路を押すとその場で増減)
 *   [FB-POOL] 水路を変えたら 25m を落とす正規化 (resolvePoolTypeChange を通っている)
 *   [FB-MORE] 「詳細」ボタンには「詳細条件」の文字を出さず、今の値だけを出す
 *
 * 旧テストから**仕様ごと消えた**観点 (ここでは検証しない):
 *   - [V-M10] 「チップを押しただけでは onApply が呼ばれない」 → 押したら即反映が新仕様 (反転)
 *   - [V-M15] キャンセル / 開き直すと draft が作り直される / 開いている間に親が再レンダーしても
 *     draft を巻き戻さない → draft を持たない (props の filterState をそのまま表示する) ので対象が無い
 *   - [V-M16] 「種目の行 View が2本」 → 1行の横スクロールに変わった。リレーの前に区切り線が入ること
 *     で置き換える
 *   - 「visible=false のときはチップを描画しない」 → スイッチは常時表示。シートの開閉で置き換える
 *
 * トートロジー防止: 期待値は shared の定数・関数の出力から作らず、リテラルで直書きする。
 *
 * ⚠️ RN モックの事情:
 *   - Pressable / View の `testID` は DOM 属性 `testid` になる (data-testid ではない) ので
 *     `getByTestId` は使えない。属性セレクタで引く
 *   - `accessibilityState` は DOM に出ない。選択中はインライン style の
 *     `itemSelected.backgroundColor` (#FFFFFF) で判定する
 */

import React, { useState } from "react";
import { describe, it, expect, vi } from "vitest";
import type { Mock } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { RankingFilterBar } from "../RankingFilterBar";
import { buildRankingStyleGroups } from "@apps/shared/utils/rankingStyleAxis";
import type { RankingStyleGroup } from "@apps/shared/utils/rankingStyleAxis";
import type { Style, SwimStyle } from "@apps/shared/types";
import type {
  RankingFilterState,
  RankingPeriodChoice,
} from "@apps/shared/utils/rankingEventAxis";
import jaMessages from "../../../../../../packages/shared/messages/ja.json";

const ranking = jaMessages.teams.ranking;

// ローカル実 DB の public.styles 22 行 (実測値)
const RAW_STYLES: ReadonlyArray<[number, string, number]> = [
  [1, "Fr", 25], [2, "Fr", 50], [3, "Fr", 100], [4, "Fr", 200], [5, "Fr", 400], [6, "Fr", 800],
  [7, "Fr", 1500], [8, "Br", 25], [9, "Br", 50], [10, "Br", 100], [11, "Br", 200], [12, "Ba", 25],
  [13, "Ba", 50], [14, "Ba", 100], [15, "Ba", 200], [16, "Fly", 25], [17, "Fly", 50],
  [18, "Fly", 100], [19, "Fly", 200], [20, "IM", 100], [21, "IM", 200], [22, "IM", 400],
];
const STYLE_ROWS: Style[] = RAW_STYLES.map(([id, style, distance]) => ({
  id,
  name: `db-name-${id}`,
  name_jp: `db-name-jp-${id}`,
  style: style as SwimStyle,
  distance,
}));
const STYLE_GROUPS = buildRankingStyleGroups(STYLE_ROWS);

/** 既定値はリテラルで書く (`buildDefaultRankingFilterState` の出力を fixture にしない) */
function filterState(overrides: Partial<RankingFilterState> = {}): RankingFilterState {
  return {
    event: { mode: "individual", style: "Fr" },
    distance: 50,
    poolType: 1,
    genderCategory: "male",
    scope: "teamCompetitions",
    period: { kind: "allTime" },
    aggregation: "personalBest",
    ...overrides,
  };
}

/** 期間の選択肢 (通算 + 3年度 + 以前)。`buildRankingPeriodChoices()` の出力は使わない */
const PERIOD_CHOICES: RankingPeriodChoice[] = [
  { value: "allTime", period: { kind: "allTime" } },
  { value: "fy:2026", period: { kind: "fiscalYear", year: 2026 } },
  { value: "fy:2025", period: { kind: "fiscalYear", year: 2025 } },
  { value: "fy:2024", period: { kind: "fiscalYear", year: 2024 } },
  { value: "fyle:2023", period: { kind: "fiscalYearOrEarlier", year: 2023 } },
];

/**
 * 親 (TeamRankings) と同じく state を1本持ち、onChange をそのまま書き戻す。
 * `onChange` のスパイで「何がいつ渡ったか」を、DOM で「書き戻した結果どう見えるか」を見る。
 */
function renderBar(
  options: { state?: RankingFilterState; groups?: readonly RankingStyleGroup[]; onChange?: Mock } = {},
) {
  const onChange: Mock = options.onChange ?? vi.fn();
  function Harness() {
    const [state, setState] = useState(options.state ?? filterState());
    return (
      <RankingFilterBar
        filterState={state}
        styleGroups={options.groups ?? STYLE_GROUPS}
        periodChoices={PERIOD_CHOICES}
        onChange={(next) => {
          onChange(next);
          setState(next);
        }}
      />
    );
  }
  const result = render(<Harness />);
  return { ...result, onChange };
}

// ---------------------------------------------------------------------------
// DOM ヘルパ (testID は DOM 属性 `testid`)
// ---------------------------------------------------------------------------
type Group = "gender" | "pool-type" | "event" | "distance" | "period" | "scope" | "aggregation";

const byTid = (id: string) => document.querySelector<HTMLElement>(`[testid="${id}"]`);
function getTid(id: string): HTMLElement {
  const el = byTid(id);
  if (!el) throw new Error(`testid="${id}" が見つからない`);
  return el;
}
const optionsOf = (group: Group) =>
  Array.from(
    document.querySelectorAll<HTMLElement>(`[testid^="team-rankings-${group}-option-"]`),
  );
const labelsOf = (group: Group) => optionsOf(group).map((node) => node.textContent ?? "");
const option = (group: Group, value: string | number) =>
  getTid(`team-rankings-${group}-option-${value}`);
const SELECTED_BG = "rgb(255, 255, 255)"; // SegmentedSwitch の itemSelected (#FFFFFF)
const isSelected = (node: HTMLElement) => node.style.backgroundColor === SELECTED_BG;
const selectedLabelsOf = (group: Group) =>
  optionsOf(group)
    .filter(isSelected)
    .map((node) => node.textContent ?? "");

const moreToggle = () => getTid("team-rankings-more-filters-toggle");
const openMore = () => fireEvent.click(moreToggle());
const closeMore = () => fireEvent.click(getTid("team-rankings-more-filters-close"));

const ALL_COMPETITIONS_NOTE = ranking.scope.allCompetitionsNote;
const FISCAL_YEAR_NOTE = ranking.period.fiscalYearNote;

describe("RankingFilterBar (mobile)", () => {
  // -------------------------------------------------------------------------
  // [FB-01] 常に見える軸と、詳細シートにしまう軸
  // -------------------------------------------------------------------------
  describe("[FB-01] 見える場所", () => {
    it("性別・水路・種目・距離のスイッチは常に見え、期間・対象・集計はシートを開くまで出ない", () => {
      renderBar();

      for (const group of ["gender", "pool-type", "event", "distance"] as const) {
        expect(byTid(`team-rankings-${group}`), group).not.toBeNull();
      }
      for (const group of ["period", "scope", "aggregation"] as const) {
        expect(byTid(`team-rankings-${group}`), group).toBeNull();
      }
    });

    it("詳細ボタンを押すとシートに 期間・対象・集計 が出て、閉じるボタンで閉じる", () => {
      renderBar();

      openMore();
      for (const group of ["period", "scope", "aggregation"] as const) {
        expect(byTid(`team-rankings-${group}`), group).not.toBeNull();
      }

      closeMore();
      for (const group of ["period", "scope", "aggregation"] as const) {
        expect(byTid(`team-rankings-${group}`), group).toBeNull();
      }
    });

    it("スイッチは radiogroup / 選択肢は radio (読み上げでグループとして伝わる)", () => {
      renderBar();
      openMore();

      for (const group of [
        "gender",
        "pool-type",
        "event",
        "distance",
        "period",
        "scope",
        "aggregation",
      ] as const) {
        expect(getTid(`team-rankings-${group}`).getAttribute("accessibilityrole"), group).toBe(
          "radiogroup",
        );
        for (const node of optionsOf(group)) {
          expect(node.getAttribute("accessibilityrole"), `${group}: ${node.textContent}`).toBe(
            "radio",
          );
        }
      }
    });
  });

  // -------------------------------------------------------------------------
  // [V-M11] 選択肢の網羅と並び
  // -------------------------------------------------------------------------
  describe("[V-M11] 選択肢と並び", () => {
    it("種目は canonical 5 種目 → フリーリレー → メドレーリレー の7択", () => {
      renderBar();

      expect(labelsOf("event")).toEqual([
        "自由形",
        "平泳ぎ",
        "背泳ぎ",
        "バタフライ",
        "個人メドレー",
        "フリーリレー",
        "メドレーリレー",
      ]);
    });

    it("🚨 長水路 (既定) の自由形の距離は 6 件で 25m を含まない (1500m は落とさない)", () => {
      renderBar();

      expect(labelsOf("distance")).toEqual(["50m", "100m", "200m", "400m", "800m", "1500m"]);
    });

    it("短水路では自由形に 25m が出る (25m を持つ種目を落としていない)", () => {
      renderBar({ state: filterState({ poolType: 0 }) });

      expect(labelsOf("distance")).toEqual([
        "25m",
        "50m",
        "100m",
        "200m",
        "400m",
        "800m",
        "1500m",
      ]);
    });

    it("個人メドレーに切り替えると距離は 100m / 200m / 400m の3件", () => {
      renderBar();

      fireEvent.click(option("event", "IM"));

      expect(labelsOf("distance")).toEqual(["100m", "200m", "400m"]);
    });

    it("水路は 短水路 → 長水路 の順で、既定の選択は長水路 (先頭 = 既定ではない)", () => {
      renderBar();

      expect(labelsOf("pool-type")).toEqual(["短水路", "長水路"]);
      expect(isSelected(option("pool-type", 1))).toBe(true);
      expect(isSelected(option("pool-type", 0))).toBe(false);
    });

    it("個人種目の性別は 男子 → 女子 の2択 (「男女すべて」「混合」は出ない)", () => {
      renderBar();

      expect(labelsOf("gender")).toEqual(["男子", "女子"]);
    });

    it("対象は チームの大会 → すべての大会、集計は 各自のベスト → 全レース", () => {
      renderBar();
      openMore();

      expect(labelsOf("scope")).toEqual(["チームの大会", "すべての大会"]);
      expect(labelsOf("aggregation")).toEqual(["各自のベスト", "全レース"]);
    });

    it("期間は渡された periodChoices の順 (通算 → 新しい年度 → 古い年度 → 以前)", () => {
      renderBar();
      openMore();

      expect(labelsOf("period")).toEqual([
        "通算",
        "2026年度",
        "2025年度",
        "2024年度",
        "2023年度以前",
      ]);
    });
  });

  // -------------------------------------------------------------------------
  // [V-M10'] 押したらすぐ反映 (旧: draft → 適用)
  // -------------------------------------------------------------------------
  describe("[V-M10'] 押したらすぐ onChange", () => {
    it("水路を押すと1回だけ onChange が呼ばれ、他の軸はそのまま持ち越される", () => {
      const { onChange } = renderBar();

      fireEvent.click(option("pool-type", 0));

      expect(onChange).toHaveBeenCalledTimes(1);
      // 厳密一致: 余計な軸が増えたり、触っていない軸が落ちたりしたら赤くなる
      expect(onChange).toHaveBeenCalledWith({
        event: { mode: "individual", style: "Fr" },
        distance: 50,
        poolType: 0,
        genderCategory: "male",
        scope: "teamCompetitions",
        period: { kind: "allTime" },
        aggregation: "personalBest",
      });
    });

    it("性別・種目・距離・対象・集計・期間も押すたびに1回ずつ反映され、最後の state に全部が残る", () => {
      const { onChange } = renderBar();

      fireEvent.click(option("gender", "female"));
      fireEvent.click(option("event", "Br"));
      fireEvent.click(option("distance", 100));
      openMore();
      fireEvent.click(option("scope", "allCompetitions"));
      fireEvent.click(option("aggregation", "allRaces"));
      fireEvent.click(option("period", "fy:2025"));

      expect(onChange).toHaveBeenCalledTimes(6);
      expect(onChange.mock.calls.at(-1)?.[0]).toEqual({
        event: { mode: "individual", style: "Br" },
        distance: 100,
        poolType: 1,
        genderCategory: "female",
        scope: "allCompetitions",
        period: { kind: "fiscalYear", year: 2025 },
        aggregation: "allRaces",
      });
    });

    it("「以前」バケットを選ぶと fiscalYearOrEarlier が渡る", () => {
      const { onChange } = renderBar();
      openMore();

      fireEvent.click(option("period", "fyle:2023"));

      expect(onChange.mock.calls[0]?.[0]).toMatchObject({
        period: { kind: "fiscalYearOrEarlier", year: 2023 },
      });
    });

    it("シートの中で選んでもシートは開いたまま (適用ボタンは無い)", () => {
      renderBar();
      openMore();

      fireEvent.click(option("aggregation", "allRaces"));

      expect(byTid("team-rankings-aggregation")).not.toBeNull();
      expect(screen.queryByRole("button", { name: jaMessages.common.bottomSheet.apply })).toBeNull();
      expect(isSelected(option("aggregation", "allRaces"))).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // [V-M12] 種目変更時の距離の引き継ぎ
  // -------------------------------------------------------------------------
  describe("[V-M12] 種目を変えたときの距離", () => {
    it("自由形 400m → 平泳ぎ: 400m が無いので長水路の最短 50m になる", () => {
      const { onChange } = renderBar({ state: filterState({ distance: 400 }) });

      fireEvent.click(option("event", "Br"));

      expect(onChange.mock.calls[0]?.[0]).toMatchObject({
        event: { mode: "individual", style: "Br" },
        distance: 50,
      });
      expect(selectedLabelsOf("distance")).toEqual(["50m"]);
    });

    it("自由形 200m → 背泳ぎ: 同距離 200m を維持する", () => {
      const { onChange } = renderBar({ state: filterState({ distance: 200 }) });

      fireEvent.click(option("event", "Ba"));

      expect(onChange.mock.calls[0]?.[0]).toMatchObject({
        event: { mode: "individual", style: "Ba" },
        distance: 200,
      });
    });

    it("距離を押すと同じ種目のまま距離だけ変わる (自由形 1500m)", () => {
      const { onChange } = renderBar();

      fireEvent.click(option("distance", 1500));

      expect(onChange.mock.calls[0]?.[0]).toMatchObject({
        event: { mode: "individual", style: "Fr" },
        distance: 1500,
      });
    });
  });

  // -------------------------------------------------------------------------
  // [FB-POOL] 水路を変えたら 25m を落とす正規化
  // -------------------------------------------------------------------------
  describe("[FB-POOL] 水路変更の正規化", () => {
    it("🚨 短水路 25m 自由形 → 長水路: 距離が 50m に丸まる (選べない 25m を残さない)", () => {
      const { onChange } = renderBar({ state: filterState({ poolType: 0, distance: 25 }) });
      expect(selectedLabelsOf("distance")).toEqual(["25m"]);

      fireEvent.click(option("pool-type", 1));

      expect(onChange.mock.calls[0]?.[0]).toMatchObject({
        event: { mode: "individual", style: "Fr" },
        poolType: 1,
        distance: 50,
      });
      // 画面でも 25m の選択肢は消え、50m が選ばれている
      expect(byTid("team-rankings-distance-option-25")).toBeNull();
      expect(selectedLabelsOf("distance")).toEqual(["50m"]);
    });

    it("長水路でも選べる距離 (100m) は水路を変えても維持する", () => {
      const { onChange } = renderBar({ state: filterState({ poolType: 0, distance: 100 }) });

      fireEvent.click(option("pool-type", 1));

      expect(onChange.mock.calls[0]?.[0]).toMatchObject({ poolType: 1, distance: 100 });
    });

    it("🚨 25m しか無い種目を選んだまま長水路にすると、種目ごと既定 (自由形 50m) に倒れる", () => {
      const ONLY_25_FLY: RankingStyleGroup[] = [
        { style: "Fr", distances: [{ distance: 50, styleId: 2 }, { distance: 100, styleId: 3 }] },
        { style: "Fly", distances: [{ distance: 25, styleId: 17 }] },
      ];
      const { onChange } = renderBar({
        groups: ONLY_25_FLY,
        state: filterState({ event: { mode: "individual", style: "Fly" }, poolType: 0, distance: 25 }),
      });

      fireEvent.click(option("pool-type", 1));

      // 押しても何も起きない行き止まりにならない (onChange が呼ばれる)
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange.mock.calls[0]?.[0]).toMatchObject({
        event: { mode: "individual", style: "Fr" },
        poolType: 1,
        distance: 50,
      });
    });
  });

  // -------------------------------------------------------------------------
  // [V-M13] 単一選択の維持
  // -------------------------------------------------------------------------
  describe("[V-M13] 単一選択", () => {
    it("選択中の選択肢を押しても onChange せず、選択も外れない", () => {
      const { onChange } = renderBar();

      fireEvent.click(option("pool-type", 1));
      fireEvent.click(option("event", "Fr"));
      fireEvent.click(option("distance", 50));
      fireEvent.click(option("gender", "male"));

      expect(onChange).not.toHaveBeenCalled();
      expect(isSelected(option("pool-type", 1))).toBe(true);
    });

    it("各グループで選択中はちょうど1つ (既定)", () => {
      renderBar();
      openMore();

      const groups: Group[] = [
        "gender",
        "pool-type",
        "event",
        "distance",
        "period",
        "scope",
        "aggregation",
      ];
      expect(groups.map((group) => selectedLabelsOf(group))).toEqual([
        ["男子"],
        ["長水路"],
        ["自由形"],
        ["50m"],
        ["通算"],
        ["チームの大会"],
        ["各自のベスト"],
      ]);
    });

    it("条件を変えても各グループの選択はちょうど1つのまま", () => {
      renderBar();

      fireEvent.click(option("event", "IM"));
      fireEvent.click(option("gender", "female"));
      openMore();
      fireEvent.click(option("scope", "allCompetitions"));
      fireEvent.click(option("period", "fy:2025"));
      fireEvent.click(option("aggregation", "allRaces"));

      const groups: Group[] = [
        "gender",
        "pool-type",
        "event",
        "distance",
        "period",
        "scope",
        "aggregation",
      ];
      expect(groups.map((group) => selectedLabelsOf(group))).toEqual([
        ["女子"],
        ["長水路"],
        ["個人メドレー"],
        ["100m"],
        ["2025年度"],
        ["すべての大会"],
        ["全レース"],
      ]);
    });

    it("🚨 個人種目で genderCategory が mixed のままでも、表示は男子に正規化される", () => {
      // TeamRankings は state を mixed のまま持ちうる (リレー→個人の往復は resolveRankingEventChange
      // が正規化するが、表示も toIndividualGender を通すことで「どれも選ばれていない」を作らない)
      renderBar({ state: filterState({ genderCategory: "mixed" }) });

      expect(selectedLabelsOf("gender")).toEqual(["男子"]);
    });
  });

  // -------------------------------------------------------------------------
  // [V-M14] 注意書き
  // -------------------------------------------------------------------------
  describe("[V-M14] シート内の注意書き", () => {
    it("すべての大会を選ぶと注意書きが出て、チームの大会に戻すと消える", () => {
      renderBar();
      openMore();
      expect(screen.queryByText(ALL_COMPETITIONS_NOTE)).toBeNull();

      fireEvent.click(option("scope", "allCompetitions"));
      expect(screen.getByText(ALL_COMPETITIONS_NOTE)).toBeTruthy();

      fireEvent.click(option("scope", "teamCompetitions"));
      expect(screen.queryByText(ALL_COMPETITIONS_NOTE)).toBeNull();
    });

    // shouldShowFiscalYearNote の4状態 (個人 + allCompetitions + 年度 だけで出る)
    it.each([
      ["個人 + すべての大会 + 年度", filterState({ scope: "allCompetitions", period: { kind: "fiscalYear", year: 2025 } }), true],
      ["個人 + すべての大会 + 以前", filterState({ scope: "allCompetitions", period: { kind: "fiscalYearOrEarlier", year: 2023 } }), true],
      ["個人 + チームの大会 + 年度", filterState({ scope: "teamCompetitions", period: { kind: "fiscalYear", year: 2025 } }), false],
      ["個人 + すべての大会 + 通算", filterState({ scope: "allCompetitions", period: { kind: "allTime" } }), false],
      [
        "リレー + すべての大会 (state に残っている) + 年度",
        filterState({
          event: { mode: "relay", relayKind: "free" },
          distance: 100,
          scope: "allCompetitions",
          period: { kind: "fiscalYear", year: 2025 },
        }),
        false,
      ],
    ] as const)("期間の年度注記: %s → %s", (_label, state, expected) => {
      renderBar({ state });
      openMore();

      expect(screen.queryByText(FISCAL_YEAR_NOTE) !== null).toBe(expected);
    });

    it("期間を年度に変えたその場で年度注記が出て、通算に戻すと消える (適用済み state で判定)", () => {
      renderBar({ state: filterState({ scope: "allCompetitions" }) });
      openMore();
      expect(screen.queryByText(FISCAL_YEAR_NOTE)).toBeNull();

      fireEvent.click(option("period", "fy:2026"));
      expect(screen.getByText(FISCAL_YEAR_NOTE)).toBeTruthy();

      fireEvent.click(option("period", "allTime"));
      expect(screen.queryByText(FISCAL_YEAR_NOTE)).toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  // [V-M16] 種目の radiogroup / リレーでの見え方
  // -------------------------------------------------------------------------
  describe("[V-M16] 種目のグループとリレー", () => {
    it("🚨 種目は radiogroup 1つに7択 (個人とリレーで割っていない)", () => {
      renderBar();

      const eventGroup = getTid("team-rankings-event");
      expect(eventGroup.querySelectorAll('[accessibilityrole="radiogroup"]')).toHaveLength(0);
      expect(eventGroup.querySelectorAll('[accessibilityrole="radio"]')).toHaveLength(7);
    });

    it("リレーの前にだけ区切り線が入る (個人 | リレー)", () => {
      renderBar();

      const children = Array.from(getTid("team-rankings-event").children);
      const separatorIndexes = children
        .map((node, index) => (node.getAttribute("accessibilityrole") === "radio" ? -1 : index))
        .filter((index) => index >= 0);
      expect(separatorIndexes).toHaveLength(1);
      // 区切りの直後がフリーリレー、直前が個人メドレー
      const at = separatorIndexes[0]!;
      expect(children[at - 1]?.textContent).toBe("個人メドレー");
      expect(children[at + 1]?.textContent).toBe("フリーリレー");
    });

    it("🚨 リレーでは 対象 と 集計 が同時に消え、期間は残る", () => {
      renderBar({ state: filterState({ event: { mode: "relay", relayKind: "free" }, distance: 100 }) });
      openMore();

      expect(byTid("team-rankings-scope")).toBeNull();
      expect(byTid("team-rankings-aggregation")).toBeNull();
      expect(screen.queryByText("すべての大会")).toBeNull();
      expect(screen.queryByText("各自のベスト")).toBeNull();
      expect(labelsOf("period")).toEqual([
        "通算",
        "2026年度",
        "2025年度",
        "2024年度",
        "2023年度以前",
      ]);
    });

    it("リレーでは性別が 男子 / 女子 / 混合 の3択、距離は「100m × 4」の形", () => {
      renderBar({ state: filterState({ event: { mode: "relay", relayKind: "free" }, distance: 100 }) });

      expect(labelsOf("gender")).toEqual(["男子", "女子", "混合"]);
      const legLabel = (distance: number) =>
        ranking.relay.legDistanceOption
          .replace("{distance}", String(distance))
          .replace("{legCount}", "4");
      // 長水路では 25m × 4 は無い ([V-P2-61])
      expect(labelsOf("distance")).toEqual([legLabel(50), legLabel(100), legLabel(200)]);
    });

    it("メドレーリレーに切り替えると 200m × 4 が消える", () => {
      renderBar({ state: filterState({ event: { mode: "relay", relayKind: "free" }, distance: 100 }) });
      expect(byTid("team-rankings-distance-option-200")).not.toBeNull();

      fireEvent.click(option("event", "relay:medley"));

      expect(byTid("team-rankings-distance-option-200")).toBeNull();
      expect(byTid("team-rankings-distance-option-50")).not.toBeNull();
      expect(byTid("team-rankings-distance-option-100")).not.toBeNull();
    });

    it("🚨 リレーで混合を選んだまま個人種目へ戻すと、渡る state の性別は男子になる", () => {
      const { onChange } = renderBar({
        state: filterState({ event: { mode: "relay", relayKind: "free" }, distance: 100 }),
      });

      fireEvent.click(option("gender", "mixed"));
      expect(onChange.mock.calls.at(-1)?.[0]).toMatchObject({ genderCategory: "mixed" });

      fireEvent.click(option("event", "Fr"));
      expect(onChange.mock.calls.at(-1)?.[0]).toMatchObject({
        event: { mode: "individual", style: "Fr" },
        genderCategory: "male",
      });
      expect(labelsOf("gender")).toEqual(["男子", "女子"]);
      expect(selectedLabelsOf("gender")).toEqual(["男子"]);
    });

    it("🚨 styles マスターが空でもリレーの選択肢だけで成立し、他の軸も操作できる", () => {
      const { onChange } = renderBar({
        groups: [],
        state: filterState({ event: { mode: "relay", relayKind: "free" }, distance: 100 }),
      });

      expect(labelsOf("event")).toEqual(["フリーリレー", "メドレーリレー"]);
      // 個人種目が無いときはリレーの前に区切り線を描かない
      expect(
        Array.from(getTid("team-rankings-event").children).every(
          (node) => node.getAttribute("accessibilityrole") === "radio",
        ),
      ).toBe(true);

      fireEvent.click(option("pool-type", 0));
      expect(onChange.mock.calls[0]?.[0]).toMatchObject({
        event: { mode: "relay", relayKind: "free" },
        poolType: 0,
      });
    });

    it("styles が正常なときは個人種目の選択肢が出る (上の項目がトートロジーでない)", () => {
      renderBar();

      expect(byTid("team-rankings-event-option-Fr")).not.toBeNull();
      expect(byTid("team-rankings-event-option-IM")).not.toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  // [V-P2-72] 長水路で距離を1つも持たない種目のスイッチを出さない
  // (web の RankingFiltersHandlerGuards.test.tsx と同じフィクスチャ)
  // -------------------------------------------------------------------------
  describe("[V-P2-72] 長水路で 25m しか持たない種目を出さない", () => {
    const ONLY_25_FLY: RankingStyleGroup[] = [
      { style: "Fr", distances: [{ distance: 50, styleId: 2 }, { distance: 100, styleId: 3 }] },
      { style: "Ba", distances: [{ distance: 25, styleId: 13 }, { distance: 50, styleId: 14 }] },
      { style: "Fly", distances: [{ distance: 25, styleId: 17 }] },
    ];

    it("🚨 長水路ではバタフライが出ず、背泳ぎ (25m と 50m を持つ) は残る", () => {
      renderBar({ groups: ONLY_25_FLY, state: filterState({ poolType: 1, distance: 50 }) });

      expect(labelsOf("event")).toEqual(["自由形", "背泳ぎ", "フリーリレー", "メドレーリレー"]);
    });

    it("🚨 短水路ではバタフライが出る (水路が理由であることの対照)", () => {
      renderBar({ groups: ONLY_25_FLY, state: filterState({ poolType: 0, distance: 25 }) });

      expect(byTid("team-rankings-event-option-Fly")).not.toBeNull();
    });

    it("🚨 水路を押すとその場でバタフライが消え、戻すと復活する", () => {
      renderBar({ groups: ONLY_25_FLY, state: filterState({ poolType: 0, distance: 50 }) });
      expect(byTid("team-rankings-event-option-Fly")).not.toBeNull();

      fireEvent.click(option("pool-type", 1));
      expect(byTid("team-rankings-event-option-Fly")).toBeNull();

      fireEvent.click(option("pool-type", 0));
      expect(byTid("team-rankings-event-option-Fly")).not.toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  // [FB-MORE] 「詳細」ボタンの表示
  // -------------------------------------------------------------------------
  describe("[FB-MORE] 詳細ボタン", () => {
    it("🚨 画面には「詳細条件」の文字を出さず、今の値 (期間 · 対象 · 集計) だけを出す", () => {
      renderBar();

      expect(moreToggle().textContent).toBe("通算 · チームの大会 · 各自のベスト");
      expect(moreToggle().textContent).not.toContain(ranking.filter.more);
    });

    it("読み上げ用のラベルは「詳細条件: 今の値」", () => {
      renderBar();

      expect(moreToggle().getAttribute("accessibilitylabel")).toBe(
        `${ranking.filter.more}: 通算 · チームの大会 · 各自のベスト`,
      );
    });

    it("シートで選んだ値がその場でボタンに出る (年度・すべての大会・全レース)", () => {
      renderBar();
      openMore();

      fireEvent.click(option("period", "fy:2025"));
      fireEvent.click(option("scope", "allCompetitions"));
      fireEvent.click(option("aggregation", "allRaces"));

      expect(moreToggle().textContent).toBe("2025年度 · すべての大会 · 全レース");
    });

    it("🚨 リレーでは期間だけを出す (対象・集計はリレーの軸ではない)", () => {
      renderBar({
        state: filterState({
          event: { mode: "relay", relayKind: "free" },
          distance: 100,
          scope: "allCompetitions",
          aggregation: "allRaces",
        }),
      });

      expect(moreToggle().textContent).toBe("通算");
      expect(moreToggle().getAttribute("accessibilitylabel")).toBe(`${ranking.filter.more}: 通算`);
    });
  });
});

// ---------------------------------------------------------------------------
// [FB-ORDER] 絞り込みの並び (Reviewer 指摘: testID で引くテストだけだと並べ替えても通る)
//   性別 → 水路 → 種目 → 距離 → [詳細シート: 期間 → 対象 → 集計]
//   対象・集計は個人種目だけの軸なので末尾に隣接させ、リレーでは2つ一緒に消える (web と同じ順)
// ---------------------------------------------------------------------------
describe("[FB-ORDER] 絞り込みの並び", () => {
  const GROUP_IDS = [
    "team-rankings-gender",
    "team-rankings-pool-type",
    "team-rankings-event",
    "team-rankings-distance",
    "team-rankings-period",
    "team-rankings-scope",
    "team-rankings-aggregation",
  ];
  /** DOM 上に出ている絞り込みグループ (radiogroup) の testid を、画面の並び順で返す */
  const renderedGroups = () =>
    Array.from(document.querySelectorAll<HTMLElement>("[testid]"))
      .map((el) => el.getAttribute("testid") ?? "")
      .filter((id) => GROUP_IDS.includes(id));

  it("個人種目: 性別 → 水路 → 種目 → 距離 → 期間 → 対象 → 集計", () => {
    renderBar();
    fireEvent.click(getTid("team-rankings-more-filters-toggle"));
    expect(renderedGroups()).toEqual(GROUP_IDS);
  });

  it("リレー: 対象・集計が一緒に消え、残りの並びは変わらない", () => {
    renderBar({
      state: filterState({
        event: { mode: "relay", relayKind: "free" },
        genderCategory: "male",
        distance: 50,
      }),
    });
    fireEvent.click(getTid("team-rankings-more-filters-toggle"));
    expect(renderedGroups()).toEqual(GROUP_IDS.slice(0, 5));
  });
});

// ---------------------------------------------------------------------------
// [FB-RAISED] ランキングのスイッチは「選択中を白く浮かせる」(raised) のまま
//   SegmentedSwitch を共通部品に移し、距離・種目のスイッチ用に appearance="primary"
//   (青地に白) を足した。ランキング側は appearance を渡さず既定の raised を使う。
//   既定が primary に変わる・RankingFilterBar が primary を渡す、のどちらでもここが赤になる
// ---------------------------------------------------------------------------
describe("[FB-RAISED] ランキングのスイッチは白く浮かせる見た目のまま", () => {
  const ALL_GROUPS: Group[] = [
    "gender",
    "pool-type",
    "event",
    "distance",
    "period",
    "scope",
    "aggregation",
  ];
  const PRIMARY_BLUE = "rgb(37, 99, 235)"; // 距離・種目スイッチの選択中 (#2563EB)

  it("全グループで選択中は白 (#FFFFFF)、どの選択肢も青地ではない", () => {
    renderBar();
    openMore();

    for (const group of ALL_GROUPS) {
      const nodes = optionsOf(group);
      expect(nodes.length, group).toBeGreaterThan(0);
      expect(nodes.filter(isSelected), group).toHaveLength(1);
      for (const node of nodes) {
        expect(node.style.backgroundColor, `${group}: ${node.textContent}`).not.toBe(PRIMARY_BLUE);
      }
    }
  });

  it("選択を変えても青にならない (押した後の選択中も白)", () => {
    renderBar();
    fireEvent.click(option("event", "Ba"));
    fireEvent.click(option("pool-type", 0));

    for (const group of ["event", "pool-type", "distance"] as const) {
      const selected = optionsOf(group).filter(isSelected);
      expect(selected, group).toHaveLength(1);
      expect(selected[0]!.style.backgroundColor, group).toBe("rgb(255, 255, 255)");
    }
    expect(
      ALL_GROUPS.flatMap((g) => optionsOf(g)).some(
        (n) => n.style.backgroundColor === PRIMARY_BLUE,
      ),
    ).toBe(false);
  });
});
