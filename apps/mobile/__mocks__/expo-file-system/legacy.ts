// =============================================================================
// expo-file-system/legacy のモック (vitest)
// =============================================================================
//
// 使い方: テストファイルで factory 無しの `vi.mock("expo-file-system/legacy");`
// (`vi.mock("expo-file-system");` と一緒に使う)。
// __mocks__/expo-file-system.ts と同じインメモリ FS を使うので、copyAsync で写したファイルは
// 新 API の `new File(uri)` から見える。アプリが使う cacheDirectory / copyAsync / deleteAsync だけを持つ。
// ph:// / content:// のような写し元は __putExternalAsset で置く。

import { File, __cacheDirectory, __readSource } from "../expo-file-system";

export const cacheDirectory: string | null = __cacheDirectory;

export async function copyAsync(options: { from: string; to: string }): Promise<void> {
  const bytes = __readSource(options.from);
  if (!bytes) {
    throw new Error(`File '${options.from}' could not be copied to '${options.to}'.`);
  }
  new File(options.to).writeSync(bytes);
}

export async function deleteAsync(
  fileUri: string,
  options: { idempotent?: boolean } = {},
): Promise<void> {
  const file = new File(fileUri);
  if (file.exists) {
    file.delete();
  } else if (!options.idempotent) {
    throw new Error(`File '${fileUri}' could not be deleted because it could not be found`);
  }
}
