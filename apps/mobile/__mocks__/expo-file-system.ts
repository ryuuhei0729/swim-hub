// =============================================================================
// expo-file-system のモック (vitest)
// =============================================================================
//
// 使い方: テストファイルで factory 無しの `vi.mock("expo-file-system");`
// (legacy も使うなら `vi.mock("expo-file-system/legacy");` も。__mocks__/expo-file-system/legacy.ts)。
// node_modules のパッケージは、プロジェクト直下の __mocks__/<パッケージ名> が使われる。
//
// 本物の expo-file-system は native モジュール (requireNativeModule("FileSystem")) の上に
// JS の File / Directory を載せており、vitest では native が無く `Class extends value undefined` で
// 読み込めない。expo-file-system 自身が jest-expo 向けに同梱しているインメモリの native モック
// (node_modules/expo-file-system/mocks/FileSystem.ts。create / write (base64 を含む) / bytes() /
// delete / exists を実装) を、アプリが使う `new File(Paths.cache, name)` の形で包む。
//
// File.upload はネットワークに出ないので、呼び出しを記録して __setUploadResponder の応答を返す
// (既定は 200)。UploadType は本物の定義 (src/NetworkTasks.types.ts) をそのまま使う。
// 中身はテストファイルごとに空の cache から始まる。テスト間で消すなら __resetMockFileSystem()。

import { createRequire } from "module";
import path from "path";
import type { UploadOptions, UploadResult } from "expo-file-system";

type NativeFile = {
  uri: string;
  readonly exists: boolean;
  readonly size: number;
  readonly type: string;
  create(options?: { intermediates?: boolean; overwrite?: boolean }): void;
  write(
    content: string | Uint8Array | ArrayBuffer,
    options?: { append?: boolean; encoding?: "utf8" | "base64" },
  ): Promise<void>;
  writeSync(
    content: string | Uint8Array | ArrayBuffer,
    options?: { append?: boolean; encoding?: "utf8" | "base64" },
  ): void;
  bytes(): Promise<Uint8Array>;
  bytesSync(): Uint8Array;
  text(): Promise<string>;
  base64(): Promise<string>;
  delete(): void;
};
type NativeDirectory = {
  uri: string;
  readonly exists: boolean;
  create(options?: { intermediates?: boolean; overwrite?: boolean; idempotent?: boolean }): void;
  delete(): void;
  listAsRecords(): { isDirectory: boolean; uri: string }[];
};
type NativeFileSystemMock = {
  cacheDirectory: string;
  documentDirectory: string;
  FileSystemFile: new (uri: string) => NativeFile;
  FileSystemDirectory: new (uri: string) => NativeDirectory;
  __resetMockFileSystem(): void;
};

const packageDir = path.dirname(
  createRequire(import.meta.url).resolve("expo-file-system/package.json"),
);

// 同梱モックは読み込み時に jest-expo が入れる globalThis.expo.SharedObject を継承する
// (upload/download タスク用で、ここでは使わない)。読み込む間だけ最小の代替を置いて戻す
const g = globalThis as unknown as { expo?: Record<string, unknown> };
const previousExpo = g.expo;
g.expo = { ...previousExpo, SharedObject: class SharedObjectStub {} };
let native: NativeFileSystemMock;
try {
  native = (await import(
    /* @vite-ignore */ path.join(packageDir, "mocks/FileSystem.ts")
  )) as NativeFileSystemMock;
} finally {
  g.expo = previousExpo;
}

const networkTypes = (await import(
  /* @vite-ignore */ path.join(packageDir, "src/NetworkTasks.types.ts")
)) as { UploadType: typeof import("expo-file-system").UploadType };
export const UploadType = networkTypes.UploadType;

/** File.upload の1回分の記録 */
export type MockUploadCall = {
  fileUri: string;
  url: string;
  options: UploadOptions | undefined;
  /** upload を呼んだ時点のファイルの中身 (無ければ null) */
  fileBytes: Uint8Array | null;
};
const uploadCalls: MockUploadCall[] = [];
type UploadResponder = (call: MockUploadCall) => Promise<UploadResult>;
const defaultUploadResponder: UploadResponder = async () => ({ status: 200, headers: {}, body: "" });
let uploadResponder: UploadResponder = defaultUploadResponder;

/** legacy の copyAsync の元になる、アプリの外の資産 (ph:// / content://) */
const externalAssets = new Map<string, Uint8Array>();

type PathPart = string | { uri: string };
/** 本物の Paths.join と同じく、区切りの重複を除いてつなぐ */
const joinUri = (parts: PathPart[]) =>
  parts
    .map((part) => (typeof part === "string" ? part : part.uri))
    .map((s, i) => (i === 0 ? s.replace(/\/$/, "") : s.replace(/^\/|\/$/g, "")))
    .join("/");

export class File extends native.FileSystemFile {
  constructor(...parts: PathPart[]) {
    super(joinUri(parts));
  }

  get name(): string {
    return this.uri.split("/").pop() ?? "";
  }

  upload(url: string, options?: UploadOptions): Promise<UploadResult> {
    const call: MockUploadCall = {
      fileUri: this.uri,
      url,
      options,
      fileBytes: this.exists ? this.bytesSync() : null,
    };
    uploadCalls.push(call);
    return uploadResponder(call);
  }
}

export class Directory extends native.FileSystemDirectory {
  constructor(...parts: PathPart[]) {
    super(joinUri(parts));
  }
}

export const Paths = {
  cache: new Directory(native.cacheDirectory),
  document: new Directory(native.documentDirectory),
};

/** テスト用: インメモリの FS を空の document / cache / bundle だけの状態に戻し、upload の記録・応答と外部資産も消す */
export const __resetMockFileSystem = () => {
  native.__resetMockFileSystem();
  uploadCalls.length = 0;
  uploadResponder = defaultUploadResponder;
  externalAssets.clear();
};

/** テスト用: cache ディレクトリ直下にあるファイル・ディレクトリの URI */
export const __listCache = () => Paths.cache.listAsRecords().map((record) => record.uri);

/** テスト用: cache の URI (legacy の cacheDirectory と同じく末尾に / が付く) */
export const __cacheDirectory = native.cacheDirectory;

/** テスト用: File.upload の呼び出し記録 (古い順) */
export const __uploadCalls = (): readonly MockUploadCall[] => [...uploadCalls];

/** テスト用: File.upload の応答を決める。reject すればネットワークエラーの代わりになる */
export const __setUploadResponder = (responder: UploadResponder) => {
  uploadResponder = responder;
};

/** テスト用: ph:// / content:// のような、アプリの外にある資産を置く (legacy の copyAsync の元) */
export const __putExternalAsset = (uri: string, bytes: Uint8Array) => {
  externalAssets.set(uri, bytes);
};

/** legacy モック用: 外部資産か、インメモリ FS にあるファイルの中身 (無ければ undefined) */
export const __readSource = (uri: string): Uint8Array | undefined => {
  const asset = externalAssets.get(uri);
  if (asset) return asset;
  const file = new File(uri);
  return file.exists ? file.bytesSync() : undefined;
};
