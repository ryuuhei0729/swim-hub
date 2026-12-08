// =============================================================================
// imageUpload.test.ts - 画像アップロードユーティリティのユニットテスト
// =============================================================================

import { describe, expect, it, vi, beforeAll, beforeEach, afterEach } from "vitest";

// expo-crypto をモック
vi.mock("expo-crypto", () => ({
  randomUUID: vi.fn(() => "mocked-uuid-1234-5678-90ab-cdef12345678"),
}));

// expo-file-system: 本物は native が無く vitest では読み込めない。__mocks__/expo-file-system.ts
// (expo-file-system 同梱のインメモリ実装) を使う。下の「画像の送信形式」が一時ファイルの中身と後始末を見る
vi.mock("expo-file-system");

import { generateUUID, deleteImage, deleteImages } from "../imageUpload";
import { randomUUID } from "expo-crypto";

// Supabaseクライアントのモック作成ヘルパー
function createMockSupabaseClient(options?: {
  removeError?: Error | null;
}) {
  const { removeError = null } = options ?? {};

  return {
    storage: {
      from: vi.fn(() => ({
        remove: vi.fn().mockResolvedValue({ error: removeError }),
      })),
    },
  } as unknown as Parameters<typeof deleteImage>[0];
}

describe("generateUUID", () => {
  it("expo-cryptoのrandomUUIDを呼び出す", () => {
    const result = generateUUID();
    expect(randomUUID).toHaveBeenCalled();
    expect(result).toBe("mocked-uuid-1234-5678-90ab-cdef12345678");
  });

  it("UUID形式の文字列を返す", () => {
    // モックをリセットして実際の形式をテスト
    const mockUUID = "a1b2c3d4-e5f6-4789-abcd-ef0123456789";
    vi.mocked(randomUUID).mockReturnValueOnce(mockUUID);

    const result = generateUUID();
    // UUID形式: xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    expect(result).toMatch(uuidRegex);
  });
});

describe("deleteImage", () => {
  it("画像を正常に削除できる", async () => {
    const removeMock = vi.fn().mockResolvedValue({ error: null });
    const mockSupabase = {
      storage: {
        from: vi.fn(() => ({
          remove: removeMock,
        })),
      },
    } as unknown as Parameters<typeof deleteImage>[0];

    await deleteImage(mockSupabase, "user1/record1/image.jpg", "practice-images");

    expect(mockSupabase.storage.from).toHaveBeenCalledWith("practice-images");
    expect(removeMock).toHaveBeenCalledWith(["user1/record1/image.jpg"]);
  });

  // 情報露出の是正 (根拠: packages/shared/utils/userFacingError.ts のクラスコメント):
  // Supabase Storage の生エラー (バケット名等を含みうる) をそのままユーザーに表示すると
  // 情報露出になるため、imageUpload.ts は common.upload.imageDeleteFailedDetail
  // (生 error.message を {detail} に埋め込む) から imageDeleteFailedSimple
  // (詳細なし) に変更された。以前このテストは「生エラーメッセージがそのまま
  // 例外に含まれること」を pin していたが、これは情報露出を仕様として固定して
  // しまっていたため、新仕様 (詳細を含まない) に期待値を更新する。
  // 検証観点自体 (削除エラー時に例外が伝播すること) は維持する。
  it("削除エラー時に例外をスローする（情報露出対策のため生エラーメッセージは含まれない）", async () => {
    const mockSupabase = createMockSupabaseClient({
      removeError: { message: "Delete failed" } as Error,
    });

    await expect(
      deleteImage(mockSupabase, "user1/record1/image.jpg", "practice-images"),
    ).rejects.toThrow("画像の削除に失敗しました");
    await expect(
      deleteImage(mockSupabase, "user1/record1/image.jpg", "practice-images"),
    ).rejects.not.toThrow("Delete failed");
  });
});

describe("deleteImages", () => {
  it("複数の画像を正常に削除できる", async () => {
    const removeMock = vi.fn().mockResolvedValue({ error: null });
    const mockSupabase = {
      storage: {
        from: vi.fn(() => ({
          remove: removeMock,
        })),
      },
    } as unknown as Parameters<typeof deleteImages>[0];

    const paths = ["user1/record1/image1.jpg", "user1/record1/image2.jpg"];
    await deleteImages(mockSupabase, paths, "competition-images");

    expect(mockSupabase.storage.from).toHaveBeenCalledWith("competition-images");
    expect(removeMock).toHaveBeenCalledWith(paths);
  });

  it("空の配列を渡すと何もしない", async () => {
    const removeMock = vi.fn();
    const mockSupabase = {
      storage: {
        from: vi.fn(() => ({
          remove: removeMock,
        })),
      },
    } as unknown as Parameters<typeof deleteImages>[0];

    await deleteImages(mockSupabase, [], "practice-images");

    expect(removeMock).not.toHaveBeenCalled();
  });

  // 情報露出の是正 (deleteImage と同型。根拠は同ファイル内の deleteImage 側コメント参照):
  // 生エラーメッセージ ("Batch delete failed") が例外メッセージに含まれないことを
  // 新仕様として期待値を更新する。検証観点自体 (削除エラー時に例外が伝播すること) は維持する。
  it("削除エラー時に例外をスローする（情報露出対策のため生エラーメッセージは含まれない）", async () => {
    const mockSupabase = createMockSupabaseClient({
      removeError: { message: "Batch delete failed" } as Error,
    });

    await expect(
      deleteImages(mockSupabase, ["path1.jpg", "path2.jpg"], "practice-images"),
    ).rejects.toThrow("画像の削除に失敗しました");
    await expect(
      deleteImages(mockSupabase, ["path1.jpg", "path2.jpg"], "practice-images"),
    ).rejects.not.toThrow("Batch delete failed");
  });
});

// =============================================================================
// Issue #36 (mobile): getSignedImageUrl / resolveGalleryImages テスト
//
// private バケット化に伴い、公開URL生成 (getImagePublicUrl/getExistingImagesFromPaths/
// getImageUrlFromPath) は削除され、Web API (/api/storage/images/presigned-url) 経由で
// 署名付きURLを取得する getSignedImageUrl / resolveGalleryImages に置き換わった。
//
// テスト観点:
//   - 相対パスの場合、bucket/path を付けて presigned-url API を GET し、
//     Authorization: Bearer <accessToken> ヘッダを付与する
//   - path が http(s):// で始まる場合はそのまま返す（fetch を呼ばない後方互換）
//   - path が null/undefined の場合は null を返す（fetch を呼ばない）
//   - API が non-ok（401/403等）を返した場合は null を返す
//   - fetch 自体が例外を投げた場合も null を返す（catch される）
//   - resolveGalleryImages は複数パスを並列で解決し、失敗した要素は除外する
// =============================================================================

import { getSignedImageUrl, resolveGalleryImages } from "../imageUpload";

vi.mock("@/lib/env", () => ({
  env: {
    webApiUrl: "https://swim-hub.app",
  },
}));

const ACCESS_TOKEN = "test-access-token";

describe("getSignedImageUrl", () => {
  const originalFetch = global.fetch;
  const fetchMock = vi.fn();

  beforeEach(() => {
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("path が null の場合は null を返し、fetch を呼ばない", async () => {
    const result = await getSignedImageUrl("practice-images", null, ACCESS_TOKEN);
    expect(result).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("path が undefined の場合は null を返し、fetch を呼ばない", async () => {
    const result = await getSignedImageUrl("practice-images", undefined, ACCESS_TOKEN);
    expect(result).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("path が http:// で始まる場合はそのまま返す（後方互換、fetch を呼ばない）", async () => {
    const legacyUrl = "http://127.0.0.1:54321/storage/v1/object/public/profile-images/user1/photo.jpg";
    const result = await getSignedImageUrl("profile-images", legacyUrl, ACCESS_TOKEN);
    expect(result).toBe(legacyUrl);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("path が https:// で始まる場合はそのまま返す（後方互換、fetch を呼ばない）", async () => {
    const legacyUrl = "https://xxx.supabase.co/storage/v1/object/public/profile-images/user1/photo.jpg";
    const result = await getSignedImageUrl("profile-images", legacyUrl, ACCESS_TOKEN);
    expect(result).toBe(legacyUrl);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("相対パスの場合、presigned-url API を bucket/path 付きで GET し、署名付きURLを返す", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ url: "https://signed.example.com/photo.jpg", expiresAt: 123456 }),
    });

    const result = await getSignedImageUrl("practice-images", "user1/practice1/photo.jpg", ACCESS_TOKEN);

    expect(result).toBe("https://signed.example.com/photo.jpg");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      "https://swim-hub.app/api/storage/images/presigned-url?bucket=practice-images&path=user1%2Fpractice1%2Fphoto.jpg",
    );
    expect((options.headers as Record<string, string>)["Authorization"]).toBe(
      `Bearer ${ACCESS_TOKEN}`,
    );
  });

  it("API が 401 を返した場合は null を返す", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 401 });

    const result = await getSignedImageUrl("profile-images", "user1/photo.jpg", "expired-token");
    expect(result).toBeNull();
  });

  it("API が 403 を返した場合は null を返す", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 403 });

    const result = await getSignedImageUrl("competition-images", "other-user/comp1/photo.jpg", ACCESS_TOKEN);
    expect(result).toBeNull();
  });

  it("fetch が例外を投げた場合は null を返す（クラッシュしない）", async () => {
    fetchMock.mockRejectedValueOnce(new Error("network error"));

    const result = await getSignedImageUrl("practice-images", "user1/practice1/photo.jpg", ACCESS_TOKEN);
    expect(result).toBeNull();
  });
});

describe("resolveGalleryImages", () => {
  const originalFetch = global.fetch;
  const fetchMock = vi.fn();

  beforeEach(() => {
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("paths が null の場合は空の配列を返し、fetch を呼ばない", async () => {
    const result = await resolveGalleryImages("practice-images", null, ACCESS_TOKEN);
    expect(result).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("paths が undefined の場合は空の配列を返す", async () => {
    const result = await resolveGalleryImages("practice-images", undefined, ACCESS_TOKEN);
    expect(result).toEqual([]);
  });

  it("paths が空配列の場合は空の配列を返す", async () => {
    const result = await resolveGalleryImages("practice-images", [], ACCESS_TOKEN);
    expect(result).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("複数パスを並列で解決し、id=path・url=署名付きURLの配列を返す", async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => ({ url: "https://signed.example.com/1.jpg" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ url: "https://signed.example.com/2.jpg" }) });

    const paths = ["user1/practice1/1.jpg", "user1/practice1/2.jpg"];
    const result = await resolveGalleryImages("practice-images", paths, ACCESS_TOKEN);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result).toEqual([
      { id: "user1/practice1/1.jpg", url: "https://signed.example.com/1.jpg" },
      { id: "user1/practice1/2.jpg", url: "https://signed.example.com/2.jpg" },
    ]);
  });

  it("一部のパスの解決に失敗した場合、その要素だけ結果から除外する", async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => ({ url: "https://signed.example.com/1.jpg" }) })
      .mockResolvedValueOnce({ ok: false, status: 403 })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ url: "https://signed.example.com/3.jpg" }) });

    const paths = ["user1/1.jpg", "other-user/2.jpg", "user1/3.jpg"];
    const result = await resolveGalleryImages("competition-images", paths, ACCESS_TOKEN);

    expect(result).toHaveLength(2);
    expect(result).toEqual([
      { id: "user1/1.jpg", url: "https://signed.example.com/1.jpg" },
      { id: "user1/3.jpg", url: "https://signed.example.com/3.jpg" },
    ]);
  });

  it("http(s) の旧データパスが混在していても正しく解決する（fetch を呼ばず、そのまま返す）", async () => {
    const legacyUrl = "https://xxx.supabase.co/storage/v1/object/public/practice-images/user1/legacy.jpg";
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ url: "https://signed.example.com/new.jpg" }) });

    const paths = [legacyUrl, "user1/new.jpg"];
    const result = await resolveGalleryImages("practice-images", paths, ACCESS_TOKEN);

    expect(fetchMock).toHaveBeenCalledTimes(1); // legacy はfetchされない
    expect(result).toEqual([
      { id: legacyUrl, url: legacyUrl },
      { id: "user1/new.jpg", url: "https://signed.example.com/new.jpg" },
    ]);
  });
});

// =============================================================================
// Bug1 (Android): プロフィール画像アップロード失敗の修正 — Sprint Contract D1-b
//
// uploadProfileImageViaApi / deleteProfileImageViaApi (新規実装予定) のテストスケルトン。
// 既存の uploadImageViaApi / deleteImageViaApi (practice-images / competition-images 用) と
// 同型だが、profile-images は以下の点で異なるため、そのまま流用はできない:
//   - POST に practiceId/competitionId のような id パラメータが不要
//     (user.id はサーバー側で認証トークンから解決される)
//   - DELETE は特定の path を指定せず、そのユーザーの profile-images フォルダを丸ごと削除する
//     (クエリパラメータなし。他バケットの deleteImageViaApi(path, bucket, accessToken) とは
//     シグネチャが異なる)
//
// 前提 (QA が Sprint Contract Phase A で検証済み):
//   apps/web/app/api/storage/profile/route.ts は現状 getServerUser() / createAuthenticatedServerClient()
//   (Cookie 専用認証、@supabase/ssr + next/headers cookies()) のみを使用しており、mobile からの
//   Authorization: Bearer トークンのみのリクエスト (Cookie なし) を受け付けない (401 になる)。
//   images/practice, images/competition の route.ts は authenticateApiRequest()
//   (Cookie 認証 → 失敗時 Bearer トークンにフォールバック) を使用しており、mobile から現に
//   正常に呼べている。
//   → D1-b の実装には apps/web/app/api/storage/profile/route.ts を authenticateApiRequest() に
//     変更する web 側の修正が対になって必要 (Sprint Contract 参照。Web Developer 側の作業)。
//     この web 側修正自体の可否検証は本テストファイルの範囲外
//     (mobile 側の fetch モックでは web 側の実際の認証可否は検証できないため、
//     Web 側 CI / 実機・dev server 経由の疎通確認で別途確認すること)。
//
// 関数名・シグネチャは Developer の裁量に委ねるが、以下を推奨する:
//   uploadProfileImageViaApi(file: { base64: string; fileExtension: string }, accessToken: string): Promise<{ path: string }>
//   deleteProfileImageViaApi(accessToken: string): Promise<void>
//
// トートロジー防止メモ:
//   - 期待するエンドポイント・ヘッダー・ペイロード形状は Sprint Contract
//     (apps/web/app/api/storage/profile/route.ts の実装と、既存 uploadImageViaApi の慣習) から
//     QA が独立に定義したものであり、Developer の diff を見て書いたものではない。
// =============================================================================

import { uploadProfileImageViaApi, deleteProfileImageViaApi } from "../imageUpload";

describe("uploadProfileImageViaApi", () => {
  const originalFetch = global.fetch;
  const fetchMock = vi.fn();

  beforeEach(() => {
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it(
    "[V-P-01] POST {webApiUrl}/api/storage/profile を Authorization: Bearer <accessToken> ヘッダー付きで呼ぶ",
    async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ path: "user1/new.jpg" }),
      });

      await uploadProfileImageViaApi({ base64: "abc123", fileExtension: "jpg" }, ACCESS_TOKEN);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe("https://swim-hub.app/api/storage/profile");
      expect(options.method).toBe("POST");
      expect((options.headers as Record<string, string>)["Authorization"]).toBe(
        `Bearer ${ACCESS_TOKEN}`,
      );
    },
  );

  // [V-P-02] 'file' パートの形式は、SDK 58 (expo/fetch) で旧形式の `{ uri: "data:…" }` が
  // 送れなくなったため仕様を変えた (PM 裁定 2026-12-07)。profile / practice / competition の
  // 3経路に共通なので、このファイル末尾の「[V-P-02] 画像の送信形式」で検証する。

  it(
    "[V-P-03] practiceId/competitionId に相当する id パラメータを送らない " +
      "(profile は user.id をサーバー側で解決するため、FormData に file 以外のフィールドが無い)",
    async () => {
      const appendSpy = vi.spyOn(FormData.prototype, "append");
      fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ path: "user1/new.jpg" }) });

      await uploadProfileImageViaApi({ base64: "abc", fileExtension: "jpg" }, ACCESS_TOKEN);

      expect(appendSpy).toHaveBeenCalledTimes(1); // "file" 以外のフィールドを append していない
      appendSpy.mockRestore();
    },
  );

  it("[V-P-04] レスポンスが ok のとき { path } をそのまま返す", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ path: "user1/avatar-123.jpg" }),
    });

    const result = await uploadProfileImageViaApi(
      { base64: "abc", fileExtension: "jpg" },
      ACCESS_TOKEN,
    );

    expect(result).toEqual({ path: "user1/avatar-123.jpg" });
  });

  it(
    "[V-P-05] レスポンスが non-ok のとき、レスポンス body の message/error を含むエラーを throw する",
    async () => {
      fetchMock.mockResolvedValueOnce({
        ok: false,
        json: async () => ({ error: "ファイルサイズは5MB以下にしてください" }),
      });

      await expect(
        uploadProfileImageViaApi({ base64: "abc", fileExtension: "jpg" }, ACCESS_TOKEN),
      ).rejects.toThrow("ファイルサイズは5MB以下にしてください");
    },
  );

  it(
    "[V-P-06] レスポンスが non-ok かつ JSON パース自体も失敗する場合、" +
      "デフォルトのエラーメッセージで throw する (クラッシュしない)",
    async () => {
      fetchMock.mockResolvedValueOnce({
        ok: false,
        json: async () => {
          throw new Error("invalid json");
        },
      });

      await expect(
        uploadProfileImageViaApi({ base64: "abc", fileExtension: "jpg" }, ACCESS_TOKEN),
      ).rejects.toThrow("画像のアップロードに失敗しました");
    },
  );
});

describe("deleteProfileImageViaApi", () => {
  const originalFetch = global.fetch;
  const fetchMock = vi.fn();

  beforeEach(() => {
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it(
    "[V-P-07] DELETE {webApiUrl}/api/storage/profile を Authorization: Bearer <accessToken> ヘッダー付きで呼ぶ",
    async () => {
      fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ success: true }) });

      await deleteProfileImageViaApi(ACCESS_TOKEN);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe("https://swim-hub.app/api/storage/profile");
      expect(options.method).toBe("DELETE");
      expect((options.headers as Record<string, string>)["Authorization"]).toBe(
        `Bearer ${ACCESS_TOKEN}`,
      );
    },
  );

  it(
    "[V-P-08] path クエリパラメータを付与しない " +
      "(プロフィール画像はユーザーフォルダ丸ごと削除のため、他バケットの deleteImageViaApi(path, ...) とは" +
      "シグネチャが異なる)",
    async () => {
      fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ success: true }) });

      await deleteProfileImageViaApi(ACCESS_TOKEN);

      const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).not.toContain("?");
      expect(url).not.toContain("path=");
    },
  );

  it("[V-P-09] レスポンスが ok のとき正常終了する (戻り値なし)", async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ success: true }) });

    await expect(deleteProfileImageViaApi(ACCESS_TOKEN)).resolves.toBeUndefined();
  });

  it("[V-P-10] レスポンスが non-ok のとき、レスポンス body の error を含むエラーを throw する", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: "認証が必要です" }),
    });

    await expect(deleteProfileImageViaApi(ACCESS_TOKEN)).rejects.toThrow("認証が必要です");
  });

  it(
    "[V-P-11] 削除対象のファイルが元々存在しない場合でも成功として扱われる " +
      "(route.ts の files.length===0 分岐に対応。呼び出し側からは 200 { success: true } として観測される)",
    async () => {
      fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ success: true }) });

      await expect(deleteProfileImageViaApi(ACCESS_TOKEN)).resolves.not.toThrow();
    },
  );
});

// =============================================================================
// [V-P-02] 画像の送信形式 (Expo SDK 58 / expo/fetch。PM 裁定 2026-12-07)
//
// SDK 56 から global fetch が expo/fetch になり、multipart の各パートは
// 文字列 / Blob / `bytes()` を持つオブジェクトしか送れない。RN 独自の
// `{ uri: "data:…;base64,…", type, name }` は送信前の変換 (expo の convertFormDataAsync) で
// `Unsupported FormDataPart implementation` を throw する。
// 新仕様: base64 を cache の一時ファイル (expo-file-system の File) に書き、その File を
// `formData.append("file", file)` で渡す。送信後は成功・失敗とも一時ファイルを消す。
//
// 端末と同じ経路を、ライブラリの本物で組み立てて確かめる:
//   - FormData: RN の FormData (append した値を `_parts` にそのまま持つ) に、expo が起動時に当てる
//     installFormDataPatch (expo/src/winter/FormData.ts) を当てたもの。
//     node / jsdom の FormData は Blob 以外を文字列化するので使わない
//   - 送信前の変換: expo/fetch が使う convertFormDataAsync (expo/src/winter/fetch/convertFormData.ts)
//     を fetch のモックの中で呼ぶ。送れない形ならここで throw し、アップロードが reject する
//   - 一時ファイル: __mocks__/expo-file-system.ts (expo-file-system 同梱のインメモリ実装)
// =============================================================================

import { createRequire } from "module";
import path from "path";
import * as ExpoFileSystem from "expo-file-system";
import { uploadImageViaApi } from "../imageUpload";

const EXPO_DIR = path.dirname(createRequire(import.meta.url).resolve("expo/package.json"));

// vi.mock("expo-file-system") により中身は __mocks__/expo-file-system.ts (型は本物のパッケージなので付け替える)
const fsMock = ExpoFileSystem as unknown as typeof import("@/__mocks__/expo-file-system");
/** cache ディレクトリ直下にあるファイルの URI */
const cacheEntries = () => fsMock.__listCache();

/** PNG の先頭 8 バイト + UTF-8 として不正なバイト (文字列化・再エンコードされたら一致しない) */
const IMAGE_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0xfe, 0x80, 0x7f,
]);
const IMAGE_FILE = { base64: Buffer.from(IMAGE_BYTES).toString("base64"), fileExtension: "png" };
const BOUNDARY = "QaTestBoundary";

type ConvertFormData = (
  formData: FormData,
  boundary?: string,
) => Promise<{ body: Uint8Array; boundary: string }>;

/** fetch に渡った FormData を、expo/fetch と同じく送信前に multipart へ変換して記録したもの */
type Sent = {
  entries: [string, unknown][];
  filePartBytes: Uint8Array;
  cacheEntriesAtSend: string[];
};

/** multipart 本文から name="file" のパートの中身 (ヘッダの後〜次の境界の前) を取り出す */
function filePartOf(multipart: Uint8Array): Uint8Array {
  const buf = Buffer.from(multipart);
  const header = buf.indexOf('name="file"');
  expect(header).toBeGreaterThanOrEqual(0);
  const start = buf.indexOf("\r\n\r\n", header) + 4;
  const end = buf.indexOf(`\r\n--${BOUNDARY}`, start);
  return new Uint8Array(buf.subarray(start, end));
}

const uploadCases: {
  label: string;
  run: () => Promise<{ path: string }>;
  otherFields: [string, string][];
}[] = [
  {
    label: "uploadProfileImageViaApi (profile-images)",
    run: () => uploadProfileImageViaApi(IMAGE_FILE, ACCESS_TOKEN),
    otherFields: [],
  },
  {
    label: "uploadImageViaApi (practice-images)",
    run: () => uploadImageViaApi(IMAGE_FILE, "practice-1", "practice-images", ACCESS_TOKEN),
    otherFields: [["practiceId", "practice-1"]],
  },
  {
    label: "uploadImageViaApi (competition-images)",
    run: () => uploadImageViaApi(IMAGE_FILE, "competition-1", "competition-images", ACCESS_TOKEN),
    otherFields: [["competitionId", "competition-1"]],
  },
];

describe.each(uploadCases)("[V-P-02] 画像の送信形式: $label", ({ run, otherFields }) => {
  const originalFetch = global.fetch;
  const originalFormData = globalThis.FormData;
  const fetchMock = vi.fn();
  let convertFormDataAsync: ConvertFormData;
  let DeviceFormData: typeof FormData;
  let sent: Sent | null;

  beforeAll(async () => {
    const formDataModule = (await import(
      /* @vite-ignore */ path.join(EXPO_DIR, "src/winter/FormData.ts")
    )) as { installFormDataPatch: (formData: unknown) => typeof FormData };
    // RN の FormData (react-native/Libraries/Network/FormData.js) の constructor と同じ状態
    class ReactNativeFormData {
      _parts: unknown[] = [];
    }
    DeviceFormData = formDataModule.installFormDataPatch(ReactNativeFormData);
    ({ convertFormDataAsync } = (await import(
      /* @vite-ignore */ path.join(EXPO_DIR, "src/winter/fetch/convertFormData.ts")
    )) as { convertFormDataAsync: ConvertFormData });
  });

  /** expo/fetch が送信前にする変換を通し、送った中身を記録する */
  async function recordSend(init: RequestInit | undefined): Promise<void> {
    const body = init?.body as unknown as FormData & {
      entries(): Iterable<[string, unknown]>;
    };
    const entries = [...body.entries()];
    const { body: multipart } = await convertFormDataAsync(body, BOUNDARY);
    sent = { entries, filePartBytes: filePartOf(multipart), cacheEntriesAtSend: cacheEntries() };
  }

  beforeEach(() => {
    fsMock.__resetMockFileSystem();
    sent = null;
    globalThis.FormData = DeviceFormData;
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.FormData = originalFormData;
    global.fetch = originalFetch;
  });

  it("'file' パートは expo/fetch で送れる形 (bytes() を持つ) で、送られる中身は元の画像のバイト列そのもの", async () => {
    fetchMock.mockImplementationOnce(async (_url: string, init?: RequestInit) => {
      await recordSend(init);
      return { ok: true, json: async () => ({ path: "user1/new.png" }) };
    });

    await expect(run()).resolves.toEqual({ path: "user1/new.png" });

    expect(sent).not.toBeNull();
    const { entries, filePartBytes } = sent as Sent;
    expect(entries.map(([name]) => name)).toEqual(["file", ...otherFields.map(([name]) => name)]);
    const filePart = entries[0]?.[1];
    expect(typeof filePart).toBe("object");
    expect(typeof (filePart as { bytes?: unknown }).bytes).toBe("function");
    expect(filePartBytes).toEqual(IMAGE_BYTES);
    // file 以外のフィールド (practiceId / competitionId) は文字列のまま
    expect(entries.slice(1)).toEqual(otherFields);
  });

  it("一時ファイルは cache に作られて送信時に存在し、送信が成功したら消えている", async () => {
    fetchMock.mockImplementationOnce(async (_url: string, init?: RequestInit) => {
      await recordSend(init);
      return { ok: true, json: async () => ({ path: "user1/new.png" }) };
    });

    await run();

    const { entries, cacheEntriesAtSend } = sent as Sent;
    expect(cacheEntriesAtSend).toHaveLength(1);
    expect(cacheEntriesAtSend[0]).toBe((entries[0]?.[1] as { uri: string }).uri);
    expect(cacheEntries()).toEqual([]);
  });

  it("API が non-ok を返しても一時ファイルは消え、アップロードは reject する", async () => {
    fetchMock.mockImplementationOnce(async (_url: string, init?: RequestInit) => {
      await recordSend(init);
      return { ok: false, json: async () => ({ error: "ファイルサイズは5MB以下にしてください" }) };
    });

    await expect(run()).rejects.toThrow("ファイルサイズは5MB以下にしてください");

    expect((sent as Sent).cacheEntriesAtSend).toHaveLength(1);
    expect(cacheEntries()).toEqual([]);
  });

  it("fetch 自体が失敗 (ネットワークエラー) しても一時ファイルは消え、その失敗で reject する", async () => {
    fetchMock.mockImplementationOnce(async (_url: string, init?: RequestInit) => {
      await recordSend(init);
      throw new TypeError("Network request failed");
    });

    await expect(run()).rejects.toThrow("Network request failed");

    expect((sent as Sent).cacheEntriesAtSend).toHaveLength(1);
    expect(cacheEntries()).toEqual([]);
  });
});
