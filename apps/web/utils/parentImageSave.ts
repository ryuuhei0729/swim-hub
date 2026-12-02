// =============================================================================
// 練習・大会 (親行) の画像を保存する
// =============================================================================
// チーム練習・チーム大会の追加/編集 (TeamPractices / TeamCompetitions の基本フォーム) で使う。
// image_paths の更新 (commitParentImagePaths) は、ダッシュボード (useDashboardHandlers)・
// usePracticeTabSave・useCompetitionTabSave でも共通で使う。
//   1. 今の image_paths を見て、保存後の枚数が上限を超えないか確かめる
//      (既存画像の読み込みが終わる前に新しい画像を選ぶと、フォームの上限をすり抜けるため)
//   2. 新しい画像を圧縮してアップロードする
//   3. image_paths を「既存 - 削除 + 新規」で更新する。読んだ値と DB の値が一致する行だけを
//      更新し (compare-and-swap)、他の人が先に書いていたら取り直してやり直す (同時編集で
//      他の人が足した画像を消さないため。Issue #48)
//   4. 更新できたら、削除した画像をストレージから消す (失敗しても DB は正しいので無視する)
// 1〜3 のどこかで失敗したら、アップロード済みの画像を消してからエラーを投げる。
// 更新が 0 行 (RLS で拒否・行が消えた) のときも失敗として扱う。

import type { SupabaseClient } from "@supabase/supabase-js";
import { PracticeAPI } from "@apps/shared/api/practices";
import { CompetitionAPI } from "@apps/shared/api/competitions";
import type { PracticeImageFile } from "@/components/forms/PracticeImageUploader";

export interface ParentImageChanges {
  newFiles: Pick<PracticeImageFile, "file">[];
  deletedIds: string[];
}

export type ParentImageKind = "practice" | "competition";
export type ParentImageTable = "practices" | "competitions";

const TABLE: Record<ParentImageKind, ParentImageTable> = {
  practice: "practices",
  competition: "competitions",
};

/** 練習・大会 1 件あたりの画像の上限 (utils/imageUtils.ts の PRACTICE_IMAGE_CONFIG.MAX_IMAGES と同じ) */
export const MAX_PARENT_IMAGES = 3;

/** 保存後の枚数が上限を超える (画像を足す保存のときだけ投げる) */
export class ParentImageLimitError extends Error {
  constructor(public readonly max: number) {
    super(`image_paths would exceed ${max} images`);
    this.name = "ParentImageLimitError";
  }
}

/** 更新が 0 行だった (RLS で拒否された・行が消えた・同時編集が続いて取り直しきれなかった) */
export class ParentImageUpdateRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ParentImageUpdateRejectedError";
  }
}

const MAX_CAS_ATTEMPTS = 3;

export function hasParentImageChanges(changes?: ParentImageChanges | null): boolean {
  return !!changes && (changes.newFiles.length > 0 || changes.deletedIds.length > 0);
}

async function fetchImagePaths(
  supabase: SupabaseClient,
  table: ParentImageTable,
  parentId: string,
): Promise<string[] | null> {
  const { data, error } = await supabase
    .from(table)
    .select("image_paths")
    .eq("id", parentId)
    .single();
  if (error || !data) {
    throw error ?? new Error(`Failed to fetch ${table}.image_paths`);
  }
  const paths = (data as { image_paths: unknown }).image_paths;
  if (paths === null || paths === undefined) return null;
  return Array.isArray(paths) ? (paths as string[]) : [];
}

function nextImagePaths(existing: string[], deletedIds: string[], uploadedPaths: string[]) {
  return [...existing.filter((p) => !deletedIds.includes(p)), ...uploadedPaths];
}

/** 画像を足す保存で、保存後の枚数が上限を超えるなら ParentImageLimitError を投げる。削除だけの保存は通す */
function assertWithinLimit(next: string[], addingCount: number, max: number) {
  if (addingCount > 0 && next.length > max) {
    throw new ParentImageLimitError(max);
  }
}

/**
 * アップロード前の確認: 今の image_paths に newCount 枚を足したときに上限を超えないか。
 * 超えるならアップロードせずに ParentImageLimitError を投げる。
 */
export async function assertParentImageCapacity(
  supabase: SupabaseClient,
  table: ParentImageTable,
  parentId: string,
  newCount: number,
  deletedIds: string[],
  max: number = MAX_PARENT_IMAGES,
): Promise<void> {
  if (newCount === 0) return;
  const existing = (await fetchImagePaths(supabase, table, parentId)) ?? [];
  const remaining = existing.filter((p) => !deletedIds.includes(p)).length;
  if (remaining + newCount > max) {
    throw new ParentImageLimitError(max);
  }
}

/**
 * image_paths を「既存 - deletedIds + uploadedPaths」に更新する。
 * 読んだ値と一致する行だけを更新し、0 行なら取り直して理由を見分ける:
 *   - 値が変わっていた (他の人が先に保存した) → 新しい値でやり直す
 *   - 値は同じ → RLS で拒否されたとみなして ParentImageUpdateRejectedError
 *   - 行が取れない → 削除された・見えなくなったので取得エラーをそのまま投げる
 * @returns 保存した image_paths
 */
export async function commitParentImagePaths(
  supabase: SupabaseClient,
  table: ParentImageTable,
  parentId: string,
  changes: { uploadedPaths: string[]; deletedIds: string[] },
  max: number = MAX_PARENT_IMAGES,
): Promise<string[]> {
  let current = await fetchImagePaths(supabase, table, parentId);

  for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
    const existing = current ?? [];
    const next = nextImagePaths(existing, changes.deletedIds, changes.uploadedPaths);
    assertWithinLimit(next, changes.uploadedPaths.length, max);

    const base = supabase.from(table).update({ image_paths: next }).eq("id", parentId);
    const guarded =
      current === null
        ? base.is("image_paths", null)
        : // image_paths は jsonb。JSON の配列リテラルとの等価比較 (順序も含めて一致) で読んだ値を確かめる
          base.eq("image_paths", JSON.stringify(current));
    const { data, error } = await guarded.select("id");
    if (error) throw error;
    if (Array.isArray(data) && data.length > 0) return next;

    const latest = await fetchImagePaths(supabase, table, parentId);
    const unchanged =
      (latest === null && current === null) ||
      (latest !== null &&
        current !== null &&
        latest.length === current.length &&
        latest.every((p, i) => p === current![i]));
    if (unchanged) {
      throw new ParentImageUpdateRejectedError(`${table}.image_paths の更新が拒否されました`);
    }
    current = latest;
  }
  throw new ParentImageUpdateRejectedError(
    `${table}.image_paths の更新が同時編集のため ${MAX_CAS_ATTEMPTS} 回続けて失敗しました`,
  );
}

export async function saveParentImages(
  supabase: SupabaseClient,
  kind: ParentImageKind,
  parentId: string,
  changes: ParentImageChanges,
): Promise<void> {
  if (!hasParentImageChanges(changes)) return;

  const table = TABLE[kind];
  const practiceAPI = new PracticeAPI(supabase);
  const competitionAPI = new CompetitionAPI(supabase);
  const upload = (file: File) =>
    kind === "practice"
      ? practiceAPI.uploadPracticeImage(parentId, file)
      : competitionAPI.uploadCompetitionImage(parentId, file);
  const remove = (path: string) =>
    kind === "practice"
      ? practiceAPI.deletePracticeImage(path)
      : competitionAPI.deleteCompetitionImage(path);

  const uploadedPaths: string[] = [];
  try {
    await assertParentImageCapacity(
      supabase,
      table,
      parentId,
      changes.newFiles.length,
      changes.deletedIds,
    );

    if (changes.newFiles.length > 0) {
      const { processPracticeImage } = await import("@/utils/imageUtils");
      const processed = await Promise.all(
        changes.newFiles.map(async (f) => (await processPracticeImage(f.file)).thumbnail),
      );
      for (const file of processed) {
        uploadedPaths.push(await upload(file));
      }
    }

    await commitParentImagePaths(supabase, table, parentId, {
      uploadedPaths,
      deletedIds: changes.deletedIds,
    });
  } catch (err) {
    for (const path of uploadedPaths) {
      await remove(path).catch(() => {});
    }
    throw err;
  }

  for (const path of changes.deletedIds) {
    await remove(path).catch((deleteError) => {
      console.error(`画像 ${path} の削除に失敗:`, deleteError);
    });
  }
}
