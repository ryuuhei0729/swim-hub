/**
 * TeamTimeInputModal (代理入力) — 2本目以降の入力を、個人の TimeInputModal・mobile と同じにする
 *
 *   - 1本目 (メンバーごと) は自由入力のまま
 *   - 2本目以降は、同じメンバーの直前の本の十の位が先に入り、「78」でも「7.8」でも 47.8 になる
 */
import React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import messages from "@apps/shared/messages/ja.json";
import TeamTimeInputModal, { type TeamTimeEntry } from "@/components/team/TeamTimeInputModal";

const MEMBERS = [
  { id: "m-1", user_id: "u-1", users: { name: "太郎" } },
  { id: "m-2", user_id: "u-2", users: { name: "次郎" } },
];

function renderModal(props: { initialTimes?: TeamTimeEntry[]; maxTimesPerMember?: number } = {}) {
  const onSubmit = vi.fn<(times: TeamTimeEntry[]) => void>();
  render(
    <NextIntlClientProvider locale="ja" messages={messages as unknown as AbstractIntlMessages}>
      <TeamTimeInputModal
        isOpen
        onClose={vi.fn()}
        onSubmit={onSubmit}
        setCount={1}
        repCount={3}
        teamMembers={MEMBERS}
        {...props}
      />
    </NextIntlClientProvider>,
  );
  return onSubmit;
}

const cell = (member: number, rep: number) =>
  screen.getByTestId(`team-time-input-${member}-${rep}`) as HTMLInputElement;

async function saved(onSubmit: ReturnType<typeof renderModal>) {
  await userEvent.click(screen.getByTestId("team-time-input-save-button"));
  return onSubmit.mock.calls[0]![0].map((row) => row.times.map((t) => Math.round(t.time * 100) / 100));
}

describe("TeamTimeInputModal — 2本目以降の入力", () => {
  it("1本目 45.6 → 次へ → 「4」→ 7 で「47.」→「.」を打っても「47.」→ 8 で「47.8」", async () => {
    const user = userEvent.setup();
    const onSubmit = renderModal();
    await user.click(cell(1, 1));
    await user.keyboard("45.6{Enter}");
    expect(cell(1, 2)).toHaveFocus();
    expect(cell(1, 2).value).toBe("4");
    await user.keyboard("7");
    expect(cell(1, 2).value).toBe("47.");
    await user.keyboard(".");
    expect(cell(1, 2).value).toBe("47.");
    await user.keyboard("8");
    expect(cell(1, 2).value).toBe("47.8");
    expect((await saved(onSubmit))[0]).toEqual([45.6, 47.8, 0]);
  });

  it.each([["78"], ["7.8"], ["47.8"]])("2本目に「%s」と打つと 47.8", async (keys) => {
    const user = userEvent.setup();
    const onSubmit = renderModal();
    await user.click(cell(1, 1));
    await user.keyboard(`45.6{Enter}${keys}`);
    expect((await saved(onSubmit))[0]).toEqual([45.6, 47.8, 0]);
  });

  it("次のメンバーの1本目には何も入らず、2本目は自分の1本目から引き継ぐ", async () => {
    const user = userEvent.setup();
    const onSubmit = renderModal();
    await user.click(cell(1, 1));
    await user.keyboard("45.6{Enter}78{Enter}81{Enter}");
    expect(cell(2, 1)).toHaveFocus();
    expect(cell(2, 1).value).toBe("");
    await user.keyboard("1.05.3{Enter}");
    expect(cell(2, 2).value).toBe("1.0");
    await user.keyboard("62{Enter}");
    expect(await saved(onSubmit)).toEqual([
      [45.6, 47.8, 48.1],
      [65.3, 66.2, 0],
    ]);
  });

  it("1分以上の本の後に1本目を直しても分は付かず、表示は「1:06.2」の形で渡す", async () => {
    const user = userEvent.setup();
    const onSubmit = renderModal();
    await user.click(cell(1, 1));
    await user.keyboard("1.05.3{Enter}62{Enter}7");
    await user.tripleClick(cell(1, 1));
    await user.keyboard("33.5");
    await user.click(screen.getByTestId("team-time-input-save-button"));
    const [first, second, third] = onSubmit.mock.calls[0]![0][0]!.times;
    expect(first).toMatchObject({ time: 33.5, displayValue: "33.5" });
    expect(second).toMatchObject({ time: 66.2, displayValue: "1:06.2" });
    expect(third).toMatchObject({ time: 67, displayValue: "1:07.0" });
  });

  it("10秒台の本の後に9秒台以下のタイムを直しても、十の位は付かない", async () => {
    const user = userEvent.setup();
    const onSubmit = renderModal();
    await user.click(cell(1, 1));
    await user.keyboard("8.5{Enter}{Backspace}102{Enter}");
    expect(cell(1, 2).value).toBe("10.2");
    await user.tripleClick(cell(1, 1));
    await user.keyboard("8.7");
    expect((await saved(onSubmit))[0]).toEqual([8.7, 10.2, 0]);
  });

  it("打たずに離れたマスは空に戻り、未入力のまま保存に渡る", async () => {
    const user = userEvent.setup();
    const onSubmit = renderModal();
    await user.click(cell(1, 1));
    await user.keyboard("45.6{Enter}");
    await user.click(cell(2, 1));
    expect(cell(1, 2).value).toBe("");
    await user.click(screen.getByTestId("team-time-input-save-button"));
    expect(onSubmit.mock.calls[0]![0][0]!.times[1]).toEqual({
      setNumber: 1,
      repNumber: 2,
      time: 0,
      displayValue: "",
    });
  });

  it("上限に達したメンバーのマスは、フォーカスしても十の位を入れず、打つとエラーになる", async () => {
    const user = userEvent.setup();
    renderModal({ maxTimesPerMember: 2 });
    await user.click(cell(1, 1));
    await user.keyboard("45.6{Enter}78{Enter}");
    expect(cell(1, 3)).toHaveFocus();
    expect(cell(1, 3).value).toBe("");
    expect(screen.queryByTestId("team-time-input-limit-error")).toBeNull();
    await user.keyboard("8");
    expect(cell(1, 3).value).toBe("");
    expect(screen.getByTestId("team-time-input-limit-error")).toBeTruthy();
  });

  describe("既に入っているタイム", () => {
    const initialTimes: TeamTimeEntry[] = [
      {
        memberId: "m-1",
        times: [
          { setNumber: 1, repNumber: 1, time: 33.21, displayValue: "33.21" },
          { setNumber: 1, repNumber: 2, time: 34.56, displayValue: "34.56" },
        ],
      },
    ];

    it("触らずに通り過ぎても、百分の一秒は落ちない", async () => {
      const user = userEvent.setup();
      const onSubmit = renderModal({ initialTimes });
      await user.click(cell(1, 1));
      await user.keyboard("{Enter}{Enter}");
      await user.click(cell(1, 1));
      await user.click(cell(1, 2));
      expect((await saved(onSubmit))[0]).toEqual([33.21, 34.56, 0]);
    });

    it("消して離れると、未入力として保存に渡る (前のタイムが残らない)", async () => {
      const user = userEvent.setup();
      const onSubmit = renderModal({ initialTimes });
      await user.clear(cell(1, 2));
      expect((await saved(onSubmit))[0]).toEqual([33.21, 0, 0]);
    });

    it("全選択して打ち直すと、打ったとおりの値になる", async () => {
      const user = userEvent.setup();
      const onSubmit = renderModal({ initialTimes });
      await user.tripleClick(cell(1, 2));
      await user.keyboard("29.8");
      expect((await saved(onSubmit))[0]).toEqual([33.21, 29.8, 0]);
    });
  });
});
