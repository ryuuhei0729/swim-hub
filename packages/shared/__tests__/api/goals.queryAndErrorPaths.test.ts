/**
 * GoalAPI の「絞り込み条件の組み立て」と「Supabase のエラー・空応答の扱い」。
 *
 * 固定する観点:
 *  - 任意のフィルタ (competitionId / 期間 / 単一ステータス) を渡したときだけ、その条件をクエリに足す
 *  - Supabase が error を返したら握りつぶさず投げる (一覧・作成・更新・削除のすべて)
 *  - data が null (行なし・RLS で見えない) のときは空配列 / null に倒す
 *  - 更新系は渡したフィールドだけを送る (achieved 以外では achieved_at を入れない等)
 *  - 期限切れ目標は大会日が無い・壊れているものを除き、大会日の新しい順に並べる
 *  - 達成候補の確定は、根拠が大会記録だけのときも record_id で milestone_achievements に残す
 */
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { GoalAPI } from "../../api/goals";
import type { Milestone } from "../../types";

type Filter = [string, ...unknown[]];
interface Call {
  table: string;
  op: "select" | "insert" | "update" | "upsert" | "delete";
  payload?: unknown;
  filters: Filter[];
}
type Resp = { data?: unknown; error?: unknown };

/**
 * 呼び出しごとに応答を決められる Supabase。チェーンの全メソッドを記録し、
 * await (then) / single / maybeSingle のときに respond(call) の結果を返す。
 */
function fakeSupabase(respond: (call: Call) => Resp = () => ({}), user: { id: string } | null = { id: "u1" }) {
  const calls: Call[] = [];
  const client = {
    auth: {
      getUser: vi.fn(async () => ({ data: { user }, error: user ? null : { message: "no session" } })),
    },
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

const hasFilter = (call: Call | undefined, method: string, column: string) =>
  !!call?.filters.some(([m, c]) => m === method && c === column);
const filterValue = (call: Call | undefined, method: string, column: string) =>
  call?.filters.find(([m, c]) => m === method && c === column)?.[2];

const DB_ERROR = { code: "42501", message: "permission denied" };

describe("GoalAPI: 絞り込み条件とエラー・空応答", () => {
  describe("createGoal", () => {
    it("新規大会の作成に失敗したら、そのエラーを投げて目標は作らない", async () => {
      const { client, calls } = fakeSupabase((c) => (c.table === "competitions" ? { error: DB_ERROR } : { data: { id: "g1" } }));

      await expect(
        new GoalAPI(client).createGoal({
          userId: "u1",
          competitionData: { title: "大会", date: "2026-12-01", place: "プール", poolType: 0 },
          styleId: 1,
          targetTime: 60,
        }),
      ).rejects.toBe(DB_ERROR);
      expect(calls.map((c) => c.table)).toEqual(["competitions"]);
      expect(calls[0]?.op).toBe("insert");
    });
  });

  describe("getGoals", () => {
    it("competitionId を渡したときだけ competition_id で絞る", async () => {
      const { client, calls } = fakeSupabase(() => ({ data: [] }));
      const api = new GoalAPI(client);

      await api.getGoals();
      await api.getGoals({ competitionId: "comp-9" });

      expect(hasFilter(calls[0], "eq", "competition_id")).toBe(false);
      expect(filterValue(calls[1], "eq", "competition_id")).toBe("comp-9");
      expect(hasFilter(calls[1], "eq", "status")).toBe(false);
    });

    it("Supabase のエラーは投げる / data が null なら空配列", async () => {
      await expect(new GoalAPI(fakeSupabase(() => ({ error: DB_ERROR })).client).getGoals()).rejects.toBe(DB_ERROR);
      await expect(new GoalAPI(fakeSupabase(() => ({ data: null })).client).getGoals()).resolves.toEqual([]);
    });

    it("一覧は competition / style の埋め込みを落とした目標の行だけを返す", async () => {
      const { client } = fakeSupabase(() => ({
        data: [{ id: "g1", target_time: 60, competition: { id: "c1" }, style: { id: 1 } }],
      }));
      await expect(new GoalAPI(client).getGoals()).resolves.toEqual([{ id: "g1", target_time: 60 }]);
    });
  });

  describe("getSelectableCompetitions", () => {
    it("開始日・終了日はそれぞれ渡したときだけ date の下限・上限にする", async () => {
      const { client, calls } = fakeSupabase(() => ({ data: [] }));
      const api = new GoalAPI(client);

      await api.getSelectableCompetitions("2026-01-01", "2026-12-31");
      await api.getSelectableCompetitions(undefined, "2026-12-31");

      expect(filterValue(calls[0], "gte", "date")).toBe("2026-01-01");
      expect(filterValue(calls[0], "lte", "date")).toBe("2026-12-31");
      expect(hasFilter(calls[1], "gte", "date")).toBe(false);
      expect(filterValue(calls[1], "lte", "date")).toBe("2026-12-31");
    });

    it("Supabase のエラーは投げる / data が null なら空配列", async () => {
      await expect(
        new GoalAPI(fakeSupabase(() => ({ error: DB_ERROR })).client).getSelectableCompetitions(),
      ).rejects.toBe(DB_ERROR);
      await expect(
        new GoalAPI(fakeSupabase(() => ({ data: null })).client).getSelectableCompetitions(),
      ).resolves.toEqual([]);
    });
  });

  describe("getGoalWithMilestones", () => {
    it("PGRST116 以外のエラーは null にせず投げる", async () => {
      const { client } = fakeSupabase(() => ({ error: DB_ERROR }));
      await expect(new GoalAPI(client).getGoalWithMilestones("g1")).rejects.toBe(DB_ERROR);
    });
  });

  describe("updateGoal", () => {
    it("achieved 以外のステータスでは achieved_at を入れない。内省メモは reflection_note で送る", async () => {
      const { client, calls } = fakeSupabase(() => ({ data: { id: "g1" } }));

      await new GoalAPI(client).updateGoal("g1", { status: "cancelled", reflectionNote: "次は前半を抑える" });

      expect(calls[0]?.payload).toEqual({ status: "cancelled", reflection_note: "次は前半を抑える" });
      expect(filterValue(calls[0], "eq", "id")).toBe("g1");
    });

    it("Supabase のエラーは投げる", async () => {
      const { client } = fakeSupabase(() => ({ error: DB_ERROR }));
      await expect(new GoalAPI(client).updateGoal("g1", { targetTime: 59 })).rejects.toBe(DB_ERROR);
    });
  });

  describe("getGoalCurrentBestTime", () => {
    it("自己ベストの行がエラーなしで空 (data=null) なら null", async () => {
      const { client } = fakeSupabase((c) =>
        c.table === "goals" ? { data: { style_id: 1, competition: { pool_type: 1 } } } : { data: null },
      );
      await expect(new GoalAPI(client).getGoalCurrentBestTime("g1")).resolves.toBeNull();
    });
  });

  describe("マイルストーンの作成・一覧・更新・削除", () => {
    it("作成: Supabase のエラーは投げる", async () => {
      const { client } = fakeSupabase(() => ({ error: DB_ERROR }));
      await expect(
        new GoalAPI(client).createMilestone({
          goalId: "g1",
          title: "4本×1セット",
          type: "set",
          params: { distance: 50, reps: 4, sets: 1, circle: 60, style: "Fr", swim_category: "Swim" },
        }),
      ).rejects.toBe(DB_ERROR);
    });

    it("一覧: ステータスを1つだけ渡したら in ではなく eq で絞る", async () => {
      const { client, calls } = fakeSupabase(() => ({ data: [] }));

      await new GoalAPI(client).getMilestones("g1", { status: "achieved" });

      expect(filterValue(calls[0], "eq", "status")).toBe("achieved");
      expect(hasFilter(calls[0], "in", "status")).toBe(false);
    });

    it("一覧: Supabase のエラーは投げる / data が null なら空配列", async () => {
      await expect(new GoalAPI(fakeSupabase(() => ({ error: DB_ERROR })).client).getMilestones("g1")).rejects.toBe(DB_ERROR);
      await expect(new GoalAPI(fakeSupabase(() => ({ data: null })).client).getMilestones("g1")).resolves.toEqual([]);
    });

    it("更新: type だけ time を渡したら reps_time で保存する (旧タイム目標の移行)", async () => {
      const { client, calls } = fakeSupabase(() => ({ data: { id: "m1" } }));
      await new GoalAPI(client).updateMilestone("m1", { type: "time" });
      expect(calls[0]?.payload).toEqual({ type: "reps_time" });
    });

    it("更新: time 以外の type / params / 期限はそのまま送り、内省メモを消す (null) ときは reflection_done を変えない", async () => {
      const { client, calls } = fakeSupabase(() => ({ data: { id: "m1" } }));
      const params = { distance: 50, reps: 4, sets: 2, circle: 60, style: "Fr", swim_category: "Swim" as const };

      await new GoalAPI(client).updateMilestone("m1", {
        type: "set",
        params,
        deadline: "2026-12-01",
        reflectionNote: null,
      });

      expect(calls[0]?.payload).toEqual({
        type: "set",
        params,
        deadline: "2026-12-01",
        reflection_note: null,
      });
    });

    it("更新・削除・ステータス更新: Supabase のエラーは投げる", async () => {
      const api = new GoalAPI(fakeSupabase(() => ({ error: DB_ERROR })).client);
      await expect(api.updateMilestone("m1", { title: "x" })).rejects.toBe(DB_ERROR);
      await expect(api.deleteMilestone("m1")).rejects.toBe(DB_ERROR);
      await expect(api.updateMilestoneStatus("m1", "in_progress")).rejects.toBe(DB_ERROR);
    });
  });

  describe("getExpiredGoals", () => {
    it("大会日が無い・日付として読めない目標は除き、大会日の新しい順に並べる", async () => {
      const { client } = fakeSupabase(() => ({
        data: [
          { id: "old", competition: { date: "2020-01-10" }, style: null, milestones: [] },
          { id: "no-date", competition: { date: null }, style: null, milestones: [] },
          { id: "no-comp", competition: null, style: null, milestones: [] },
          { id: "broken", competition: [{ date: "not-a-date" }], style: null, milestones: [] },
          { id: "new", competition: [{ date: "2021-06-01" }], style: null, milestones: null },
        ],
      }));

      const goals = await new GoalAPI(client).getExpiredGoals();

      expect(goals.map((g) => g.id)).toEqual(["new", "old"]);
      // 配列で返った埋め込みは1件に、milestones の null は空配列にそろえる
      expect(goals[0]?.competition).toEqual({ date: "2021-06-01" });
      expect(goals[0]?.milestones).toEqual([]);
    });

    it("Supabase のエラーは投げる / data が null なら空配列", async () => {
      await expect(new GoalAPI(fakeSupabase(() => ({ error: DB_ERROR })).client).getExpiredGoals()).rejects.toBe(DB_ERROR);
      await expect(new GoalAPI(fakeSupabase(() => ({ data: null })).client).getExpiredGoals()).resolves.toEqual([]);
    });
  });

  describe("getExpiredMilestones", () => {
    it("Supabase のエラーは投げる / data が null なら空配列", async () => {
      await expect(new GoalAPI(fakeSupabase(() => ({ error: DB_ERROR })).client).getExpiredMilestones()).rejects.toBe(DB_ERROR);
      await expect(new GoalAPI(fakeSupabase(() => ({ data: null })).client).getExpiredMilestones()).resolves.toEqual([]);
    });
  });

  describe("getPendingAchievementMilestones", () => {
    it("自分の目標の、候補あり・未達成のマイルストーンを古い順に取り、埋め込んだ goals は落とす", async () => {
      const { client, calls } = fakeSupabase(() => ({
        data: [{ id: "m1", title: "a", goals: { user_id: "u1" } }],
      }));

      const result = await new GoalAPI(client).getPendingAchievementMilestones();

      expect(result).toEqual([{ id: "m1", title: "a" }]);
      const call = calls[0];
      expect(filterValue(call, "eq", "goals.user_id")).toBe("u1");
      expect(call?.filters).toContainEqual(["not", "achievement_candidate", "is", null]);
      expect(filterValue(call, "neq", "status")).toBe("achieved");
      expect(call?.filters).toContainEqual(["order", "updated_at", { ascending: true }]);
    });

    it("未ログインなら問い合わせずに認証エラー", async () => {
      const { client, calls } = fakeSupabase(() => ({ data: [] }), null);
      await expect(new GoalAPI(client).getPendingAchievementMilestones()).rejects.toThrow("認証が必要です");
      expect(calls).toHaveLength(0);
    });

    it("Supabase のエラーは投げる / data が null なら空配列", async () => {
      await expect(
        new GoalAPI(fakeSupabase(() => ({ error: DB_ERROR })).client).getPendingAchievementMilestones(),
      ).rejects.toBe(DB_ERROR);
      await expect(
        new GoalAPI(fakeSupabase(() => ({ data: null })).client).getPendingAchievementMilestones(),
      ).resolves.toEqual([]);
    });
  });

  describe("達成候補の確定・取り下げ", () => {
    it("確定: 根拠が大会記録だけなら record_id で重複を確かめ、practice_log_id は null で残す", async () => {
      const { client, calls } = fakeSupabase((c) => (c.table === "milestones" ? { data: { id: "m1" } } : { data: null }));

      await new GoalAPI(client).confirmMilestoneAchievement({
        id: "m1",
        achievement_candidate: {
          practice_log_id: null,
          record_id: "r1",
          achieved_value: { time: 29.5 },
          detected_at: "2026-11-01T00:00:00Z",
        },
      } as Pick<Milestone, "id" | "achievement_candidate">);

      const achievementCalls = calls.filter((c) => c.table === "milestone_achievements");
      expect(achievementCalls).toHaveLength(2);
      expect(filterValue(achievementCalls[0], "eq", "record_id")).toBe("r1");
      expect(hasFilter(achievementCalls[0], "eq", "practice_log_id")).toBe(false);
      expect(achievementCalls[1]?.payload).toEqual({
        milestone_id: "m1",
        practice_log_id: null,
        record_id: "r1",
        achieved_value: { time: 29.5 },
      });
    });

    it("確定: 候補に根拠の ID が1つも無ければ milestone_achievements は触らない", async () => {
      const { client, calls } = fakeSupabase(() => ({ data: { id: "m1" } }));

      await new GoalAPI(client).confirmMilestoneAchievement({
        id: "m1",
        achievement_candidate: {
          practice_log_id: null,
          record_id: null,
          achieved_value: {},
          detected_at: "2026-11-01T00:00:00Z",
        },
      } as Pick<Milestone, "id" | "achievement_candidate">);

      expect(calls.map((c) => c.table)).toEqual(["milestones"]);
    });

    it("確定の更新が失敗したら、根拠は書かずにエラーを投げる", async () => {
      const { client, calls } = fakeSupabase(() => ({ error: DB_ERROR }));

      await expect(
        new GoalAPI(client).confirmMilestoneAchievement({
          id: "m1",
          achievement_candidate: {
            practice_log_id: "pl1",
            record_id: null,
            achieved_value: {},
            detected_at: "2026-11-01T00:00:00Z",
          },
        } as Pick<Milestone, "id" | "achievement_candidate">),
      ).rejects.toBe(DB_ERROR);
      expect(calls.some((c) => c.table === "milestone_achievements")).toBe(false);
    });

    it("取り下げ: Supabase のエラーは投げる", async () => {
      const { client } = fakeSupabase(() => ({ error: DB_ERROR }));
      await expect(new GoalAPI(client).dismissMilestoneCandidate({ id: "m1" })).rejects.toBe(DB_ERROR);
    });
  });
});
