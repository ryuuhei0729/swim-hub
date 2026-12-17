// =============================================================================
// OnboardingProfile.birthdayValidation.test.tsx
// =============================================================================
//
// ONB-11 (回帰テストの NG): オンボーディング Step 2 で生年月日が不正 (存在しない日付・範囲外) のとき、
// 「次へ」で進めず auth.validation.birthdayInvalid が出る (新規登録画面の #132 と同じ)。
// 空欄は任意なので今までどおり進める。
//
// 生年月日の欄は本物の BirthdayInput を描画し、年・月・日を打って確かめる
// (BirthdayInput がエラーを onErrorChange で伝え、OnboardingProfile がそれを受け取るところまでを通す)。

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("react-native");
  const { WiredTextInput } = await import("@/__tests__/helpers/wiredTextInput");
  return { ...actual, TextInput: WiredTextInput };
});
vi.mock("@/components/ui/GenderToggle", () => ({ GenderToggle: () => null }));

import { OnboardingProfile } from "../OnboardingProfile";

const BIRTHDAY_INVALID = "生年月日を正しく入力してください（未入力のままでも登録できます）";

function renderProfile() {
  const onNext = vi.fn().mockResolvedValue(undefined);
  render(<OnboardingProfile initialProfile={{ name: "山田太郎" }} onNext={onNext} onBack={vi.fn()} />);
  return onNext;
}

function typeBirthday(y: string, m: string, d: string) {
  fireEvent.change(screen.getByLabelText("生年"), { target: { value: y } });
  fireEvent.change(screen.getByLabelText("生月"), { target: { value: m } });
  fireEvent.change(screen.getByLabelText("生日"), { target: { value: d } });
}

function clickNext() {
  const next = document.querySelector('[accessibilitylabel="次へ"]');
  if (!next) throw new Error("次へボタンが見つからない");
  fireEvent.click(next);
}

describe("OnboardingProfile — 生年月日の検証 (ONB-11)", () => {
  it("存在しない日付 (2000/2/30) のとき「次へ」で進めず、生年月日のエラーが出る", async () => {
    const onNext = renderProfile();
    typeBirthday("2000", "2", "30");
    await waitFor(() => expect(screen.getByText("存在しない日付です")).toBeTruthy());

    clickNext();
    await waitFor(() => expect(screen.getByText(BIRTHDAY_INVALID)).toBeTruthy());
    expect(onNext).not.toHaveBeenCalled();
  });

  it("範囲外の年 (1899年) のとき「次へ」で進めない", async () => {
    const onNext = renderProfile();
    typeBirthday("1899", "1", "1");
    await waitFor(() => expect(screen.getByText(/年の範囲で入力してください/)).toBeTruthy());

    clickNext();
    await waitFor(() => expect(screen.getByText(BIRTHDAY_INVALID)).toBeTruthy());
    expect(onNext).not.toHaveBeenCalled();
  });

  it("空欄のままなら進める (生年月日は null で保存される)", async () => {
    const onNext = renderProfile();
    clickNext();
    await waitFor(() => expect(onNext).toHaveBeenCalledTimes(1));
    expect(onNext).toHaveBeenCalledWith(expect.objectContaining({ name: "山田太郎", birthday: null }));
    expect(screen.queryByText(BIRTHDAY_INVALID)).toBeNull();
  });

  it("正しい日付 (うるう年の 2000/2/29) なら進める", async () => {
    const onNext = renderProfile();
    typeBirthday("2000", "2", "29");
    clickNext();
    await waitFor(() => expect(onNext).toHaveBeenCalledTimes(1));
    expect(onNext).toHaveBeenCalledWith(expect.objectContaining({ birthday: "2000-02-29" }));
  });

  it("不正な日付を正しく直せば進める", async () => {
    const onNext = renderProfile();
    typeBirthday("2000", "2", "30");
    clickNext();
    await waitFor(() => expect(screen.getByText(BIRTHDAY_INVALID)).toBeTruthy());

    fireEvent.change(screen.getByLabelText("生日"), { target: { value: "28" } });
    clickNext();
    await waitFor(() => expect(onNext).toHaveBeenCalledTimes(1));
    expect(onNext).toHaveBeenCalledWith(expect.objectContaining({ birthday: "2000-02-28" }));
  });

  it("不正な日付を消して空欄に戻せば進める", async () => {
    const onNext = renderProfile();
    typeBirthday("2000", "2", "30");
    await waitFor(() => expect(screen.getByText("存在しない日付です")).toBeTruthy());
    typeBirthday("", "", "");

    clickNext();
    await waitFor(() => expect(onNext).toHaveBeenCalledTimes(1));
    expect(onNext).toHaveBeenCalledWith(expect.objectContaining({ birthday: null }));
  });
});
