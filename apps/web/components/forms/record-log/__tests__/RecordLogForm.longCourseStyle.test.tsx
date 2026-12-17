/**
 * RecordLogForm / findDefaultStyleId — 長水路の既定の種目と保存時の確認 (2026-12-17、ユーザーの指示)
 *
 *   - 新しい行の既定は 50m 自由形 (水路によらず)。50m 自由形が無ければ、長水路でも行う最初の種目
 *     (25m 種目・100m 個人メドレーを既定にしない)
 *   - 長水路 (poolType === 1) で、25m 種目・100m 個人メドレーの行があれば保存を止め、
 *     forms.competition.longCourseStyleInvalid を record-form-error に出す。短水路は止めない
 *
 * 種目の id は styles マスターと同じ (1 = 25m 自由形、2 = 50m 自由形、3 = 100m 自由形、20 = 100m 個人メドレー)。
 */
import React from "react";
import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import type { ReactElement } from "react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import ja from "@apps/shared/messages/ja.json";
import type { EntryInfo } from "@apps/shared/types/ui";

vi.mock("@apps/shared/hooks/queries/goalTargets");
vi.mock("@/contexts/AuthProvider", () => ({
  useAuth: () => ({ supabase: {}, user: { id: "member-1" }, subscription: null }),
}));
vi.mock("@/hooks/useBestTimes", () => ({
  useBestTimes: () => ({ bestTimes: [], loading: false, error: null, loadBestTimes: vi.fn() }),
}));
vi.mock("@/components/video/VideoUploader", () => ({ default: () => null }));

import RecordLogForm from "@/components/forms/record-log/RecordLogForm";
import { findDefaultStyleId } from "@/components/forms/record-log/hooks/useRecordLogForm";
import type { StyleOption } from "@/components/forms/record-log/types";

const FR25: StyleOption = { id: 1, nameJp: "25m自由形", distance: 25 };
const FR50: StyleOption = { id: 2, nameJp: "50m自由形", distance: 50 };
const FR100: StyleOption = { id: 3, nameJp: "100m自由形", distance: 100 };
const BR25: StyleOption = { id: 8, nameJp: "25m平泳ぎ", distance: 25 };
const IM100: StyleOption = { id: 20, nameJp: "100m個人メドレー", distance: 100 };
const LONG_INVALID = ja.forms.competition.longCourseStyleInvalid;

describe("findDefaultStyleId — 新しい行の既定の種目", () => {
  it("50m 自由形があれば、一覧の順に関係なく 50m 自由形 (長水路でも行う 100m 自由形が前にあっても)", () => {
    expect(findDefaultStyleId([FR25, BR25, FR100, FR50])).toBe("2");
  });

  it("英語の種目名でも 50m 自由形を見つける", () => {
    expect(findDefaultStyleId([FR25, FR100, { id: 2, nameJp: "50m Freestyle", distance: 50 }])).toBe("2");
  });

  it("50m 自由形が無ければ、長水路でも行う最初の種目 (25m 種目・100m 個人メドレーは飛ばす)", () => {
    expect(findDefaultStyleId([FR25, BR25, IM100, FR100])).toBe("3");
  });

  it("どれも長水路で行わない種目なら先頭、一覧が空なら空文字", () => {
    expect(findDefaultStyleId([FR25, IM100])).toBe("1");
    expect(findDefaultStyleId([])).toBe("");
  });
});

const renderWithIntl = (ui: ReactElement) =>
  render(
    <NextIntlClientProvider locale="ja" messages={ja as unknown as AbstractIntlMessages}>
      {ui}
    </NextIntlClientProvider>,
  );

async function submitWith(poolType: number, styleId: number | string) {
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  const user = userEvent.setup();
  const entryDataList: EntryInfo[] = [{ styleId: Number(styleId), styleName: "", entryTime: 0 }];
  renderWithIntl(
    <RecordLogForm
      isOpen={true}
      onClose={vi.fn()}
      onSubmit={onSubmit}
      competitionId="competition-1"
      poolType={poolType}
      styles={[FR25, FR50, FR100, IM100]}
      entryDataList={entryDataList}
    />,
  );
  await screen.findByTestId("record-entry-section-1");
  await user.type(screen.getByTestId("record-time-1"), "30.00");
  await user.tab();
  await user.click(screen.getByTestId("save-record-button"));
  return onSubmit;
}

describe("RecordLogForm — 長水路で行わない種目は保存しない", () => {
  it.each([
    ["25m 自由形", FR25.id],
    ["100m 個人メドレー", IM100.id],
  ])("長水路で %s の行があると保存を止めて案内を出す", async (_name, styleId) => {
    const onSubmit = await submitWith(1, styleId);
    const errorBox = await screen.findByTestId("record-form-error");
    expect(errorBox).toHaveTextContent(LONG_INVALID);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("長水路でも 50m 自由形なら保存する", async () => {
    const onSubmit = await submitWith(1, FR50.id);
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(LONG_INVALID)).toBeNull();
  });

  it("短水路なら 25m 自由形でも保存する", async () => {
    const onSubmit = await submitWith(0, FR25.id);
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(LONG_INVALID)).toBeNull();
  });
});
