/**
 * TeamCreateModal (mobile) — チーム作成モーダル
 *
 *   TEAM-02 (回帰テストの NG): 名前が空のまま「作成」を押すと「チーム名を入力してください」が出る。
 *     ボタンを無効にして理由を伝えない作りにしない (押せる)。作成 (mutateAsync) は呼ばない
 *   X-11 (回帰テストの NG): 一番下の説明欄にフォーカスすると、キーボードで隠れないよう 300ms 後に
 *     ScrollView を末尾へスクロールする
 *
 * TextInput は WiredTextInput (文字入力・フォーカスを DOM のイベントに結線)。ScrollView は ref に
 * scrollToEnd を出す (共有モックの ScrollView は div なので scrollToEnd を持たない)。
 */
import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  scrollToEnd: vi.fn(),
  mutateAsync: vi.fn(),
  toast: { show: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("react-native", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("react-native");
  const { WiredTextInput } = await import("@/__tests__/helpers/wiredTextInput");
  const ScrollView = ({
    children,
    ref,
  }: {
    children?: React.ReactNode;
    ref?: React.Ref<{ scrollToEnd: (opts?: { animated?: boolean }) => void }>;
  }) => {
    React.useImperativeHandle(ref, () => ({ scrollToEnd: h.scrollToEnd }));
    return React.createElement("div", null, children);
  };
  return { ...actual, TextInput: WiredTextInput, ScrollView };
});

vi.mock("@/contexts/AuthProvider");
vi.mock("@/providers/ToastProvider", () => ({ useToast: () => h.toast }));
vi.mock("@apps/shared/hooks/queries/teams", () => ({
  useCreateTeamMutation: () => ({ mutateAsync: h.mutateAsync, isPending: false }),
}));

import { TeamCreateModal } from "../TeamCreateModal";

const NAME_REQUIRED = "チーム名を入力してください";

function renderModal() {
  const onClose = vi.fn();
  const onSuccess = vi.fn();
  render(<TeamCreateModal visible={true} onClose={onClose} onSuccess={onSuccess} />);
  return { onClose, onSuccess };
}

const createButton = () => screen.getByText("作成").closest("button") as HTMLButtonElement;
const nameInput = () => screen.getByPlaceholderText("チーム名を入力") as HTMLInputElement;
const descInput = () => screen.getByPlaceholderText("チームの説明を入力（任意）") as HTMLInputElement;

beforeEach(() => {
  h.mutateAsync.mockReset().mockResolvedValue({ id: "team-new" });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("TeamCreateModal — 名前が空で「作成」を押すとエラーを出す (TEAM-02)", () => {
  it("名前が空でも「作成」は押せる (disabled ではない)", () => {
    renderModal();
    expect(createButton().disabled).toBe(false);
  });

  it("名前が空のまま「作成」を押すと「チーム名を入力してください」が出て、作成は呼ばれない", async () => {
    renderModal();
    await act(async () => {
      fireEvent.click(createButton());
    });
    expect(screen.getByText(NAME_REQUIRED)).toBeTruthy();
    expect(h.mutateAsync).not.toHaveBeenCalled();
  });

  it("空白だけの名前でも同じく弾く", async () => {
    renderModal();
    fireEvent.change(nameInput(), { target: { value: "   " } });
    await act(async () => {
      fireEvent.click(createButton());
    });
    expect(screen.getByText(NAME_REQUIRED)).toBeTruthy();
    expect(h.mutateAsync).not.toHaveBeenCalled();
  });

  it("名前を入れて押すと作成される (前後の空白は除く)", async () => {
    const { onSuccess } = renderModal();
    fireEvent.change(nameInput(), { target: { value: "  水泳クラブA  " } });
    await act(async () => {
      fireEvent.click(createButton());
    });
    await waitFor(() => expect(h.mutateAsync).toHaveBeenCalledTimes(1));
    expect(h.mutateAsync).toHaveBeenCalledWith({ name: "水泳クラブA", description: null });
    expect(onSuccess).toHaveBeenCalledWith("team-new");
    expect(screen.queryByText(NAME_REQUIRED)).toBeNull();
  });
});

describe("TeamCreateModal — 説明欄にフォーカスしたら末尾へスクロール (X-11)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("説明欄にフォーカスすると、300ms 後に scrollToEnd({ animated: true }) を呼ぶ", () => {
    renderModal();
    fireEvent.focus(descInput());
    act(() => {
      vi.advanceTimersByTime(299);
    });
    expect(h.scrollToEnd).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(h.scrollToEnd).toHaveBeenCalledTimes(1);
    expect(h.scrollToEnd).toHaveBeenCalledWith({ animated: true });
  });

  it("名前の欄にフォーカスしてもスクロールしない", () => {
    renderModal();
    fireEvent.focus(nameInput());
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(h.scrollToEnd).not.toHaveBeenCalled();
  });
});
