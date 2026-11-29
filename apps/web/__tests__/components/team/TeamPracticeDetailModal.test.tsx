/**
 * TeamPracticeDetailModal (web) — チーム練習のタイム一覧
 *
 * mobile の TeamPracticeTimesModal と同じ見せ方:
 *   - メニューごとに、メンバーを平均の速い順に並べる (順位の数字は出さない)
 *   - 行を押すと 1 本ずつのタイムが ①② などの番号無しで 4 列に開き、その人の最速だけ青い太字
 *   - 2 セット以上は「1セット」「2セット」に分けて、それぞれの平均を添える
 *   - タイムが無い人は最後に「タイム未記録」で、開けない
 *   - 自分の行は薄い青の背景
 *
 * まとめ方・並び順の計算そのものは packages/shared/__tests__/utils/teamPracticeTimes.test.ts で見ている。
 */
import React from "react";
import { describe, it, expect, vi } from "vitest";
import { screen, within, fireEvent } from "@testing-library/react";
import { renderWithI18n } from "@/__tests__/helpers/teamQueryTestUtils";

const mocks = vi.hoisted(() => ({
  supabase: {} as Record<string, unknown>,
  orderCalls: [] as unknown[][],
}));

vi.mock("@/contexts/AuthProvider", () => ({
  useAuth: vi.fn(() => ({ supabase: mocks.supabase, user: { id: "me" } })),
}));

import TeamPracticeDetailModal from "@/components/team/TeamPracticeDetailModal";

/** responses を順に返す (最後の 1 つは使い回す)。再試行のテストで 1 回目だけ失敗させるため */
function setData(data: unknown, error: { message: string } | null = null, ...rest: Array<{ data: unknown; error: { message: string } | null }>) {
  mocks.orderCalls = [];
  const responses = [{ data, error }, ...rest];
  let calls = 0;
  const builder = {
    select: () => builder,
    eq: () => builder,
    order: (...args: unknown[]) => {
      mocks.orderCalls.push(args);
      return builder;
    },
    single: () => Promise.resolve(responses[Math.min(calls++, responses.length - 1)]),
  };
  mocks.supabase = { from: () => builder };
}

function log(
  id: string,
  userId: string,
  name: string,
  entries: Array<[number, number, number]>,
  overrides: Record<string, unknown> = {},
) {
  return {
    id,
    user_id: userId,
    style: "Fr",
    swim_category: "Swim",
    rep_count: 4,
    set_count: 1,
    distance: 100,
    circle: 90,
    note: null,
    practice_times: entries.map(([set, rep, time], i) => ({
      id: `${id}-${i}`,
      set_number: set,
      rep_number: rep,
      time,
      user_id: userId,
    })),
    practice_log_tags: [],
    users: { name, profile_image_path: null },
    ...overrides,
  };
}

function practice(logs: unknown[]) {
  return { id: "p-1", date: "2026-11-27", title: "朝練", place: "市民プール", note: null, practice_logs: logs };
}

function renderModal({ isAdmin = false, onClose = vi.fn() }: { isAdmin?: boolean; onClose?: () => void } = {}) {
  return renderWithI18n(
    <TeamPracticeDetailModal
      isOpen
      onClose={onClose}
      practiceId="p-1"
      heading="11月27日(金) 朝練"
      isAdmin={isAdmin}
    />,
  );
}

describe("TeamPracticeDetailModal — タイム一覧", () => {
  it("見出しは「日付 練習名 のタイム」で、ログは入力順に並べて取得する", async () => {
    setData(practice([]));
    renderModal();

    expect(await screen.findByText("まだ記録がありません")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "11月27日(金) 朝練 のタイム" })).toBeInTheDocument();
    expect(mocks.orderCalls).toEqual([
      ["created_at", { referencedTable: "practice_logs", ascending: true }],
    ]);
  });

  it("平均の速い順に並び、順位の数字は出さない。タイムが無い人は最後で開けない", async () => {
    setData(
      practice([
        log("l-slow", "u-slow", "鈴木", [[1, 1, 70], [1, 2, 71], [1, 3, 72], [1, 4, 73]]),
        log("l-none", "u-none", "高橋", []),
        log("l-fast", "u-fast", "田中", [[1, 1, 64.8], [1, 2, 65.6]]),
      ]),
    );
    renderModal();

    await screen.findByText("田中");
    const rows = screen.getAllByTestId(/^practice-times-row-/).map((r) => r.dataset.testid);
    expect(rows).toEqual([
      "practice-times-row-l-fast",
      "practice-times-row-l-slow",
      "practice-times-row-l-none",
    ]);
    expect(screen.getByText("最速 1:04.80 · 2/4本")).toBeInTheDocument();
    expect(screen.getByText("タイム未記録")).toBeInTheDocument();
    expect(
      within(screen.getByTestId("practice-times-row-l-none")).queryByRole("button"),
    ).not.toBeInTheDocument();
  });

  it("行を押すと 1 本ずつのタイムが番号無しで開き、その人の最速だけ青い太字になる", async () => {
    setData(practice([log("l-1", "u-1", "田中", [[1, 1, 65.1], [1, 2, 64.8], [1, 3, 66], [1, 4, 65.5]])]));
    renderModal();

    await screen.findByText("田中");
    expect(screen.queryByText("1:05.10")).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId("practice-times-row-l-1")).getByRole("button"));

    const row = screen.getByTestId("practice-times-row-l-1");
    expect(within(row).getByText("1:04.80")).toHaveAttribute("data-fastest", "true");
    expect(within(row).getByText("1:04.80").className).toContain("font-bold");
    expect(within(row).getByText("1:04.80").className).toContain("text-blue-600");
    expect(within(row).getByText("1:05.10")).not.toHaveAttribute("data-fastest");
    expect(within(row).queryByText(/①|②/)).not.toBeInTheDocument();
    expect(within(row).queryByText("1セット")).not.toBeInTheDocument();
  });

  it("2 セット以上は「1セット」「2セット」に分け、それぞれの平均を添える", async () => {
    setData(
      practice([
        log("l-1", "u-1", "田中", [[1, 1, 30], [1, 2, 32], [2, 1, 31], [2, 2, 33]], {
          rep_count: 2,
          set_count: 2,
          distance: 50,
        }),
      ]),
    );
    renderModal();

    await screen.findByText("田中");
    fireEvent.click(within(screen.getByTestId("practice-times-row-l-1")).getByRole("button"));
    expect(screen.getByText("1セット")).toBeInTheDocument();
    expect(screen.getByText("2セット")).toBeInTheDocument();
    expect(screen.getByText("平均 31.00")).toBeInTheDocument();
    expect(screen.getByText("平均 32.00")).toBeInTheDocument();
    expect(screen.getByText(/50m × 2本 × 2セット/)).toBeInTheDocument();
  });

  it("自分の行は薄い青の背景にする", async () => {
    setData(practice([log("l-me", "me", "自分", [[1, 1, 60]]), log("l-other", "u-2", "他人", [[1, 1, 61]])]));
    renderModal();

    await screen.findByText("自分");
    expect(screen.getByTestId("practice-times-row-l-me").className).toContain("bg-blue-50");
    expect(screen.getByTestId("practice-times-row-l-other").className).not.toContain("bg-blue-50");
  });

  it("取得に失敗したらエラーを出す", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    setData(null, { message: "network" });
    renderModal();

    expect(await screen.findByText("練習タイムの取得に失敗しました")).toBeInTheDocument();
  });

  describe("個人メモ・個人タグの表示範囲", () => {
    const tag = (id: string, name: string, owner: string, color: string | null = "#FDE68A") => ({
      practice_tag_id: id,
      practice_tags: { id, name, color, user_id: owner },
    });
    const data = () =>
      practice([
        log("l-me", "me", "自分", [[1, 1, 60]], {
          note: "自分のメモ",
          practice_log_tags: [tag("t-me", "自分のタグ", "me")],
        }),
        log("l-other", "u-2", "他人", [[1, 1, 61]], {
          note: "他人の体調メモ",
          // 色が未設定 (NULL) のタグがあっても落ちない
          practice_log_tags: [tag("t-other", "他人のタグ", "u-2", null)],
        }),
      ]);
    const openRow = (logId: string) =>
      fireEvent.click(within(screen.getByTestId(`practice-times-row-${logId}`)).getByRole("button"));

    it("一般メンバー・保護者には、自分の行のメモとタグだけを出す", async () => {
      setData(data());
      renderModal({ isAdmin: false });

      await screen.findByText("他人");
      openRow("l-me");
      openRow("l-other");
      expect(screen.getByText("自分のメモ")).toBeInTheDocument();
      expect(screen.getByText("自分のタグ")).toBeInTheDocument();
      expect(screen.queryByText("他人の体調メモ")).not.toBeInTheDocument();
      expect(screen.queryByText("他人のタグ")).not.toBeInTheDocument();
    });

    it("管理者には全員の行のメモとタグを、それぞれの行に出す (色が NULL のタグは既定色)", async () => {
      setData(data());
      renderModal({ isAdmin: true });

      await screen.findByText("他人");
      openRow("l-other");
      expect(screen.getByText("他人の体調メモ")).toBeInTheDocument();
      const otherTag = within(screen.getByTestId("practice-times-row-l-other")).getByText("他人のタグ");
      expect(otherTag).toHaveStyle({ backgroundColor: "#E5E7EB" });
      // タグは行ごとに出す (他人のタグが自分の行に出ない)
      expect(
        within(screen.getByTestId("practice-times-row-l-me")).queryByText("他人のタグ"),
      ).not.toBeInTheDocument();
    });
  });

  describe("閉じる操作と再試行", () => {
    it("Esc で閉じる (変換中の Esc では閉じない)", async () => {
      setData(practice([]));
      const onClose = vi.fn();
      renderModal({ onClose });

      await screen.findByText("まだ記録がありません");
      // 日本語入力の変換中の Esc では閉じない
      fireEvent.keyDown(document, { key: "Escape", isComposing: true });
      fireEvent.keyDown(document, { key: "Escape", keyCode: 229 });
      expect(onClose).not.toHaveBeenCalled();
      fireEvent.keyDown(document, { key: "Escape" });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("背景はボタンとして読み上げられ、Enter / Space でも閉じる", async () => {
      setData(practice([]));
      const onClose = vi.fn();
      renderModal({ onClose });

      const backdrop = screen.getByTestId("practice-times-backdrop");
      expect(backdrop).toHaveAttribute("role", "button");
      expect(backdrop).toHaveAttribute("tabindex", "0");
      expect(backdrop).toHaveAccessibleName("背景を押して閉じる");
      fireEvent.keyDown(backdrop, { key: "Enter" });
      fireEvent.keyDown(backdrop, { key: " " });
      expect(onClose).toHaveBeenCalledTimes(2);
    });

    it("読み込みに失敗したら再試行のボタンを出し、押すと取り直す", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      setData(null, { message: "network" }, { data: practice([]), error: null });
      renderModal();

      fireEvent.click(await screen.findByTestId("practice-times-retry"));
      expect(await screen.findByText("まだ記録がありません")).toBeInTheDocument();
    });
  });
});
