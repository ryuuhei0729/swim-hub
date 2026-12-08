/**
 * QA Phase B (W-3): uploadVideoForTeamMember / MissingThumbnailError の検証。
 *
 * 対象修正: team-assign はサムネイル必須だが、uploadVideo はサムネイル生成失敗時に
 * thumbnailPath を空文字で返す。空文字を team-assign に渡すと 400 になるため、
 * サムネ未生成時は team-assign を呼ばず MissingThumbnailError を投げる
 * (動画自体は操作者配下に confirm 済み)。呼び出し側はこのエラーを捕捉し
 * 「サムネ未生成で添付不可」を通知する。
 *
 * 検証観点:
 * [TM-01] サムネ生成成功 → upload-url → R2 PUT(動画+サムネ) → confirm → team-assign が呼ばれ最終パスを返す
 * [TM-02] サムネ生成失敗 → team-assign を呼ばず MissingThumbnailError をスローする (握りつぶさない)
 * [TM-03] MissingThumbnailError は instanceof Error かつ name='MissingThumbnailError'
 * [TM-04] team-assign が 400 を返したら Error をスロー (サムネありの場合)
 * [TM-05] 進捗は従来どおり uploadVideo の値の 0.8 倍、team-assign の後に 100
 *
 * 動画本体は expo-file-system の File.upload で送る (SDK 58)。__mocks__/expo-file-system.ts を使う
 */
import { beforeEach, describe, it, vi, expect } from "vitest";

const mockGetThumbnailAsync = vi.hoisted(() => vi.fn());

vi.mock("expo-video-thumbnails", () => ({
  getThumbnailAsync: mockGetThumbnailAsync,
}));

vi.mock("@/lib/env", () => ({
  env: {
    webApiUrl: "https://api.swimhub.example.com",
    r2PublicUrl: null,
  },
}));

vi.mock("expo-file-system");
vi.mock("expo-file-system/legacy");

const mockFetch = vi.fn();
global.fetch = mockFetch;

import * as ExpoFileSystem from "expo-file-system";
import {
  uploadVideoForTeamMember,
  MissingThumbnailError,
} from "@/utils/videoUpload";

// vi.mock("expo-file-system") により中身は __mocks__/expo-file-system.ts (型は本物のパッケージなので付け替える)
const fsMock = ExpoFileSystem as unknown as typeof import("@/__mocks__/expo-file-system");
const VIDEO_URI = new fsMock.File(fsMock.Paths.document, "test.mp4").uri;

beforeEach(() => {
  fsMock.__resetMockFileSystem();
  new fsMock.File(VIDEO_URI).writeSync(new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74]));
});

const UPLOAD_URL_RESPONSE = {
  videoUploadUrl: "https://r2.example.com/video-presigned",
  thumbnailUploadUrl: "https://r2.example.com/thumb-presigned",
  videoPath: "videos/owner/practice-logs/log1.mp4",
  thumbnailPath: "thumbnails/owner/practice-logs/log1.jpg",
};

const TEAM_ASSIGN_RESPONSE = {
  finalVideoPath: "videos/member/practice-logs/log1.mp4",
  finalThumbnailPath: "thumbnails/member/practice-logs/log1.jpg",
};

function setupMocks({
  thumbnailSuccess = true,
  teamAssignOk = true,
}: { thumbnailSuccess?: boolean; teamAssignOk?: boolean } = {}) {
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

    if (typeof url === "string" && url.includes("/api/storage/videos/upload-url")) {
      return Promise.resolve({ ok: true, json: async () => UPLOAD_URL_RESPONSE });
    }
    if (typeof url === "string" && url.includes("/api/storage/videos/confirm")) {
      return Promise.resolve({ ok: true });
    }
    if (typeof url === "string" && url.includes("/api/storage/videos/team-assign")) {
      if (!teamAssignOk) {
        return Promise.resolve({
          ok: false,
          status: 400,
          json: async () => ({ message: "thumbnail required" }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => TEAM_ASSIGN_RESPONSE });
    }
    // サムネイルの PUT (動画本体は File.upload なので fetch に来ない)
    if (method === "PUT") {
      return Promise.resolve({ ok: true });
    }
    // fetch(thumbnailUri) → blob()
    return Promise.resolve({ ok: true, blob: async () => new Blob(["binary"]) });
  });
}

const BASE_PARAMS = {
  type: "practice-log" as const,
  id: "log-1",
  targetUserId: "member-1",
  teamId: "team-1",
  videoUri: VIDEO_URI,
  accessToken: "valid-token",
};

describe("[TM-01] サムネ生成成功 → team-assign 完了", () => {
  it("team-assign が呼ばれ finalVideoPath/finalThumbnailPath を返す", async () => {
    setupMocks({ thumbnailSuccess: true, teamAssignOk: true });

    const result = await uploadVideoForTeamMember(BASE_PARAMS);

    expect(result).toEqual(TEAM_ASSIGN_RESPONSE);
    const teamAssignCalls = (mockFetch.mock.calls as Array<[string, RequestInit?]>).filter(
      ([u]) => typeof u === "string" && u.includes("team-assign"),
    );
    expect(teamAssignCalls).toHaveLength(1);
    // team-assign body に sourceId(=id) / targetUserId / tempThumbnailPath が渡る
    const body = JSON.parse(teamAssignCalls[0]![1]?.body as string) as { // 直前の toHaveLength(1) で存在は保証済み
      sourceId: string;
      targetUserId: string;
      tempThumbnailPath: string;
    };
    expect(body.sourceId).toBe("log-1");
    expect(body.targetUserId).toBe("member-1");
    expect(body.tempThumbnailPath).toBe(UPLOAD_URL_RESPONSE.thumbnailPath);
  });
});

describe("[TM-02] サムネ生成失敗 → team-assign を呼ばず MissingThumbnailError", () => {
  it("MissingThumbnailError をスローする (握りつぶさない)", async () => {
    setupMocks({ thumbnailSuccess: false });

    await expect(uploadVideoForTeamMember(BASE_PARAMS)).rejects.toBeInstanceOf(
      MissingThumbnailError,
    );
  });

  it("team-assign API は一切呼ばれない (空 tempThumbnailPath での 400 を回避)", async () => {
    setupMocks({ thumbnailSuccess: false });

    await uploadVideoForTeamMember(BASE_PARAMS).catch(() => {});

    const teamAssignCalls = (mockFetch.mock.calls as Array<[string]>).filter(
      ([u]) => typeof u === "string" && u.includes("team-assign"),
    );
    expect(teamAssignCalls).toHaveLength(0);
  });

  it("動画自体は confirm 済み (upload-url と confirm は呼ばれている)", async () => {
    setupMocks({ thumbnailSuccess: false });

    await uploadVideoForTeamMember(BASE_PARAMS).catch(() => {});

    const urls = (mockFetch.mock.calls as Array<[string]>).map(([u]) => u);
    expect(urls.some((u) => typeof u === "string" && u.includes("upload-url"))).toBe(true);
    expect(urls.some((u) => typeof u === "string" && u.includes("confirm"))).toBe(true);
  });
});

describe("[TM-03] MissingThumbnailError の型", () => {
  it("Error を継承し name='MissingThumbnailError'", () => {
    const e = new MissingThumbnailError();
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe("MissingThumbnailError");
  });

  it("instanceof で他の Error と区別できる (呼び出し側の分岐に必要)", () => {
    const missing: unknown = new MissingThumbnailError();
    const generic: unknown = new Error("network");
    expect(missing instanceof MissingThumbnailError).toBe(true);
    expect(generic instanceof MissingThumbnailError).toBe(false);
  });
});

describe("[TM-04] team-assign 失敗 (サムネあり)", () => {
  it("team-assign が 400 を返すと Error をスロー (MissingThumbnailError ではない)", async () => {
    setupMocks({ thumbnailSuccess: true, teamAssignOk: false });

    await expect(uploadVideoForTeamMember(BASE_PARAMS)).rejects.toThrow();
    await expect(uploadVideoForTeamMember(BASE_PARAMS)).rejects.not.toBeInstanceOf(
      MissingThumbnailError,
    );
  });
});

describe("[TM-05] 進捗の値", () => {
  it("uploadVideo の 5/15/20/78.5/90/100 の 0.8 倍で進み、team-assign の後に 100", async () => {
    setupMocks({ thumbnailSuccess: true, teamAssignOk: true });
    const progressValues: number[] = [];

    await uploadVideoForTeamMember({ ...BASE_PARAMS, onProgress: (p) => progressValues.push(p) });

    const expected = [4, 12, 16, 62.8, 72, 80, 100];
    expect(progressValues).toHaveLength(expected.length);
    expected.forEach((value, i) => expect(progressValues[i]).toBeCloseTo(value, 10));
  });

  it("動画は videoUploadUrl へ File.upload で1回だけ送る", async () => {
    setupMocks({ thumbnailSuccess: true, teamAssignOk: true });

    await uploadVideoForTeamMember(BASE_PARAMS);

    const uploads = fsMock.__uploadCalls();
    expect(uploads).toHaveLength(1);
    expect(uploads[0]?.url).toBe(UPLOAD_URL_RESPONSE.videoUploadUrl);
    expect(uploads[0]?.fileUri).toBe(VIDEO_URI);
  });
});
