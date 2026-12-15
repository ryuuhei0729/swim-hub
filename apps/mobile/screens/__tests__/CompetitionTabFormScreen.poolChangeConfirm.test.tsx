/**
 * CompetitionTabFormScreen — 長水路に変えたときの確認の件数 (Sprint Contract v2 D3 / QA 指摘 Low、2026-12-15)
 *
 * 長水路では 25m と 100m 個人メドレーを行わない。短水路でそれらを選んでから長水路に変えると、
 * 「長水路では行わない種目 (…) が{count}件あります」と確認する (forms.competition.poolChangeClearStylesConfirm)。
 *
 * QA の iOS 実機確認 (2026-12-15) で、エントリーで 1 種目 (25m 自由形) だけ選んだのに「2件」と出た。
 * エントリーの種目を選ぶと、ひも付いたレースレコード行 (未来の日付では画面に出ない) にも同じ種目が入り、
 * 両方を数えていたため。1 つのレースは 1 件と数える。
 *
 *   [PC-1] エントリーで 25m を 1 種目 → 1 件
 *   [PC-2] エントリーで 25m と 100m 個人メドレーの 2 種目 → 2 件
 *   [PC-3] OK で水路を変えると、その種目は未選択に戻る / キャンセルなら変えない
 *   [PC-4] 対照: 長水路でも行う種目だけなら確認を出さない
 *   [PC-5] 過去の日付で、レースレコードで 100m 個人メドレーを 1 種目 → 1 件
 *
 * モックは competitionTabFormScreenHarness が持つ (StyleChipSelector は候補ごとのボタン
 * `${testID}-option-${id}` と現在値 `${testID}-current`)。ハーネスの StyleChipSelector は poolType を見ずに
 * 全候補を出すので、長水路で候補が絞られることはここでは見ない (components/forms/__tests__/StyleChipSelector.test.tsx)。
 */
import "./competitionTabFormScreenHarness";
import React from "react";
import { act, configure, fireEvent, render, waitFor } from "@testing-library/react";
import { Alert, type AlertButton } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ja from "@apps/shared/messages/ja.json";
import {
  createWrapper,
  harness,
  resetCompetitionTabFormHarness,
  type HarnessStyle,
} from "./competitionTabFormScreenHarness";
import { CompetitionTabFormScreen } from "@/screens/CompetitionTabFormScreen";

configure({ testIdAttribute: "testID" });

// id は packages/shared/utils/bestTimeInputGrid.ts の INPUT_GRID_STYLES と同じ (長水路の判定はこの id で引く)
const STYLES: HarnessStyle[] = [
  { id: 1, name_jp: "25m自由形", name: "25m Freestyle", style: "Fr", distance: 25 },
  { id: 3, name_jp: "100m自由形", name: "100m Freestyle", style: "Fr", distance: 100 },
  { id: 20, name_jp: "100m個人メドレー", name: "100m IM", style: "IM", distance: 100 },
  { id: 21, name_jp: "200m個人メドレー", name: "200m IM", style: "IM", distance: 200 },
];

const FUTURE_DATE = "2099-06-01";
const PAST_DATE = "2026-11-30";

const form = (ja as unknown as { competition: { form: Record<string, string> } }).competition.form;
const confirmTemplate = (ja as unknown as { forms: { competition: { poolChangeClearStylesConfirm: string } } }).forms
  .competition.poolChangeClearStylesConfirm;
const confirmText = (count: number) => confirmTemplate.replace("{count}", String(count));

type Utils = ReturnType<typeof render>;

function renderScreen(params: Record<string, unknown>): Utils {
  harness.routeParams = params;
  return render(<CompetitionTabFormScreen />, { wrapper: createWrapper() });
}

/** 水路の確認の Alert (message が確認文の形のもの) */
function poolConfirmCalls() {
  const prefix = confirmTemplate.split("{count}")[0]!;
  return vi.mocked(Alert.alert).mock.calls.filter((c) => typeof c[1] === "string" && c[1].startsWith(prefix));
}

function pressAlertButton(call: unknown[], index: number) {
  const buttons = call[2] as AlertButton[] | undefined;
  act(() => {
    buttons?.[index]?.onPress?.();
  });
}

function openTab(utils: Utils, labelKey: "tabCompetition" | "tabEntry" | "tabRecord") {
  fireEvent.click(utils.getByText(form[labelKey]!));
}

function pressLongCourse(utils: Utils) {
  fireEvent.click(utils.getByText(form.poolTypeLong!));
}

beforeEach(() => {
  resetCompetitionTabFormHarness();
  harness.styles = STYLES;
  vi.mocked(Alert.alert).mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("長水路に変えるときの確認の件数", () => {
  async function renderFutureWithEntryStyles(styleIds: number[]) {
    const utils = renderScreen({ date: FUTURE_DATE, initialTab: "entry" });
    await waitFor(() => expect(utils.getByTestId("entry-style-1-option-1")).toBeTruthy());
    for (const [i, styleId] of styleIds.entries()) {
      if (i > 0) {
        fireEvent.click(utils.getByTestId("item-tab-add"));
        await waitFor(() => expect(utils.getByTestId(`item-tab-${i + 1}`)).toBeTruthy());
        fireEvent.click(utils.getByTestId(`item-tab-${i + 1}`));
      }
      await waitFor(() => expect(utils.getByTestId(`entry-style-${i + 1}-option-${styleId}`)).toBeTruthy());
      fireEvent.click(utils.getByTestId(`entry-style-${i + 1}-option-${styleId}`));
      await waitFor(() =>
        expect(utils.getByTestId(`entry-style-${i + 1}-current`).textContent).toBe(String(styleId)),
      );
    }
    openTab(utils, "tabCompetition");
    await waitFor(() => expect(utils.getByText(form.poolTypeLong!)).toBeTruthy());
    return utils;
  }

  it("[PC-1] エントリーで 25m を 1 種目だけ選んで長水路に変えると「1件」(ひも付いたレコード行を重ねて数えない)", async () => {
    const utils = await renderFutureWithEntryStyles([1]);
    pressLongCourse(utils);

    const calls = poolConfirmCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0]![1]).toBe(confirmText(1));
  });

  it("[PC-2] エントリーで 25m と 100m 個人メドレーの 2 種目なら「2件」", async () => {
    const utils = await renderFutureWithEntryStyles([1, 20]);
    pressLongCourse(utils);

    const calls = poolConfirmCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0]![1]).toBe(confirmText(2));
  });

  it("[PC-3] OK で長水路に変わり、その種目は未選択に戻る。キャンセルなら何も変えない", async () => {
    const utils = await renderFutureWithEntryStyles([1]);

    // キャンセル (先頭のボタン): 種目は残り、もう一度押すとまた確認が出る (= 水路は短水路のまま)
    pressLongCourse(utils);
    pressAlertButton(poolConfirmCalls()[0]!, 0);
    openTab(utils, "tabEntry");
    await waitFor(() => expect(utils.getByTestId("entry-style-1-current").textContent).toBe("1"));

    openTab(utils, "tabCompetition");
    await waitFor(() => expect(utils.getByText(form.poolTypeLong!)).toBeTruthy());
    pressLongCourse(utils);
    expect(poolConfirmCalls()).toHaveLength(2);

    // OK (最後のボタン)
    pressAlertButton(poolConfirmCalls()[1]!, 1);
    openTab(utils, "tabEntry");
    await waitFor(() => expect(utils.getByTestId("entry-style-1-current").textContent).toBe(""));
    // 長水路になったので、もう一度押しても確認は出ない
    openTab(utils, "tabCompetition");
    await waitFor(() => expect(utils.getByText(form.poolTypeLong!)).toBeTruthy());
    pressLongCourse(utils);
    expect(poolConfirmCalls()).toHaveLength(2);
  });

  it("[PC-4] 対照: 長水路でも行う種目 (100m 自由形) だけなら確認を出さずに変える", async () => {
    const utils = await renderFutureWithEntryStyles([3]);
    pressLongCourse(utils);

    expect(poolConfirmCalls()).toHaveLength(0);
    openTab(utils, "tabEntry");
    await waitFor(() => expect(utils.getByTestId("entry-style-1-current").textContent).toBe("3"));
  });

  it("[PC-5] 過去の日付で、レースレコードで 100m 個人メドレーを 1 種目選んで長水路に変えると「1件」", async () => {
    const utils = renderScreen({ date: PAST_DATE, initialTab: "record" });
    await waitFor(() => expect(utils.getByTestId("record-style-1-option-20")).toBeTruthy());
    fireEvent.click(utils.getByTestId("record-style-1-option-20"));
    await waitFor(() => expect(utils.getByTestId("record-style-1-current").textContent).toBe("20"));

    openTab(utils, "tabCompetition");
    await waitFor(() => expect(utils.getByText(form.poolTypeLong!)).toBeTruthy());
    pressLongCourse(utils);

    const calls = poolConfirmCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0]![1]).toBe(confirmText(1));
  });
});
