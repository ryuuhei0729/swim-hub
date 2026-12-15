/**
 * マイルストーンの自動判定で、セット数とサークルを見る規則 (2026-12-14 にユーザーが決めた仕様)。
 *
 * 固定する観点:
 *  - 練習タイム目標 (複数本): 目標の本数以上のタイムが入ったセットが目標のセット数以上あり、
 *    それらのセットの平均がすべて目標以下なら達成。1 セットでも平均が超えたら未達成
 *  - 練習タイム目標 (複数本): タイムが本数に足りないセットは数えない。本数・セット数の範囲外のタイムも数えない
 *  - 練習タイム目標 (複数本): 問い合わせでセット数 (set_count >= 目標) を絞る。目標のセット数が壊れていれば問い合わせずに未達成
 *  - 練習タイム目標 (複数本): 平均がちょうど目標なら、浮動小数の誤差があっても達成 (1/100 秒の整数で比べる)
 *  - サークルイン目標: サークルが目標と同じか短いログだけを数える (circle <= 目標で問い合わせる)。
 *    目標側のサークルが正でなければ問い合わせずに未達成
 */
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { GoalAPI } from "../../api/goals";
import type { Milestone } from "../../types";

type Filter = [string, ...unknown[]];
interface Call {
  table: string;
  filters: Filter[];
}

/** practice_logs の select に data を返す Supabase (フィルタは記録するだけで、絞り込みはしない) */
function fakeSupabase(data: unknown[]) {
  const calls: Call[] = [];
  const client = {
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: "u1" } }, error: null })) },
    from: vi.fn((table: string) => {
      const call: Call = { table, filters: [] };
      calls.push(call);
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "eq", "gt", "gte", "lte", "ilike", "order", "limit"]) {
        chain[m] = (...args: unknown[]) => {
          call.filters.push([m, ...args]);
          return chain;
        };
      }
      chain.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
        Promise.resolve({ data, error: null }).then(res, rej);
      return chain;
    }),
  };
  return { client: client as unknown as SupabaseClient, calls };
}

function milestone(over: Partial<Milestone>): Milestone {
  return {
    id: "m1",
    goal_id: "g1",
    title: "t",
    type: "reps_time",
    params: { distance: 50, reps: 2, sets: 2, target_average_time: 30, style: "Fr", swim_category: "Swim", circle: 60 },
    deadline: null,
    status: "in_progress",
    achieved_at: null,
    reflection_done: false,
    reflection_note: null,
    achievement_candidate: null,
    candidate_dismissed_at: null,
    created_at: "2026-10-01T00:00:00Z",
    updated_at: "",
    ...over,
  } as Milestone;
}

/** 2本×2セット・平均30秒の練習タイム目標 */
const repsMilestone = milestone({});

/** [セット][本] のタイムから practice_times を作る */
const timesOf = (sets: number[][]) =>
  sets.flatMap((reps, s) => reps.map((time, r) => ({ time, set_number: s + 1, rep_number: r + 1 })));

const log = (sets: number[][], over: Record<string, unknown> = {}) => ({
  id: "pl1",
  rep_count: 2,
  set_count: sets.length,
  practice_times: timesOf(sets),
  ...over,
});

async function judge(m: Milestone, data: unknown[]) {
  const { client, calls } = fakeSupabase(data);
  const result = await new GoalAPI(client).checkMilestoneAchievement(m);
  return { result, calls };
}

describe("練習タイム目標 (複数本): セット数", () => {
  it("目標のセット数ぶん、どのセットも平均が目標以下なら達成。根拠には全体の平均とセットごとの平均を残す", async () => {
    // 2 セット目の平均はちょうど目標 (30.00) で達成側
    const { result } = await judge(repsMilestone, [log([[29, 30], [30, 30]])]);
    expect(result).toEqual({
      achieved: true,
      achievementData: {
        practiceLogId: "pl1",
        achievedValue: {
          average_time: 29.75,
          target_average_time: 30,
          set_averages: [
            { set_number: 1, average_time: 29.5 },
            { set_number: 2, average_time: 30 },
          ],
          times: [29, 30, 30, 30],
        },
      },
    });
  });

  it("どれか 1 セットでも平均が目標を超えたら、全体の平均が目標以下でも未達成", async () => {
    // 2 セット目の平均は 30.5 で目標超え (全体の平均は 29.75)
    const { result } = await judge(repsMilestone, [log([[28, 29], [30, 31]])]);
    expect(result.achieved).toBe(false);
  });

  it("泳ぎ切ったセットが目標のセット数に足りなければ、平均を満たしていても未達成", async () => {
    const { result } = await judge(repsMilestone, [log([[29, 29], [29]])]);
    expect(result.achieved).toBe(false);
  });

  it("目標より多いセットを泳いだログは、全セットが目標以下なら達成", async () => {
    const { result } = await judge(repsMilestone, [log([[29, 29], [30, 30], [29.5, 29.5]])]);
    expect(result).toMatchObject({ achieved: true, achievementData: { achievedValue: { times: [29, 29, 30, 30, 29.5, 29.5] } } });
  });

  it("本数・セット数の範囲外に残ったタイムは数えない", async () => {
    // 3 セット目のタイムは set_count=2 の範囲外 (セット数を減らしたあとに残った行)
    const stale = log([[29, 29], [29, 29]], {
      practice_times: [...timesOf([[29, 29], [29, 29]]), { time: 40, set_number: 3, rep_number: 1 }, { time: 40, set_number: 3, rep_number: 2 }],
    });
    const { result } = await judge(repsMilestone, [stale]);
    expect(result).toMatchObject({ achieved: true, achievementData: { achievedValue: { average_time: 29 } } });
  });

  it("4本の平均がちょうど目標 (浮動小数の和では目標をわずかに超える組) なら達成", async () => {
    // 30.75 + 29.94 + 30.81 + 28.46 を浮動小数で足して 4 で割ると 29.990000000000002 になる
    const m = milestone({
      params: { distance: 50, reps: 4, sets: 1, target_average_time: 29.99, style: "Fr", swim_category: "Swim", circle: 60 },
    });
    const { result } = await judge(m, [log([[30.75, 29.94, 30.81, 28.46]], { rep_count: 4 })]);
    expect(result).toMatchObject({ achieved: true, achievementData: { achievedValue: { average_time: 29.99 } } });
  });

  it("ログの本数を超える本番号のタイムは数えない", async () => {
    // rep_count=2 のログに 3 本目 (本数を減らしたあとに残った行) がある。数えると 1 本目〜2 本目だけの平均と同じでも、
    // 本番号が範囲外の行で本数を満たしたことにしない
    const stale = log([[29], [29, 29]], {
      practice_times: [...timesOf([[29], [29, 29]]), { time: 29, set_number: 1, rep_number: 3 }],
    });
    const { result } = await judge(repsMilestone, [stale]);
    expect(result.achieved).toBe(false);
  });

  it.each([0, 1.5, null, "2"])("目標のセット数が %s なら問い合わせずに未達成", async (sets) => {
    const m = milestone({
      params: { distance: 50, reps: 2, sets, target_average_time: 30, style: "Fr", swim_category: "Swim", circle: 60 } as Milestone["params"],
    });
    const { result, calls } = await judge(m, [log([[29, 29], [29, 29]])]);
    expect(result.achieved).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("条件を満たさないログを飛ばして、次のログで達成にする", async () => {
    const { result } = await judge(repsMilestone, [
      log([[31, 31], [31, 31]], { id: "slow" }),
      log([[29, 29], [29, 29]], { id: "fast" }),
    ]);
    expect(result).toMatchObject({ achieved: true, achievementData: { practiceLogId: "fast" } });
  });

  it("問い合わせで set_count を目標のセット数以上に絞る", async () => {
    const { calls } = await judge(repsMilestone, []);
    expect(calls[0]?.filters).toContainEqual(["gte", "set_count", 2]);
  });
});

describe("サークルイン目標: サークル", () => {
  const setMilestone = (circle: unknown) =>
    milestone({
      type: "set",
      params: { distance: 200, reps: 4, sets: 3, circle, style: "Fr", swim_category: "Swim" } as Milestone["params"],
    });

  it("サークルが目標以下のログだけを問い合わせ、見つかれば達成。根拠にログのサークルを残す", async () => {
    const { result, calls } = await judge(setMilestone(140), [{ id: "pl1", circle: 130 }]);
    expect(calls[0]?.filters).toContainEqual(["lte", "circle", 140]);
    expect(calls[0]?.filters).toContainEqual(["gt", "circle", 0]);
    expect(result).toEqual({
      achieved: true,
      achievementData: {
        practiceLogId: "pl1",
        achievedValue: { distance: 200, reps: 4, sets: 3, circle: 140, log_circle: 130 },
      },
    });
  });

  it("条件に合うログが無ければ未達成", async () => {
    const { result } = await judge(setMilestone(140), []);
    expect(result.achieved).toBe(false);
  });

  it.each([0, -10, null, "140"])("目標のサークルが %s なら問い合わせずに未達成", async (circle) => {
    const { result, calls } = await judge(setMilestone(circle), [{ id: "pl1", circle: 100 }]);
    expect(result.achieved).toBe(false);
    expect(calls).toHaveLength(0);
  });
});
