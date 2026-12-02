/**
 * saveParentImages — チーム練習・チーム大会の基本フォームで選んだ画像を保存する
 *
 * swimhub-tasks#58: web のチーム練習・大会の追加/編集は、画像を選んでも保存処理が
 * 受け取って捨てていた。ダッシュボードと同じ手順 (アップロード → image_paths を取り直して更新 →
 * 削除した画像をストレージから消す) で保存する。
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const mocks = vi.hoisted(() => ({
  uploadPracticeImage: vi.fn(),
  deletePracticeImage: vi.fn(),
  uploadCompetitionImage: vi.fn(),
  deleteCompetitionImage: vi.fn(),
}));

vi.mock("@apps/shared/api/practices", () => ({
  PracticeAPI: vi.fn().mockImplementation(function () {
    return {
      uploadPracticeImage: mocks.uploadPracticeImage,
      deletePracticeImage: mocks.deletePracticeImage,
    };
  }),
}));

vi.mock("@apps/shared/api/competitions", () => ({
  CompetitionAPI: vi.fn().mockImplementation(function () {
    return {
      uploadCompetitionImage: mocks.uploadCompetitionImage,
      deleteCompetitionImage: mocks.deleteCompetitionImage,
    };
  }),
}));

// 圧縮は関心外。受け取ったファイルをそのまま返す
vi.mock("@/utils/imageUtils", () => ({
  processPracticeImage: async (file: File) => ({ original: file, thumbnail: file }),
}));

import {
  hasParentImageChanges,
  ParentImageLimitError,
  ParentImageUpdateRejectedError,
  saveParentImages,
} from "@/utils/parentImageSave";

interface SupabaseMockOptions {
  existingPaths?: string[] | null;
  selectError?: unknown;
  updateError?: unknown;
  /** true なら UPDATE は error なしの 0 行 (RLS の拒否・行の削除と同じふるまい) */
  rlsDenied?: boolean;
  /** 最初の UPDATE の直前に、他の人が image_paths をこの値に書き換えたことにする */
  concurrentWrite?: string[];
}

/**
 * PostgREST の UPDATE を模したフェイク。
 * .update(payload).eq("id").eq("image_paths", JSON 文字列)|.is("image_paths",null).select("id")
 * を受け、比較条件が DB の値と一致したときだけ行を書き換えて [{ id }] を返す (一致しなければ [])。
 */
function buildSupabaseMock({
  existingPaths = [],
  selectError = null,
  updateError = null,
  rlsDenied = false,
  concurrentWrite,
}: SupabaseMockOptions = {}) {
  const tables: string[] = [];
  const updates: unknown[] = [];
  const db = { image_paths: existingPaths as string[] | null };
  let pendingConcurrent = concurrentWrite;

  const from = vi.fn((table: string) => {
    tables.push(table);
    return {
      select: () => ({
        eq: () => ({
          single: () =>
            Promise.resolve(
              selectError
                ? { data: null, error: selectError }
                : { data: { image_paths: db.image_paths }, error: null },
            ),
        }),
      }),
      update: (payload: { image_paths: string[] }) => {
        updates.push(payload);
        let guard: (current: string[] | null) => boolean = () => true;
        const chain = {
          eq: (col: string, value: string) => {
            // image_paths は jsonb。実装は JSON 文字列で等価比較する
            if (col === "image_paths") guard = (current) => JSON.stringify(current) === value;
            return chain;
          },
          is: (_col: string, value: null) => {
            guard = (current) => current === value;
            return chain;
          },
          select: () => {
            if (updateError) return Promise.resolve({ data: null, error: updateError });
            if (pendingConcurrent) {
              db.image_paths = pendingConcurrent;
              pendingConcurrent = undefined;
            }
            if (rlsDenied || !guard(db.image_paths)) {
              return Promise.resolve({ data: [], error: null });
            }
            db.image_paths = payload.image_paths;
            return Promise.resolve({ data: [{ id: "row" }], error: null });
          },
        };
        return chain;
      },
    };
  });
  return { supabase: { from } as unknown as SupabaseClient, tables, updates, db };
}

const file = (name: string) => ({ file: new File(["x"], name, { type: "image/jpeg" }) });

describe("saveParentImages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.uploadPracticeImage.mockImplementation(async (_id: string, f: File) => `p-1/${f.name}`);
    mocks.uploadCompetitionImage.mockImplementation(async (_id: string, f: File) => `c-1/${f.name}`);
    mocks.deletePracticeImage.mockResolvedValue(undefined);
    mocks.deleteCompetitionImage.mockResolvedValue(undefined);
  });

  it("練習: 新しい画像をアップロードし、image_paths を「既存 - 削除 + 新規」で更新して、削除分をストレージから消す", async () => {
    const { supabase, tables, updates } = buildSupabaseMock({
      existingPaths: ["p-1/keep.jpg", "p-1/old.jpg"],
    });

    await saveParentImages(supabase, "practice", "p-1", {
      newFiles: [file("new.jpg")],
      deletedIds: ["p-1/old.jpg"],
    });

    expect(mocks.uploadPracticeImage).toHaveBeenCalledWith("p-1", expect.any(File));
    expect(tables.every((table) => table === "practices")).toBe(true);
    expect(updates).toEqual([{ image_paths: ["p-1/keep.jpg", "p-1/new.jpg"] }]);
    expect(mocks.deletePracticeImage).toHaveBeenCalledWith("p-1/old.jpg");
    expect(mocks.uploadCompetitionImage).not.toHaveBeenCalled();
  });

  it("大会: competitions テーブルと大会用のストレージを使う", async () => {
    const { supabase, tables, updates } = buildSupabaseMock({ existingPaths: [] });

    await saveParentImages(supabase, "competition", "c-1", {
      newFiles: [file("a.jpg"), file("b.jpg")],
      deletedIds: [],
    });

    expect(mocks.uploadCompetitionImage).toHaveBeenCalledTimes(2);
    expect(tables.every((table) => table === "competitions")).toBe(true);
    expect(updates).toEqual([{ image_paths: ["c-1/a.jpg", "c-1/b.jpg"] }]);
  });

  it("image_paths を取り直せなかったときは、アップロードも更新もせずにエラーを投げる", async () => {
    const { supabase, updates } = buildSupabaseMock({ selectError: new Error("network") });

    await expect(
      saveParentImages(supabase, "practice", "p-1", { newFiles: [file("new.jpg")], deletedIds: [] }),
    ).rejects.toThrow();

    expect(updates).toEqual([]);
    expect(mocks.uploadPracticeImage).not.toHaveBeenCalled();
  });

  it("image_paths の更新に失敗したときは、アップロード済みの画像を消し、削除指定の画像は消さない", async () => {
    const { supabase } = buildSupabaseMock({
      existingPaths: ["p-1/old.jpg"],
      updateError: new Error("rls"),
    });

    await expect(
      saveParentImages(supabase, "practice", "p-1", {
        newFiles: [file("new.jpg")],
        deletedIds: ["p-1/old.jpg"],
      }),
    ).rejects.toThrow();

    expect(mocks.deletePracticeImage).toHaveBeenCalledWith("p-1/new.jpg");
    expect(mocks.deletePracticeImage).not.toHaveBeenCalledWith("p-1/old.jpg");
  });

  it("UPDATE が error なしの 0 行 (RLS で拒否) なら失敗として扱い、アップロード分を消し、削除指定の画像は消さない", async () => {
    const { supabase } = buildSupabaseMock({ existingPaths: ["p-1/old.jpg"], rlsDenied: true });

    await expect(
      saveParentImages(supabase, "practice", "p-1", {
        newFiles: [file("new.jpg")],
        deletedIds: ["p-1/old.jpg"],
      }),
    ).rejects.toBeInstanceOf(ParentImageUpdateRejectedError);

    expect(mocks.deletePracticeImage).toHaveBeenCalledWith("p-1/new.jpg");
    expect(mocks.deletePracticeImage).not.toHaveBeenCalledWith("p-1/old.jpg");
  });

  it("保存の途中で他の人が画像を足していたら、取り直してその画像を残したまま更新する", async () => {
    const { supabase, db, updates } = buildSupabaseMock({
      existingPaths: ["p-1/keep.jpg"],
      concurrentWrite: ["p-1/keep.jpg", "p-1/theirs.jpg"],
    });

    await saveParentImages(supabase, "practice", "p-1", { newFiles: [file("mine.jpg")], deletedIds: [] });

    expect(db.image_paths).toEqual(["p-1/keep.jpg", "p-1/theirs.jpg", "p-1/mine.jpg"]);
    expect(updates).toHaveLength(2);
  });

  it("image_paths が NULL の行も更新できる", async () => {
    const { supabase, db } = buildSupabaseMock({ existingPaths: null });

    await saveParentImages(supabase, "practice", "p-1", { newFiles: [file("a.jpg")], deletedIds: [] });

    expect(db.image_paths).toEqual(["p-1/a.jpg"]);
  });

  it("既存画像を読み込む前に選んだ分で上限 (3枚) を超えるなら、アップロードせずに止める", async () => {
    const { supabase, updates } = buildSupabaseMock({ existingPaths: ["p-1/1.jpg", "p-1/2.jpg"] });

    await expect(
      saveParentImages(supabase, "practice", "p-1", {
        newFiles: [file("a.jpg"), file("b.jpg")],
        deletedIds: [],
      }),
    ).rejects.toBeInstanceOf(ParentImageLimitError);

    expect(mocks.uploadPracticeImage).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it("同時編集で取り直した結果が上限を超えるなら、更新せずにアップロード分を消す", async () => {
    const { supabase, db } = buildSupabaseMock({
      existingPaths: ["p-1/1.jpg"],
      concurrentWrite: ["p-1/1.jpg", "p-1/2.jpg", "p-1/3.jpg"],
    });

    await expect(
      saveParentImages(supabase, "practice", "p-1", { newFiles: [file("a.jpg")], deletedIds: [] }),
    ).rejects.toBeInstanceOf(ParentImageLimitError);

    expect(db.image_paths).toEqual(["p-1/1.jpg", "p-1/2.jpg", "p-1/3.jpg"]);
    expect(mocks.deletePracticeImage).toHaveBeenCalledWith("p-1/a.jpg");
  });

  it("削除だけの保存は、もともと上限を超えていても通す", async () => {
    const { supabase, db } = buildSupabaseMock({
      existingPaths: ["p-1/1.jpg", "p-1/2.jpg", "p-1/3.jpg", "p-1/4.jpg", "p-1/5.jpg"],
    });

    await saveParentImages(supabase, "practice", "p-1", { newFiles: [], deletedIds: ["p-1/1.jpg"] });

    expect(db.image_paths).toEqual(["p-1/2.jpg", "p-1/3.jpg", "p-1/4.jpg", "p-1/5.jpg"]);
  });

  it("変更が無いときは何もしない", async () => {
    const { supabase } = buildSupabaseMock();

    await saveParentImages(supabase, "practice", "p-1", { newFiles: [], deletedIds: [] });

    expect(supabase.from).not.toHaveBeenCalled();
    expect(hasParentImageChanges({ newFiles: [], deletedIds: [] })).toBe(false);
    expect(hasParentImageChanges(undefined)).toBe(false);
  });
});
