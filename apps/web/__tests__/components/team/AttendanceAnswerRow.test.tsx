// @vitest-environment jsdom
import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { TeamEvent } from "@swim-hub/shared/types/calendar";
import type { TeamAttendance } from "@swim-hub/shared/types/attendance";
import { renderWithI18n } from "@/__tests__/helpers/teamQueryTestUtils";
import { AttendanceAnswerRow } from "@/components/team/monthly-attendance/components/AttendanceAnswerRow";
import type { MyAttendanceItem } from "@/utils/teamAttendance";

// =============================================================================
// 自分の出欠の 1 行: 備考の保存漏れ (F2)・日付の表示言語 (F9)・練習名 (mobile と同じ)
// =============================================================================

const event = {
  id: "ev-1",
  type: "practice",
  date: "2026-12-05",
  title: null,
  place: null,
  attendance_status: "open",
} as unknown as TeamEvent;

const attendance = (status: "present" | "absent" | null, note: string | null) =>
  ({
    id: "att-1",
    practice_id: "ev-1",
    competition_id: null,
    user_id: "user-1",
    status,
    note,
  }) as unknown as TeamAttendance;

function renderRow(item: MyAttendanceItem, locale: "ja" | "en" = "ja") {
  const onSave = vi.fn();
  const onOpen = vi.fn();
  renderWithI18n(
    <div>
      <AttendanceAnswerRow item={item} onSave={onSave} onOpen={onOpen} />
      <button type="button">outside</button>
    </div>,
    { locale },
  );
  return { onSave, onOpen };
}

describe("AttendanceAnswerRow の備考", () => {
  // v2 D5 (2026-12-14) で仕様が変わった: 選択中のボタンをもう一度押すと未回答 (status = null) に戻す。
  // 以前は「備考を保存する (ステータスはそのまま)」だった
  it("備考を入れて、選択中の「出席」をもう一度押すと、未回答に戻して備考を保存する", async () => {
    const user = userEvent.setup();
    const { onSave } = renderRow({ event, myAttendance: attendance("present", null) });

    await user.type(screen.getByRole("textbox"), "遅れます");
    await user.click(screen.getByRole("button", { name: "出席" }));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0]![1]).toEqual({ status: null, note: "遅れます" });
  });

  it("備考欄から同じ行のボタンへ移り、押さずに行の外へ出たら備考を保存する", async () => {
    const user = userEvent.setup();
    const { onSave } = renderRow({ event, myAttendance: attendance("present", null) });

    await user.type(screen.getByRole("textbox"), "メモ");
    // Shift+Tab で同じ行の「その他」へ (この時点では保存しない)
    await user.tab({ shift: true });
    expect(screen.getByRole("button", { name: "その他" })).toHaveFocus();
    expect(onSave).not.toHaveBeenCalled();
    // 行の外へ
    fireEvent.blur(screen.getByRole("button", { name: "その他" }), {
      relatedTarget: screen.getByRole("button", { name: "outside" }),
    });

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0]![1]).toEqual({ status: "present", note: "メモ" });
  });

  it("備考欄から別のステータスのボタンを押したら、ステータスと備考を 1 回で保存する", async () => {
    const user = userEvent.setup();
    const { onSave } = renderRow({ event, myAttendance: attendance("present", null) });

    await user.type(screen.getByRole("textbox"), "体調不良");
    await user.click(screen.getByRole("button", { name: "欠席" }));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0]![1]).toEqual({ status: "absent", note: "体調不良" });
  });

  it("備考欄から行の外へ出たら保存する。変わっていなければ保存しない", async () => {
    const user = userEvent.setup();
    const { onSave } = renderRow({ event, myAttendance: attendance("present", "そのまま") });

    await user.click(screen.getByRole("textbox"));
    await user.click(screen.getByRole("button", { name: "outside" }));
    expect(onSave).not.toHaveBeenCalled();

    await user.type(screen.getByRole("textbox"), "!");
    await user.click(screen.getByRole("button", { name: "outside" }));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0]![1]).toEqual({ status: "present", note: "そのまま!" });
  });

  // v2 D5 (2026-12-14) で仕様が反転: 以前は「選択中のボタンを押しても、備考が変わっていなければ保存しない」
  it("選択中のボタンを押すと、未回答 (status = null) に戻す。備考は残す", async () => {
    const user = userEvent.setup();
    const { onSave } = renderRow({ event, myAttendance: attendance("absent", "試験") });

    await user.click(screen.getByRole("button", { name: "欠席" }));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0]![1]).toEqual({ status: null, note: "試験" });
  });

  it("締切後のイベントでも、選択中のボタンを押すと未回答に戻す (締切後の確認は保存側が持つ)", async () => {
    const user = userEvent.setup();
    const closedEvent = { ...event, attendance_status: "closed" } as unknown as TeamEvent;
    const { onSave } = renderRow({ event: closedEvent, myAttendance: attendance("present", null) });

    await user.click(screen.getByRole("button", { name: "出席" }));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0]![1]).toEqual(expect.objectContaining({ status: null }));
  });
});

describe("AttendanceAnswerRow の表示", () => {
  it("日付は表示言語の書式で出す (行の読み上げも同じ)", () => {
    renderRow({ event, myAttendance: null }, "en");

    // ja の既定書式 (12/5(土) 等) ではなく英語の曜日になる
    expect(screen.getByText(/Sat/)).toBeInTheDocument();
    const row = screen.getAllByRole("button").find((el) => el.tagName === "DIV")!;
    expect(row.getAttribute("aria-label")).toMatch(/Sat/);
  });

  it("練習に名前があれば名前を出す (mobile と同じ。無ければ「練習」)", () => {
    renderRow({ event: { ...event, title: "朝練" } as TeamEvent, myAttendance: null });
    expect(screen.getByText("朝練")).toBeInTheDocument();
  });
});

describe("AttendanceAnswerRow の回答欄のキー操作", () => {
  function renderInParent() {
    const onParentKeyDown = vi.fn();
    const onOpen = vi.fn();
    renderWithI18n(
      // 月詳細のモーダル (BaseModal) は外側の keydown で Esc を受けて閉じる
      <div onKeyDown={(e) => onParentKeyDown(e.key)}>
        <AttendanceAnswerRow
          item={{ event, myAttendance: attendance("present", null) }}
          onSave={vi.fn()}
          onOpen={onOpen}
        />
      </div>,
    );
    return { onParentKeyDown, onOpen };
  }

  it("回答欄で押した Esc は外へ伝わる (月詳細のモーダルが閉じられる)", async () => {
    const user = userEvent.setup();
    const { onParentKeyDown } = renderInParent();

    await user.click(screen.getByRole("textbox"));
    await user.keyboard("{Escape}");

    expect(onParentKeyDown).toHaveBeenCalledWith("Escape");
  });

  it("回答欄で押した Enter は外へ伝わらず、行の詳細も開かない", async () => {
    const user = userEvent.setup();
    const { onParentKeyDown, onOpen } = renderInParent();

    await user.click(screen.getByRole("textbox"));
    await user.keyboard("{Enter}");

    expect(onParentKeyDown).not.toHaveBeenCalledWith("Enter");
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe("AttendanceAnswerRow の備考と Esc", () => {
  it("備考を入力中に Esc を押すと、モーダルが閉じる前に備考を保存する", async () => {
    const user = userEvent.setup();
    const { onSave } = renderRow({ event, myAttendance: attendance("present", null) });

    await user.type(screen.getByRole("textbox"), "遅刻します");
    await user.keyboard("{Escape}");

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0]![1]).toEqual({ status: "present", note: "遅刻します" });
  });

  it("備考を変えていなければ、Esc では保存しない", async () => {
    const user = userEvent.setup();
    const { onSave } = renderRow({ event, myAttendance: attendance("present", "既存") });

    await user.click(screen.getByRole("textbox"));
    await user.keyboard("{Escape}");

    expect(onSave).not.toHaveBeenCalled();
  });
});
