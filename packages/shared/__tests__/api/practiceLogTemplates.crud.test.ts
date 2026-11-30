/**
 * PracticeLogTemplateAPI の取得・作成・更新・使用・お気に入り切替のテスト
 *
 * deleteTemplate の 0行ガードは practiceLogTemplates.test.ts で扱うため、ここでは扱わない。
 * 各メソッドの「正常系で何を DB に送るか」「エラー時に何を投げるか / 返すか」を検証する。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMockQueryBuilder,
  createMockSupabaseClient,
  type MockSupabaseClient,
} from "../../__mocks__/supabase";
import { PracticeLogTemplateAPI } from "../../api/practiceLogTemplates";
import type { CreatePracticeLogTemplateInput } from "../../types/practiceLogTemplate";

const baseInput: CreatePracticeLogTemplateInput = {
  name: "メイン 100x4",
  style: "Fr",
  swim_category: "Swim",
  distance: 100,
  rep_count: 4,
  set_count: 2,
};

describe("PracticeLogTemplateAPI (取得・作成・更新)", () => {
  let mockClient: MockSupabaseClient;
  let api: PracticeLogTemplateAPI;

  beforeEach(() => {
    mockClient = createMockSupabaseClient();
    api = new PracticeLogTemplateAPI(mockClient);
  });

  const useBuilder = (data: unknown, error: unknown = null, count?: number) => {
    const builder = createMockQueryBuilder(data, error, count);
    mockClient.from = vi.fn(() => builder) as unknown as typeof mockClient.from;
    return builder;
  };

  describe("getTemplates", () => {
    it("お気に入り → 使用回数 → 作成日時の順で降順ソートして返す", async () => {
      const rows = [{ id: "t1" }, { id: "t2" }];
      const builder = useBuilder(rows);

      await expect(api.getTemplates()).resolves.toEqual(rows);

      expect(mockClient.from).toHaveBeenCalledWith("practice_log_templates");
      expect(builder.order.mock.calls).toEqual([
        ["is_favorite", { ascending: false }],
        ["use_count", { ascending: false }],
        ["created_at", { ascending: false }],
      ]);
    });

    it("data が null のときは空配列を返す", async () => {
      useBuilder(null);
      await expect(api.getTemplates()).resolves.toEqual([]);
    });

    it("エラー時はそのエラーを投げる", async () => {
      const error = new Error("select failed");
      useBuilder(null, error);
      await expect(api.getTemplates()).rejects.toBe(error);
    });
  });

  describe("getTemplate", () => {
    it("指定 ID の 1 件を返す", async () => {
      const builder = useBuilder({ id: "t1", name: "x" });
      await expect(api.getTemplate("t1")).resolves.toEqual({
        id: "t1",
        name: "x",
      });
      expect(builder.eq).toHaveBeenCalledWith("id", "t1");
      expect(builder.single).toHaveBeenCalled();
    });

    it("PGRST116 (0件) のときは null を返す", async () => {
      useBuilder(null, { code: "PGRST116", message: "no rows" });
      await expect(api.getTemplate("missing")).resolves.toBeNull();
    });

    it("PGRST116 以外のエラーは投げる", async () => {
      const error = { code: "42501", message: "permission denied" };
      useBuilder(null, error);
      await expect(api.getTemplate("t1")).rejects.toBe(error);
    });
  });

  describe("countTemplates", () => {
    it("head: true の count を返す", async () => {
      const builder = useBuilder(null, null, 7);
      await expect(api.countTemplates()).resolves.toBe(7);
      expect(builder.select).toHaveBeenCalledWith("*", {
        count: "exact",
        head: true,
      });
    });

    it("count が null のときは 0 を返す", async () => {
      useBuilder(null, null, undefined);
      await expect(api.countTemplates()).resolves.toBe(0);
    });

    it("エラー時はそのエラーを投げる", async () => {
      const error = new Error("count failed");
      useBuilder(null, error);
      await expect(api.countTemplates()).rejects.toBe(error);
    });
  });

  describe("createTemplate", () => {
    it("未認証なら insert せずに認証エラーを投げる", async () => {
      mockClient = createMockSupabaseClient({ userId: "" });
      api = new PracticeLogTemplateAPI(mockClient);

      await expect(api.createTemplate(baseInput)).rejects.toThrow();
      expect(mockClient.from).not.toHaveBeenCalled();
    });

    it("任意項目を省略すると circle/note は null、tag_ids は [] で insert する", async () => {
      const builder = useBuilder({ id: "new" });

      await expect(api.createTemplate(baseInput)).resolves.toEqual({
        id: "new",
      });

      expect(builder.insert).toHaveBeenCalledWith({
        user_id: "test-user-id",
        name: "メイン 100x4",
        style: "Fr",
        swim_category: "Swim",
        distance: 100,
        rep_count: 4,
        set_count: 2,
        circle: null,
        note: null,
        tag_ids: [],
      });
    });

    it("任意項目を指定するとその値で insert する (circle=0 も null にしない)", async () => {
      const builder = useBuilder({ id: "new" });

      await api.createTemplate({
        ...baseInput,
        circle: 0,
        note: "メモ",
        tag_ids: ["tag-1"],
      });

      expect(builder.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          circle: 0,
          note: "メモ",
          tag_ids: ["tag-1"],
        }),
      );
    });

    it("insert エラー時はそのエラーを投げる", async () => {
      const error = new Error("insert failed");
      useBuilder(null, error);
      await expect(api.createTemplate(baseInput)).rejects.toBe(error);
    });
  });

  describe("updateTemplate", () => {
    it("指定されたフィールドだけを updated_at とともに送る", async () => {
      const builder = useBuilder({ id: "t1" });

      await api.updateTemplate("t1", {
        name: "改名",
        circle: null,
        tag_ids: [],
      });

      const payload = builder.update.mock.calls[0]?.[0] as Record<
        string,
        unknown
      >;
      expect(payload).toEqual({
        name: "改名",
        circle: null,
        tag_ids: [],
        updated_at: expect.any(String),
      });
      expect(builder.eq).toHaveBeenCalledWith("id", "t1");
    });

    it("全フィールドを指定すると全て送る", async () => {
      const builder = useBuilder({ id: "t1" });

      await api.updateTemplate("t1", {
        ...baseInput,
        circle: 90,
        note: "n",
        tag_ids: ["a"],
      });

      const payload = builder.update.mock.calls[0]?.[0] as Record<
        string,
        unknown
      >;
      expect(Object.keys(payload).sort()).toEqual(
        [
          "circle",
          "distance",
          "name",
          "note",
          "rep_count",
          "set_count",
          "style",
          "swim_category",
          "tag_ids",
          "updated_at",
        ].sort(),
      );
      expect(payload.distance).toBe(100);
      expect(payload.note).toBe("n");
    });

    it("空入力なら updated_at だけを送る", async () => {
      const builder = useBuilder({ id: "t1" });
      await api.updateTemplate("t1", {});
      expect(Object.keys(builder.update.mock.calls[0]?.[0] as object)).toEqual([
        "updated_at",
      ]);
    });

    it("エラー時はそのエラーを投げる", async () => {
      const error = new Error("update failed");
      useBuilder(null, error);
      await expect(api.updateTemplate("t1", { name: "x" })).rejects.toBe(error);
    });
  });

  describe("useTemplate", () => {
    it("increment_template_use_count RPC をテンプレート ID で呼ぶ", async () => {
      mockClient.rpc = vi.fn().mockResolvedValue({ data: null, error: null });
      await expect(api.useTemplate("t1")).resolves.toBeUndefined();
      expect(mockClient.rpc).toHaveBeenCalledWith(
        "increment_template_use_count",
        {
          template_id: "t1",
        },
      );
    });

    it("RPC エラー時はそのエラーを投げる", async () => {
      const error = new Error("rpc failed");
      mockClient.rpc = vi.fn().mockResolvedValue({ data: null, error });
      await expect(api.useTemplate("t1")).rejects.toBe(error);
    });
  });

  describe("toggleFavorite", () => {
    const queueBuilders = (
      ...builders: ReturnType<typeof createMockQueryBuilder>[]
    ) => {
      const fromMock = vi.fn();
      for (const b of builders) fromMock.mockReturnValueOnce(b);
      mockClient.from = fromMock as unknown as typeof mockClient.from;
    };

    it.each([
      [true, false],
      [false, true],
    ])("is_favorite=%s のとき %s に反転して更新する", async (current, next) => {
      const fetchBuilder = createMockQueryBuilder({ is_favorite: current });
      const updateBuilder = createMockQueryBuilder({
        id: "t1",
        is_favorite: next,
      });
      queueBuilders(fetchBuilder, updateBuilder);

      await expect(api.toggleFavorite("t1")).resolves.toEqual({
        id: "t1",
        is_favorite: next,
      });
      expect(updateBuilder.update).toHaveBeenCalledWith({ is_favorite: next });
      expect(updateBuilder.eq).toHaveBeenCalledWith("id", "t1");
    });

    it("取得に失敗したら更新せずにエラーを投げる", async () => {
      const error = new Error("fetch failed");
      const fetchBuilder = createMockQueryBuilder(null, error);
      const updateBuilder = createMockQueryBuilder({ id: "t1" });
      queueBuilders(fetchBuilder, updateBuilder);

      await expect(api.toggleFavorite("t1")).rejects.toBe(error);
      expect(updateBuilder.update).not.toHaveBeenCalled();
    });

    it("更新に失敗したらそのエラーを投げる", async () => {
      const error = new Error("update failed");
      queueBuilders(
        createMockQueryBuilder({ is_favorite: false }),
        createMockQueryBuilder(null, error),
      );
      await expect(api.toggleFavorite("t1")).rejects.toBe(error);
    });
  });
});
