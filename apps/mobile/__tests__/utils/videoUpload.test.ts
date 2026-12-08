/**
 * videoUpload ユーティリティ テスト
 *
 * Sprint Contract: モバイル画像・動画アップロード修正
 * 対象バグ: #3 大会動画サイレント失敗 / #4,5 動画選択直後「予期しないエラー」
 *
 * 検証観点:
 * [VU-01] generateThumbnail — 通常 URI (file://) を渡すと expo-video-thumbnails が呼ばれ uri を返す
 * [VU-02] generateThumbnail — iOS ph:// URI を渡すと expo-video-thumbnails が例外をスローする（問題の顕在化）
 * [VU-03] generateThumbnail 失敗時フォールバック — uploadVideo は継続する
 * [VU-04] requestUploadUrl — 正常系
 * [VU-05] requestUploadUrl — contentType 伝達
 * [VU-06] requestUploadUrl — 認証エラー
 * [VU-07] uploadVideoToR2 — presigned URL へ File.upload で PUT (BINARY_CONTENT・Content-Type)。動画本体を fetch で読まない
 * [VU-08] uploadVideoToR2 — 2xx 以外・通信失敗でエラー (進捗を進めない)
 * [VU-09] uploadVideo — 全フロー正常系・進捗の値
 * [VU-10] uploadVideo — サムネイル失敗時フォールバック
 * [VU-11] uploadVideo — contentType を mimeType から決定
 * [VU-12] confirmUpload — DB 更新 API が 500 を返したとき Error をスローする
 * [VU-13] uploadVideoToR2 — 動画ファイルが無いときは videoReadFailed
 * [VU-14] uploadVideoToR2 — ph:// / content:// は cache の file:// に写してから送り、成功後に写しを消す
 *
 * SDK 58 (PM 裁定 2026-12-07): global fetch が expo/fetch になり、Blob の本文を JS に丸ごと読み込む。
 * 最大 200MB の動画でメモリを使い切るので、動画本体は expo-file-system の File.upload で
 * ネイティブから直接 PUT する。サムネイル (小さい JPEG) は従来どおり fetch で送る。
 * expo-file-system は __mocks__/expo-file-system.ts (インメモリ FS・File.upload の記録) を使う。
 */

import { beforeEach, describe, it, vi, expect } from "vitest";

// vi.hoisted でモック関数を先に定義（hoisting 問題を回避）
const mockGetThumbnailAsync = vi.hoisted(() => vi.fn());

vi.mock("expo-video-thumbnails", () => ({
  getThumbnailAsync: mockGetThumbnailAsync,
}));

// env モック (WEB_API_URL の解決用)
vi.mock("@/lib/env", () => ({
  env: {
    webApiUrl: "https://api.swimhub.example.com",
    r2PublicUrl: null,
  },
}));

vi.mock("expo-file-system");
vi.mock("expo-file-system/legacy");

// グローバル fetch モック
const mockFetch = vi.fn();
global.fetch = mockFetch;

import * as ExpoFileSystem from "expo-file-system";
import {
  generateThumbnail,
  requestUploadUrl,
  uploadVideoToR2,
  uploadVideo,
  confirmUpload,
} from "@/utils/videoUpload";

// vi.mock("expo-file-system") により中身は __mocks__/expo-file-system.ts (型は本物のパッケージなので付け替える)
const fsMock = ExpoFileSystem as unknown as typeof import("@/__mocks__/expo-file-system");

/** 端末上の動画 (document 配下に置く) */
const VIDEO_BYTES = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0xff, 0x80]);
const VIDEO_URI = new fsMock.File(fsMock.Paths.document, "test.mp4").uri;
const PRESIGNED_URL = "https://r2.example.com/presigned";

beforeEach(() => {
  fsMock.__resetMockFileSystem();
  new fsMock.File(VIDEO_URI).writeSync(VIDEO_BYTES);
});

/** 進捗の値の列が期待どおりか (0.65 / 0.8 倍の小数誤差は許す) */
function expectProgress(actual: number[], expected: number[]) {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((value, i) => expect(actual[i]).toBeCloseTo(value, 10));
}

const MOCK_UPLOAD_URL_RESPONSE = {
  videoUploadUrl: "https://r2.example.com/video-presigned",
  thumbnailUploadUrl: "https://r2.example.com/thumb-presigned",
  videoPath: "videos/user1/records/record1.mp4",
  thumbnailPath: "thumbnails/user1/records/record1.jpg",
};

// uploadVideo 統合テスト用の簡易 fetch ルーター
// URL/method を見てレスポンスを返す実装に切り替え
function setupUploadVideoMocks({
  thumbnailSuccess = true,
}: { thumbnailSuccess?: boolean } = {}) {
  if (thumbnailSuccess) {
    mockGetThumbnailAsync.mockResolvedValue({
      uri: "file:///tmp/thumb.jpg",
      width: 1280,
      height: 720,
    });
  } else {
    mockGetThumbnailAsync.mockRejectedValue(new Error("Thumbnail failed"));
  }

  mockFetch.mockImplementation((url: string, options?: RequestInit) => {
    const method = options?.method ?? "GET";

    // requestUploadUrl: POST to /api/storage/videos/upload-url
    if (typeof url === "string" && url.includes("/api/storage/videos/upload-url")) {
      return Promise.resolve({
        ok: true,
        json: async () => MOCK_UPLOAD_URL_RESPONSE,
      });
    }

    // confirmUpload: POST to /api/storage/videos/confirm
    if (typeof url === "string" && url.includes("/api/storage/videos/confirm")) {
      return Promise.resolve({ ok: true });
    }

    // uploadThumbnailToR2: PUT to presigned URL (動画本体は File.upload なので fetch に来ない)
    if (method === "PUT") {
      return Promise.resolve({ ok: true });
    }

    // fetch(thumbnailUri) → blob()
    return Promise.resolve({
      ok: true,
      blob: async () => new Blob(["thumbnail-data"]),
    });
  });
}

// --------------------------------------------------------------------------
// テスト本体
// --------------------------------------------------------------------------

describe("[VU-01] generateThumbnail — 通常 URI", () => {
  it("file:// URI を渡すと getThumbnailAsync が呼ばれ { uri, width, height } を返す", async () => {
    const expected = { uri: "file:///tmp/thumb.jpg", width: 1280, height: 720 };
    mockGetThumbnailAsync.mockResolvedValueOnce(expected);

    const result = await generateThumbnail("file:///video/test.mp4");

    expect(mockGetThumbnailAsync).toHaveBeenCalledWith("file:///video/test.mp4", { time: 0 });
    expect(result).toEqual(expected);
  });
});

describe("[VU-02] generateThumbnail — iOS ph:// URI (問題の顕在化)", () => {
  it("ph:// URI を渡すと getThumbnailAsync が例外をスローする（現行実装の問題記録）", async () => {
    mockGetThumbnailAsync.mockRejectedValueOnce(
      new Error("Cannot read ph:// URI in video thumbnail"),
    );

    await expect(generateThumbnail("ph://ABCD1234/Video/12345")).rejects.toThrow();
  });
});

describe("[VU-04] requestUploadUrl — 正常系", () => {
  it("type='practice-log', id, contentType='video/mp4', accessToken を渡すと POST され UploadUrlResponse が返る", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => MOCK_UPLOAD_URL_RESPONSE,
    });

    const result = await requestUploadUrl("practice-log", "log-1", "video/mp4", "test-token");

    expect(mockFetch).toHaveBeenCalledWith(
      "https://api.swimhub.example.com/api/storage/videos/upload-url",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer test-token",
          "Content-Type": "application/json",
        }),
        body: JSON.stringify({ type: "practice-log", id: "log-1", contentType: "video/mp4" }),
      }),
    );
    expect(result).toEqual(MOCK_UPLOAD_URL_RESPONSE);
  });

  it("type='record' で呼ぶと body.type が 'record' になる", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => MOCK_UPLOAD_URL_RESPONSE,
    });

    await requestUploadUrl("record", "rec-1", "video/mp4", "test-token");

    const body = JSON.parse(mockFetch.mock.calls[0]![1].body as string) as { type: string }; // requestUploadUrl は1回だけ呼ぶ設計なので calls[0] は必ず存在
    expect(body.type).toBe("record");
  });
});

describe("[VU-05] requestUploadUrl — contentType 伝達", () => {
  it("contentType='video/quicktime' を渡すと body.contentType が 'video/quicktime' になる（iOS MOV 対応）", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => MOCK_UPLOAD_URL_RESPONSE,
    });

    await requestUploadUrl("record", "rec-1", "video/quicktime", "test-token");

    const body = JSON.parse(mockFetch.mock.calls[0]![1].body as string) as { // requestUploadUrl は1回だけ呼ぶ設計なので calls[0] は必ず存在
      contentType: string;
    };
    expect(body.contentType).toBe("video/quicktime");
  });

  it("contentType='video/mp4' を渡すと body.contentType が 'video/mp4' になる", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => MOCK_UPLOAD_URL_RESPONSE,
    });

    await requestUploadUrl("record", "rec-1", "video/mp4", "test-token");

    const body = JSON.parse(mockFetch.mock.calls[0]![1].body as string) as { // 同上
      contentType: string;
    };
    expect(body.contentType).toBe("video/mp4");
  });
});

describe("[VU-06] requestUploadUrl — 認証エラー", () => {
  it("API が 401 を返すと Error をスローする", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 401,
      json: async () => ({ error: "Unauthorized" }),
    });

    await expect(
      requestUploadUrl("record", "rec-1", "video/mp4", "bad-token"),
    ).rejects.toThrow("Unauthorized");
  });

  it("API が 500 を返すと Error をスローする", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({ error: "Internal Server Error" }),
    });

    await expect(
      requestUploadUrl("record", "rec-1", "video/mp4", "test-token"),
    ).rejects.toThrow();
  });
});

describe("[VU-07] uploadVideoToR2 — File.upload で PUT", () => {
  it("presigned URL に、method=PUT・BINARY_CONTENT・Content-Type・foreground セッションで、その動画ファイルの中身を送る", async () => {
    await uploadVideoToR2(PRESIGNED_URL, VIDEO_URI, "video/mp4");

    const calls = fsMock.__uploadCalls();
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.url).toBe(PRESIGNED_URL);
    expect(call?.fileUri).toBe(VIDEO_URI);
    expect(call?.fileBytes).toEqual(VIDEO_BYTES);
    expect(call?.options).toMatchObject({
      httpMethod: "PUT",
      uploadType: fsMock.UploadType.BINARY_CONTENT,
      headers: { "Content-Type": "video/mp4" },
      // iOS の既定 (background セッション) は通信断で reject されず、保存画面が止まり得る (PM 裁定 2026-12-08)
      sessionType: "foreground",
    });
  });

  it("動画本体を fetch で読み込まない (最大 200MB を JS に載せない)", async () => {
    await uploadVideoToR2(PRESIGNED_URL, VIDEO_URI, "video/quicktime");

    expect(mockFetch).not.toHaveBeenCalled();
    expect(fsMock.__uploadCalls()[0]?.options?.headers).toEqual({
      "Content-Type": "video/quicktime",
    });
  });

  it.each([200, 204, 299])("HTTP %i (2xx) なら成功し、onProgress(90) が1回だけ呼ばれる", async (status) => {
    fsMock.__setUploadResponder(async () => ({ status, headers: {}, body: "" }));
    const onProgress = vi.fn();

    await uploadVideoToR2(PRESIGNED_URL, VIDEO_URI, "video/mp4", onProgress);

    expect(onProgress.mock.calls).toEqual([[90]]);
  });
});

describe("[VU-08] uploadVideoToR2 — 送信失敗", () => {
  it.each([199, 300, 403, 500])(
    "HTTP %i (2xx 以外) なら '動画アップロード失敗: HTTP <status>' で reject し、進捗を進めない",
    async (status) => {
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      fsMock.__setUploadResponder(async () => ({
        status,
        headers: {},
        body: "<Error><Code>AccessDenied</Code></Error>",
      }));
      const onProgress = vi.fn();

      await expect(
        uploadVideoToR2(PRESIGNED_URL, VIDEO_URI, "video/mp4", onProgress),
      ).rejects.toThrow(`動画アップロード失敗: HTTP ${status}`);
      expect(onProgress).not.toHaveBeenCalled();
      consoleError.mockRestore();
    },
  );

  it("ストレージの生エラー (レスポンス本文) はエラーメッセージに含めない", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    fsMock.__setUploadResponder(async () => ({
      status: 403,
      headers: {},
      body: "<Error><Code>AccessDenied</Code><BucketName>secret-bucket</BucketName></Error>",
    }));

    await expect(
      uploadVideoToR2(PRESIGNED_URL, VIDEO_URI, "video/mp4"),
    ).rejects.not.toThrow("secret-bucket");
    consoleError.mockRestore();
  });

  it("通信自体が失敗したらその失敗で reject し、進捗を進めない", async () => {
    fsMock.__setUploadResponder(async () => {
      throw new Error("The network connection was lost.");
    });
    const onProgress = vi.fn();

    await expect(
      uploadVideoToR2(PRESIGNED_URL, VIDEO_URI, "video/mp4", onProgress),
    ).rejects.toThrow("The network connection was lost.");
    expect(onProgress).not.toHaveBeenCalled();
  });
});

describe("[VU-13] uploadVideoToR2 — 動画ファイルが無い", () => {
  it("'動画ファイル読み込み失敗: <uri>' で reject し、送信しない", async () => {
    const missing = new fsMock.File(fsMock.Paths.document, "missing.mp4").uri;
    const onProgress = vi.fn();

    await expect(
      uploadVideoToR2(PRESIGNED_URL, missing, "video/mp4", onProgress),
    ).rejects.toThrow(`動画ファイル読み込み失敗: ${missing}`);
    expect(fsMock.__uploadCalls()).toHaveLength(0);
    expect(onProgress).not.toHaveBeenCalled();
  });
});

describe("[VU-14] uploadVideoToR2 — ph:// / content:// は file:// に写してから送る", () => {
  const ASSET_BYTES = new Uint8Array([0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70, 0x71, 0x74]);

  it.each([
    ["ph://ABCD-1234/L0/001", "video/quicktime", ".mov"],
    ["content://media/external/video/media/42", "video/mp4", ".mp4"],
  ])(
    "%s (%s) は cache の file:// (拡張子 %s) に写した中身を送り、成功後に写しを消す",
    async (assetUri, contentType, extension) => {
      fsMock.__putExternalAsset(assetUri, ASSET_BYTES);

      await uploadVideoToR2(PRESIGNED_URL, assetUri, contentType);

      const calls = fsMock.__uploadCalls();
      expect(calls).toHaveLength(1);
      const [call] = calls;
      expect(call?.fileUri.startsWith(fsMock.__cacheDirectory)).toBe(true);
      expect(call?.fileUri.startsWith("file://")).toBe(true);
      expect(call?.fileUri.endsWith(extension)).toBe(true);
      expect(call?.fileBytes).toEqual(ASSET_BYTES);
      expect(call?.options?.headers).toEqual({ "Content-Type": contentType });
      // 写しは送信後に消える
      expect(fsMock.__listCache()).toEqual([]);
    },
  );

  it("file:// はそのまま送り、cache に写さない", async () => {
    await uploadVideoToR2(PRESIGNED_URL, VIDEO_URI, "video/mp4");

    expect(fsMock.__uploadCalls()[0]?.fileUri).toBe(VIDEO_URI);
    expect(fsMock.__listCache()).toEqual([]);
  });
});

describe("[VU-09] uploadVideo — 全フロー正常系", () => {
  it("完了後に { videoPath, thumbnailPath } を返し、動画は videoUploadUrl へ File.upload で送る", async () => {
    setupUploadVideoMocks({ thumbnailSuccess: true });

    const result = await uploadVideo({
      type: "record",
      id: "rec-1",
      videoUri: VIDEO_URI,
      accessToken: "valid-token",
    });

    expect(result).toEqual({
      videoPath: MOCK_UPLOAD_URL_RESPONSE.videoPath,
      thumbnailPath: MOCK_UPLOAD_URL_RESPONSE.thumbnailPath,
    });
    const uploads = fsMock.__uploadCalls();
    expect(uploads).toHaveLength(1);
    expect(uploads[0]?.url).toBe(MOCK_UPLOAD_URL_RESPONSE.videoUploadUrl);
    expect(uploads[0]?.fileBytes).toEqual(VIDEO_BYTES);
  });

  it("onProgress は従来どおり 5 → 15 → 20 → 78.5 (20 + 90×0.65) → 90 → 100 の順に呼ばれる", async () => {
    setupUploadVideoMocks({ thumbnailSuccess: true });

    const progressValues: number[] = [];
    await uploadVideo({
      type: "record",
      id: "rec-1",
      videoUri: VIDEO_URI,
      accessToken: "valid-token",
      onProgress: (p) => progressValues.push(p),
    });

    expectProgress(progressValues, [5, 15, 20, 78.5, 90, 100]);
  });
});

describe("[VU-10] uploadVideo — サムネイル生成失敗時のフォールバック", () => {
  it("generateThumbnail が失敗した場合もアップロードが継続され videoPath を返す", async () => {
    setupUploadVideoMocks({ thumbnailSuccess: false });

    const result = await uploadVideo({
      type: "record",
      id: "rec-1",
      videoUri: VIDEO_URI,
      accessToken: "valid-token",
    });

    expect(result.videoPath).toBe(MOCK_UPLOAD_URL_RESPONSE.videoPath);
    expect(result.thumbnailPath).toBe("");
  });

  it("generateThumbnail が失敗した場合はサムネイルの PUT は呼ばれず、動画の送信だけが行われる", async () => {
    setupUploadVideoMocks({ thumbnailSuccess: false });

    await uploadVideo({
      type: "record",
      id: "rec-1",
      videoUri: VIDEO_URI,
      accessToken: "valid-token",
    });

    const putCalls = (mockFetch.mock.calls as Array<[string, RequestInit?]>).filter(
      ([, opts]) => opts?.method === "PUT",
    );
    expect(putCalls).toHaveLength(0);
    expect(fsMock.__uploadCalls()).toHaveLength(1);
  });

  it("サムネイルがあるときは thumbnailUploadUrl へ fetch で PUT する", async () => {
    setupUploadVideoMocks({ thumbnailSuccess: true });

    await uploadVideo({
      type: "record",
      id: "rec-1",
      videoUri: VIDEO_URI,
      accessToken: "valid-token",
    });

    const putCalls = (mockFetch.mock.calls as Array<[string, RequestInit?]>).filter(
      ([, opts]) => opts?.method === "PUT",
    );
    expect(putCalls.map(([url]) => url)).toEqual([MOCK_UPLOAD_URL_RESPONSE.thumbnailUploadUrl]);
  });
});

describe("[VU-11] uploadVideo — contentType を mimeType から決定", () => {
  it.each([
    ["video/quicktime", "video/quicktime"],
    ["video/mp4", "video/mp4"],
    [undefined, "video/mp4"],
  ])(
    "mimeType が %s のとき requestUploadUrl と動画の PUT の Content-Type が %s になる",
    async (mimeType, expected) => {
      setupUploadVideoMocks({ thumbnailSuccess: true });

      await uploadVideo({
        type: "record",
        id: "rec-1",
        videoUri: VIDEO_URI,
        accessToken: "valid-token",
        mimeType,
      });

      const postCalls = (mockFetch.mock.calls as Array<[string, RequestInit?]>).filter(
        ([url, opts]) =>
          typeof url === "string" && url.includes("upload-url") && opts?.method === "POST",
      );
      expect(postCalls).toHaveLength(1);
      const body = JSON.parse(postCalls[0]![1]?.body as string) as { contentType: string }; // 直前の toHaveLength(1) で存在は保証済み
      expect(body.contentType).toBe(expected);
      expect(fsMock.__uploadCalls()[0]?.options?.headers).toEqual({ "Content-Type": expected });
    },
  );
});

describe("[VU-12] confirmUpload — DB 更新失敗", () => {
  it("API が 500 を返すと 'DB更新に失敗しました' を含む Error をスローする", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({}),
    });

    await expect(
      confirmUpload("record", "rec-1", "videos/path.mp4", "thumbs/path.jpg", "valid-token"),
    ).rejects.toThrow("DB更新に失敗しました");
  });

  it("API が 500 でエラーフィールドがある場合、そのメッセージを含む Error をスローする", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({ error: "レコードが見つかりません" }),
    });

    await expect(
      confirmUpload("record", "rec-1", "videos/path.mp4", "thumbs/path.jpg", "valid-token"),
    ).rejects.toThrow("レコードが見つかりません");
  });
});
