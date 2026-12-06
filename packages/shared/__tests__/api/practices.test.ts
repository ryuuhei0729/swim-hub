import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMockPractice,
  createMockPracticeLog,
  createMockSupabaseClient,
  type MockSupabaseClient,
} from "../../__mocks__/supabase";
import { PracticeAPI } from "../../api/practices";

describe("PracticeAPI", () => {
  let mockClient: MockSupabaseClient;
  let api: PracticeAPI;

  beforeEach(() => {
    mockClient = createMockSupabaseClient();
    api = new PracticeAPI(mockClient);
  });

  /**
   * getPractices / countPractices 用のフェイク。
   * .is("team_id", null) が付いたクエリを「自分の個人練習 (own)」、.or(...) が付いたクエリを
   * 「自分のログがある練習 (logged)」として、それぞれに用意した結果を返す。
   * 呼ばれた絞り込みも記録する。
   */
  function mockScopedPracticeQueries(result: {
    own?: { data?: unknown[] | null; count?: number | null; error?: unknown };
    logged?: { data?: unknown[] | null; count?: number | null; error?: unknown };
  }) {
    const calls: Array<{ scope?: "own" | "logged"; select?: string; ops: Array<[string, ...unknown[]]> }> = [];
    mockClient.from = vi.fn(() => {
      const call: (typeof calls)[number] = { ops: [] };
      calls.push(call);
      const chain: Record<string, unknown> = {};
      const record =
        (name: string) =>
        (...args: unknown[]) => {
          call.ops.push([name, ...args]);
          if (name === "select") call.select = args[0] as string;
          if (name === "is" && args[0] === "team_id") call.scope = "own";
          if (name === "or") call.scope = "logged";
          return chain;
        };
      for (const name of ["select", "eq", "is", "or", "gte", "lte", "order", "range"]) {
        chain[name] = record(name);
      }
      chain.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => {
        const r = (call.scope === "logged" ? result.logged : result.own) ?? {};
        return Promise.resolve({ data: r.data ?? [], count: r.count ?? 0, error: r.error ?? null }).then(
          resolve,
          reject,
        );
      };
      return chain;
    }) as unknown as typeof mockClient.from;
    return calls;
  }

  describe("練習記録取得", () => {
    it("自分の個人練習と、自分のログがある練習を日付の降順にまとめて返す", async () => {
      const personal = createMockPractice({ id: "p-personal", date: "2025-01-10" });
      const teamWithMyLog = createMockPractice({ id: "p-team", date: "2025-01-20", team_id: "t-1" });
      const calls = mockScopedPracticeQueries({ own: { data: [personal] }, logged: { data: [teamWithMyLog] } });

      const result = await api.getPractices("2025-01-01", "2025-01-31");

      expect(mockClient.auth.getUser).toHaveBeenCalled();
      expect(mockClient.from).toHaveBeenCalledWith("practices");
      expect(result.map((p) => p.id)).toEqual(["p-team", "p-personal"]);

      const own = calls.find((c) => c.scope === "own")!;
      const logged = calls.find((c) => c.scope === "logged")!;
      // own: team_id NULL かつ作成者が自分。ログ 0 件でも出す (inner にしない)
      expect(own.ops).toContainEqual(["eq", "user_id", "test-user-id"]);
      expect(own.select).not.toContain("practice_logs!inner");
      // logged: 自分のログがある練習だけ (!inner)、own と重ならないように除く
      expect(logged.select).toContain("practice_logs!inner");
      expect(logged.ops).toContainEqual([
        "or",
        "team_id.not.is.null,user_id.is.null,user_id.neq.test-user-id",
      ]);
      // どちらも、埋め込むログは自分のものだけ
      for (const c of [own, logged]) {
        expect(c.ops).toContainEqual(["eq", "practice_logs.user_id", "test-user-id"]);
        // 「作成者が自分」だけで絞っていない (修正前は .eq("user_id", 自分) だけだった)
      }
      expect(logged.ops).not.toContainEqual(["eq", "user_id", "test-user-id"]);
    });

    it("limit / offset は 2 つの結果をマージしてから切り出す", async () => {
      const mk = (id: string, date: string) => createMockPractice({ id, date });
      const calls = mockScopedPracticeQueries({
        own: { data: [mk("a", "2025-01-30"), mk("c", "2025-01-10")] },
        logged: { data: [mk("b", "2025-01-20"), mk("d", "2025-01-05")] },
      });

      const page2 = await api.getPractices("2025-01-01", "2025-01-31", 2, 2);

      expect(page2.map((p) => p.id)).toEqual(["c", "d"]);
      // どちらのクエリも先頭から offset + limit 件まで取る
      for (const c of calls) expect(c.ops).toContainEqual(["range", 0, 3]);
    });

    it("認証されていないときエラーになる", async () => {
      mockClient = createMockSupabaseClient({ userId: "" });
      api = new PracticeAPI(mockClient);

      await expect(api.getPractices("2025-01-01", "2025-01-31")).rejects.toThrow("認証が必要です");
    });

    it("クエリが失敗したときエラーが発生する", async () => {
      const error = new Error("Database error");
      mockScopedPracticeQueries({ logged: { data: null, error } });

      await expect(api.getPractices("2025-01-01", "2025-01-31")).rejects.toThrow("Database error");
    });
  });

  describe("練習記録取得（日付指定）", () => {
    it("日付を指定したとき該当日の練習記録を取得できる", async () => {
      const mockPractice = createMockPractice({ date: "2025-01-15" });
      mockClient.from = vi.fn(() => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        then: (resolve: (value: { data: (typeof mockPractice)[]; error: null }) => unknown) =>
          Promise.resolve({ data: [mockPractice], error: null }).then(resolve),
      })) as unknown as typeof mockClient.from;

      const result = await api.getPracticesByDate("2025-01-15");

      expect(mockClient.from).toHaveBeenCalledWith("practices");
      expect(result).toEqual([mockPractice]);
    });
  });

  describe("練習記録作成", () => {
    it("認証済みユーザーのとき練習記録を作成できる", async () => {
      const newPractice = {
        date: "2025-01-15",
        title: "テスト練習",
        place: "テストプール",
        memo: "テスト練習",
      };
      const createdPractice = createMockPractice(newPractice);

      mockClient.from = vi.fn(() => ({
        insert: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({
          data: createdPractice,
          error: null,
        }),
      })) as unknown as typeof mockClient.from;

      const result = await api.createPractice({ ...newPractice, note: "テストメモ" });

      expect(mockClient.from).toHaveBeenCalledWith("practices");
      expect(result).toEqual(createdPractice);
    });

    it("認証されていないときエラーになる", async () => {
      mockClient = createMockSupabaseClient({ userId: "" });
      api = new PracticeAPI(mockClient);

      await expect(
        api.createPractice({
          date: "2025-01-15",
          title: "テスト練習",
          place: "プール",
          note: "テストメモ",
        }),
      ).rejects.toThrow("認証が必要です");
    });
  });

  describe("練習記録更新", () => {
    it("練習記録を更新できる", async () => {
      const updatedPractice = createMockPractice({ place: "更新後プール" });

      mockClient.from = vi.fn(() => ({
        update: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({
          data: updatedPractice,
          error: null,
        }),
      })) as unknown as typeof mockClient.from;

      const result = await api.updatePractice("practice-1", { place: "更新後プール" });

      expect(mockClient.from).toHaveBeenCalledWith("practices");
      expect(result).toEqual(updatedPractice);
    });

    it("更新が失敗したときエラーが発生する", async () => {
      const error = new Error("Update failed");
      mockClient.from = vi.fn(() => ({
        update: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({
          data: null,
          error,
        }),
      })) as unknown as typeof mockClient.from;

      await expect(api.updatePractice("practice-1", { place: "更新後" })).rejects.toThrow(
        "Update failed",
      );
    });
  });

  describe("練習記録削除", () => {
    // deletePractice は delete().eq("id", id).is("team_id", null).select("id") という
    // チェインで呼ばれる (RLS拒否時に0行でも正常終了扱いになる問題への対策として
    // .select() で結果行を見る。加えて Sprint Contract D2 により、チーム練習
    // (team_id IS NOT NULL) を第二防御として API 層でも除外する)。
    // eq / is / select に渡された引数は戻り値経由でテストごとに検証できるようにし、
    // クエリの絞り込み対象・返却カラムを捨てない。
    const mockDeleteChain = (response: { data: unknown; error: unknown }) => {
      const selectMock = vi.fn().mockResolvedValue(response);
      const isMock = vi.fn().mockReturnThis();
      const eqMock = vi.fn().mockReturnThis();
      const deleteMock = vi.fn().mockReturnThis();
      const builder = { delete: deleteMock, eq: eqMock, is: isMock, select: selectMock };
      mockClient.from = vi.fn(() => builder) as unknown as typeof mockClient.from;
      return { deleteMock, eqMock, isMock, selectMock };
    };

    it("練習記録を削除できる", async () => {
      const { deleteMock, eqMock, isMock, selectMock } = mockDeleteChain({
        data: [{ id: "practice-1" }],
        error: null,
      });

      await expect(api.deletePractice("practice-1")).resolves.toBeUndefined();

      expect(mockClient.from).toHaveBeenCalledWith("practices");
      expect(deleteMock).toHaveBeenCalled();
      expect(eqMock).toHaveBeenCalledWith("id", "practice-1");
      expect(isMock).toHaveBeenCalledWith("team_id", null);
      expect(selectMock).toHaveBeenCalledWith("id");
    });

    it("削除が失敗したときエラーが発生する", async () => {
      const error = new Error("Delete failed");
      mockDeleteChain({ data: null, error });

      await expect(api.deletePractice("practice-1")).rejects.toThrow("Delete failed");
    });

    describe("RLS拒否時の無言失敗防止 (課題B回帰)", () => {
      it("[D-1] DELETEが0行を返した場合はエラーをthrowする", async () => {
        const { eqMock, isMock, selectMock } = mockDeleteChain({ data: [], error: null });

        await expect(api.deletePractice("practice-1")).rejects.toThrow(
          "練習記録の削除に失敗しました",
        );
        expect(eqMock).toHaveBeenCalledWith("id", "practice-1");
        expect(isMock).toHaveBeenCalledWith("team_id", null);
        expect(selectMock).toHaveBeenCalledWith("id");
      });

      it("[D-2] dataがnullの場合もエラーをthrowする", async () => {
        mockDeleteChain({ data: null, error: null });

        await expect(api.deletePractice("practice-1")).rejects.toThrow(
          "練習記録の削除に失敗しました",
        );
      });

      it("[D-3] 1行返った場合は正常終了する(個人練習の通常削除の非退行)", async () => {
        const { eqMock, isMock, selectMock } = mockDeleteChain({
          data: [{ id: "practice-99" }],
          error: null,
        });

        await expect(api.deletePractice("practice-99")).resolves.toBeUndefined();
        expect(eqMock).toHaveBeenCalledWith("id", "practice-99");
        expect(isMock).toHaveBeenCalledWith("team_id", null);
        expect(selectMock).toHaveBeenCalledWith("id");
      });

      it("[D-4] errorが返った場合は元のerrorをthrowする(汎用メッセージで上書きしない)", async () => {
        const error = new Error("permission denied for table practices");
        mockDeleteChain({ data: null, error });

        await expect(api.deletePractice("practice-1")).rejects.toThrow(error);
      });
    });

    // ---------------------------------------------------------------------
    // Sprint Contract D2 (第二防御): team_id IS NOT NULL の行は
    // API 層でも除外する (UI ガード・DELETE RLS が破られても最後の砦になる)。
    // モック側で `.is()` を経由しない旧チェインのままだと TypeError で
    // 気づけるようにし (実際に Phase A 実測でこの回帰を検出した)、
    // 「id だけで絞り込んでいた旧実装に戻っていないこと」を回帰防止する。
    // ---------------------------------------------------------------------
    describe("チーム練習の削除拒否 (D2: team_id IS NULL スコープ)", () => {
      it("[D-23] team_id を問わず、is('team_id', null) が必ず呼ばれる (idを変えても絞り込み条件は固定)", async () => {
        const { isMock } = mockDeleteChain({ data: [{ id: "practice-team-1" }], error: null });

        await api.deletePractice("practice-team-1");

        expect(isMock).toHaveBeenCalledTimes(1);
        expect(isMock).toHaveBeenCalledWith("team_id", null);
      });

      it("[D-24] チーム練習 (team_id IS NOT NULL) はサーバー側で is('team_id', null) に弾かれ0行になり、削除失敗として扱われる", async () => {
        // .is("team_id", null) がクエリに含まれていれば、team_id が入っている行は
        // サーバー側の絞り込みで対象外になり0行が返る。クライアントの filter ではなく
        // クエリ引数として絞り込みが実際に送られていることを isMock で確認する。
        const { isMock, selectMock } = mockDeleteChain({ data: [], error: null });

        await expect(api.deletePractice("practice-team-1")).rejects.toThrow(
          "練習記録の削除に失敗しました",
        );
        expect(isMock).toHaveBeenCalledWith("team_id", null);
        expect(selectMock).toHaveBeenCalledWith("id");
      });
    });
  });

  describe("練習ログ作成", () => {
    it("練習ログを作成できる", async () => {
      const newLog = {
        practice_id: "practice-1",
        distance: 100,
        rep_count: 4,
        set_count: 2,
        circle_time: 90,
        style: "freestyle",
        swim_category: "Swim" as const,
        note: "テストメモ",
        circle: 1,
      };
      const createdLog = createMockPracticeLog(newLog);

      mockClient.from = vi.fn(() => ({
        insert: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({
          data: createdLog,
          error: null,
        }),
      })) as unknown as typeof mockClient.from;

      const result = await api.createPracticeLog(newLog);

      expect(mockClient.from).toHaveBeenCalledWith("practice_logs");
      expect(result).toEqual(createdLog);
    });
  });

  describe("練習ログ一括作成", () => {
    it("複数の練習ログを作成できる", async () => {
      const newLogs = [
        {
          practice_id: "practice-1",
          distance: 100,
          rep_count: 4,
          set_count: 2,
          circle_time: 90,
          style: "freestyle",
          swim_category: "Swim" as const,
          note: "テストメモ1",
          circle: 1,
        },
        {
          practice_id: "practice-1",
          distance: 200,
          rep_count: 2,
          set_count: 1,
          circle_time: 180,
          style: "backstroke",
          swim_category: "Swim" as const,
          note: "テストメモ2",
          circle: 2,
        },
      ];
      const createdLogs = newLogs.map((log, i) =>
        createMockPracticeLog({ ...log, id: `log-${i + 1}` }),
      );

      mockClient.from = vi.fn(() => ({
        insert: vi.fn().mockReturnThis(),
        select: vi.fn().mockResolvedValue({
          data: createdLogs,
          error: null,
        }),
      })) as unknown as typeof mockClient.from;

      const result = await api.createPracticeLogs(newLogs);

      expect(mockClient.from).toHaveBeenCalledWith("practice_logs");
      expect(result).toHaveLength(2);
    });
  });

  describe("練習ログ更新", () => {
    it("練習ログを更新できる", async () => {
      const updatedLog = createMockPracticeLog({ distance: 200 });

      mockClient.from = vi.fn(() => ({
        update: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({
          data: updatedLog,
          error: null,
        }),
      })) as unknown as typeof mockClient.from;

      const result = await api.updatePracticeLog("log-1", { distance: 200 });

      expect(mockClient.from).toHaveBeenCalledWith("practice_logs");
      expect(result).toEqual(updatedLog);
    });
  });

  describe("練習ログ削除", () => {
    // deletePracticeLog は delete().eq("id", id).select("id") というチェインで呼ばれる
    // (deletePractice と同型: RLS拒否時0行を検出するため .select() で結果行を見る)。
    // eq / select に渡された引数は戻り値経由でテストごとに検証できるようにし、
    // クエリの絞り込み対象・返却カラムを捨てない。
    const mockDeleteLogChain = (response: { data: unknown; error: unknown }) => {
      const selectMock = vi.fn().mockResolvedValue(response);
      const eqMock = vi.fn().mockReturnThis();
      const deleteMock = vi.fn().mockReturnThis();
      const builder = { delete: deleteMock, eq: eqMock, select: selectMock };
      mockClient.from = vi.fn(() => builder) as unknown as typeof mockClient.from;
      return { deleteMock, eqMock, selectMock };
    };

    it("練習ログを削除できる", async () => {
      const { deleteMock, eqMock, selectMock } = mockDeleteLogChain({
        data: [{ id: "log-1" }],
        error: null,
      });

      await expect(api.deletePracticeLog("log-1")).resolves.toBeUndefined();

      expect(mockClient.from).toHaveBeenCalledWith("practice_logs");
      expect(deleteMock).toHaveBeenCalled();
      expect(eqMock).toHaveBeenCalledWith("id", "log-1");
      expect(selectMock).toHaveBeenCalledWith("id");
    });

    describe("0行ガード (課題B展開・回帰)", () => {
      it("[D-8] DELETEが0行を返した場合はエラーをthrowする", async () => {
        const { eqMock, selectMock } = mockDeleteLogChain({ data: [], error: null });

        await expect(api.deletePracticeLog("log-1")).rejects.toThrow(
          "練習ログの削除に失敗しました",
        );
        expect(eqMock).toHaveBeenCalledWith("id", "log-1");
        expect(selectMock).toHaveBeenCalledWith("id");
      });

      it("[D-9] dataがnullの場合もエラーをthrowする", async () => {
        mockDeleteLogChain({ data: null, error: null });

        await expect(api.deletePracticeLog("log-1")).rejects.toThrow(
          "練習ログの削除に失敗しました",
        );
      });

      it("[D-10] 1行返った場合は正常終了する(非退行)", async () => {
        const { eqMock, selectMock } = mockDeleteLogChain({
          data: [{ id: "log-99" }],
          error: null,
        });

        await expect(api.deletePracticeLog("log-99")).resolves.toBeUndefined();
        expect(eqMock).toHaveBeenCalledWith("id", "log-99");
        expect(selectMock).toHaveBeenCalledWith("id");
      });

      it("[D-11] errorが返った場合は元のerrorをthrowする(汎用メッセージで上書きしない)", async () => {
        const error = new Error("permission denied for table practice_logs");
        mockDeleteLogChain({ data: null, error });

        await expect(api.deletePracticeLog("log-1")).rejects.toThrow(error);
      });
    });
  });

  describe("練習記録件数取得", () => {
    it("自分の個人練習と、自分のログがある練習 (重ならない 2 つ) の件数を足す", async () => {
      const calls = mockScopedPracticeQueries({ own: { count: 3 }, logged: { count: 2 } });

      const result = await api.countPractices("2025-01-01", "2025-01-31");

      expect(mockClient.from).toHaveBeenCalledWith("practices");
      expect(result).toBe(5);
      const own = calls.find((c) => c.scope === "own")!;
      // 埋め込みの無い select には practice_logs の絞り込みを付けない (PostgREST がエラーにする)
      expect(own.ops.some(([name, col]) => name === "eq" && col === "practice_logs.user_id")).toBe(false);
    });

    it("認証されていないときエラーになる", async () => {
      mockClient = createMockSupabaseClient({ userId: "" });
      api = new PracticeAPI(mockClient);

      await expect(api.countPractices("2025-01-01", "2025-01-31")).rejects.toThrow(
        "認証が必要です",
      );
    });

    it("countがnullの場合は0を返す", async () => {
      mockScopedPracticeQueries({ own: { count: null }, logged: { count: null } });

      const result = await api.countPractices("2025-01-01", "2025-01-31");

      expect(result).toBe(0);
    });
  });

  describe("練習記録取得（ID指定）", () => {
    it("IDで練習記録を取得できる", async () => {
      const mockPractice = createMockPractice();
      mockClient.from = vi.fn(() => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({
          data: mockPractice,
          error: null,
        }),
      })) as unknown as typeof mockClient.from;

      const result = await api.getPracticeById("practice-1");

      expect(mockClient.from).toHaveBeenCalledWith("practices");
      expect(result).toEqual(mockPractice);
    });

    it("存在しない場合はnullを返す", async () => {
      mockClient.from = vi.fn(() => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({
          data: null,
          error: { code: "PGRST116" },
        }),
      })) as unknown as typeof mockClient.from;

      const result = await api.getPracticeById("non-existent");

      expect(result).toBeNull();
    });

    it("認証されていないときエラーになる", async () => {
      mockClient = createMockSupabaseClient({ userId: "" });
      api = new PracticeAPI(mockClient);

      await expect(api.getPracticeById("practice-1")).rejects.toThrow("認証が必要です");
    });

    it("その他のエラーの場合は例外を投げる", async () => {
      const error = new Error("Unknown error");
      mockClient.from = vi.fn(() => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({
          data: null,
          error,
        }),
      })) as unknown as typeof mockClient.from;

      await expect(api.getPracticeById("practice-1")).rejects.toThrow("Unknown error");
    });
  });

  describe("練習記録取得（limit/offset付き）", () => {
    it("limit だけを指定したときは、マージ後の先頭から limit 件を返す", async () => {
      const mk = (id: string, date: string) => createMockPractice({ id, date });
      const calls = mockScopedPracticeQueries({
        own: { data: [mk("a", "2025-01-30"), mk("b", "2025-01-29")] },
        logged: { data: [mk("c", "2025-01-31")] },
      });

      const result = await api.getPractices("2025-01-01", "2025-01-31", 2);

      expect(result.map((p) => p.id)).toEqual(["c", "a"]);
      for (const c of calls) expect(c.ops).toContainEqual(["range", 0, 1]);
    });

    it("同じ日付の練習は id 順に並べる (ページの境目で重複・欠落しないように)", async () => {
      const mk = (id: string) => createMockPractice({ id, date: "2025-01-15" });
      const calls = mockScopedPracticeQueries({
        own: { data: [mk("p2"), mk("p4")] },
        logged: { data: [mk("p1"), mk("p3")] },
      });

      const result = await api.getPractices("2025-01-01", "2025-01-31", 10, 0);

      expect(result.map((p) => p.id)).toEqual(["p1", "p2", "p3", "p4"]);
      for (const c of calls) expect(c.ops).toContainEqual(["order", "id", { ascending: true }]);
    });
  });

  describe("練習タイム操作", () => {
    it("練習タイムを作成できる", async () => {
      const newTime = {
        user_id: "test-user-id",
        practice_log_id: "log-1",
        set_number: 1,
        rep_number: 1,
        time: 25.5,
      };
      const createdTime = { id: "time-1", ...newTime };

      mockClient.from = vi.fn(() => ({
        insert: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({
          data: createdTime,
          error: null,
        }),
      })) as unknown as typeof mockClient.from;

      const result = await api.createPracticeTime(newTime);

      expect(mockClient.from).toHaveBeenCalledWith("practice_times");
      expect(result).toEqual(createdTime);
    });

    it("複数の練習タイムを作成できる", async () => {
      const newTimes = [
        {
          user_id: "test-user-id",
          practice_log_id: "log-1",
          set_number: 1,
          rep_number: 1,
          time: 25.5,
        },
        {
          user_id: "test-user-id",
          practice_log_id: "log-1",
          set_number: 1,
          rep_number: 2,
          time: 26.0,
        },
      ];
      const createdTimes = newTimes.map((t, i) => ({ id: `time-${i}`, ...t }));

      mockClient.from = vi.fn(() => ({
        insert: vi.fn().mockReturnThis(),
        select: vi.fn().mockResolvedValue({
          data: createdTimes,
          error: null,
        }),
      })) as unknown as typeof mockClient.from;

      const result = await api.createPracticeTimes(newTimes);

      expect(mockClient.from).toHaveBeenCalledWith("practice_times");
      expect(result).toEqual(createdTimes);
    });

    it("空配列の場合は空配列を返す", async () => {
      const result = await api.createPracticeTimes([]);
      expect(result).toEqual([]);
    });

    it("練習タイムを置き換えできる", async () => {
      const newTimes = [
        { set_number: 1, rep_number: 1, time: 24.5 },
        { set_number: 1, rep_number: 2, time: 25.0 },
      ];
      const createdTimes = newTimes.map((t, i) => ({
        id: `time-${i}`,
        practice_log_id: "log-1",
        ...t,
      }));

      // delete用のモック
      const deleteBuilder = {
        delete: vi.fn().mockReturnThis(),
        eq: vi.fn().mockResolvedValue({ error: null }),
      };
      // insert用のモック
      const insertBuilder = {
        insert: vi.fn().mockReturnThis(),
        select: vi.fn().mockResolvedValue({ data: createdTimes, error: null }),
      };

      let callCount = 0;
      mockClient.from = vi.fn(() => {
        callCount++;
        return callCount === 1 ? deleteBuilder : insertBuilder;
      }) as unknown as typeof mockClient.from;

      const result = await api.replacePracticeTimes("log-1", newTimes);

      expect(result).toEqual(createdTimes);
    });

    it("練習タイム置き換えで空配列の場合は削除のみ行う", async () => {
      const deleteBuilder = {
        delete: vi.fn().mockReturnThis(),
        eq: vi.fn().mockResolvedValue({ error: null }),
      };
      mockClient.from = vi.fn(() => deleteBuilder) as unknown as typeof mockClient.from;

      const result = await api.replacePracticeTimes("log-1", []);

      expect(deleteBuilder.delete).toHaveBeenCalled();
      expect(result).toEqual([]);
    });

    // deletePracticeTime は delete().eq("id", id).select("id") というチェインで呼ばれる
    // (deletePractice と同型)。eq / select の引数を捨てずに記録する。
    const mockDeleteTimeChain = (response: { data: unknown; error: unknown }) => {
      const selectMock = vi.fn().mockResolvedValue(response);
      const eqMock = vi.fn().mockReturnThis();
      const deleteMock = vi.fn().mockReturnThis();
      const builder = { delete: deleteMock, eq: eqMock, select: selectMock };
      mockClient.from = vi.fn(() => builder) as unknown as typeof mockClient.from;
      return { deleteMock, eqMock, selectMock };
    };

    it("練習タイムを削除できる", async () => {
      const { deleteMock, eqMock, selectMock } = mockDeleteTimeChain({
        data: [{ id: "time-1" }],
        error: null,
      });

      await expect(api.deletePracticeTime("time-1")).resolves.toBeUndefined();

      expect(mockClient.from).toHaveBeenCalledWith("practice_times");
      expect(deleteMock).toHaveBeenCalled();
      expect(eqMock).toHaveBeenCalledWith("id", "time-1");
      expect(selectMock).toHaveBeenCalledWith("id");
    });

    describe("0行ガード (課題B展開・回帰)", () => {
      it("[D-12] DELETEが0行を返した場合はエラーをthrowする", async () => {
        const { eqMock, selectMock } = mockDeleteTimeChain({ data: [], error: null });

        await expect(api.deletePracticeTime("time-1")).rejects.toThrow(
          "練習タイムの削除に失敗しました",
        );
        expect(eqMock).toHaveBeenCalledWith("id", "time-1");
        expect(selectMock).toHaveBeenCalledWith("id");
      });

      it("[D-13] dataがnullの場合もエラーをthrowする", async () => {
        mockDeleteTimeChain({ data: null, error: null });

        await expect(api.deletePracticeTime("time-1")).rejects.toThrow(
          "練習タイムの削除に失敗しました",
        );
      });

      it("[D-14] 1行返った場合は正常終了する(非退行)", async () => {
        const { eqMock, selectMock } = mockDeleteTimeChain({
          data: [{ id: "time-99" }],
          error: null,
        });

        await expect(api.deletePracticeTime("time-99")).resolves.toBeUndefined();
        expect(eqMock).toHaveBeenCalledWith("id", "time-99");
        expect(selectMock).toHaveBeenCalledWith("id");
      });

      it("[D-15] errorが返った場合は元のerrorをthrowする(汎用メッセージで上書きしない)", async () => {
        const error = new Error("permission denied for table practice_times");
        mockDeleteTimeChain({ data: null, error });

        await expect(api.deletePracticeTime("time-1")).rejects.toThrow(error);
      });
    });

    describe("練習タイム置き換えの0行許容とerror伝播 (回帰)", () => {
      it("[D-20] 既存タイムが0件(削除0行)でもthrowせず正常に完了する(0行ガードを追加していないことの担保)", async () => {
        const newTimes = [{ set_number: 1, rep_number: 1, time: 20.0 }];
        const createdTimes = newTimes.map((t, i) => ({
          id: `time-${i}`,
          practice_log_id: "log-1",
          ...t,
        }));

        // practice_log_id単位の削除で0行(タイム未入力のログ)を模擬
        const deleteBuilder = {
          delete: vi.fn().mockReturnThis(),
          eq: vi.fn().mockResolvedValue({ data: [], error: null }),
        };
        const insertBuilder = {
          insert: vi.fn().mockReturnThis(),
          select: vi.fn().mockResolvedValue({ data: createdTimes, error: null }),
        };

        let callCount = 0;
        mockClient.from = vi.fn(() => {
          callCount++;
          return callCount === 1 ? deleteBuilder : insertBuilder;
        }) as unknown as typeof mockClient.from;

        await expect(api.replacePracticeTimes("log-1", newTimes)).resolves.toEqual(createdTimes);
        expect(deleteBuilder.eq).toHaveBeenCalledWith("practice_log_id", "log-1");
      });

      it("[D-21] 削除でerrorが返った場合はthrowする(errorチェック追加の担保)", async () => {
        const error = new Error("permission denied for table practice_times");
        const deleteBuilder = {
          delete: vi.fn().mockReturnThis(),
          eq: vi.fn().mockResolvedValue({ data: null, error }),
        };
        mockClient.from = vi.fn(() => deleteBuilder) as unknown as typeof mockClient.from;

        await expect(
          api.replacePracticeTimes("log-1", [{ set_number: 1, rep_number: 1, time: 20.0 }]),
        ).rejects.toThrow(error);
        expect(deleteBuilder.eq).toHaveBeenCalledWith("practice_log_id", "log-1");
      });

      it("[D-22] 削除成功後に新しいタイムが挿入される(非退行)", async () => {
        const newTimes = [{ set_number: 1, rep_number: 1, time: 21.0 }];
        const createdTimes = newTimes.map((t, i) => ({
          id: `time-${i}`,
          practice_log_id: "log-1",
          ...t,
        }));

        const deleteBuilder = {
          delete: vi.fn().mockReturnThis(),
          eq: vi.fn().mockResolvedValue({ data: [{ id: "old-time-1" }], error: null }),
        };
        const insertBuilder = {
          insert: vi.fn().mockReturnThis(),
          select: vi.fn().mockResolvedValue({ data: createdTimes, error: null }),
        };

        let callCount = 0;
        mockClient.from = vi.fn(() => {
          callCount++;
          return callCount === 1 ? deleteBuilder : insertBuilder;
        }) as unknown as typeof mockClient.from;

        await expect(api.replacePracticeTimes("log-1", newTimes)).resolves.toEqual(createdTimes);
        expect(insertBuilder.select).toHaveBeenCalled();
      });
    });
  });

  describe("練習タグ操作", () => {
    it("練習タグ一覧を取得できる", async () => {
      const mockTags = [
        { id: "tag-1", name: "タグ1", color: "#ff0000", user_id: "user-1" },
        { id: "tag-2", name: "タグ2", color: "#00ff00", user_id: "user-1" },
      ];
      mockClient.from = vi.fn(() => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockResolvedValue({
          data: mockTags,
          error: null,
        }),
      })) as unknown as typeof mockClient.from;

      const result = await api.getPracticeTags();

      expect(mockClient.from).toHaveBeenCalledWith("practice_tags");
      expect(result).toEqual(mockTags);
    });

    it("練習タグを作成できる", async () => {
      const createdTag = {
        id: "tag-1",
        name: "新規タグ",
        color: "#ff0000",
        user_id: "test-user-id",
      };
      mockClient.from = vi.fn(() => ({
        insert: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({
          data: createdTag,
          error: null,
        }),
      })) as unknown as typeof mockClient.from;

      const result = await api.createPracticeTag("新規タグ", "#ff0000");

      expect(mockClient.from).toHaveBeenCalledWith("practice_tags");
      expect(result).toEqual(createdTag);
    });

    it("認証されていないとき練習タグ作成でエラーになる", async () => {
      mockClient = createMockSupabaseClient({ userId: "" });
      api = new PracticeAPI(mockClient);

      await expect(api.createPracticeTag("タグ", "#fff")).rejects.toThrow("認証が必要です");
    });

    it("練習タグを更新できる", async () => {
      const updatedTag = {
        id: "tag-1",
        name: "更新後タグ",
        color: "#00ff00",
        user_id: "test-user-id",
      };
      mockClient.from = vi.fn(() => ({
        update: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({
          data: updatedTag,
          error: null,
        }),
      })) as unknown as typeof mockClient.from;

      const result = await api.updatePracticeTag("tag-1", "更新後タグ", "#00ff00");

      expect(mockClient.from).toHaveBeenCalledWith("practice_tags");
      expect(result).toEqual(updatedTag);
    });

    // deletePracticeTag は delete().eq("id", id).eq("user_id", user.id).select("id") という
    // 2段 eq チェインで呼ばれる。同一の eqMock が2回呼ばれるので
    // toHaveBeenNthCalledWith で id/user_id 両方の絞り込み引数を検証する
    // (user_id 絞り込みが消えると他人のタグを削除できてしまうため)。
    const mockDeleteTagChain = (response: { data: unknown; error: unknown }) => {
      const selectMock = vi.fn().mockResolvedValue(response);
      const eqMock = vi.fn().mockReturnThis();
      const deleteMock = vi.fn().mockReturnThis();
      const builder = { delete: deleteMock, eq: eqMock, select: selectMock };
      mockClient.from = vi.fn(() => builder) as unknown as typeof mockClient.from;
      return { deleteMock, eqMock, selectMock };
    };

    it("練習タグを削除できる", async () => {
      const { deleteMock, eqMock, selectMock } = mockDeleteTagChain({
        data: [{ id: "tag-1" }],
        error: null,
      });

      await expect(api.deletePracticeTag("tag-1")).resolves.toBeUndefined();

      expect(mockClient.from).toHaveBeenCalledWith("practice_tags");
      expect(deleteMock).toHaveBeenCalled();
      expect(eqMock).toHaveBeenNthCalledWith(1, "id", "tag-1");
      expect(eqMock).toHaveBeenNthCalledWith(2, "user_id", "test-user-id");
      expect(selectMock).toHaveBeenCalledWith("id");
    });

    describe("0行ガードとuser_idスコープ (課題B展開・回帰)", () => {
      it("[D-16] DELETEが0行を返した場合はエラーをthrowする", async () => {
        const { eqMock, selectMock } = mockDeleteTagChain({ data: [], error: null });

        await expect(api.deletePracticeTag("tag-1")).rejects.toThrow(
          "練習タグの削除に失敗しました",
        );
        expect(eqMock).toHaveBeenNthCalledWith(1, "id", "tag-1");
        expect(eqMock).toHaveBeenNthCalledWith(2, "user_id", "test-user-id");
        expect(selectMock).toHaveBeenCalledWith("id");
      });

      it("[D-17] dataがnullの場合もエラーをthrowする", async () => {
        mockDeleteTagChain({ data: null, error: null });

        await expect(api.deletePracticeTag("tag-1")).rejects.toThrow(
          "練習タグの削除に失敗しました",
        );
      });

      it("[D-18] 1行返った場合は正常終了し、id/user_idの両方で絞り込まれる(他人のタグを削除できないことの担保・非退行)", async () => {
        const { eqMock, selectMock } = mockDeleteTagChain({
          data: [{ id: "tag-1" }],
          error: null,
        });

        await expect(api.deletePracticeTag("tag-1")).resolves.toBeUndefined();
        expect(eqMock).toHaveBeenNthCalledWith(1, "id", "tag-1");
        expect(eqMock).toHaveBeenNthCalledWith(2, "user_id", "test-user-id");
        expect(selectMock).toHaveBeenCalledWith("id");
      });

      it("[D-19] errorが返った場合は元のerrorをthrowする(汎用メッセージで上書きしない)", async () => {
        const error = new Error("permission denied for table practice_tags");
        mockDeleteTagChain({ data: null, error });

        await expect(api.deletePracticeTag("tag-1")).rejects.toThrow(error);
      });
    });
  });

  describe("ユニークな場所取得", () => {
    it("ユニークな場所一覧を取得できる", async () => {
      const mockPlaces = [{ place: "プールA" }, { place: "プールB" }, { place: null }];
      mockClient.from = vi.fn(() => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        not: vi.fn().mockReturnThis(),
        order: vi.fn().mockResolvedValue({
          data: mockPlaces,
          error: null,
        }),
      })) as unknown as typeof mockClient.from;

      const result = await api.getUniquePlaces();

      expect(mockClient.from).toHaveBeenCalledWith("practices");
      expect(result).toEqual(["プールA", "プールB"]);
    });

    it("認証されていないときエラーになる", async () => {
      mockClient = createMockSupabaseClient({ userId: "" });
      api = new PracticeAPI(mockClient);

      await expect(api.getUniquePlaces()).rejects.toThrow("認証が必要です");
    });
  });
});
