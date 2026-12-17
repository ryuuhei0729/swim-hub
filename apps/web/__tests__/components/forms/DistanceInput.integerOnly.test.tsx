/**
 * DistanceInput (web) — 「その他」の距離は整数だけ (PRA-13)
 *
 * 対象: apps/web/components/forms/practice-log/components/DistanceInput.tsx
 *
 * 回帰テストの NG: 距離「その他」に 12.5 を入れられ、保存で整数列に入らない / 125 に化ける。
 *   - 「.」「,」「e」「E」「+」「-」のキーは入力欄に入らない (keydown の既定動作を止める)
 *   - 数字以外を含む値 (貼り付けなど) は onChange に渡さない (元の値のまま)
 *   - 数字だけ・空は今までどおり渡す
 *
 * type="number" の input は、jsdom でも「数として読めない文字列」(abc など) を "" にしてから
 * change を出すので、ここでは数として読める「12.5」「1e3」「-50」を貼り付けの代わりに使う
 * (実際のブラウザは数として読めない貼り付けをそもそも受け付けない)。
 */

import { fireEvent, render, screen } from "@testing-library/react";
import React, { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import ja from "@apps/shared/messages/ja.json";
import DistanceInput from "@/components/forms/practice-log/components/DistanceInput";
import PracticeMenuItem from "@/components/forms/practice-log/components/PracticeMenuItem";
import type { PracticeMenu, Tag } from "@/components/forms/practice-log/types";
import {
  PracticeTimeParamsForm,
  SetParamsForm,
} from "@/app/[locale]/(authenticated)/goals/_components/forms/MilestoneParamsForm";
import { renderWithI18n } from "../../utils/render";

// PracticeMenuItem のタグ欄は Supabase に依存するので描画しない (距離の欄だけを見る)
vi.mock("@/components/forms/TagInput", () => ({ default: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const PREFIX = "practice-distance";

function Harness({
  initial,
  onChangeSpy,
  integerHint,
}: {
  initial: number | "";
  onChangeSpy: (v: string) => void;
  integerHint?: string;
}) {
  const [value, setValue] = useState<number | "">(initial);
  return (
    <DistanceInput
      value={value}
      onChange={(v) => {
        onChangeSpy(v);
        setValue(v === "" ? "" : Number(v));
      }}
      label="距離"
      otherLabel="その他"
      testIdPrefix={PREFIX}
      autoFocusCustomInput={false}
      integerHint={integerHint}
    />
  );
}

function renderInput(initial: number | "") {
  const onChange = vi.fn();
  render(<Harness initial={initial} onChangeSpy={onChange} />);
  return { onChange, input: () => screen.getByTestId(PREFIX) as HTMLInputElement };
}

describe("DistanceInput (web) — 「その他」の距離は整数だけ (PRA-13)", () => {
  it.each([".", ",", "e", "E", "+", "-"])("「%s」のキーは入力欄に入らない (既定動作を止める)", (key) => {
    const { input } = renderInput(400);
    // fireEvent は preventDefault されたら false を返す
    expect(fireEvent.keyDown(input(), { key })).toBe(false);
  });

  it.each(["0", "5", "Backspace", "ArrowLeft", "Tab"])("「%s」のキーは止めない", (key) => {
    const { input } = renderInput(400);
    expect(fireEvent.keyDown(input(), { key })).toBe(true);
  });

  it.each(["12.5", "1e3", "-50"])("数字以外を含む「%s」は受け付けず、元の値のまま", (pasted) => {
    const { onChange, input } = renderInput(400);
    fireEvent.change(input(), { target: { value: pasted } });
    expect(onChange).not.toHaveBeenCalled();
    expect(input().value).toBe("400");
  });

  it("数字だけならその値を渡す", () => {
    const { onChange, input } = renderInput(400);
    fireEvent.change(input(), { target: { value: "125" } });
    expect(onChange).toHaveBeenLastCalledWith("125");
    expect(input().value).toBe("125");
  });

  it("空にすると空を渡す", () => {
    const { onChange, input } = renderInput(400);
    fireEvent.change(input(), { target: { value: "" } });
    expect(onChange).toHaveBeenLastCalledWith("");
  });
});

// ---------------------------------------------------------------------------
// PRA-13 (続き): 数字以外の文字を無視したときは、欄の下に案内 (integerHint) を出す。
// 案内は数字を足しても残り、欄が空になる・フォーカスが外れる・プリセットを選ぶと消える。
// 値を変えない動き (数字以外を含む入力は丸ごと無視) はそのまま。integerHint を渡さなければ出さない
// ---------------------------------------------------------------------------
describe("DistanceInput (web) — 数字以外を無視したときの案内 (PRA-13)", () => {
  const HINT = ja.forms.practiceMenu.distanceIntegerOnly;
  const hint = () => screen.queryByTestId(`${PREFIX}-integer-hint`);

  function renderWithHint(initial: number | "" = 400) {
    const onChange = vi.fn();
    render(<Harness initial={initial} onChangeSpy={onChange} integerHint={HINT} />);
    return { onChange, input: () => screen.getByTestId(PREFIX) as HTMLInputElement };
  }

  it("数字だけを打っている間は案内を出さない", () => {
    const { input } = renderWithHint();
    fireEvent.keyDown(input(), { key: "1" });
    fireEvent.change(input(), { target: { value: "125" } });
    expect(hint()).toBeNull();
  });

  it.each([".", ",", "e", "E", "+", "-"])("「%s」のキーを打つと案内が出る (値は変わらない)", (key) => {
    const { input, onChange } = renderWithHint();
    fireEvent.keyDown(input(), { key });
    expect(hint()?.textContent).toBe(HINT);
    expect(onChange).not.toHaveBeenCalled();
    expect(input().value).toBe("400");
  });

  it("数字以外を含む値 (「12.5」の貼り付けなど) を無視したときも案内が出る", () => {
    const { input, onChange } = renderWithHint();
    fireEvent.change(input(), { target: { value: "12.5" } });
    expect(hint()).not.toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    expect(input().value).toBe("400");
  });

  it("案内は、続けて数字を足しても残る", () => {
    const { input, onChange } = renderWithHint();
    fireEvent.keyDown(input(), { key: "." });
    fireEvent.change(input(), { target: { value: "4005" } });
    expect(onChange).toHaveBeenLastCalledWith("4005");
    expect(hint()).not.toBeNull();
  });

  it("欄を空にすると案内は消える", () => {
    const { input } = renderWithHint();
    fireEvent.keyDown(input(), { key: "." });
    expect(hint()).not.toBeNull();
    fireEvent.change(input(), { target: { value: "" } });
    expect(hint()).toBeNull();
  });

  it("フォーカスが外れると案内は消える", () => {
    const { input } = renderWithHint();
    fireEvent.keyDown(input(), { key: "e" });
    expect(hint()).not.toBeNull();
    fireEvent.blur(input());
    expect(hint()).toBeNull();
  });

  it("プリセットを選ぶと案内は消え、「その他」に戻しても出ない", () => {
    const { input } = renderWithHint();
    fireEvent.keyDown(input(), { key: "-" });
    expect(hint()).not.toBeNull();
    fireEvent.click(screen.getByTestId(`${PREFIX}-preset-50`));
    expect(hint()).toBeNull();
    fireEvent.click(screen.getByTestId(`${PREFIX}-other`));
    expect(hint()).toBeNull();
  });

  it("integerHint を渡さない呼び出しでは、数字以外を打っても案内を出さない", () => {
    const { input } = renderInput(400);
    fireEvent.keyDown(input(), { key: "." });
    expect(hint()).toBeNull();
  });
});

// 呼び出し側 (練習記録のメニュー・目標のマイルストーン) が案内の文言を渡していること
describe("DistanceInput の呼び出し側が案内を渡す (PRA-13)", () => {
  const HINT = ja.forms.practiceMenu.distanceIntegerOnly;
  const menu: PracticeMenu = {
    id: "m-1",
    style: "Fr",
    swimCategory: "Swim",
    distance: 400,
    reps: 4,
    sets: 1,
    circleMin: 1,
    circleSec: 30,
    note: "",
    tags: [],
    times: [],
  };
  const params = {
    distance: 400,
    reps: 4,
    sets: 1,
    target_average_time: 0,
    style: "Fr",
    swim_category: "Swim" as const,
    circle: 90,
  };

  it.each([
    [
      "練習記録のメニュー (PracticeMenuItem)",
      "practice-distance",
      () => (
        <PracticeMenuItem
          menu={menu}
          menuIndex={0}
          canRemove={false}
          availableTags={[] as Tag[]}
          isLoading={false}
          onRemove={vi.fn()}
          onUpdate={vi.fn()}
          onTagsChange={vi.fn()}
          onAvailableTagsUpdate={vi.fn()}
          onOpenTimeModal={vi.fn()}
        />
      ),
    ],
    [
      "目標の練習タイム (PracticeTimeParamsForm)",
      "goal-milestone-repstime-distance",
      () => <PracticeTimeParamsForm params={params} onChange={vi.fn()} />,
    ],
    [
      "目標のセット (SetParamsForm)",
      "goal-milestone-set-distance",
      () => <SetParamsForm params={params} onChange={vi.fn()} />,
    ],
  ])("%s: 「.」を打つと「%s」の下に ja の案内が出る", (_name, prefix, ui) => {
    renderWithI18n(ui());
    fireEvent.keyDown(screen.getByTestId(prefix), { key: "." });
    expect(screen.getByTestId(`${prefix}-integer-hint`).textContent).toBe(HINT);
  });
});
