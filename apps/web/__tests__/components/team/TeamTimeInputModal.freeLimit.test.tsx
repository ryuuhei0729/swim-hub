/**
 * TeamTimeInputModal — Free の入力者のタイムの上限 (メンバー1人・1メニューあたり)
 *
 * 上限は入力者 (管理者) のプランで決まり、代理入力でも Free なら PRACTICE_TIMES_PER_LOG まで
 * (DB の enforce_free_practice_times_limit と同じ)。保存してから DB に止められるより前に、
 * 上限に達したメンバーの空のマスに入れようとした時点でエラーを出し、入力を受け付けない。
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

function renderModal(maxTimesPerMember?: number, initialTimes?: TeamTimeEntry[]) {
  return render(
    <NextIntlClientProvider locale="ja" messages={messages as unknown as AbstractIntlMessages}>
      <TeamTimeInputModal
        isOpen
        onClose={vi.fn()}
        onSubmit={vi.fn()}
        setCount={1}
        repCount={3}
        teamMembers={MEMBERS}
        maxTimesPerMember={maxTimesPerMember}
        initialTimes={initialTimes}
      />
    </NextIntlClientProvider>,
  );
}

const cell = (member: number, rep: number) =>
  screen.getByTestId(`team-time-input-${member}-${rep}`) as HTMLInputElement;

describe("TeamTimeInputModal — Free の入力者のタイムの上限", () => {
  it("上限に達したメンバーの空のマスに入れようとすると、その時点でエラーを出し入力を受け付けない", async () => {
    const user = userEvent.setup();
    renderModal(2);

    await user.type(cell(1, 1), "30.1");
    await user.type(cell(1, 2), "30.2");
    expect(screen.queryByTestId("team-time-input-limit-error")).toBeNull();

    await user.type(cell(1, 3), "3");
    expect(cell(1, 3).value).toBe("");
    expect(screen.getByTestId("team-time-input-limit-error").textContent).toBe(
      "太郎: Freeプランでは1メニューあたり2個まで登録できます。Premiumにアップグレードすると無制限に登録できます",
    );
  });

  it("上限はメンバーごとに数える (他のメンバーは入れられる)", async () => {
    const user = userEvent.setup();
    renderModal(2);

    await user.type(cell(1, 1), "30.1");
    await user.type(cell(1, 2), "30.2");
    await user.type(cell(2, 1), "31.1");
    expect(cell(2, 1).value).toBe("31.1");
  });

  it("上限に達していても、既に入っているマスは書き換えられる", async () => {
    const user = userEvent.setup();
    renderModal(2);

    await user.type(cell(1, 1), "30.1");
    await user.type(cell(1, 2), "30.2");
    await user.clear(cell(1, 1));
    await user.type(cell(1, 1), "29.9");
    expect(cell(1, 1).value).toBe("29.9");
  });

  it("上限を渡さなければ (Premium) 全部のマスに入れられる", async () => {
    const user = userEvent.setup();
    renderModal();

    await user.type(cell(1, 1), "30.1");
    await user.type(cell(1, 2), "30.2");
    await user.type(cell(1, 3), "30.3");
    expect(cell(1, 3).value).toBe("30.3");
    expect(screen.queryByTestId("team-time-input-limit-error")).toBeNull();
  });

  it("既存のタイムは並び順ではなく (セット, 本) の位置に入り、タイムの無いメンバーにも入力できる", async () => {
    const user = userEvent.setup();
    // 保存では入力のあるマスだけを送るので、既存のタイムは歯抜けで届く
    renderModal(undefined, [
      { memberId: "m-1", times: [{ setNumber: 1, repNumber: 3, time: 31, displayValue: "31.00" }] },
    ]);

    expect(cell(1, 1).value).toBe("");
    expect(cell(1, 3).value).toBe("31.00");
    await user.type(cell(2, 1), "32.1");
    expect(cell(2, 1).value).toBe("32.1");
  });

  it("同じ位置のタイムが重なっても (同じメニューのログが2件) 捨てずに空いているマスへ寄せる", () => {
    renderModal(undefined, [
      {
        memberId: "m-1",
        times: [
          { setNumber: 1, repNumber: 1, time: 31, displayValue: "31.00" },
          { setNumber: 1, repNumber: 1, time: 32, displayValue: "32.00" },
        ],
      },
    ]);

    expect(cell(1, 1).value).toBe("31.00");
    expect(cell(1, 2).value).toBe("32.00");
    expect(cell(1, 3).value).toBe("");
  });
});
