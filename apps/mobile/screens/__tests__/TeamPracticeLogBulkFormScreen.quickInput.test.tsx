/**
 * TeamPracticeLogBulkFormScreen (代理入力) — 2本目以降の入力を、個人の画面・web と同じにする。
 *
 *   - メンバーごとの1本目は自由入力のまま。2本目以降は、同じメンバーの直前の本の十の位が先に入る
 *   - 十の位が先に入っただけのマスは、入力済み・未保存の変更として数えない
 * 細かい打ち方は packages/shared/__tests__/utils/quickTimeCell.test.ts で確かめている。
 */
import { harness, renderTeamPracticeLogBulkScreen, resetTeamPracticeLogBulkHarness } from "./teamPracticeLogBulkScreenHarness";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { Alert } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ja from "@apps/shared/messages/ja.json";
import { createScannerHandoffSupabaseFake } from "./scannerHandoffSupabaseFake";

function setup(timesByUser: Record<string, number[]>, sets = 1, reps = 4) {
  const fake = createScannerHandoffSupabaseFake({
    userId: "admin-1",
    tables: {
      practices: [{ id: "practice-1", date: "2026-12-10", place: "市民プール" }],
      practice_logs: Object.entries(timesByUser).map(([userId, times]) => ({
        id: `log-${userId}`,
        user_id: userId,
        style: "Fr",
        swim_category: "Swim",
        distance: 100,
        rep_count: reps,
        set_count: sets,
        circle: 90,
        note: null,
        practice_log_tags: [],
        practice_times: times.map((time, i) => ({
          id: `${userId}-${i}`,
          set_number: Math.floor(i / reps) + 1,
          rep_number: (i % reps) + 1,
          time,
        })),
      })),
      team_attendance: [],
    },
    rpc: { save_team_practice_logs: { data: { success: true, log_ids: [] }, error: null } },
  });
  harness.supabase = fake.supabase;
  return fake;
}

function cells(name: string): HTMLInputElement[] {
  const card = screen.getByText(name).parentElement!;
  return Array.from(card.querySelectorAll(`input[placeholder="${ja.teams.record.timePlaceholder}"]`));
}
const cell = (name: string, i: number) => cells(name)[i]!;

/** 実機と同じく、キーの後にネイティブの入力欄の文字列が届く */
function type(input: () => HTMLInputElement, keys: string) {
  for (const key of keys) {
    const native = input().value + key;
    fireEvent.keyDown(input(), { key });
    fireEvent.change(input(), { target: { value: native } });
  }
}
async function saved(fake: ReturnType<typeof setup>) {
  await act(async () => {
    fireEvent.click(screen.getByText(ja.teamsAdmin.practiceLog.saveButton));
  });
  await waitFor(() => expect(fake.rpcCalls("save_team_practice_logs")).toHaveLength(1));
  const { p_logs } = fake.rpcCalls("save_team_practice_logs")[0] as {
    p_logs: Array<{ user_id: string; practice_times: Array<{ time: number }> }>;
  };
  return Object.fromEntries(
    p_logs.map((log) => [log.user_id, log.practice_times.map((t) => Math.round(t.time * 100) / 100)]),
  );
}

beforeEach(() => {
  resetTeamPracticeLogBulkHarness();
  harness.subscription = null;
  vi.mocked(Alert.alert).mockClear();
});

describe("TeamPracticeLogBulkFormScreen — 2本目以降の入力", () => {
  it.each(["78", "7.8", "47.8"])("1本目 45.6 の次に「%s」と打つと 47.8 で保存される", async (keys) => {
    const fake = setup({ "member-1": [] });
    await renderTeamPracticeLogBulkScreen();
    fireEvent.focus(cell("部員次郎", 0));
    type(() => cell("部員次郎", 0), "45.6");
    fireEvent.blur(cell("部員次郎", 0));
    fireEvent.focus(cell("部員次郎", 1));
    expect(cell("部員次郎", 1).value).toBe("4");
    type(() => cell("部員次郎", 1), "7");
    expect(cell("部員次郎", 1).value).toBe("47.");
    fireEvent.blur(cell("部員次郎", 1));
    // 打ち直し
    fireEvent.focus(cell("部員次郎", 1));
    fireEvent.keyDown(cell("部員次郎", 1), { key: "Backspace" });
    type(() => cell("部員次郎", 1), keys);
    expect(cell("部員次郎", 1).value).toBe("47.8");
    expect(await saved(fake)).toEqual({ "member-1": [45.6, 47.8] });
  });

  it("2セット目の1本目は1セット目の最後から引き継ぎ、次のメンバーの1本目には何も入らない", async () => {
    setup({ "member-1": [45.6, 51.2], "member-2": [] }, 2, 2);
    await renderTeamPracticeLogBulkScreen();
    fireEvent.focus(cell("部員次郎", 2));
    expect(cell("部員次郎", 2).value).toBe("5");
    fireEvent.blur(cell("部員次郎", 2));
    fireEvent.focus(cell("部員三郎", 0));
    expect(cell("部員三郎", 0).value).toBe("");
  });

  it("フォーカスして打たずに離れると空に戻り、変更なしとして扱う", async () => {
    const fake = setup({ "member-1": [45.61] });
    await renderTeamPracticeLogBulkScreen();
    for (const i of [0, 1]) {
      fireEvent.focus(cell("部員次郎", i));
      expect(harness.preventRemove).toBe(false);
      fireEvent.blur(cell("部員次郎", i));
      expect(harness.preventRemove).toBe(false);
    }
    expect(cells("部員次郎").map((c) => c.value)).toEqual(["45.61", "", "", ""]);
    await act(async () => {
      fireEvent.click(screen.getByText(ja.teamsAdmin.practiceLog.saveButton));
    });
    expect(fake.rpcCalls("save_team_practice_logs")).toHaveLength(0);
  });

  it("打ちかけ・打った後は未保存の変更として扱い、元の値に戻すと変更なしに戻る", async () => {
    setup({ "member-1": [45.61] });
    await renderTeamPracticeLogBulkScreen();
    fireEvent.focus(cell("部員次郎", 1));
    type(() => cell("部員次郎", 1), "7");
    expect(harness.preventRemove).toBe(true);
    fireEvent.keyDown(cell("部員次郎", 1), { key: "Backspace" });
    fireEvent.blur(cell("部員次郎", 1));
    expect(harness.preventRemove).toBe(false);

    fireEvent.focus(cell("部員次郎", 0));
    fireEvent.change(cell("部員次郎", 0), { target: { value: "45.6" } });
    expect(harness.preventRemove).toBe(true);
    fireEvent.change(cell("部員次郎", 0), { target: { value: "45.61" } });
    fireEvent.blur(cell("部員次郎", 0));
    expect(harness.preventRemove).toBe(false);
  });

  it.each([
    ["1分以上のメンバー", 65.3, "33.2", 33.2],
    ["45秒台のメンバー", 45.6, "8.5", 8.5],
  ])("前が%sでも、次のメンバーの1本目には分も十の位も付かない", async (_label, first, keys, expected) => {
    const fake = setup({ "member-1": [first], "member-2": [] });
    await renderTeamPracticeLogBulkScreen();
    fireEvent.focus(cell("部員次郎", 1));
    type(() => cell("部員次郎", 1), "62");
    fireEvent.blur(cell("部員次郎", 1));
    fireEvent.focus(cell("部員三郎", 0));
    type(() => cell("部員三郎", 0), keys);
    fireEvent.blur(cell("部員三郎", 0));
    expect((await saved(fake))["member-2"]).toEqual([expected]);
  });

  it.each([
    ["1分以上", 33.2, 65.3, "33.5", 33.5],
    ["10秒台", 8.5, 10.2, "8.7", 8.7],
  ])("%sの本の後に1本目を直しても、分や十の位は付かない", async (_label, first, second, value, expected) => {
    const fake = setup({ "member-1": [first, second] });
    await renderTeamPracticeLogBulkScreen();
    for (const i of [1, 0]) {
      fireEvent.focus(cell("部員次郎", i));
      if (i === 0) fireEvent.change(cell("部員次郎", 0), { target: { value } });
      fireEvent.blur(cell("部員次郎", i));
    }
    expect(await saved(fake)).toEqual({ "member-1": [expected, second] });
  });

  it("全選択して打ち直すと、先に入れた十の位は使わない", async () => {
    const fake = setup({ "member-1": [45.6] });
    await renderTeamPracticeLogBulkScreen();
    fireEvent.focus(cell("部員次郎", 1));
    cell("部員次郎", 1).setSelectionRange(0, 1);
    fireEvent.select(cell("部員次郎", 1));
    fireEvent.keyDown(cell("部員次郎", 1), { key: "3" });
    type(() => cell("部員次郎", 1), "1");
    // 選択を無視すると「43.1」になる
    expect(cell("部員次郎", 1).value).toBe("31.");
    type(() => cell("部員次郎", 1), "2");
    expect(await saved(fake)).toEqual({ "member-1": [45.6, 31.2] });
  });

  it("Free の上限に達したマスは、フォーカスしても十の位を入れず、打つと知らせる", async () => {
    setup({ "member-1": Array.from({ length: 18 }, () => 45.6) }, 1, 19);
    await renderTeamPracticeLogBulkScreen();
    fireEvent.focus(cell("部員次郎", 18));
    expect(cell("部員次郎", 18).value).toBe("");
    expect(Alert.alert).not.toHaveBeenCalled();
    type(() => cell("部員次郎", 18), "7");
    expect(cell("部員次郎", 18).value).toBe("");
    expect(Alert.alert).toHaveBeenCalledTimes(1);
  });
});
