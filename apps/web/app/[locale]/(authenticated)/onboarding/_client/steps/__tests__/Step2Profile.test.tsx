/**
 * Step2Profile テスト
 *
 * Sprint Contract Issue #26 検証観点:
 *   [V-11] name フィールドが email 形式かどうかの判定が正確に動作する
 *   [V-12] name フィールドのバリデーション (空文字 NG、最大長、trim)
 *   [V-13] birthday フィールドは任意 (空でも次へ進める)
 *   [V-14] gender フィールドは任意 (未選択でも次へ進める)
 *   [V-15] 「戻る」ボタンで Step 1 に戻る
 *
 * テスト対象:
 *   apps/web/app/(authenticated)/onboarding/_client/steps/Step2Profile.tsx (未実装)
 */

import { fireEvent, screen, waitFor } from "@testing-library/react";
import React, { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import jaMessages from "@apps/shared/messages/ja.json";
import { renderWithI18n } from "@/__tests__/utils/render";

vi.mock("@/components/profile/AvatarUpload", () => ({ default: () => null }));

import Step2Profile, { type Step2FormData } from "../Step2Profile";

// Step2Profile (Developer が実装予定)
// import Step2Profile from "../Step2Profile";

// テスト用のモック props ファクトリー
const _createDefaultProps = (overrides: Record<string, unknown> = {}) => ({
  initialName: "",
  initialGender: undefined as number | undefined,
  initialBirthday: "" as string,
  onNext: vi.fn(),
  onBack: vi.fn(),
  onSkip: vi.fn(),
  ...overrides,
});

describe("Step2Profile", () => {
  // ---------------------------------------------------------------------------
  // レンダリング
  // ---------------------------------------------------------------------------
  describe("レンダリング", () => {
    it.todo("name / gender / birthday フィールドが表示される");

    it.todo("「次へ」「戻る」ボタンが表示される");

    it.todo("initialName が指定されている場合、name フィールドにプリフィルされる");
  });

  // ---------------------------------------------------------------------------
  // [V-11] email 形式判定
  // ---------------------------------------------------------------------------
  describe("[V-11] email 形式判定", () => {
    it.todo("initialName が email 形式 ('user@example.com') の場合、スキップボタンが表示されない");

    it.todo("initialName が email 形式でない ('田中太郎') の場合、スキップボタンが表示される");

    it.todo("initialName が空文字の場合、スキップボタンが表示されない");
  });

  // ---------------------------------------------------------------------------
  // [V-12] name バリデーション (境界値)
  // ---------------------------------------------------------------------------
  describe("[V-12] name バリデーション", () => {
    it.todo("name が空のまま「次へ」をクリックするとエラーメッセージが表示される");

    it.todo("name が空白のみの場合 (trim 後空文字)、バリデーションエラーになる");

    it.todo("name に 1 文字を入力すると「次へ」が有効になる");

    it.todo("name が最大長 (50 文字) を超えるとエラーメッセージが表示される");

    it.todo("name に正常値を入力すると onNext が呼ばれる");
  });

  // ---------------------------------------------------------------------------
  // [V-13] birthday — 任意フィールド
  // ---------------------------------------------------------------------------
  describe("[V-13] birthday フィールド (任意)", () => {
    it.todo("birthday が空のまま「次へ」をクリックしても onNext が呼ばれる");

    it.todo("birthday に有効な日付を入力すると値がフォーム状態に保持される");
  });

  // ---------------------------------------------------------------------------
  // [V-14] gender — 任意フィールド
  // ---------------------------------------------------------------------------
  describe("[V-14] gender フィールド (任意)", () => {
    it.todo("gender が未選択のまま「次へ」をクリックしても onNext が呼ばれる");

    it.todo("gender を選択すると値がフォーム状態に保持される");
  });

  // ---------------------------------------------------------------------------
  // [V-15] 戻るボタン
  // ---------------------------------------------------------------------------
  describe("[V-15] 戻るボタン", () => {
    it.todo("「戻る」ボタンをクリックすると onBack が呼ばれる");
  });

  // ---------------------------------------------------------------------------
  // onNext のコールバック型
  // ---------------------------------------------------------------------------
  describe("onNext コールバック", () => {
    it.todo("onNext は { name, gender, birthday } のオブジェクトで呼ばれる");

    it.todo("name は trim された値で渡される");
  });
});

// ---------------------------------------------------------------------------
// ONB-11 (回帰テストの NG): 生年月日が不正 (存在しない日付・範囲外) のとき「次へ」で進めない
// 新規登録画面 (#132) と同じく auth.validation.birthdayInvalid を出す。空欄は任意なので進める。
// 本物の BirthdayInput を描画して年・月・日を打つ
// ---------------------------------------------------------------------------
describe("Step2Profile — 生年月日の検証 (ONB-11)", () => {
  const BIRTHDAY_INVALID = jaMessages.auth.validation.birthdayInvalid;

  function Harness({ onNext }: { onNext: (u: unknown) => Promise<void> }) {
    const [formData, setFormData] = useState<Step2FormData>({
      name: "山田太郎",
      gender: 0,
      birthday: "",
      bio: "",
    });
    const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
    return (
      <Step2Profile
        formData={formData}
        setFormData={setFormData}
        avatarUrl={avatarUrl}
        setAvatarUrl={setAvatarUrl}
        onNext={onNext}
        onBack={vi.fn()}
      />
    );
  }

  function renderStep() {
    const onNext = vi.fn().mockResolvedValue(undefined);
    renderWithI18n(<Harness onNext={onNext} />);
    return onNext;
  }

  function typeBirthday(y: string, m: string, d: string) {
    fireEvent.change(screen.getByLabelText(jaMessages.common.birthdayInput.yearLabel), { target: { value: y } });
    fireEvent.change(screen.getByLabelText(jaMessages.common.birthdayInput.monthLabel), { target: { value: m } });
    fireEvent.change(screen.getByLabelText(jaMessages.common.birthdayInput.dayLabel), { target: { value: d } });
  }

  const clickNext = () =>
    fireEvent.click(screen.getByRole("button", { name: jaMessages.onboarding.step2.nextButton }));

  it("存在しない日付 (2000/2/30) のとき「次へ」で進めず、生年月日のエラーが出る", async () => {
    const onNext = renderStep();
    typeBirthday("2000", "2", "30");
    clickNext();
    await waitFor(() => expect(screen.getByText(BIRTHDAY_INVALID)).toBeTruthy());
    expect(onNext).not.toHaveBeenCalled();
  });

  it("範囲外の年 (1899年) のとき「次へ」で進めない", async () => {
    const onNext = renderStep();
    typeBirthday("1899", "1", "1");
    clickNext();
    await waitFor(() => expect(screen.getByText(BIRTHDAY_INVALID)).toBeTruthy());
    expect(onNext).not.toHaveBeenCalled();
  });

  it("空欄のままなら進める (生年月日は null)", async () => {
    const onNext = renderStep();
    clickNext();
    await waitFor(() => expect(onNext).toHaveBeenCalledTimes(1));
    expect(onNext).toHaveBeenCalledWith(expect.objectContaining({ name: "山田太郎", birthday: null }));
    expect(screen.queryByText(BIRTHDAY_INVALID)).toBeNull();
  });

  it("正しい日付 (2000/2/29) なら進める", async () => {
    const onNext = renderStep();
    typeBirthday("2000", "2", "29");
    clickNext();
    await waitFor(() => expect(onNext).toHaveBeenCalledTimes(1));
    expect(onNext).toHaveBeenCalledWith(expect.objectContaining({ birthday: "2000-02-29" }));
  });

  it("不正な日付を正しく直せばエラーが消えて進める", async () => {
    const onNext = renderStep();
    typeBirthday("2000", "2", "30");
    clickNext();
    await waitFor(() => expect(screen.getByText(BIRTHDAY_INVALID)).toBeTruthy());

    fireEvent.change(screen.getByLabelText(jaMessages.common.birthdayInput.dayLabel), { target: { value: "28" } });
    await waitFor(() => expect(screen.queryByText(BIRTHDAY_INVALID)).toBeNull());
    clickNext();
    await waitFor(() => expect(onNext).toHaveBeenCalledTimes(1));
    expect(onNext).toHaveBeenCalledWith(expect.objectContaining({ birthday: "2000-02-28" }));
  });
});
