/**
 * マイルストーンの達成判定・ステータス遷移 (updateAllMilestoneStatuses) の境界と失敗経路。
 *
 * 固定する観点:
 *  - 判定: practice_times が配列でなく1件のオブジェクト / null で返っても数え方を変えない
 *  - 判定: 練習ログの取得に失敗しても大会記録で判定する (1本×1セット)。2本以上は取得失敗なら未達成
 *  - 判定: 平均タイムはちょうど目標タイムで達成、超えたら未達成 (<= の境界)
 *  - 進行中への遷移: 判定には満たないが関連する記録がある未着手だけ in_progress にする
 *  - 期限切れ: 期限 (YYYY-MM-DD) が今日より前で未達成なら expired、未来や達成済みはそのまま
 *  - 失敗の隔離: 1件の更新エラーはログに残して外に投げない。一覧取得の失敗では何もしない
 *  - 達成記録の保存: 重複チェックの失敗では保存を止めない、既存があれば保存しない、
 *    insert の重複エラーは警告・それ以外はエラーとしてログに残す
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { GoalAPI, configureMilestoneJudgment } from "../../api/goals";
import type { Milestone } from "../../types";

type Filter = [string, ...unknown[]];
interface Call {
  table: string;
  op: "select" | "insert" | "update" | "upsert" | "delete";
  payload?: unknown;
  filters: Filter[];
}
type Resp = { data?: unknown; error?: unknown };

/** 呼び出しごとに応答を決められる Supabase (goals.queryAndErrorPaths.test.ts と同じ形) */
function fakeSupabase(respond: (call: Call) => Resp) {
  const calls: Call[] = [];
  const client = {
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: "u1" } }, error: null })) },
    from: vi.fn((table: string) => {
      const call: Call = { table, op: "select", filters: [] };
      calls.push(call);
      const settle = () => {
        const r = respond(call);
        return { data: r.data ?? null, error: r.error ?? null };
      };
      const chain: Record<string, unknown> = {};
      for (const op of ["insert", "update", "upsert", "delete"] as const) {
        chain[op] = (payload?: unknown) => {
          call.op = op;
          call.payload = payload;
          return chain;
        };
      }
      for (const m of ["select", "eq", "neq", "in", "is", "not", "or", "gte", "lte", "gt", "lt", "ilike", "order", "limit"]) {
        chain[m] = (...args: unknown[]) => {
          call.filters.push([m, ...args]);
          return chain;
        };
      }
      chain.single = async () => settle();
      chain.maybeSingle = async () => settle();
      chain.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
        Promise.resolve().then(settle).then(res, rej);
      return chain;
    }),
  };
  return { client: client as unknown as SupabaseClient, calls };
}

const hasFilter = (call: Call, method: string, column: string) =>
  call.filters.some(([m, c]) => m === method && c === column);

function milestone(over: Partial<Milestone> = {}): Milestone {
  return {
    id: "m1",
    goal_id: "g1",
    title: "t",
    type: "reps_time",
    params: { distance: 50, reps: 1, sets: 1, target_average_time: 30, style: "Fr", swim_category: "Swim", circle: 0 },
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

/** 2本×1セット (大会記録は見ない) */
const repsMilestone = (over: Partial<Milestone> = {}) =>
  milestone({
    params: { distance: 50, reps: 2, sets: 1, target_average_time: 30, style: "Fr", swim_category: "Swim", circle: 60 },
    ...over,
  });

const setMilestone = (over: Partial<Milestone> = {}) =>
  milestone({
    type: "set",
    params: { distance: 50, reps: 4, sets: 1, circle: 60, style: "Fr", swim_category: "Swim" },
    ...over,
  });

/** milestones の一覧取得 (select) は list を返し、更新は成功させる。それ以外は others で決める */
function statusesFake(list: Milestone[], others: (call: Call) => Resp = () => ({ data: [] })) {
  return fakeSupabase((c) => {
    if (c.table === "milestones") return c.op === "select" ? { data: list } : { data: {} };
    return others(c);
  });
}

const milestoneUpdates = (calls: Call[]) =>
  calls.filter((c) => c.table === "milestones" && c.op === "update").map((c) => c.payload);

describe("checkMilestoneAchievement の境界", () => {
  it("記録から判定できない型 (other) は問い合わせずに未達成", async () => {
    const { client, calls } = fakeSupabase(() => ({ data: [] }));
    const result = await new GoalAPI(client).checkMilestoneAchievement(milestone({ type: "other", params: {} as Milestone["params"] }));
    expect(result).toEqual({ achieved: false, achievementData: undefined });
    expect(calls).toHaveLength(0);
  });

  it("1本×1セット: practice_times が1件のオブジェクトで返っても、その本のタイムで達成にする", async () => {
    const { client } = fakeSupabase((c) =>
      c.table === "practice_logs" ? { data: [{ id: "pl1", practice_times: { time: 29.5 } }] } : { data: [] },
    );
    const result = await new GoalAPI(client).checkMilestoneAchievement(milestone());
    expect(result).toEqual({
      achieved: true,
      achievementData: { practiceLogId: "pl1", achievedValue: { time: 29.5, target_time: 30 } },
    });
  });

  it("1本×1セット: 練習ログの取得が失敗しても大会記録で判定する", async () => {
    const { client, calls } = fakeSupabase((c) =>
      c.table === "practice_logs" ? { error: { message: "timeout" } } : { data: [{ id: "r1", time: 29.9 }] },
    );
    const result = await new GoalAPI(client).checkMilestoneAchievement(milestone());
    expect(result).toEqual({
      achieved: true,
      achievementData: { recordId: "r1", achievedValue: { time: 29.9, target_time: 30 } },
    });
    expect(calls.map((c) => c.table)).toEqual(["practice_logs", "records"]);
  });

  it("1本×1セット: practice_times が null のログは0本として扱い、大会記録も無ければ未達成", async () => {
    const { client } = fakeSupabase((c) =>
      c.table === "practice_logs" ? { data: [{ id: "pl1", practice_times: null }] } : { data: [] },
    );
    await expect(new GoalAPI(client).checkMilestoneAchievement(milestone())).resolves.toEqual({
      achieved: false,
      achievementData: undefined,
    });
  });

  it("2本以上: 練習ログの取得に失敗したら未達成 (大会記録は見ない)", async () => {
    const { client, calls } = fakeSupabase(() => ({ error: { message: "timeout" } }));
    await expect(new GoalAPI(client).checkMilestoneAchievement(repsMilestone())).resolves.toEqual({
      achieved: false,
      achievementData: undefined,
    });
    expect(calls.map((c) => c.table)).toEqual(["practice_logs"]);
  });

  it("2本以上: 1件のオブジェクト / null の practice_times では本数が足りず未達成", async () => {
    const { client } = fakeSupabase(() => ({
      data: [
        { id: "pl1", practice_times: { time: 20, set_number: 1, rep_number: 1 } },
        { id: "pl2", practice_times: null },
      ],
    }));
    await expect(new GoalAPI(client).checkMilestoneAchievement(repsMilestone())).resolves.toMatchObject({
      achieved: false,
    });
  });

  it("2本以上: 平均がちょうど目標タイムなら達成、0.01秒でも超えたら未達成", async () => {
    const times = (a: number, b: number) => [
      { time: a, set_number: 1, rep_number: 1 },
      { time: b, set_number: 1, rep_number: 2 },
    ];
    const atTarget = fakeSupabase(() => ({
      data: [{ id: "pl1", rep_count: 2, set_count: 1, practice_times: times(29.5, 30.5) }],
    }));
    await expect(new GoalAPI(atTarget.client).checkMilestoneAchievement(repsMilestone())).resolves.toMatchObject({
      achieved: true,
      achievementData: {
        practiceLogId: "pl1",
        achievedValue: { average_time: 30, set_averages: [{ set_number: 1, average_time: 30 }], times: [29.5, 30.5] },
      },
    });

    const over = fakeSupabase(() => ({
      data: [{ id: "pl1", rep_count: 2, set_count: 1, practice_times: times(29.5, 30.52) }],
    }));
    await expect(new GoalAPI(over.client).checkMilestoneAchievement(repsMilestone())).resolves.toMatchObject({
      achieved: false,
    });
  });
});

describe("updateAllMilestoneStatuses の遷移と失敗経路", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    configureMilestoneJudgment({ autoAchieve: true });
    errorSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it("一覧取得に失敗したら判定も更新もしない", async () => {
    const { client, calls } = fakeSupabase(() => ({ error: { message: "boom" } }));
    await new GoalAPI(client).updateAllMilestoneStatuses("u1");
    expect(calls).toHaveLength(1);
  });

  describe("未着手 → 進行中 (関連する記録の有無)", () => {
    it("1本×1セット: 練習ログに practice_times が1件のオブジェクトであれば進行中にする", async () => {
      const { client, calls } = statusesFake([milestone({ status: "not_started" })], (c) =>
        c.table === "practice_logs" ? { data: [{ id: "pl1", practice_times: { id: "t1" } }] } : { data: [] },
      );
      await new GoalAPI(client).updateAllMilestoneStatuses("u1");
      expect(milestoneUpdates(calls)).toEqual([{ status: "in_progress" }]);
    });

    it("1本×1セット: 練習のタイムが無くても、大会記録があれば進行中にする", async () => {
      const { client, calls } = statusesFake([milestone({ status: "not_started" })], (c) => {
        if (c.table === "practice_logs") {
          return { data: [{ id: "pl1", practice_times: null }, { id: "pl2", practice_times: [] }] };
        }
        // 判定 (目標タイム以下: lte あり) では見つからず、存在確認 (lte なし) では見つかる
        return hasFilter(c, "lte", "time") ? { data: [] } : { data: [{ id: "r1" }] };
      });
      await new GoalAPI(client).updateAllMilestoneStatuses("u1");
      expect(milestoneUpdates(calls)).toEqual([{ status: "in_progress" }]);
    });

    it("1本×1セット: 練習のタイムも大会記録も無ければ未着手のまま", async () => {
      const { client, calls } = statusesFake([milestone({ status: "not_started" })], (c) =>
        c.table === "practice_logs" ? { data: [{ id: "pl1", practice_times: [] }] } : { data: [] },
      );
      await new GoalAPI(client).updateAllMilestoneStatuses("u1");
      expect(milestoneUpdates(calls)).toEqual([]);
    });

    it("2本以上: practice_times が1件のオブジェクトなら進行中、null だけなら未着手のまま", async () => {
      const withTime = statusesFake([repsMilestone({ status: "not_started" })], () => ({
        data: [{ id: "pl1", practice_times: { id: "t1" } }],
      }));
      await new GoalAPI(withTime.client).updateAllMilestoneStatuses("u1");
      expect(milestoneUpdates(withTime.calls)).toEqual([{ status: "in_progress" }]);

      const nullOnly = statusesFake([repsMilestone({ status: "not_started" })], () => ({
        data: [{ id: "pl1", practice_times: null }],
      }));
      await new GoalAPI(nullOnly.client).updateAllMilestoneStatuses("u1");
      expect(milestoneUpdates(nullOnly.calls)).toEqual([]);
    });
  });

  describe("期限切れ", () => {
    it("期限が今日より前で未達成なら expired にする", async () => {
      const { client, calls } = statusesFake([setMilestone({ deadline: "2000-01-01" })]);
      await new GoalAPI(client).updateAllMilestoneStatuses("u1");
      expect(milestoneUpdates(calls)).toEqual([{ status: "expired" }]);
    });

    it("期限が未来なら何も変えない", async () => {
      const { client, calls } = statusesFake([setMilestone({ deadline: "2999-12-31" })]);
      await new GoalAPI(client).updateAllMilestoneStatuses("u1");
      expect(milestoneUpdates(calls)).toEqual([]);
    });

    it("期限を過ぎていても、今回の判定で達成したら expired にしない", async () => {
      const { client, calls } = statusesFake([setMilestone({ deadline: "2000-01-01" })], (c) =>
        c.table === "practice_logs" ? { data: [{ id: "pl1" }] } : { data: null },
      );
      await new GoalAPI(client).updateAllMilestoneStatuses("u1");
      const updates = milestoneUpdates(calls) as Array<{ status?: string }>;
      expect(updates.map((u) => u.status)).toEqual(["achieved"]);
    });
  });

  it("既に achieved の行は、条件を満たしていても更新しない", async () => {
    const { client, calls } = statusesFake([setMilestone({ status: "achieved" })], (c) =>
      c.table === "practice_logs" ? { data: [{ id: "pl1" }] } : { data: null },
    );
    await new GoalAPI(client).updateAllMilestoneStatuses("u1");
    expect(milestoneUpdates(calls)).toEqual([]);
    expect(calls.some((c) => c.table === "milestone_achievements")).toBe(false);
  });

  it("自動モード: 候補ありの達成更新が失敗したらログに残し、根拠は書かない (例外は外に出ない)", async () => {
    const candidate = { practice_log_id: "pl0", record_id: null, achieved_value: {}, detected_at: "2026-10-02T00:00:00Z" };
    const { client, calls } = fakeSupabase((c) => {
      if (c.table === "milestones") {
        return c.op === "select" ? { data: [setMilestone({ achievement_candidate: candidate })] } : { error: { message: "rls" } };
      }
      return c.table === "practice_logs" ? { data: [{ id: "pl1" }] } : { data: null };
    });

    await expect(new GoalAPI(client).updateAllMilestoneStatuses("u1")).resolves.toBeUndefined();

    expect(calls.some((c) => c.table === "milestone_achievements")).toBe(false);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("m1"), { message: "rls" });
  });

  it("確認モード: 進行中の行には候補だけを置き (status は送らない)、根拠が練習ログなら record_id は null", async () => {
    configureMilestoneJudgment({ autoAchieve: false });
    const { client, calls } = statusesFake([setMilestone({ status: "in_progress" })], (c) =>
      c.table === "practice_logs" ? { data: [{ id: "pl1" }] } : { data: null },
    );

    await new GoalAPI(client).updateAllMilestoneStatuses("u1");

    const updates = milestoneUpdates(calls) as Array<Record<string, unknown>>;
    expect(updates).toHaveLength(1);
    expect(updates[0]).not.toHaveProperty("status");
    expect(updates[0]?.achievement_candidate).toMatchObject({ practice_log_id: "pl1", record_id: null });
  });

  it("確認モード: 候補の保存が失敗したらログに残す", async () => {
    configureMilestoneJudgment({ autoAchieve: false });
    const { client } = fakeSupabase((c) => {
      if (c.table === "milestones") return c.op === "select" ? { data: [setMilestone()] } : { error: { message: "rls" } };
      return c.table === "practice_logs" ? { data: [{ id: "pl1" }] } : { data: null };
    });
    await new GoalAPI(client).updateAllMilestoneStatuses("u1");
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("m1"), { message: "rls" });
  });

  it("満たさなくなった候補の取り下げが失敗したら、その後の遷移はせずログに残す", async () => {
    const candidate = { practice_log_id: "pl0", record_id: null, achieved_value: {}, detected_at: "2026-10-02T00:00:00Z" };
    const { client, calls } = fakeSupabase((c) => {
      if (c.table === "milestones") {
        return c.op === "select"
          ? { data: [setMilestone({ status: "not_started", deadline: "2000-01-01", achievement_candidate: candidate })] }
          : { error: { message: "rls" } };
      }
      return { data: [] };
    });

    await new GoalAPI(client).updateAllMilestoneStatuses("u1");

    expect(milestoneUpdates(calls)).toEqual([{ achievement_candidate: null }]);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("m1"), { message: "rls" });
  });

  describe("達成記録 (milestone_achievements) の保存", () => {
    /** set 型が practice_logs pl1 で達成する状況で、milestone_achievements の応答だけ差し替える */
    function achievingFake(achievements: (call: Call) => Resp) {
      return statusesFake([setMilestone()], (c) => {
        if (c.table === "practice_logs") return { data: [{ id: "pl1" }] };
        return achievements(c);
      });
    }
    const inserts = (calls: Call[]) =>
      calls.filter((c) => c.table === "milestone_achievements" && c.op === "insert");

    it("重複チェック自体が失敗 (PGRST116 以外) しても、警告を出して保存は続ける", async () => {
      const { client, calls } = achievingFake((c) => (c.op === "select" ? { error: { code: "XX000", message: "x" } } : {}));
      await new GoalAPI(client).updateAllMilestoneStatuses("u1");
      expect(warnSpy).toHaveBeenCalled();
      expect(inserts(calls)).toHaveLength(1);
      expect(inserts(calls)[0]?.payload).toMatchObject({ milestone_id: "m1", practice_log_id: "pl1", record_id: null });
    });

    it("重複チェックの PGRST116 (行なし) は正常扱いで、警告なしに保存する", async () => {
      const { client, calls } = achievingFake((c) => (c.op === "select" ? { error: { code: "PGRST116", message: "none" } } : {}));
      await new GoalAPI(client).updateAllMilestoneStatuses("u1");
      expect(warnSpy).not.toHaveBeenCalled();
      expect(inserts(calls)).toHaveLength(1);
    });

    it("同じ根拠の達成記録が既にあれば保存しない", async () => {
      const { client, calls } = achievingFake((c) => (c.op === "select" ? { data: { id: "a1" } } : {}));
      await new GoalAPI(client).updateAllMilestoneStatuses("u1");
      expect(inserts(calls)).toHaveLength(0);
    });

    it("insert がメッセージ上 duplicate / unique の重複エラーなら警告だけ、それ以外はエラーとしてログに残す", async () => {
      const dup = achievingFake((c) => (c.op === "insert" ? { error: { code: "P0001", message: "duplicate key value" } } : {}));
      await new GoalAPI(dup.client).updateAllMilestoneStatuses("u1");
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("既に存在します"), "duplicate key value");
      expect(errorSpy).not.toHaveBeenCalled();

      warnSpy.mockClear();
      const uniq = achievingFake((c) => (c.op === "insert" ? { error: { code: "P0001", message: "violates unique constraint" } } : {}));
      await new GoalAPI(uniq.client).updateAllMilestoneStatuses("u1");
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("既に存在します"), "violates unique constraint");
      expect(errorSpy).not.toHaveBeenCalled();

      const other = { code: "23503", message: "foreign key violation" };
      const fk = achievingFake((c) => (c.op === "insert" ? { error: other } : {}));
      await new GoalAPI(fk.client).updateAllMilestoneStatuses("u1");
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("保存に失敗"), other);
    });
  });
});
