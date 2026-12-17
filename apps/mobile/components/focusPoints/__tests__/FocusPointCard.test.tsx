/**
 * FocusPointCard (ホームのカルーセル・目標タブのフォーカスポイント)
 */
import React from "react";
import { render, fireEvent } from "@testing-library/react";
import { Alert } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FocusPoint } from "@apps/shared/types";

const mocks = vi.hoisted(() => ({
  query: { data: [] as FocusPoint[] | undefined, isPending: false, isError: false },
}));

vi.mock("@apps/shared/hooks/queries/focusPoints", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@apps/shared/hooks/queries/focusPoints")>();
  return { ...actual, useFocusPointsQuery: () => mocks.query };
});
vi.mock("@/contexts/AuthProvider", () => ({
  useAuth: () => ({ supabase: {}, user: { id: "user-1" } }),
}));
vi.mock("@/hooks/useDateLocale", () => ({ useDateLocale: () => "ja" }));
// 追加・編集のシートの中身は FocusPointFormSheet.test.tsx で見るので、ここでは開いたかと対象だけを見る
vi.mock("../FocusPointFormSheet", () => ({
  FocusPointFormSheet: ({ visible, focusPointId }: { visible: boolean; focusPointId?: string }) =>
    visible ? <div data-testid="focus-point-sheet" data-focus-point-id={focusPointId ?? ""} /> : null,
}));

import { FocusPointCard } from "../FocusPointCard";

const point = (overrides: Partial<FocusPoint> = {}): FocusPoint => ({
  id: "fp-1",
  user_id: "user-1",
  title: "右手の入水を遠くに",
  note: null,
  status: "active",
  mastered_at: null,
  created_at: "2026-11-01T00:00:00Z",
  updated_at: "2026-11-01T00:00:00Z",
  ...overrides,
});

const threeActive = [
  point({ id: "a", title: "右手の入水を遠くに" }),
  point({ id: "b", title: "キックとプルのタイミングを合わせる", note: "コーチに言われた" }),
  point({ id: "c", title: "腰を浮かせる" }),
];

const openedSheet = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('[data-testid="focus-point-sheet"]');

beforeEach(() => {
  vi.mocked(Alert.alert).mockReset();
  mocks.query = { data: [], isPending: false, isError: false };
});

describe("FocusPointCard", () => {
  it("0件なら案内を出し、ボタンで追加のシートを開く (画面は移らない)", () => {
    const { getByText, container } = render(<FocusPointCard />);
    expect(getByText("泳ぎで意識したいことを書いておこう")).toBeTruthy();
    expect(openedSheet(container)).toBeNull();
    fireEvent.click(getByText("フォーカスポイントを追加"));
    expect(openedSheet(container)?.dataset.focusPointId).toBe("");
  });

  it("取り組み中を箇条書きで並べ、行を押すとその行の編集を開く (件数・番号・メモは出さない)", () => {
    mocks.query = { data: threeActive, isPending: false, isError: false };
    const { getByText, queryByText, container } = render(<FocusPointCard />);
    expect(queryByText("3 / 3")).toBeNull();
    expect(queryByText("1")).toBeNull();
    expect(queryByText("コーチに言われた")).toBeNull();
    fireEvent.click(getByText("腰を浮かせる"));
    expect(openedSheet(container)?.dataset.focusPointId).toBe("c");
  });

  it("3つあるときは「＋ 追加」を出さない", () => {
    mocks.query = { data: threeActive, isPending: false, isError: false };
    const { queryByText } = render(<FocusPointCard />);
    expect(queryByText("＋ 追加")).toBeNull();
  });

  it("2つなら追加のシートを開ける", () => {
    mocks.query = { data: threeActive.slice(0, 2), isPending: false, isError: false };
    const { getByText, container } = render(<FocusPointCard />);
    fireEvent.click(getByText("＋ 追加"));
    expect(openedSheet(container)?.dataset.focusPointId).toBe("");
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it("身についたものはホームでは出さず、目標タブ (showMastered) では開くと出る", () => {
    mocks.query = {
      data: [
        point({ id: "a" }),
        point({
          id: "m",
          title: "ストリームラインを締める",
          status: "mastered",
          mastered_at: "2026-10-01T00:00:00Z",
        }),
      ],
      isPending: false,
      isError: false,
    };
    const home = render(<FocusPointCard />);
    expect(home.queryByText("身についた（1）")).toBeNull();
    home.unmount();

    const { getByText, queryByText } = render(<FocusPointCard showMastered />);
    expect(queryByText("ストリームラインを締める")).toBeNull();
    fireEvent.click(getByText("身についた（1）"));
    expect(getByText("ストリームラインを締める")).toBeTruthy();
  });

  it("まだ読み込んでいない間 (ログイン直後でクエリが無効のときも) は空の案内を出さない", () => {
    mocks.query = { data: undefined, isPending: true, isError: false };
    const { queryByText } = render(<FocusPointCard />);
    expect(queryByText("泳ぎで意識したいことを書いておこう")).toBeNull();
    expect(queryByText("フォーカスポイントを追加")).toBeNull();
    expect(queryByText("フォーカスポイント")).toBeNull(); // 見出しも出さず、読み込み中の表示だけ
  });

  it("取得に失敗したらエラー文を出す", () => {
    mocks.query = { data: undefined, isPending: false, isError: true };
    const { getByText } = render(<FocusPointCard />);
    expect(getByText("フォーカスポイントを読み込めませんでした")).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// X-02 (Android のオフライン): 再取得に失敗しても、手元に前回の一覧があればエラーにせずそれを見せる。
// 一度も取れていない (data が無い) ときだけエラー文を出す
// ---------------------------------------------------------------------------
describe("FocusPointCard — オフラインで再取得に失敗したとき (X-02)", () => {
  const ERROR_TEXT = "フォーカスポイントを読み込めませんでした";

  it("前回の一覧があれば、取得に失敗してもエラー文を出さずに一覧を見せる", () => {
    mocks.query = { data: threeActive, isPending: false, isError: true };
    const { getByText, queryByText } = render(<FocusPointCard />);
    expect(queryByText(ERROR_TEXT)).toBeNull();
    expect(getByText("右手の入水を遠くに")).toBeTruthy();
    expect(getByText("腰を浮かせる")).toBeTruthy();
  });

  it("前回の一覧が空 (0件を取得済み) なら、エラー文ではなく 0件の案内を出す", () => {
    mocks.query = { data: [], isPending: false, isError: true };
    const { getByText, queryByText } = render(<FocusPointCard />);
    expect(queryByText(ERROR_TEXT)).toBeNull();
    expect(getByText("泳ぎで意識したいことを書いておこう")).toBeTruthy();
  });

  it("一度も取れていない (data なし) ときは、今までどおりエラー文を出す", () => {
    mocks.query = { data: undefined, isPending: false, isError: true };
    const { getByText } = render(<FocusPointCard />);
    expect(getByText(ERROR_TEXT)).toBeTruthy();
  });
});
