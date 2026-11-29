/**
 * PracticeAPI の分岐テスト
 *
 * practices.test.ts が扱っていない経路を検証する。
 * - 認証ガード (未認証・通信エラー時に DB へ触らないこと)
 * - 各クエリの error を握りつぶさずに投げること
 * - user_id の既定値 / 明示指定、タグ名の trim、場所候補の重複排除
 * - リアルタイム購読のフィルタと payload.new の有無
 * - 画像 API (fetch) のエラー本文の組み立て・ロールバック・URL 解決
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMockQueryBuilder,
  createMockSupabaseClient,
  type MockQueryBuilder,
  type MockSupabaseClient,
} from "../../__mocks__/supabase";
import { PracticeAPI } from "../../api/practices";
import type { PracticeTimeInsert } from "../../types";

const USER_ID = "test-user-id";

describe("PracticeAPI 分岐", () => {
  let mockClient: MockSupabaseClient;
  let api: PracticeAPI;

  beforeEach(() => {
    mockClient = createMockSupabaseClient({ userId: USER_ID });
    api = new PracticeAPI(mockClient);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  /** from() が毎回同じ builder を返すようにする (`.not` も足す) */
  const useBuilder = (data: unknown, error: unknown = null, count?: number) => {
    const builder = createMockQueryBuilder(
      data,
      error,
      count,
    ) as MockQueryBuilder & {
      not: ReturnType<typeof vi.fn>;
    };
    builder.not = vi.fn().mockReturnValue(builder);
    mockClient.from = vi.fn(() => builder) as unknown as typeof mockClient.from;
    return builder;
  };

  describe("認証ガード", () => {
    const time: PracticeTimeInsert = {
      practice_log_id: "log-1",
      user_id: USER_ID,
      rep_number: 1,
      set_number: 1,
      time: 70,
    } as PracticeTimeInsert;

    const calls: Array<[string, (a: PracticeAPI) => Promise<unknown>]> = [
      ["getPractices", (a) => a.getPractices("2025-01-01", "2025-01-31")],
      ["countPractices", (a) => a.countPractices("2025-01-01", "2025-01-31")],
      ["getPracticesByDate", (a) => a.getPracticesByDate("2025-01-01")],
      ["getPracticeById", (a) => a.getPracticeById("p-1")],
      [
        "createPractice",
        (a) => a.createPractice({ date: "2025-01-01" } as never),
      ],
      [
        "createPracticeLog",
        (a) => a.createPracticeLog({ practice_id: "p-1" } as never),
      ],
      [
        "createPracticeLogs",
        (a) => a.createPracticeLogs([{ practice_id: "p-1" } as never]),
      ],
      ["createPracticeTime", (a) => a.createPracticeTime(time)],
      ["createPracticeTimes", (a) => a.createPracticeTimes([time])],
      ["replacePracticeTimes", (a) => a.replacePracticeTimes("log-1", [])],
      ["getPracticeTags", (a) => a.getPracticeTags()],
      ["createPracticeTag", (a) => a.createPracticeTag("tag", "#fff")],
      ["updatePracticeTag", (a) => a.updatePracticeTag("t-1", "tag", "#fff")],
      ["deletePracticeTag", (a) => a.deletePracticeTag("t-1")],
      ["getUniquePlaces", (a) => a.getUniquePlaces()],
    ];

    it.each(calls)(
      "%s: 未認証なら DB に触らず「認証が必要です」を投げる",
      async (_name, call) => {
        mockClient = createMockSupabaseClient({ userId: "" });
        api = new PracticeAPI(mockClient);

        await expect(call(api)).rejects.toThrow("認証が必要です");
        expect(mockClient.from).not.toHaveBeenCalled();
      },
    );

    it.each(calls)(
      "%s: 通信エラーで user が取れないときは元の通信エラーを投げる",
      async (_name, call) => {
        const networkError = new TypeError("Network request failed");
        mockClient.auth.getUser = vi
          .fn()
          .mockResolvedValue({ data: { user: null }, error: networkError });

        await expect(call(api)).rejects.toBe(networkError);
        expect(mockClient.from).not.toHaveBeenCalled();
      },
    );
  });

  describe("クエリエラーの伝播", () => {
    const error = { message: "db failed", code: "XX000" };
    const time = {
      practice_log_id: "log-1",
      user_id: USER_ID,
    } as PracticeTimeInsert;

    it.each<[string, (a: PracticeAPI) => Promise<unknown>]>([
      ["countPractices", (a) => a.countPractices("2025-01-01", "2025-01-31")],
      ["getPracticesByDate", (a) => a.getPracticesByDate("2025-01-01")],
      ["getTeamScopedPracticeById", (a) => a.getTeamScopedPracticeById("p-1")],
      [
        "createPractice",
        (a) => a.createPractice({ date: "2025-01-01" } as never),
      ],
      [
        "createPracticeLog",
        (a) => a.createPracticeLog({ practice_id: "p-1" } as never),
      ],
      [
        "createPracticeLogs",
        (a) => a.createPracticeLogs([{ practice_id: "p-1" } as never]),
      ],
      [
        "updatePracticeLog",
        (a) => a.updatePracticeLog("log-1", { note: "x" } as never),
      ],
      ["createPracticeTime", (a) => a.createPracticeTime(time)],
      ["createPracticeTimes", (a) => a.createPracticeTimes([time])],
      ["getPracticeTags", (a) => a.getPracticeTags()],
      ["createPracticeTag", (a) => a.createPracticeTag("tag", "#fff")],
      ["updatePracticeTag", (a) => a.updatePracticeTag("t-1", "tag", "#fff")],
      ["getUniquePlaces", (a) => a.getUniquePlaces()],
    ])("%s: error をそのまま投げる", async (_name, call) => {
      useBuilder(null, error);
      await expect(call(api)).rejects.toBe(error);
    });

    it("replacePracticeTimes: 削除後の insert エラーを投げる", async () => {
      const deleteBuilder = createMockQueryBuilder(null, null);
      const insertBuilder = createMockQueryBuilder(null, error);
      mockClient.from = vi
        .fn()
        .mockReturnValueOnce(deleteBuilder)
        .mockReturnValueOnce(
          insertBuilder,
        ) as unknown as typeof mockClient.from;

      await expect(
        api.replacePracticeTimes("log-1", [{ time: 70 } as never]),
      ).rejects.toBe(error);
      expect(deleteBuilder.eq).toHaveBeenCalledWith("practice_log_id", "log-1");
    });
  });

  describe("getPractices の limit / offset", () => {
    it("limit も offset も無ければ range/limit を付けない", async () => {
      const builder = useBuilder([]);
      await api.getPractices("2025-01-01", "2025-01-31");
      expect(builder.limit).not.toHaveBeenCalled();
      expect(builder.range).not.toHaveBeenCalled();
      expect(builder.eq).toHaveBeenCalledWith("user_id", USER_ID);
      expect(builder.order).toHaveBeenCalledWith("date", { ascending: false });
    });

    it("offset だけ指定しても limit が無ければページングしない", async () => {
      const builder = useBuilder([]);
      await api.getPractices("2025-01-01", "2025-01-31", undefined, 20);
      expect(builder.range).not.toHaveBeenCalled();
      expect(builder.limit).not.toHaveBeenCalled();
    });

    it("limit=10, offset=0 は range(0, 9)", async () => {
      const builder = useBuilder([]);
      await api.getPractices("2025-01-01", "2025-01-31", 10, 0);
      expect(builder.range).toHaveBeenCalledWith(0, 9);
      expect(builder.limit).not.toHaveBeenCalled();
    });
  });

  describe("getTeamScopedPracticeById", () => {
    it("user_id で絞らず id だけで取得する", async () => {
      const builder = useBuilder({ id: "p-1", user_id: "other" });
      await expect(api.getTeamScopedPracticeById("p-1")).resolves.toEqual({
        id: "p-1",
        user_id: "other",
      });
      expect(builder.eq).toHaveBeenCalledTimes(1);
      expect(builder.eq).toHaveBeenCalledWith("id", "p-1");
      expect(mockClient.auth.getUser).not.toHaveBeenCalled();
    });

    it("PGRST116 (見つからない / RLS で見えない) なら null", async () => {
      useBuilder(null, { code: "PGRST116", message: "no rows" });
      await expect(api.getTeamScopedPracticeById("p-1")).resolves.toBeNull();
    });
  });

  describe("user_id の扱い", () => {
    it("createPractice は認証ユーザーの user_id を付ける", async () => {
      const builder = useBuilder({ id: "p-1" });
      await api.createPractice({ date: "2025-01-01", place: "A" } as never);
      expect(builder.insert).toHaveBeenCalledWith({
        date: "2025-01-01",
        place: "A",
        user_id: USER_ID,
      });
    });

    it("createPracticeLog は user_id 指定時 (代理入力) はその値を使う", async () => {
      const builder = useBuilder({ id: "log-1" });
      await api.createPracticeLog({
        practice_id: "p-1",
        user_id: "member-9",
      } as never);
      expect(builder.insert).toHaveBeenCalledWith({
        practice_id: "p-1",
        user_id: "member-9",
      });
    });

    it("createPracticeLogs は要素ごとに user_id の指定有無を判定する", async () => {
      const builder = useBuilder([]);
      await api.createPracticeLogs([
        { practice_id: "p-1" } as never,
        { practice_id: "p-1", user_id: "member-9" } as never,
      ]);
      expect(builder.insert).toHaveBeenCalledWith([
        { practice_id: "p-1", user_id: USER_ID },
        { practice_id: "p-1", user_id: "member-9" },
      ]);
    });

    it("replacePracticeTimes は userId 指定時その所有者で、practice_log_id を付けて insert する", async () => {
      const deleteBuilder = createMockQueryBuilder(null, null);
      const insertBuilder = createMockQueryBuilder([{ id: "t-1" }], null);
      mockClient.from = vi
        .fn()
        .mockReturnValueOnce(deleteBuilder)
        .mockReturnValueOnce(
          insertBuilder,
        ) as unknown as typeof mockClient.from;

      await expect(
        api.replacePracticeTimes(
          "log-1",
          [{ time: 70 } as never, { time: 71 } as never],
          "m-9",
        ),
      ).resolves.toEqual([{ id: "t-1" }]);
      expect(insertBuilder.insert).toHaveBeenCalledWith([
        { time: 70, practice_log_id: "log-1", user_id: "m-9" },
        { time: 71, practice_log_id: "log-1", user_id: "m-9" },
      ]);
    });
  });

  describe("練習タグ", () => {
    it("getPracticeTags は data が null なら空配列", async () => {
      const builder = useBuilder(null);
      await expect(api.getPracticeTags()).resolves.toEqual([]);
      expect(builder.eq).toHaveBeenCalledWith("user_id", USER_ID);
      expect(builder.order).toHaveBeenCalledWith("name");
    });

    it("createPracticeTag は名前の前後空白を除いて保存する", async () => {
      const builder = useBuilder({ id: "t-1" });
      await api.createPracticeTag("  キック  ", "#ff0000");
      expect(builder.insert).toHaveBeenCalledWith({
        user_id: USER_ID,
        name: "キック",
        color: "#ff0000",
      });
    });

    it("updatePracticeTag は名前を trim し、id と user_id の両方で絞り込む", async () => {
      const builder = useBuilder({ id: "t-1" });
      await api.updatePracticeTag("t-1", " プル ", "#00ff00");
      expect(builder.update).toHaveBeenCalledWith({
        name: "プル",
        color: "#00ff00",
      });
      expect(builder.eq).toHaveBeenCalledWith("id", "t-1");
      expect(builder.eq).toHaveBeenCalledWith("user_id", USER_ID);
    });
  });

  describe("getUniquePlaces", () => {
    it("trim して重複を除き、最初に出た (最近の) 順を保つ。空・空白のみ・null は除外", async () => {
      const builder = useBuilder([
        { place: " プールB " },
        { place: "プールA" },
        { place: "プールB" },
        { place: "   " },
        { place: null },
        { place: "プールA " },
      ]);

      await expect(api.getUniquePlaces()).resolves.toEqual([
        "プールB",
        "プールA",
      ]);
      expect(builder.not).toHaveBeenCalledWith("place", "is", null);
      expect(builder.not).toHaveBeenCalledWith("place", "eq", "");
    });

    it("data が null なら空配列", async () => {
      useBuilder(null);
      await expect(api.getUniquePlaces()).resolves.toEqual([]);
    });
  });

  describe("リアルタイム購読", () => {
    type Handler = (payload: { new?: unknown }) => void;
    const captureChannel = () => {
      const channel = {
        on: vi.fn(),
        subscribe: vi.fn(),
      };
      channel.on.mockReturnValue(channel);
      channel.subscribe.mockReturnValue("subscription");
      mockClient.channel = vi.fn(
        () => channel,
      ) as unknown as typeof mockClient.channel;
      return channel;
    };

    it("subscribeToPractices は userId 指定時に user_id で絞り込む", () => {
      const channel = captureChannel();
      const callback = vi.fn();

      expect(api.subscribeToPractices(callback, "u-1")).toBe("subscription");
      expect(mockClient.channel).toHaveBeenCalledWith("practices-changes");
      expect(channel.on).toHaveBeenCalledWith(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "practices",
          filter: "user_id=eq.u-1",
        },
        expect.any(Function),
      );
    });

    it("subscribeToPractices は userId 無しならフィルタを付けず、payload.new がある時だけ通知する", () => {
      const channel = captureChannel();
      const callback = vi.fn();

      api.subscribeToPractices(callback);
      const [, config, handler] = channel.on.mock.calls[0] as [
        string,
        object,
        Handler,
      ];
      expect(config).toEqual({
        event: "*",
        schema: "public",
        table: "practices",
      });

      handler({ new: { id: "p-1" } });
      handler({});
      expect(callback).toHaveBeenCalledTimes(1);
      expect(callback).toHaveBeenCalledWith({ id: "p-1" });
    });

    it("subscribeToPracticeLogs は練習 ID ごとのチャンネルで practice_id を絞り込む", () => {
      const channel = captureChannel();
      const callback = vi.fn();

      api.subscribeToPracticeLogs("p-1", callback);
      expect(mockClient.channel).toHaveBeenCalledWith("practice-logs-p-1");
      const [, config, handler] = channel.on.mock.calls[0] as [
        string,
        object,
        Handler,
      ];
      expect(config).toEqual({
        event: "*",
        schema: "public",
        table: "practice_logs",
        filter: "practice_id=eq.p-1",
      });

      handler({});
      handler({ new: { id: "log-1" } });
      expect(callback).toHaveBeenCalledTimes(1);
      expect(callback).toHaveBeenCalledWith({ id: "log-1" });
    });
  });

  describe("画像 API", () => {
    type FakeResponse = {
      ok: boolean;
      status: number;
      headers: { get: (name: string) => string | null };
      json: () => Promise<unknown>;
      text: () => Promise<string>;
    };
    const fakeResponse = (
      opts: Partial<FakeResponse> & { contentType?: string | null },
    ) => {
      const { contentType = null, ...rest } = opts;
      return {
        ok: false,
        status: 500,
        headers: { get: () => contentType },
        json: vi.fn().mockResolvedValue({}),
        text: vi.fn().mockResolvedValue(""),
        ...rest,
      } as FakeResponse;
    };
    const file = () => new Blob(["x"]) as unknown as File;

    describe("uploadPracticeImage", () => {
      it("ブラウザ外では NEXT_PUBLIC_APP_URL に POST し、返ってきた path を返す", async () => {
        vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example");
        const fetchMock = vi.fn().mockResolvedValue(
          fakeResponse({
            ok: true,
            status: 200,
            json: async () => ({ path: "u/p-1/a.webp" }),
          }),
        );
        vi.stubGlobal("fetch", fetchMock);

        await expect(api.uploadPracticeImage("p-1", file())).resolves.toBe(
          "u/p-1/a.webp",
        );

        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe("https://app.example/api/storage/images/practice");
        expect(init.method).toBe("POST");
        expect(init.credentials).toBe("include");
        expect((init.body as FormData).get("practiceId")).toBe("p-1");
      });

      it("NEXT_PUBLIC_APP_URL が無ければ localhost:3000 を使う", async () => {
        vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
        const fetchMock = vi.fn().mockResolvedValue(
          fakeResponse({
            ok: true,
            status: 200,
            json: async () => ({ path: "x" }),
          }),
        );
        vi.stubGlobal("fetch", fetchMock);

        await api.uploadPracticeImage("p-1", file());
        expect(fetchMock.mock.calls[0]?.[0]).toBe(
          "http://localhost:3000/api/storage/images/practice",
        );
      });

      it("ブラウザでは window.location.origin を使う", async () => {
        vi.stubGlobal("window", {
          location: { origin: "https://browser.example" },
        });
        const fetchMock = vi.fn().mockResolvedValue(
          fakeResponse({
            ok: true,
            status: 200,
            json: async () => ({ path: "x" }),
          }),
        );
        vi.stubGlobal("fetch", fetchMock);

        await api.uploadPracticeImage("p-1", file());
        expect(fetchMock.mock.calls[0]?.[0]).toBe(
          "https://browser.example/api/storage/images/practice",
        );
      });

      it("JSON のエラー本文に error があればそれをメッセージにする", async () => {
        vi.stubGlobal(
          "fetch",
          vi.fn().mockResolvedValue(
            fakeResponse({
              status: 413,
              contentType: "application/json; charset=utf-8",
              json: async () => ({ error: "ファイルが大きすぎます" }),
            }),
          ),
        );

        await expect(api.uploadPracticeImage("p-1", file())).rejects.toThrow(
          "ファイルが大きすぎます (HTTP 413)",
        );
      });

      it("JSON に error が無ければ既定メッセージ", async () => {
        vi.stubGlobal(
          "fetch",
          vi.fn().mockResolvedValue(
            fakeResponse({
              status: 400,
              contentType: "application/json",
              json: async () => ({}),
            }),
          ),
        );

        await expect(api.uploadPracticeImage("p-1", file())).rejects.toThrow(
          "画像のアップロードに失敗しました (HTTP 400)",
        );
      });

      it("JSON 以外ならテキスト本文を詳細として付ける", async () => {
        vi.stubGlobal(
          "fetch",
          vi.fn().mockResolvedValue(
            fakeResponse({
              status: 502,
              contentType: "text/html",
              text: async () => "Bad Gateway",
            }),
          ),
        );

        await expect(api.uploadPracticeImage("p-1", file())).rejects.toThrow(
          "画像のアップロードに失敗しました (HTTP 502: Bad Gateway)",
        );
      });

      it("JSON の解析に失敗したらテキストで読み直す", async () => {
        vi.stubGlobal(
          "fetch",
          vi.fn().mockResolvedValue(
            fakeResponse({
              status: 500,
              contentType: "application/json",
              json: async () => {
                throw new SyntaxError("Unexpected token");
              },
              text: async () => "Internal Error",
            }),
          ),
        );

        await expect(api.uploadPracticeImage("p-1", file())).rejects.toThrow(
          "画像のアップロードに失敗しました (HTTP 500: Internal Error)",
        );
      });

      it("本文の読み取りが全て失敗しても HTTP ステータス付きの既定メッセージを投げる", async () => {
        vi.stubGlobal(
          "fetch",
          vi.fn().mockResolvedValue(
            fakeResponse({
              status: 503,
              contentType: null,
              text: async () => {
                throw new Error("body used");
              },
            }),
          ),
        );

        await expect(api.uploadPracticeImage("p-1", file())).rejects.toThrow(
          /^画像のアップロードに失敗しました \(HTTP 503\)$/,
        );
      });
    });

    describe("uploadPracticeImages", () => {
      it("全て成功したらパスを順番に返す", async () => {
        const spy = vi
          .spyOn(api, "uploadPracticeImage")
          .mockResolvedValueOnce("a")
          .mockResolvedValueOnce("b");

        await expect(
          api.uploadPracticeImages("p-1", [file(), file()]),
        ).resolves.toEqual(["a", "b"]);
        expect(spy).toHaveBeenCalledTimes(2);
      });

      it("途中で失敗したら成功済みを全て削除し、削除失敗があっても元のエラーを投げる", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const uploadError = new Error("3枚目失敗");
        vi.spyOn(api, "uploadPracticeImage")
          .mockResolvedValueOnce("a")
          .mockResolvedValueOnce("b")
          .mockRejectedValueOnce(uploadError);
        const deleteSpy = vi
          .spyOn(api, "deletePracticeImage")
          .mockRejectedValueOnce(new Error("削除失敗"))
          .mockResolvedValueOnce(undefined);

        await expect(
          api.uploadPracticeImages("p-1", [file(), file(), file()]),
        ).rejects.toBe(uploadError);
        expect(deleteSpy.mock.calls).toEqual([["a"], ["b"]]);
      });
    });

    describe("deletePracticeImage / deletePracticeImages", () => {
      it("パスを URL エンコードして DELETE する", async () => {
        vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example");
        const fetchMock = vi
          .fn()
          .mockResolvedValue(fakeResponse({ ok: true, status: 204 }));
        vi.stubGlobal("fetch", fetchMock);

        await expect(
          api.deletePracticeImage("u/p 1/a&b.webp"),
        ).resolves.toBeUndefined();
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(
          "https://app.example/api/storage/images/practice?path=u%2Fp%201%2Fa%26b.webp",
        );
        expect(init).toEqual({ method: "DELETE", credentials: "include" });
      });

      it("ブラウザでは window.location.origin、未設定 env なら localhost を使う", async () => {
        const fetchMock = vi
          .fn()
          .mockResolvedValue(fakeResponse({ ok: true, status: 204 }));
        vi.stubGlobal("fetch", fetchMock);
        vi.stubEnv("NEXT_PUBLIC_APP_URL", "");

        await api.deletePracticeImage("a");
        vi.stubGlobal("window", {
          location: { origin: "https://browser.example" },
        });
        await api.deletePracticeImage("b");

        expect(fetchMock.mock.calls[0]?.[0]).toBe(
          "http://localhost:3000/api/storage/images/practice?path=a",
        );
        expect(fetchMock.mock.calls[1]?.[0]).toBe(
          "https://browser.example/api/storage/images/practice?path=b",
        );
      });

      it.each<[string, Parameters<typeof fakeResponse>[0], string]>([
        [
          "JSON の error",
          {
            status: 403,
            contentType: "application/json",
            json: async () => ({ error: "権限なし" }),
          },
          "権限なし (HTTP 403)",
        ],
        [
          "JSON に error 無し",
          {
            status: 404,
            contentType: "application/json",
            json: async () => ({}),
          },
          "画像の削除に失敗しました (HTTP 404)",
        ],
        [
          "テキスト本文",
          { status: 500, contentType: "text/plain", text: async () => "boom" },
          "画像の削除に失敗しました (HTTP 500: boom)",
        ],
        [
          "JSON 解析失敗 → テキスト",
          {
            status: 500,
            contentType: "application/json",
            json: async () => {
              throw new SyntaxError("bad");
            },
            text: async () => "raw",
          },
          "画像の削除に失敗しました (HTTP 500: raw)",
        ],
        [
          "本文読み取りが全て失敗",
          {
            status: 500,
            contentType: "application/json",
            json: async () => {
              throw new SyntaxError("bad");
            },
            text: async () => {
              throw new Error("used");
            },
          },
          "画像の削除に失敗しました (HTTP 500)",
        ],
      ])(
        "失敗レスポンス (%s) のメッセージを組み立てる",
        async (_label, opts, message) => {
          vi.stubGlobal("fetch", vi.fn().mockResolvedValue(fakeResponse(opts)));
          await expect(api.deletePracticeImage("a")).rejects.toThrow(message);
        },
      );

      it("deletePracticeImages は順番に削除し、失敗したらそこで止める", async () => {
        const deleteSpy = vi
          .spyOn(api, "deletePracticeImage")
          .mockResolvedValueOnce(undefined)
          .mockRejectedValueOnce(new Error("2枚目失敗"));

        await expect(api.deletePracticeImages(["a", "b", "c"])).rejects.toThrow(
          "2枚目失敗",
        );
        expect(deleteSpy.mock.calls).toEqual([["a"], ["b"]]);
      });
    });

    describe("getPracticeImageUrl", () => {
      it("R2 の公開 URL が設定されていれば R2 の URL を返す", () => {
        vi.stubEnv("NEXT_PUBLIC_R2_PUBLIC_URL", "https://r2.example");
        expect(api.getPracticeImageUrl("u/a.webp")).toBe(
          "https://r2.example/practice-images/u/a.webp",
        );
      });

      it("ブラウザでは window.__NEXT_PUBLIC_R2_PUBLIC_URL__ を使う", () => {
        vi.stubGlobal("window", {
          __NEXT_PUBLIC_R2_PUBLIC_URL__: "https://r2-browser.example",
        });
        expect(api.getPracticeImageUrl("a.webp")).toBe(
          "https://r2-browser.example/practice-images/a.webp",
        );
      });

      it("R2 が未設定なら Supabase Storage の公開 URL にフォールバックする", () => {
        vi.stubEnv("NEXT_PUBLIC_R2_PUBLIC_URL", "");
        const getPublicUrl = vi.fn(() => ({
          data: { publicUrl: "https://sb.example/a.webp" },
        }));
        const storageFrom = vi.fn(() => ({ getPublicUrl }));
        (
          mockClient as unknown as { storage: { from: typeof storageFrom } }
        ).storage = {
          from: storageFrom,
        };

        expect(api.getPracticeImageUrl("a.webp")).toBe(
          "https://sb.example/a.webp",
        );
        expect(storageFrom).toHaveBeenCalledWith("practice-images");
        expect(getPublicUrl).toHaveBeenCalledWith("a.webp");
      });
    });
  });
});
