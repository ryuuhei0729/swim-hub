import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TeamMembersAPI } from "../../api/teams/members";
import { createSupabaseMock } from "../utils/supabase-mock";
import { UserFacingError } from "../../utils/userFacingError";

describe("TeamMembersAPI", () => {
  let supabaseMock: ReturnType<typeof createSupabaseMock>;
  let api: TeamMembersAPI;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2025-01-01T00:00:00Z"));
    supabaseMock = createSupabaseMock();
    api = new TeamMembersAPI(supabaseMock.client);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("list", () => {
    it("チームメンバー一覧を取得できる", async () => {
      const members = [{ id: "membership-1", team_id: "team-1", user_id: "test-user-id" }];

      supabaseMock.queueTable("team_memberships", [{ data: members }]);

      const result = await api.list("team-1");

      expect(result).toEqual(members);
      const builder = supabaseMock.getBuilder("team_memberships");
      expect(builder.eq).toHaveBeenCalledWith("team_id", "team-1");
      expect(builder.eq).toHaveBeenCalledWith("status", "approved");
      expect(builder.eq).toHaveBeenCalledWith("is_active", true);
    });

    it("未認証の場合はエラーとなる", async () => {
      supabaseMock = createSupabaseMock({ userId: "" });
      api = new TeamMembersAPI(supabaseMock.client);

      await expect(api.list("team-1")).rejects.toThrow("認証が必要です");
    });

    // [並び順スプリント] select() に渡された文字列を実測する。
    // クエリ引数を捨てるモックはスコープを検証不能にする過去事例があるため、
    // モックが握り潰さず実際の select() 呼び出し引数を検証する。
    //
    // 注記(実測): このメソッドは `users:users(*)` という users テーブル全カラムの
    // ワイルドカード select を使っており、"birthday" という個別カラム名は
    // 文字列として現れない。これは個別カラム列挙より安全な形 (カラムを個別指定する
    // 実装に変わった場合、birthday の指定漏れが将来ここで再発しうる: その回帰を
    // 検出するため、少なくとも users 側が個別カラム列挙ではなくワイルドカードの
    // ままであることをここで固定する)。
    it("select() が users:users(*) のワイルドカードで birthday を含め全カラム取得する", async () => {
      supabaseMock.queueTable("team_memberships", [{ data: [] }]);

      await api.list("team-1");

      const builder = supabaseMock.getBuilder("team_memberships");
      expect(builder.select).toHaveBeenCalledTimes(1);
      const selectArg = builder.select.mock.calls[0]![0] as string; // toHaveBeenCalledTimes(1) で存在確認済み
      expect(selectArg).toContain("users:users(*)");
    });

    // [並び順スプリント] list() が年上順（生年月日昇順）で返すことを実測する。
    // compareMembersByBirthday の実物を list() 経由で通す (テスト内で並べ替えを
    // 再実装しない)。
    it("年上順（生年月日昇順）でメンバーが返る。管理者でも先頭固定にはならない", async () => {
      const younger = {
        id: "membership-younger",
        team_id: "team-1",
        user_id: "u-younger",
        role: "admin", // 旧仕様(管理者を先頭に)が復活していないことも同時に確認する
        users: { name: "ジロウ", birthday: "2012-04-01" },
      };
      const older = {
        id: "membership-older",
        team_id: "team-1",
        user_id: "u-older",
        role: "user",
        users: { name: "タロウ", birthday: "2008-04-01" },
      };
      const noBirthday = {
        id: "membership-none",
        team_id: "team-1",
        user_id: "u-none",
        role: "user",
        users: { name: "サブロウ", birthday: null },
      };

      // 意図的に「年下→年上→未設定」という、望ましい並びとは異なる順で DB から返す
      supabaseMock.queueTable("team_memberships", [{ data: [younger, older, noBirthday] }]);

      const result = await api.list("team-1");

      expect(result.map((m) => m.user_id)).toEqual(["u-older", "u-younger", "u-none"]);
    });
  });

  describe("join", () => {
    // join() は招待コード検証・既存メンバーシップ判定・INSERT/UPDATE をすべて
    // SECURITY DEFINER RPC (request_join_team) 内で完結させる実装に変更された
    // (#42: 招待コード無しでの pending 行乱造を RLS 層で禁止するため)。
    // そのため TeamMembersAPI.join() は supabase.rpc("request_join_team", ...) を
    // 呼び出すだけの薄いラッパーになっており、テストも RPC の戻り値(jsonb)を
    // モックする形に統一する。
    it("招待コードを使ってチームに参加申請できる（承認待ち）", async () => {
      const membership = {
        id: "membership-1",
        team_id: "team-1",
        user_id: "test-user-id",
        role: "user",
        status: "pending",
        joined_at: "2025-01-01T00:00:00.000Z",
        is_active: false,
        left_at: null,
      };

      const rpcMock = vi.fn().mockResolvedValue({
        data: { success: true, membership },
        error: null,
      });
      supabaseMock.client.rpc = rpcMock;

      const result = await api.join("CODE");

      expect(result).toEqual(membership);
      expect(rpcMock).toHaveBeenCalledWith("request_join_team", { p_invite_code: "CODE" });
    });

    it("招待コードが無効な場合はエラーとなる", async () => {
      const rpcMock = vi.fn().mockResolvedValue({
        data: { success: false, error: "招待コードが正しくありません" },
        error: null,
      });
      supabaseMock.client.rpc = rpcMock;

      await expect(api.join("INVALID")).rejects.toThrow("招待コードが正しくありません");
    });

    it("RPC呼び出し自体がエラーになった場合は例外を投げる", async () => {
      const rpcError = new Error("rpc call failed");
      const rpcMock = vi.fn().mockResolvedValue({
        data: null,
        error: rpcError,
      });
      supabaseMock.client.rpc = rpcMock;

      await expect(api.join("CODE")).rejects.toThrow(rpcError);
    });

    it("未認証の場合はエラーとなる", async () => {
      supabaseMock = createSupabaseMock({ userId: "" });
      api = new TeamMembersAPI(supabaseMock.client);

      await expect(api.join("CODE")).rejects.toThrow("認証が必要です");
    });
  });

  describe("退会日 (left_at) は端末の日付で記録する", () => {
    // left_at は date 型。以前は toISOString (UTC) を入れていたため、日本時間 0〜9 時に
    // 退会すると前日の日付になっていた。日本時間 2025-01-02 08:30 (= UTC 2025-01-01 23:30) で確かめる
    const ORIGINAL_TZ = process.env.TZ;
    beforeEach(() => {
      process.env.TZ = "Asia/Tokyo";
      vi.setSystemTime(new Date("2025-01-01T23:30:00Z"));
    });
    afterEach(() => {
      if (ORIGINAL_TZ === undefined) delete process.env.TZ;
      else process.env.TZ = ORIGINAL_TZ;
    });

    it("leave: 日本時間の朝に退会 → 日本の日付 (2025-01-02) で記録する", async () => {
      supabaseMock.queueTable("team_memberships", [
        { data: null, configure: (builder) => builder.update.mockReturnValue(builder) },
      ]);

      await api.leave("team-1");

      const updateArg = supabaseMock.getBuilder("team_memberships").update.mock.calls[0]![0];
      expect(updateArg.left_at).toBe("2025-01-02");
    });
  });

  describe("承認日 (joined_at) は端末の日付で記録する (再参加の承認制 2026-12-14)", () => {
    // joined_at は date 型。approve() が toISOString (UTC) を入れていたため、日本時間 0〜9 時に
    // 承認すると前日の日付になっていた。日本時間 2025-01-02 08:30 (= UTC 2025-01-01 23:30) で確かめる
    const ORIGINAL_TZ = process.env.TZ;
    beforeEach(() => {
      process.env.TZ = "Asia/Tokyo";
      vi.setSystemTime(new Date("2025-01-01T23:30:00Z"));
    });
    afterEach(() => {
      if (ORIGINAL_TZ === undefined) delete process.env.TZ;
      else process.env.TZ = ORIGINAL_TZ;
    });

    const queueApprove = () => {
      const membership = { id: "membership-1", team_id: "team-1", user_id: "user-1", status: "pending" };
      const adminMembership = { role: "admin" };
      supabaseMock.queueTable("team_memberships", [
        {
          data: membership,
          configure: (builder) => {
            builder.single.mockResolvedValue({ data: membership, error: null });
          },
        },
        {
          data: adminMembership,
          configure: (builder) => {
            builder.single.mockResolvedValue({ data: adminMembership, error: null });
          },
        },
        {
          data: { ...membership, status: "approved", is_active: true },
          configure: (builder) => {
            builder.update.mockReturnValue(builder);
            builder.single.mockResolvedValue({
              data: { ...membership, status: "approved", is_active: true },
              error: null,
            });
          },
        },
      ]);
    };

    it("approve: 日本時間の朝に承認 → 日本の日付 (2025-01-02) を yyyy-MM-dd で記録する", async () => {
      queueApprove();

      await api.approve("membership-1");

      const updateArg = supabaseMock.getBuilder("team_memberships", 2).update.mock.calls[0]![0]; // approve は 3 回目の from で update する
      expect(updateArg.joined_at).toBe("2025-01-02");
    });

    it("approve: 承認は approved / 現役 / left_at=null にし、role は書き換えない (再参加者は承認待ちの時点で user)", async () => {
      queueApprove();

      await api.approve("membership-1");

      const updateArg = supabaseMock.getBuilder("team_memberships", 2).update.mock.calls[0]![0];
      expect(updateArg).toMatchObject({ status: "approved", is_active: true, left_at: null });
      expect(updateArg).not.toHaveProperty("role");
    });
  });

  describe("leave", () => {
    it("自身のチームメンバーシップを退会できる", async () => {
      supabaseMock.queueTable("team_memberships", [
        {
          data: null,
          configure: (builder) => {
            builder.update.mockReturnValue(builder);
          },
        },
      ]);

      await api.leave("team-1");

      const builder = supabaseMock.getBuilder("team_memberships");
      expect(builder.update).toHaveBeenCalled();
      const updateArg = builder.update.mock.calls[0]![0]; // toHaveBeenCalled() を直前で確認済み
      expect(updateArg.is_active).toBe(false);
      expect(updateArg.left_at).toBe("2025-01-01");
      expect(builder.eq).toHaveBeenCalledWith("team_id", "team-1");
      expect(builder.eq).toHaveBeenCalledWith("user_id", "test-user-id");
    });

    it("未認証の場合はエラーとなる", async () => {
      supabaseMock = createSupabaseMock({ userId: "" });
      api = new TeamMembersAPI(supabaseMock.client);

      await expect(api.leave("team-1")).rejects.toThrow("認証が必要です");
    });
  });

  describe("updateRole", () => {
    it("メンバーのロールを更新できる", async () => {
      const adminMembership = { role: "admin" };
      const updated = {
        id: "membership-1",
        team_id: "team-1",
        user_id: "member-1",
        role: "admin",
      };

      supabaseMock.queueTable("team_memberships", [
        {
          // 1つ目: requireTeamAdmin による管理者権限チェック
          data: adminMembership,
          configure: (builder) => {
            builder.single.mockResolvedValue({ data: adminMembership, error: null });
          },
        },
        {
          // 2つ目: ロール更新 UPDATE
          data: updated,
          configure: (builder) => {
            builder.update.mockReturnValue(builder);
          },
        },
      ]);

      const result = await api.updateRole("team-1", "member-1", "admin");

      expect(result).toEqual(updated);
      const adminBuilder = supabaseMock.getBuilder("team_memberships");
      expect(adminBuilder.eq).toHaveBeenCalledWith("team_id", "team-1");
      expect(adminBuilder.eq).toHaveBeenCalledWith("user_id", "test-user-id");
      expect(adminBuilder.eq).toHaveBeenCalledWith("is_active", true);
      const updateBuilder = supabaseMock.getBuilder("team_memberships", 1);
      expect(updateBuilder.update).toHaveBeenCalledWith({ role: "admin" });
      expect(updateBuilder.eq).toHaveBeenCalledWith("team_id", "team-1");
      expect(updateBuilder.eq).toHaveBeenCalledWith("user_id", "member-1");
    });

    it("更新時にエラーが発生した場合は例外を投げる", async () => {
      const adminMembership = { role: "admin" };
      const updateError = new Error("update failed");

      supabaseMock.queueTable("team_memberships", [
        {
          // 1つ目: requireTeamAdmin 通過（admin あり）
          data: adminMembership,
          configure: (builder) => {
            builder.single.mockResolvedValue({ data: adminMembership, error: null });
          },
        },
        {
          // 2つ目: UPDATE でエラー発生
          data: null,
          error: updateError,
        },
      ]);

      await expect(api.updateRole("team-1", "member-1", "admin")).rejects.toThrow(updateError);
    });
  });

  describe("remove", () => {
    // remove() は管理者による除名。requireTeamAdmin ガード + .select().single() により
    // 「RLS 拒否や対象不在で0行更新でもサイレント成功する」問題を防ぐ。
    it("管理者は指定メンバーを退会させることができる", async () => {
      const adminMembership = { role: "admin" };
      const removedMembership = {
        id: "membership-2",
        team_id: "team-1",
        user_id: "member-1",
        is_active: false,
      };

      supabaseMock.queueTable("team_memberships", [
        {
          // 1つ目: requireTeamAdmin による管理者権限チェック
          data: adminMembership,
          configure: (builder) => {
            builder.single.mockResolvedValue({ data: adminMembership, error: null });
          },
        },
        {
          // 2つ目: 退会 UPDATE（.select().single() が更新後の1行を返す）
          data: removedMembership,
          configure: (builder) => {
            builder.update.mockReturnValue(builder);
          },
        },
      ]);

      await api.remove("team-1", "member-1");

      const adminBuilder = supabaseMock.getBuilder("team_memberships");
      expect(adminBuilder.eq).toHaveBeenCalledWith("team_id", "team-1");
      expect(adminBuilder.eq).toHaveBeenCalledWith("user_id", "test-user-id");
      expect(adminBuilder.eq).toHaveBeenCalledWith("role", "admin");
      const updateBuilder = supabaseMock.getBuilder("team_memberships", 1);
      expect(updateBuilder.update).toHaveBeenCalled();
      const updateArg = updateBuilder.update.mock.calls[0]![0]; // toHaveBeenCalled() を直前で確認済み
      expect(updateArg.is_active).toBe(false);
      expect(updateArg.left_at).toBe("2025-01-01");
      expect(updateBuilder.eq).toHaveBeenCalledWith("team_id", "team-1");
      expect(updateBuilder.eq).toHaveBeenCalledWith("user_id", "member-1");
      // 0行更新検知のために .select().single() が必ず呼ばれること
      expect(updateBuilder.select).toHaveBeenCalledWith("*");
      expect(updateBuilder.single).toHaveBeenCalled();
    });

    it("管理者でない場合は requireTeamAdmin で弾かれ、UPDATE は実行されない", async () => {
      supabaseMock.queueTable("team_memberships", [
        {
          // requireTeamAdmin: admin メンバーシップなし（PGRST116 = 0行）
          data: null,
          configure: (builder) => {
            builder.single.mockResolvedValue({
              data: null,
              error: { code: "PGRST116", message: "no rows returned" },
            });
          },
        },
      ]);

      await expect(api.remove("team-1", "member-1")).rejects.toThrow("管理者権限が必要です");
      // 権限チェックで止まり、UPDATE 用のクエリビルダーは作られていない
      expect(supabaseMock.getBuilderHistory("team_memberships")).toHaveLength(1);
    });

    it("0行更新（RLS 拒否/対象メンバー不在）の場合は例外を投げる", async () => {
      const adminMembership = { role: "admin" };
      // PostgREST は .single() で0行の場合 PGRST116 エラーを返す
      const noRowsError = {
        code: "PGRST116",
        message: "JSON object requested, multiple (or no) rows returned",
      };

      supabaseMock.queueTable("team_memberships", [
        {
          data: adminMembership,
          configure: (builder) => {
            builder.single.mockResolvedValue({ data: adminMembership, error: null });
          },
        },
        {
          // UPDATE が0行 → .single() がエラーを返す → throw されること
          data: null,
          configure: (builder) => {
            builder.update.mockReturnValue(builder);
            builder.single.mockResolvedValue({ data: null, error: noRowsError });
          },
        },
      ]);

      await expect(api.remove("team-1", "member-1")).rejects.toMatchObject({
        code: "PGRST116",
      });
    });

    it("退会処理でエラーが発生した場合は例外を投げる", async () => {
      const adminMembership = { role: "admin" };
      const error = new Error("remove failed");

      supabaseMock.queueTable("team_memberships", [
        {
          data: adminMembership,
          configure: (builder) => {
            builder.single.mockResolvedValue({ data: adminMembership, error: null });
          },
        },
        { data: null, error },
      ]);

      await expect(api.remove("team-1", "member-1")).rejects.toThrow(error);
    });
  });

  describe("listPending", () => {
    it("承認待ちのメンバーシップ一覧を取得できる", async () => {
      const pendingMembers = [
        { id: "membership-1", team_id: "team-1", user_id: "user-1", status: "pending" },
        { id: "membership-2", team_id: "team-1", user_id: "user-2", status: "pending" },
      ];

      const adminMembership = { role: "admin" };

      supabaseMock.queueTable("team_memberships", [
        {
          // 1つ目: 管理者権限チェック
          data: adminMembership,
          configure: (builder) => {
            builder.single.mockResolvedValue({ data: adminMembership, error: null });
          },
        },
        {
          // 2つ目: 承認待ちメンバーシップ一覧
          data: pendingMembers,
        },
      ]);

      const result = await api.listPending("team-1");

      expect(result).toEqual(pendingMembers);
      const adminBuilder = supabaseMock.getBuilder("team_memberships");
      expect(adminBuilder.eq).toHaveBeenCalledWith("team_id", "team-1");
      expect(adminBuilder.eq).toHaveBeenCalledWith("user_id", "test-user-id");
      expect(adminBuilder.eq).toHaveBeenCalledWith("is_active", true);
      const listBuilder = supabaseMock.getBuilder("team_memberships", 1);
      expect(listBuilder.eq).toHaveBeenCalledWith("team_id", "team-1");
      expect(listBuilder.eq).toHaveBeenCalledWith("status", "pending");
    });

    // 再参加の承認制 (2026-12-14): 再申請した人は行の created_at が古いままで、joined_at だけが
    // 申請日 (今日) に更新される。created_at で並べると、再申請した人が一覧の下に埋もれる。
    // 並べ替えの第一キーが joined_at の新しい順であることを確かめる
    it("並び順の第一キーは joined_at の新しい順 (再申請した人も申請日で上に来る)", async () => {
      const adminMembership = { role: "admin" };
      supabaseMock.queueTable("team_memberships", [
        {
          data: adminMembership,
          configure: (builder) => {
            builder.single.mockResolvedValue({ data: adminMembership, error: null });
          },
        },
        { data: [] },
      ]);

      await api.listPending("team-1");

      const listBuilder = supabaseMock.getBuilder("team_memberships", 1);
      expect(listBuilder.order).toHaveBeenCalled();
      const [firstColumn, firstOptions] = listBuilder.order.mock.calls[0]!; // toHaveBeenCalled() を直前で確認済み
      expect(firstColumn).toBe("joined_at");
      expect(firstOptions).toEqual(expect.objectContaining({ ascending: false }));
    });
  });

  describe("countPending", () => {
    it("承認待ちのメンバーシップ数を取得できる", async () => {
      const adminMembership = { role: "admin" };

      supabaseMock.queueTable("team_memberships", [
        {
          // 1つ目: 管理者権限チェック
          data: adminMembership,
          configure: (builder) => {
            builder.single.mockResolvedValue({ data: adminMembership, error: null });
          },
        },
        {
          // 2つ目: カウント取得
          data: null,
          error: null,
          configure: (builder) => {
            // select()が呼ばれたときにcountを含むレスポンスを返す
            builder.select.mockImplementation((columns, options) => {
              if (options && "count" in options && options.count === "exact") {
                // then()でcountを含むレスポンスを返す
                /* biome-ignore lint/suspicious/noThenProperty: Supabaseのthenableクエリビルダーをモックするため */
                builder.then = <TResult1 = unknown, TResult2 = never>(
                  onfulfilled?:
                    | ((value: {
                        data: unknown;
                        error: unknown;
                        count?: number;
                      }) => TResult1 | PromiseLike<TResult1>)
                    | null,
                  onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
                ): Promise<TResult1 | TResult2> => {
                  return Promise.resolve({ data: null, error: null, count: 3 }).then(
                    onfulfilled,
                    onrejected,
                  );
                };
              }
              return builder;
            });
          },
        },
      ]);

      const result = await api.countPending("team-1");

      expect(result).toBe(3);
      const adminBuilder = supabaseMock.getBuilder("team_memberships");
      expect(adminBuilder.eq).toHaveBeenCalledWith("team_id", "team-1");
      expect(adminBuilder.eq).toHaveBeenCalledWith("user_id", "test-user-id");
      expect(adminBuilder.eq).toHaveBeenCalledWith("is_active", true);
      const countBuilder = supabaseMock.getBuilder("team_memberships", 1);
      expect(countBuilder.eq).toHaveBeenCalledWith("team_id", "team-1");
      expect(countBuilder.eq).toHaveBeenCalledWith("status", "pending");
    });
  });

  describe("approve", () => {
    it("承認待ちのメンバーシップを承認できる", async () => {
      const membership = {
        id: "membership-1",
        team_id: "team-1",
        user_id: "user-1",
        status: "pending",
      };

      const approvedMembership = {
        ...membership,
        status: "approved",
        is_active: true,
      };

      const adminMembership = { role: "admin" };

      // 1つ目: メンバーシップを取得
      // 2つ目: 管理者権限チェック
      // 3つ目: 更新
      supabaseMock.queueTable("team_memberships", [
        {
          data: membership,
          configure: (builder) => {
            builder.single.mockResolvedValue({ data: membership, error: null });
          },
        },
        {
          data: adminMembership,
          configure: (builder) => {
            builder.single.mockResolvedValue({ data: adminMembership, error: null });
          },
        },
        {
          // 3つ目: 更新
          data: approvedMembership,
          configure: (builder) => {
            builder.update.mockReturnValue(builder);
            builder.eq.mockReturnValue(builder);
            builder.select.mockReturnValue(builder);
            builder.single.mockResolvedValue({ data: approvedMembership, error: null });
          },
        },
      ]);

      const result = await api.approve("membership-1");

      expect(result).toEqual(approvedMembership);
      const updateBuilder = supabaseMock.getBuilder("team_memberships", 2);
      expect(updateBuilder.update).toHaveBeenCalledWith(
        expect.objectContaining({
          status: "approved",
          is_active: true,
        }),
      );
    });

    it("承認待ちでないメンバーシップは承認できない", async () => {
      const membership = {
        id: "membership-1",
        team_id: "team-1",
        user_id: "user-1",
        status: "approved",
      };

      supabaseMock.queueTable("team_memberships", [
        {
          data: membership,
          configure: (builder) => {
            builder.single.mockResolvedValue({ data: membership, error: null });
          },
        },
      ]);

      await expect(api.approve("membership-1")).rejects.toThrow(
        "承認待ちのメンバーシップのみ承認できます",
      );
    });
  });

  describe("reject", () => {
    it("承認待ちのメンバーシップを拒否できる", async () => {
      const membership = {
        id: "membership-1",
        team_id: "team-1",
        user_id: "user-1",
        status: "pending",
      };

      const rejectedMembership = {
        ...membership,
        status: "rejected",
        is_active: false,
      };

      const adminMembership = { role: "admin" };

      // 1つ目: メンバーシップを取得
      // 2つ目: 管理者権限チェック
      // 3つ目: 更新
      supabaseMock.queueTable("team_memberships", [
        {
          data: membership,
          configure: (builder) => {
            builder.single.mockResolvedValue({ data: membership, error: null });
          },
        },
        {
          data: adminMembership,
          configure: (builder) => {
            builder.single.mockResolvedValue({ data: adminMembership, error: null });
          },
        },
        {
          // 3つ目: 更新
          data: rejectedMembership,
          configure: (builder) => {
            builder.update.mockReturnValue(builder);
            builder.eq.mockReturnValue(builder);
            builder.select.mockReturnValue(builder);
            builder.single.mockResolvedValue({ data: rejectedMembership, error: null });
          },
        },
      ]);

      const result = await api.reject("membership-1");

      expect(result).toEqual(rejectedMembership);
      const updateBuilder = supabaseMock.getBuilder("team_memberships", 2);
      expect(updateBuilder.update).toHaveBeenCalledWith(
        expect.objectContaining({
          status: "rejected",
          is_active: false,
        }),
      );
    });

    it("承認待ちでないメンバーシップは拒否できない", async () => {
      const membership = {
        id: "membership-1",
        team_id: "team-1",
        user_id: "user-1",
        status: "approved",
      };

      supabaseMock.queueTable("team_memberships", [
        {
          data: membership,
          configure: (builder) => {
            builder.single.mockResolvedValue({ data: membership, error: null });
          },
        },
      ]);

      await expect(api.reject("membership-1")).rejects.toThrow(
        "承認待ちのメンバーシップのみ拒否できます",
      );
    });
  });

  describe("join - 再申請", () => {
    // 再申請(rejected→pending)の判定・UPDATE も request_join_team RPC 内で完結する。
    it("拒否されたメンバーシップは再申請できる", async () => {
      const updatedMembership = {
        id: "membership-1",
        team_id: "team-1",
        user_id: "test-user-id",
        status: "pending",
        is_active: false,
      };

      const rpcMock = vi.fn().mockResolvedValue({
        data: { success: true, membership: updatedMembership },
        error: null,
      });
      supabaseMock.client.rpc = rpcMock;

      const result = await api.join("CODE");

      expect(result).toEqual(updatedMembership);
      expect(result.status).toBe("pending");
      expect(rpcMock).toHaveBeenCalledWith("request_join_team", { p_invite_code: "CODE" });
    });
  });

  describe("join - 自分で脱退した人の再参加 (2026-12-14 から承認制)", () => {
    // 判定は request_join_team RPC (pgTAP 02 の H-4・H-5、45 番) が担う。API 層は RPC が返した
    // 承認待ちの membership をそのまま返し、現役に戻ったかのように加工しないことを確かめる
    it("自己脱退者の再参加は承認待ち (pending / 非アクティブ / user) の membership を返す", async () => {
      const pendingAgain = {
        id: "membership-1",
        team_id: "team-1",
        user_id: "test-user-id",
        role: "user",
        status: "pending",
        is_active: false,
        joined_at: "2025-01-01",
        left_at: null,
      };
      const rpcMock = vi.fn().mockResolvedValue({
        data: { success: true, membership: pendingAgain },
        error: null,
      });
      supabaseMock.client.rpc = rpcMock;

      const result = await api.join("CODE");

      expect(result).toEqual(pendingAgain);
      expect(rpcMock).toHaveBeenCalledTimes(1);
      expect(rpcMock).toHaveBeenCalledWith("request_join_team", { p_invite_code: "CODE" });
    });

    it("承認待ちに戻った人がもう一度申請すると、RPC のエラー文をそのまま投げる", async () => {
      supabaseMock.client.rpc = vi.fn().mockResolvedValue({
        data: { success: false, error: "既に参加申請中です。承認をお待ちください" },
        error: null,
      });

      await expect(api.join("CODE")).rejects.toThrow("既に参加申請中です。承認をお待ちください");
    });
  });

  describe("reactivateMembership", () => {
    // reactivateMembership() は reactivate_own_membership RPC (SECURITY DEFINER) の
    // 薄いラッパー。「approved かつ is_active=false かつ left_at 記録済み」の行のみ
    // 再アクティブ化できるガードは RPC 側(SQL)の責務であり、ここでは API 層が
    // RPC の戻り値を正しく解釈すること（success:true→membership を返す、
    // success:false→エラーを投げる）を検証する。
    it("退会済みメンバーシップを再アクティブ化できる", async () => {
      const reactivated = {
        id: "membership-1",
        team_id: "team-1",
        user_id: "test-user-id",
        status: "approved",
        is_active: true,
        left_at: null,
      };

      const rpcMock = vi.fn().mockResolvedValue({
        data: { success: true, membership: reactivated },
        error: null,
      });
      supabaseMock.client.rpc = rpcMock;

      const result = await api.reactivateMembership("team-1");

      expect(result).toEqual(reactivated);
      expect(rpcMock).toHaveBeenCalledWith("reactivate_own_membership", { p_team_id: "team-1" });
    });

    it("再アクティブ化できないメンバーシップ（例: pending）の場合はエラーとなる", async () => {
      const rpcMock = vi.fn().mockResolvedValue({
        data: { success: false, error: "再アクティブ化できるメンバーシップではありません" },
        error: null,
      });
      supabaseMock.client.rpc = rpcMock;

      await expect(api.reactivateMembership("team-1")).rejects.toThrow(
        "再アクティブ化できるメンバーシップではありません",
      );
    });

    it("RPC呼び出し自体がエラーになった場合は例外を投げる", async () => {
      const rpcError = new Error("rpc call failed");
      const rpcMock = vi.fn().mockResolvedValue({
        data: null,
        error: rpcError,
      });
      supabaseMock.client.rpc = rpcMock;

      await expect(api.reactivateMembership("team-1")).rejects.toThrow(rpcError);
    });

    it("未認証の場合はエラーとなる", async () => {
      supabaseMock = createSupabaseMock({ userId: "" });
      api = new TeamMembersAPI(supabaseMock.client);

      await expect(api.reactivateMembership("team-1")).rejects.toThrow("認証が必要です");
    });
  });

  // ===========================================================================
  // Sprint Contract v2 D9 (2026-12-14): 利用者に出るエラーにコードを持たせる
  //   参加 RPC の code をそのまま UserFacingError の code にし、message は RPC の日本語の error のまま
  // ===========================================================================
  describe("エラーのコード (v2 D9)", () => {
    async function caught(promise: Promise<unknown>): Promise<UserFacingError> {
      const err = await promise.then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(UserFacingError);
      return err as UserFacingError;
    }

    it.each([
      ["alreadyPending", "既に参加申請中です。承認をお待ちください"],
      ["alreadyMember", "既にこのチームに参加しています"],
      ["invalidInviteCode", "招待コードが正しくありません"],
      ["internalError", "処理中にエラーが発生しました"],
    ])("join: RPC の code = %s を UserFacingError の code にし、message は日本語のまま", async (code, message) => {
      supabaseMock.client.rpc = vi.fn().mockResolvedValue({
        data: { success: false, code, error: message },
        error: null,
      });
      const err = await caught(api.join("CODE"));
      expect(err.code).toBe(code);
      expect(err.message).toBe(message);
    });

    it("join: code を返さない古いサーバーでも、日本語の error を出せる (code は joinFailed)", async () => {
      supabaseMock.client.rpc = vi.fn().mockResolvedValue({
        data: { success: false, error: "既に参加申請中です。承認をお待ちください" },
        error: null,
      });
      const err = await caught(api.join("CODE"));
      expect(err.message).toBe("既に参加申請中です。承認をお待ちください");
      expect(err.code).toBe("joinFailed");
    });

    it("join: RPC が未知の code を返したら joinFailed にする (引き当てられない文言を作らない)", async () => {
      supabaseMock.client.rpc = vi.fn().mockResolvedValue({
        data: { success: false, code: "somethingNew", error: "新しいエラー" },
        error: null,
      });
      const err = await caught(api.join("CODE"));
      expect(err.code).toBe("joinFailed");
      expect(err.message).toBe("新しいエラー");
    });

    it("join: 未認証は authRequired", async () => {
      supabaseMock = createSupabaseMock({ userId: "" });
      api = new TeamMembersAPI(supabaseMock.client);
      const err = await caught(api.join("CODE"));
      expect(err.code).toBe("authRequired");
    });

    it("approve: 承認待ちでない行は onlyPendingCanBeApproved", async () => {
      const membership = { id: "membership-1", team_id: "team-1", user_id: "user-1", status: "approved" };
      supabaseMock.queueTable("team_memberships", [
        { data: membership, configure: (b) => { b.single.mockResolvedValue({ data: membership, error: null }); } },
      ]);
      const err = await caught(api.approve("membership-1"));
      expect(err.code).toBe("onlyPendingCanBeApproved");
    });

    it("reject: 承認待ちでない行は onlyPendingCanBeRejected", async () => {
      const membership = { id: "membership-1", team_id: "team-1", user_id: "user-1", status: "approved" };
      supabaseMock.queueTable("team_memberships", [
        { data: membership, configure: (b) => { b.single.mockResolvedValue({ data: membership, error: null }); } },
      ]);
      const err = await caught(api.reject("membership-1"));
      expect(err.code).toBe("onlyPendingCanBeRejected");
    });

    it("approve: 行が見つからない (data: null) ときは membershipNotFound", async () => {
      supabaseMock.queueTable("team_memberships", [
        { data: null, configure: (b) => { b.single.mockResolvedValue({ data: null, error: null }); } },
      ]);
      const err = await caught(api.approve("membership-x"));
      expect(err.code).toBe("membershipNotFound");
    });
  });
});

