/**
 * CompetitionTabModal — 長水路の保存時の確認: 止めるのは「新しく足した行・種目を選び直した行」だけ (2026-12-17)
 *
 * 長水路 (poolType === 1) で、エントリー行・記録行に 25m 種目・100m 個人メドレーがあれば保存を止め、該当のタブを開いて
 * forms.competition.longCourseStyleInvalid を出す。ただし保存済みで種目を変えていない行は止めない
 * (以前のデータで長水路の大会に 25m の記録・エントリーが保存されているものが、web から保存できなくなる回帰を避ける)。
 * 判定は、読み込み時の (id → styleId) と比べて行う。
 *
 * 長水路の画面の種目の候補 (StyleChipSelector・RecordLogEntry) には 25m・100m 個人メドレーが出ないので、UI からは
 * 新しい行にそれらを選べない (確認は守りの作り)。このファイルでは種目の選択を、どの種目でも選べるボタンに差し替え、
 * handleSave の判定そのものを確かめる。UI から作れるケース (保存済みの行を変えずに保存) は
 * CompetitionTabModal.poolType.test.tsx にもある。
 *
 * 種目の id は styles マスターと同じ (1 = 25m 自由形、2 = 50m 自由形、20 = 100m 個人メドレー)。
 */
import React from "react";
import { act } from "react";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ja from "@apps/shared/messages/ja.json";
import type { StyleOption } from "@/components/forms/record-log/types";
import { renderWithI18n } from "../../utils/render";

const h = vi.hoisted(() => ({
  auth: null as unknown,
}));

vi.mock("@apps/shared/hooks/queries/goalTargets");
vi.mock("@/contexts", () => ({ useAuth: () => h.auth }));
vi.mock("@/hooks/useBestTimes", () => ({
  useBestTimes: () => ({ bestTimes: [], loadBestTimes: vi.fn() }),
}));
vi.mock("@apps/shared/api", () => ({
  CompetitionAPI: class {
    getUniqueCompetitionPlaces = vi.fn().mockResolvedValue([]);
  },
}));

// エントリー行の種目: どの種目でも選べるボタン (testIdPrefix-pick-<id>) と今の値 (testIdPrefix-current)
vi.mock("@/components/forms/StyleChipSelector", () => ({
  default: (props: { value: string; onChange: (id: string) => void; testIdPrefix?: string }) => (
    <div data-testid={props.testIdPrefix}>
      <span data-testid={`${props.testIdPrefix}-current`}>{props.value}</span>
      {["1", "2", "20"].map((id) => (
        <button key={id} type="button" data-testid={`${props.testIdPrefix}-pick-${id}`} onClick={() => props.onChange(id)} />
      ))}
    </div>
  ),
}));

// 記録行: どの種目でも選べるボタンと、タイムを入れるボタン
vi.mock("@/components/forms/record-log/components/RecordLogEntry", () => ({
  default: (props: {
    onStyleChange?: (v: string) => void;
    onTimeChange?: (v: string) => void;
    formData?: { styleId: string; time?: number };
  }) => (
    <div data-testid="record-stub" data-style={props.formData?.styleId} data-time={String(props.formData?.time ?? 0)}>
      {["1", "2", "20"].map((id) => (
        <button key={id} type="button" data-testid={`record-pick-${id}`} onClick={() => props.onStyleChange?.(id)} />
      ))}
      <button type="button" data-testid="record-time-30" onClick={() => props.onTimeChange?.("30.00")} />
    </div>
  ),
}));

import CompetitionTabModal from "@/components/forms/CompetitionTabModal";

const STYLES: StyleOption[] = [
  { id: 1, nameJp: "25m自由形", distance: 25 },
  { id: 2, nameJp: "50m自由形", distance: 50 },
  { id: 20, nameJp: "100m個人メドレー", distance: 100 },
];
const FUTURE_DATE = "2099-01-01";
const PAST_DATE = "2026-11-30";
const LONG_INVALID = ja.forms.competition.longCourseStyleInvalid;

/** どの深さでもチェーンでき、最後に resolveValue を返すクエリのフェイク */
function chain(resolveValue: unknown): Record<string, unknown> {
  const c: Record<string, unknown> = {};
  for (const m of ["select", "eq", "order", "in", "match", "filter", "neq", "range"]) c[m] = () => c;
  c.single = () => Promise.resolve(resolveValue);
  c.maybeSingle = () => Promise.resolve(resolveValue);
  c.then = (ok?: (v: unknown) => unknown, ng?: (e: unknown) => unknown) => Promise.resolve(resolveValue).then(ok, ng);
  return c;
}

function setAuth(opts: { poolType: number; date: string; entries?: unknown[]; records?: unknown[] }) {
  const competition = {
    id: "comp-1",
    date: opts.date,
    end_date: null,
    title: "県大会",
    place: "県営プール",
    pool_type: opts.poolType,
    note: null,
  };
  h.auth = {
    user: { id: "user-1" },
    subscription: null,
    supabase: {
      from: (table: string) =>
        chain(
          table === "competitions"
            ? { data: competition, error: null }
            : table === "entries"
              ? { data: opts.entries ?? [], error: null }
              : table === "records"
                ? { data: opts.records ?? [], error: null }
                : { data: [], error: null },
        ),
    },
  };
}

function renderModal(tab: "entry" | "record", date: string) {
  const onSave = vi.fn().mockResolvedValue(undefined);
  renderWithI18n(
    <CompetitionTabModal
      isOpen={true}
      onClose={vi.fn()}
      onSave={onSave}
      selectedDate={new Date(date)}
      editingData={null}
      editingCompetitionId="comp-1"
      styles={STYLES}
      isLoading={false}
      initialTab={tab}
    />,
  );
  return onSave;
}

async function save() {
  await act(async () => {
    screen.getByTestId("competition-tab-modal-save").click();
  });
}

const selectedTabText = () =>
  screen.getAllByRole("tab").find((el) => el.getAttribute("aria-selected") === "true")?.textContent ?? "";

const savedEntry = (styleId: number) => ({
  id: "entry-saved",
  style_id: styleId,
  entry_time: 15.2,
  note: null,
  is_relaying: false,
});
const savedRecord = (styleId: number) => ({
  id: "rec-saved",
  style_id: styleId,
  time: 13.5,
  is_relaying: false,
  note: null,
  video_path: null,
  reaction_time: null,
});

describe("エントリー行", () => {
  async function openWithSavedEntry(poolType: number, styleId: number) {
    setAuth({ poolType, date: FUTURE_DATE, entries: [savedEntry(styleId)] });
    const onSave = renderModal("entry", FUTURE_DATE);
    // 保存済みのエントリーの読み込みを待つ (既定の種目も 50m 自由形なので、タイムで見分ける)
    await waitFor(() => expect(screen.getByDisplayValue("15.20")).toBeInTheDocument());
    expect(screen.getByTestId("entry-style-1-current").textContent).toBe(String(styleId));
    return onSave;
  }

  async function addRowWith(styleId: string) {
    fireEvent.click(screen.getByTestId("entry-add-button"));
    await waitFor(() => expect(screen.getByTestId("entry-style-2-current")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId(`entry-style-2-pick-${styleId}`));
    await waitFor(() => expect(screen.getByTestId("entry-style-2-current").textContent).toBe(styleId));
  }

  it("保存済みの 25m 自由形のエントリーを種目を変えずに保存すると、止めない", async () => {
    const onSave = await openWithSavedEntry(1, 1);
    await save();
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(LONG_INVALID)).toBeNull();
  });

  it.each([
    ["25m 自由形", "1"],
    ["100m 個人メドレー", "20"],
  ])("新しく足した行が %s なら止め、エントリータブで案内を出す", async (_name, styleId) => {
    const onSave = await openWithSavedEntry(1, 2);
    await addRowWith(styleId);
    fireEvent.click(screen.getByRole("tab", { name: /大会/ }));
    await save();
    expect(onSave).not.toHaveBeenCalled();
    expect(await screen.findByText(LONG_INVALID)).toBeInTheDocument();
    expect(selectedTabText()).toContain("エントリー");
  });

  it("保存済みの行 (50m 自由形) の種目を 25m 自由形に選び直すと止める", async () => {
    const onSave = await openWithSavedEntry(1, 2);
    fireEvent.click(screen.getByTestId("entry-style-1-pick-1"));
    await waitFor(() => expect(screen.getByTestId("entry-style-1-current").textContent).toBe("1"));
    await save();
    expect(onSave).not.toHaveBeenCalled();
    expect(await screen.findByText(LONG_INVALID)).toBeInTheDocument();
  });

  it("保存済みの 25m 自由形の行を 50m 自由形に選び直すと止めない", async () => {
    const onSave = await openWithSavedEntry(1, 1);
    fireEvent.click(screen.getByTestId("entry-style-1-pick-2"));
    await waitFor(() => expect(screen.getByTestId("entry-style-1-current").textContent).toBe("2"));
    await save();
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
  });

  it("対照: 短水路なら、新しく足した 25m 自由形の行も止めない", async () => {
    const onSave = await openWithSavedEntry(0, 2);
    await addRowWith("1");
    await save();
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(LONG_INVALID)).toBeNull();
  });
});

describe("記録行", () => {
  async function openWithSavedRecord(poolType: number, styleId: number) {
    setAuth({ poolType, date: PAST_DATE, records: [savedRecord(styleId)] });
    const onSave = renderModal("record", PAST_DATE);
    // 保存済みの記録の読み込みを待つ (既定の種目も 50m 自由形なので、種目ではなくタイムで見分ける)
    await waitFor(() => expect(screen.getByTestId("record-stub")).toHaveAttribute("data-time", "13.5"));
    expect(screen.getByTestId("record-stub")).toHaveAttribute("data-style", String(styleId));
    return onSave;
  }

  it("保存済みの 25m 自由形の記録を種目を変えずに保存すると、止めない", async () => {
    const onSave = await openWithSavedRecord(1, 1);
    await save();
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(LONG_INVALID)).toBeNull();
  });

  it("保存済みの記録 (50m 自由形) の種目を 25m 自由形に選び直すと止め、記録タブで案内を出す", async () => {
    const onSave = await openWithSavedRecord(1, 2);
    fireEvent.click(screen.getByTestId("record-pick-1"));
    await waitFor(() => expect(screen.getByTestId("record-stub")).toHaveAttribute("data-style", "1"));
    fireEvent.click(screen.getByRole("tab", { name: /大会/ }));
    await save();
    expect(onSave).not.toHaveBeenCalled();
    expect(await screen.findByText(LONG_INVALID)).toBeInTheDocument();
    expect(selectedTabText()).toContain("レースレコード");
  });

  it("新しい記録行 (保存済みの記録が無い大会) で 100m 個人メドレーなら止める", async () => {
    setAuth({ poolType: 1, date: PAST_DATE });
    const onSave = renderModal("record", PAST_DATE);
    await waitFor(() => expect(screen.getByTestId("record-stub")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("record-pick-20"));
    fireEvent.click(screen.getByTestId("record-time-30"));
    await waitFor(() => expect(screen.getByTestId("record-stub")).toHaveAttribute("data-style", "20"));
    await save();
    expect(onSave).not.toHaveBeenCalled();
    expect(await screen.findByText(LONG_INVALID)).toBeInTheDocument();
  });
});
