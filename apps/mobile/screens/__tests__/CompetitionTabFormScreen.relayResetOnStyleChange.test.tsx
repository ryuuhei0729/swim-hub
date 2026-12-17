/**
 * CompetitionTabFormScreen — リレー (引き継ぎ) をオンにした行の種目を、引き継ぎの無い種目に変えたら is_relaying を戻す (CMP-18)
 *
 * 回帰テストの NG: 50m 自由形でリレーをオンにしてから 100m 背泳ぎに変えると、トグルは見えなくなるのに
 * is_relaying=true のまま保存され、「R」が付いた。引き継ぎの無い種目 (背泳ぎ・個人メドレー・200m 以上の
 * 自由形以外・400m 以上の自由形) に変えたら false に戻す。水路を変えて種目が未選択に戻るときも false に戻す。
 *
 * 引き継ぎの可否は components/besttime/styleOptions の静的な id で引くので、harness.styles の id もそれに合わせる。
 * リレーのトグル (Switch) は共有モックで button になり、data-value に今の値が出る。
 * モックは competitionTabFormScreenHarness が持つ。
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

// id は components/besttime/styleOptions の STYLES と同じ (引き継ぎの可否・長水路の判定はこの id で引く)
const STYLES: HarnessStyle[] = [
  { id: 1, name_jp: "25m自由形", name: "25m Freestyle", style: "Fr", distance: 25 },
  { id: 2, name_jp: "50m自由形", name: "50m Freestyle", style: "Fr", distance: 50 },
  { id: 9, name_jp: "50m平泳ぎ", name: "50m Breaststroke", style: "Br", distance: 50 },
  { id: 14, name_jp: "100m背泳ぎ", name: "100m Backstroke", style: "Ba", distance: 100 },
  { id: 20, name_jp: "100m個人メドレー", name: "100m IM", style: "IM", distance: 100 },
];
const COMP_ID = "comp-relay";
const PAST_DATE = "2026-11-30";
const FUTURE_DATE = "2099-06-01";

const form = (ja as unknown as { competition: { form: Record<string, string> } }).competition.form;

type Utils = ReturnType<typeof render>;

async function renderExisting(date: string, initialTab: "entry" | "record"): Promise<Utils> {
  harness.styles = STYLES;
  harness.competitionRow = {
    id: COMP_ID,
    date,
    end_date: null,
    title: "冬季記録会",
    place: "辰巳",
    pool_type: 0,
    note: "",
    team_id: null,
    image_paths: [],
  };
  harness.routeParams = { competitionId: COMP_ID, date, initialTab };
  const utils = render(<CompetitionTabFormScreen />, { wrapper: createWrapper() });
  await waitFor(() => expect(utils.getByTestId(`${initialTab}-style-1-option-2`)).toBeTruthy());
  return utils;
}

async function pickStyle(utils: Utils, prefix: "entry" | "record", styleId: number) {
  fireEvent.click(utils.getByTestId(`${prefix}-style-1-option-${styleId}`));
  await waitFor(() => expect(utils.getByTestId(`${prefix}-style-1-current`).textContent).toBe(String(styleId)));
}

async function turnRelayOn(utils: Utils, prefix: "entry" | "record") {
  const sw = utils.getByTestId(`${prefix}-style-1-relay`);
  expect(sw.getAttribute("data-value")).toBe("false");
  act(() => {
    fireEvent.click(sw);
  });
  await waitFor(() => expect(utils.getByTestId(`${prefix}-style-1-relay`).getAttribute("data-value")).toBe("true"));
}

async function save(utils: Utils) {
  await act(async () => {
    fireEvent.click(utils.getByTestId("competition-tab-form-save"));
  });
}

beforeEach(() => {
  resetCompetitionTabFormHarness();
  vi.mocked(Alert.alert).mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("記録行: リレーをオンにしてから引き継ぎの無い種目に変えると is_relaying を戻す (CMP-18)", () => {
  it("50m 自由形でオン → 100m 背泳ぎに変えて保存すると、is_relaying=false で保存する (「R」が付かない)", async () => {
    const utils = await renderExisting(PAST_DATE, "record");
    await pickStyle(utils, "record", 2);
    await turnRelayOn(utils, "record");
    await pickStyle(utils, "record", 14);
    // 背泳ぎにはリレーのトグルが無い
    expect(utils.queryByTestId("record-style-1-relay")).toBeNull();

    fireEvent.change(utils.getByTestId("record-time-1"), { target: { value: "1:05.00" } });
    fireEvent.blur(utils.getByTestId("record-time-1"));
    await save(utils);

    await waitFor(() => expect(harness.createRecord).toHaveBeenCalledTimes(1));
    expect(harness.createRecord).toHaveBeenCalledWith(expect.objectContaining({ style_id: 14, is_relaying: false }));
  });

  it("背泳ぎに変えてから 50m 自由形に戻すと、トグルはオフに戻っている", async () => {
    const utils = await renderExisting(PAST_DATE, "record");
    await pickStyle(utils, "record", 2);
    await turnRelayOn(utils, "record");
    await pickStyle(utils, "record", 20);
    await pickStyle(utils, "record", 2);
    expect(utils.getByTestId("record-style-1-relay").getAttribute("data-value")).toBe("false");
  });

  it("対照: 引き継ぎのある種目 (50m 平泳ぎ) に変えた場合はオンのまま保存する", async () => {
    const utils = await renderExisting(PAST_DATE, "record");
    await pickStyle(utils, "record", 2);
    await turnRelayOn(utils, "record");
    await pickStyle(utils, "record", 9);
    expect(utils.getByTestId("record-style-1-relay").getAttribute("data-value")).toBe("true");

    fireEvent.change(utils.getByTestId("record-time-1"), { target: { value: "30.00" } });
    fireEvent.blur(utils.getByTestId("record-time-1"));
    await save(utils);

    await waitFor(() => expect(harness.createRecord).toHaveBeenCalledTimes(1));
    expect(harness.createRecord).toHaveBeenCalledWith(expect.objectContaining({ style_id: 9, is_relaying: true }));
  });
});

describe("エントリー行: リレーをオンにしてから引き継ぎの無い種目に変えると is_relaying を戻す (CMP-18)", () => {
  it("50m 自由形でオン → 100m 個人メドレーに変えて保存すると、エントリーは is_relaying=false", async () => {
    const utils = await renderExisting(FUTURE_DATE, "entry");
    await pickStyle(utils, "entry", 2);
    await turnRelayOn(utils, "entry");
    await pickStyle(utils, "entry", 20);
    expect(utils.queryByTestId("entry-style-1-relay")).toBeNull();
    await save(utils);

    await waitFor(() => expect(harness.createPersonalEntry).toHaveBeenCalledTimes(1));
    expect(harness.createPersonalEntry).toHaveBeenCalledWith(
      expect.objectContaining({ style_id: 20, is_relaying: false }),
    );
  });
});

describe("水路の変更で種目が未選択に戻るときも is_relaying を戻す (CMP-18)", () => {
  it("25m 自由形でリレーをオン → 長水路に変えて OK → 50m 自由形を選び直すと、トグルはオフ", async () => {
    const utils = await renderExisting(FUTURE_DATE, "entry");
    await pickStyle(utils, "entry", 1);
    await turnRelayOn(utils, "entry");

    fireEvent.click(utils.getByText(form.tabCompetition!));
    await waitFor(() => expect(utils.getByText(form.poolTypeLong!)).toBeTruthy());
    fireEvent.click(utils.getByText(form.poolTypeLong!));
    // 「長水路では行わない種目が1件あります」の確認で OK (最後のボタン)
    const call = vi.mocked(Alert.alert).mock.calls.at(-1)!;
    const buttons = call[2] as AlertButton[];
    act(() => {
      buttons[buttons.length - 1]!.onPress?.();
    });

    fireEvent.click(utils.getByText(form.tabEntry!));
    await waitFor(() => expect(utils.getByTestId("entry-style-1-current").textContent).toBe(""));
    await pickStyle(utils, "entry", 2);
    expect(utils.getByTestId("entry-style-1-relay").getAttribute("data-value")).toBe("false");
  });
});
