/**
 * PracticeTabFormScreen — 保存前に足した・消した画像も「未保存の変更」として破棄確認を出す (PRA-16)
 *
 * 回帰テストの NG: 既存の練習に画像を1枚足して保存せずに「戻る」を押すと、確認なしで画像が消えた。
 * usePreventRemove に渡す値 (harness.preventRemoveArgs の最後) が true なら、戻る・スワイプで
 * 破棄の確認 (common.discardTitle) が出る。web の PracticeTabModal は元から画像を未保存の変更として数える。
 *
 * 画像の欄は Premium のときだけ出る (canUploadImage)。ハーネスの imageUploaderActions のボタンが
 * ImageUploader の onImagesChange を呼ぶ。
 */
import {
  harness,
  renderPracticeTabFormScreen,
  resetPracticeTabFormHarness,
} from "./practiceTabFormScreenHarness";
import { act, fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { usePracticeTimeStore } from "@/stores/practiceTimeStore";

const PRACTICE_ID = "practice-img";
const PREMIUM = { plan: "premium", status: "active", premiumExpiresAt: null };

const existingPractice = {
  id: PRACTICE_ID,
  user_id: "user-1",
  team_id: null,
  date: "2026-12-01",
  title: null,
  place: null,
  note: null,
  image_paths: ["practices/user-1/existing.jpg"],
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
  practice_logs: [],
};

const newImage = { id: "new-1", uri: "file:///tmp/new.jpg", base64: "AAAA", fileExtension: "jpg" };

const latestPreventRemove = () => harness.preventRemoveArgs.at(-1);

beforeEach(() => {
  resetPracticeTabFormHarness();
  usePracticeTimeStore.getState().reset();
  harness.subscription = PREMIUM;
  harness.routeParams = { practiceId: PRACTICE_ID, initialTab: "practice" };
  harness.getTeamScopedPracticeById.mockResolvedValue(existingPractice);
  harness.imageUploaderActions = [
    { label: "画像を1枚足す", newFiles: [newImage], deletedIds: [] },
    { label: "既存の画像を消す", newFiles: [], deletedIds: ["practices/user-1/existing.jpg"] },
    { label: "足した画像を取り消す", newFiles: [], deletedIds: [] },
  ];
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("保存前の画像の変更も破棄確認の対象にする (PRA-16)", () => {
  it("開いた直後 (何も変えていない) は戻るのを止めない", async () => {
    await renderPracticeTabFormScreen();
    await vi.waitFor(() => expect(screen.getByText("画像を1枚足す")).toBeTruthy());
    expect(latestPreventRemove()).toBe(false);
  });

  it("画像を1枚足すと、戻るのを止めて破棄の確認を出す", async () => {
    await renderPracticeTabFormScreen();
    await vi.waitFor(() => expect(screen.getByText("画像を1枚足す")).toBeTruthy());

    act(() => {
      fireEvent.click(screen.getByText("画像を1枚足す"));
    });
    expect(latestPreventRemove()).toBe(true);
  });

  it("既存の画像を消しただけでも、戻るのを止める", async () => {
    await renderPracticeTabFormScreen();
    await vi.waitFor(() => expect(screen.getByText("既存の画像を消す")).toBeTruthy());

    act(() => {
      fireEvent.click(screen.getByText("既存の画像を消す"));
    });
    expect(latestPreventRemove()).toBe(true);
  });

  it("足した画像を取り消して元に戻せば、戻るのを止めない", async () => {
    await renderPracticeTabFormScreen();
    await vi.waitFor(() => expect(screen.getByText("画像を1枚足す")).toBeTruthy());

    act(() => {
      fireEvent.click(screen.getByText("画像を1枚足す"));
    });
    expect(latestPreventRemove()).toBe(true);
    act(() => {
      fireEvent.click(screen.getByText("足した画像を取り消す"));
    });
    expect(latestPreventRemove()).toBe(false);
  });
});
