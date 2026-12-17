/**
 * RecordLogForm — 長水路の保存時の確認: 保存済みで種目を変えていない記録は止めない (2026-12-17)
 *
 * 長水路 (poolType === 1) で 25m 種目・100m 個人メドレーの記録があれば保存を止めるが、読み込み時 (editData の
 * id → styleId) と種目が同じ記録は止めない (本番の呼び出し元 FormModals・CompetitionClient はどちらも editData で開く) (以前のデータで長水路の大会に 25m の記録が
 * 保存されているものも保存できるように)。種目を選び直して長水路で行わない種目にした記録は止める。
 *
 * 長水路の RecordLogEntry の種目の候補には 25m・100m 個人メドレーが出ないので、このファイルでは
 * RecordLogEntry を、どの種目でも選べるボタンに差し替える (新しい行の確認は RecordLogForm.longCourseStyle.test.tsx)。
 * 種目の id は styles マスターと同じ (1 = 25m 自由形、2 = 50m 自由形、20 = 100m 個人メドレー)。
 */
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import ja from "@apps/shared/messages/ja.json";

vi.mock("@apps/shared/hooks/queries/goalTargets");
vi.mock("@/contexts/AuthProvider", () => ({
  useAuth: () => ({ supabase: {}, user: { id: "member-1" }, subscription: null }),
}));
vi.mock("@/hooks/useBestTimes", () => ({
  useBestTimes: () => ({ bestTimes: [], loading: false, error: null, loadBestTimes: vi.fn() }),
}));
vi.mock("@/components/video/VideoUploader", () => ({ default: () => null }));
vi.mock("@/components/forms/record-log/components/RecordLogEntry", () => ({
  default: (props: {
    index: number;
    onStyleChange?: (v: string) => void;
    formData?: { styleId: string };
  }) => (
    <div data-testid={`record-stub-${props.index + 1}`} data-style={props.formData?.styleId}>
      {["1", "2", "20"].map((id) => (
        <button
          key={id}
          type="button"
          data-testid={`record-${props.index + 1}-pick-${id}`}
          onClick={() => props.onStyleChange?.(id)}
        />
      ))}
    </div>
  ),
}));

import RecordLogForm from "@/components/forms/record-log/RecordLogForm";
import type { RecordLogEditData, StyleOption } from "@/components/forms/record-log/types";

const STYLES: StyleOption[] = [
  { id: 1, nameJp: "25m自由形", distance: 25 },
  { id: 2, nameJp: "50m自由形", distance: 50 },
  { id: 20, nameJp: "100m個人メドレー", distance: 100 },
];
const LONG_INVALID = ja.forms.competition.longCourseStyleInvalid;

function renderForm(props: { editData?: RecordLogEditData; poolType?: number }) {
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  render(
    <NextIntlClientProvider locale="ja" messages={ja as unknown as AbstractIntlMessages}>
      <RecordLogForm
        isOpen={true}
        onClose={vi.fn()}
        onSubmit={onSubmit}
        competitionId="competition-1"
        poolType={props.poolType ?? 1}
        styles={STYLES}
        editData={props.editData}
      />
    </NextIntlClientProvider>,
  );
  return onSubmit;
}

const saveButton = () =>
  screen.queryByTestId("update-record-button") ?? screen.getByTestId("save-record-button");

describe("RecordLogForm — 保存済みの記録は種目を変えなければ止めない (長水路)", () => {
  it("保存済みの 25m 自由形の記録 (editData) を種目を変えずに保存すると、止めない", async () => {
    const onSubmit = renderForm({ editData: { id: "rec-1", styleId: 1, time: 13.5 } });
    await waitFor(() => expect(screen.getByTestId("record-stub-1")).toHaveAttribute("data-style", "1"));
    fireEvent.click(saveButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(LONG_INVALID)).toBeNull();
  });

  it("保存済みの 50m 自由形の記録を 25m 自由形に選び直すと止めて案内を出す", async () => {
    const onSubmit = renderForm({ editData: { id: "rec-1", styleId: 2, time: 30 } });
    await waitFor(() => expect(screen.getByTestId("record-stub-1")).toHaveAttribute("data-style", "2"));
    fireEvent.click(screen.getByTestId("record-1-pick-1"));
    await waitFor(() => expect(screen.getByTestId("record-stub-1")).toHaveAttribute("data-style", "1"));
    fireEvent.click(saveButton());
    expect(await screen.findByTestId("record-form-error")).toHaveTextContent(LONG_INVALID);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("保存済みの 25m 自由形の記録を 100m 個人メドレーに選び直しても止める (元が長水路で行わない種目でも)", async () => {
    const onSubmit = renderForm({ editData: { id: "rec-1", styleId: 1, time: 13.5 } });
    await waitFor(() => expect(screen.getByTestId("record-stub-1")).toHaveAttribute("data-style", "1"));
    fireEvent.click(screen.getByTestId("record-1-pick-20"));
    await waitFor(() => expect(screen.getByTestId("record-stub-1")).toHaveAttribute("data-style", "20"));
    fireEvent.click(saveButton());
    expect(await screen.findByTestId("record-form-error")).toHaveTextContent(LONG_INVALID);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("対照: 短水路なら選び直した 25m 自由形も止めない", async () => {
    const onSubmit = renderForm({ editData: { id: "rec-1", styleId: 2, time: 30 }, poolType: 0 });
    await waitFor(() => expect(screen.getByTestId("record-stub-1")).toHaveAttribute("data-style", "2"));
    fireEvent.click(screen.getByTestId("record-1-pick-1"));
    fireEvent.click(saveButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
  });
});
