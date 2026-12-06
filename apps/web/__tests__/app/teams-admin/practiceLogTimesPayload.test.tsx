/**
 * PracticeLogClient — 保存時に RPC へ送るタイム
 *
 * 入力のあるマスだけを送る。空のマス (time=0) を送ると、DB の Free の件数上限
 * (enforce_free_practice_times_limit。行の数で数える) に入力していないマスまで数えられ、
 * Free の管理者は 19マス以上のメニューを、1マスしか入れていなくても保存できなくなる。
 * 以前の web は空のマスも time=0 の行として保存していたので、その行を読み込んで保存し直す場合も同じ。
 */
import React from "react";
import { renderWithQueryClient as render, waitFor, fireEvent } from "@/__tests__/helpers/teamQueryTestUtils";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { PracticeTag } from "@apps/shared/types";
import PracticeLogClient from "../../../app/[locale]/(authenticated)/teams-admin/[teamId]/practices/[practiceId]/logs/_client/PracticeLogClient";

vi.mock("next-intl", async (importOriginal) => {
  const original = await importOriginal<typeof import("next-intl")>();
  return {
    ...original,
    useTranslations: () => ((key: string, vars?: Record<string, unknown>) =>
      vars ? `${key}:${JSON.stringify(vars)}` : key) as unknown as ReturnType<
      typeof original.useTranslations
    >,
    useLocale: () => "ja",
  };
});

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
}));

vi.mock("@/contexts/AuthProvider", () => ({
  useAuth: () => ({ supabase: { rpc: mocks.rpc }, subscription: null }),
}));

const basePractice = {
  id: "practice-1",
  user_id: "admin-1",
  team_id: "team-1",
  date: "2026-01-01",
  title: null,
  place: null,
  note: null,
  created_at: "2020-01-01T00:00:00Z",
  updated_at: "2020-01-01T00:00:00Z",
  team: { id: "team-1", name: "チーム" },
};

const members = [
  { id: "user-1", user_id: "user-1", role: "admin", users: { id: "user-1", name: "太郎" } },
];

describe("PracticeLogClient — 保存時に RPC へ送るタイム", () => {
  beforeEach(() => {
    mocks.push.mockClear();
    mocks.rpc.mockReset();
    mocks.rpc.mockResolvedValue({ data: { success: true }, error: null });
  });

  it("空のマス (time=0) は送らず、入力のあるマスだけを送る (以前の web が保存した 0 の行も含めて)", async () => {
    render(
      <PracticeLogClient
        teamId="team-1"
        practiceId="practice-1"
        practice={basePractice}
        members={members}
        existingLogs={[
          {
            id: "log-1",
            user_id: "user-1",
            style: "Fr",
            swim_category: "Swim",
            distance: 50,
            rep_count: 20,
            set_count: 1,
            circle: 60,
            note: null,
            practice_log_tags: [],
            practice_times: [
              { id: "t-1", user_id: "user-1", set_number: 1, rep_number: 1, time: 0 },
              { id: "t-2", user_id: "user-1", set_number: 1, rep_number: 2, time: 31.5 },
              { id: "t-3", user_id: "user-1", set_number: 1, rep_number: 3, time: 0 },
            ],
          },
        ]}
        availableTags={[] as PracticeTag[]}
        presentUserIds={["user-1"]}
      />,
    );

    fireEvent.click(document.querySelector('[data-testid="team-practice-log-submit-button"]')!);

    await waitFor(() => {
      expect(mocks.rpc).toHaveBeenCalledTimes(1);
    });
    const [, args] = mocks.rpc.mock.calls[0]!;
    const logs = (args as { p_logs_data: Array<{ practice_times: unknown[] }> }).p_logs_data;
    expect(logs).toHaveLength(1);
    expect(logs[0]!.practice_times).toEqual([{ set_number: 1, rep_number: 2, time: 31.5 }]);
  });

  it("同じメンバーに同じメニューのログが2件あると別のメニューとして読み込み、保存し直してもタイムは全部残る", async () => {
    const times = (logId: string, base: number) =>
      [1, 2, 3, 4].map((rep) => ({
        id: `${logId}-t${rep}`,
        user_id: "user-1",
        set_number: 1,
        rep_number: rep,
        time: base + rep,
      }));
    const log = (id: string, base: number) => ({
      id,
      user_id: "user-1",
      style: "Fr",
      swim_category: "Swim" as const,
      distance: 100,
      rep_count: 4,
      set_count: 1,
      circle: 90,
      note: null,
      practice_log_tags: [],
      practice_times: times(id, base),
    });
    render(
      <PracticeLogClient
        teamId="team-1"
        practiceId="practice-1"
        practice={basePractice}
        members={members}
        existingLogs={[log("log-a", 60), log("log-b", 70)]}
        availableTags={[] as PracticeTag[]}
        presentUserIds={["user-1"]}
      />,
    );

    fireEvent.click(document.querySelector('[data-testid="team-practice-log-submit-button"]')!);

    await waitFor(() => {
      expect(mocks.rpc).toHaveBeenCalledTimes(1);
    });
    const [, args] = mocks.rpc.mock.calls[0]!;
    const logs = (args as { p_logs_data: Array<{ practice_times: Array<{ time: number }> }> }).p_logs_data;
    expect(logs).toHaveLength(2);
    expect(logs.map((l) => l.practice_times.map((t) => t.time))).toEqual([
      [61, 62, 63, 64],
      [71, 72, 73, 74],
    ]);
  });
});
