// @vitest-environment jsdom
/**
 * useUnsavedChangesWarning — 目印の履歴を取り除く history.back() の popstate が遅れる / 来ないとき
 *
 * 再レビューの指摘: 待ち切り (以前は 200ms) のあとに popstate が遅れて届くと、呼び出し側の
 * router.push / onClose が始まった後に「このページへ戻った」popstate が来て、Next.js が移動を
 * 打ち消す。保存して移る経路は非同期の history.back() をやめ (navigateAfterSave の replace)、
 * 破棄して閉じる経路は popstate を最大 2 秒待つ。離れる途中のまま移動が終わらずに画面が残ったら、
 * 離脱確認 (beforeunload) を元に戻す。
 *
 * history.back() は差し替えて、popstate を送る時刻をテストで決める。
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUnsavedChangesWarning } from "@/hooks/useUnsavedChangesWarning";

let backSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers();
  window.history.replaceState(null, "", "/before");
  window.history.pushState(null, "", "/page");
  // 実際には戻らず、呼ばれたことだけ記録する (popstate はテストが送る)
  backSpy = vi.spyOn(window.history, "back").mockImplementation(() => {});
});

afterEach(() => {
  backSpy.mockRestore();
  vi.useRealTimers();
});

function renderDirty(onClose: () => void) {
  return renderHook(() =>
    useUnsavedChangesWarning({ isOpen: true, hasUnsavedChanges: true, isSubmitted: false, onClose }),
  );
}

function discard(result: ReturnType<typeof renderDirty>["result"]) {
  act(() => {
    result.current.handleClose();
  });
  act(() => {
    result.current.handleConfirmClose();
  });
}

const beforeUnloadPrevented = () => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

describe("破棄して閉じる: 目印を取り除く popstate を待つ", () => {
  it("popstate が 1.5 秒遅れて届いても、届くまで onClose を呼ばない (届いたら呼ぶ)", async () => {
    const onClose = vi.fn();
    const { result } = renderDirty(onClose);
    discard(result);
    expect(backSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    // 取り除くための戻る操作を、ブラウザバックの確認として扱わない
    expect(result.current.showConfirmDialog).toBe(false);
  });

  it("popstate が来なくても、2 秒で onClose を呼んで止まらない", async () => {
    const onClose = vi.fn();
    const { result } = renderDirty(onClose);
    discard(result);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1999);
    });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("移動が終わらずに画面が残ったら、少し待って離脱確認 (beforeunload) を元に戻す", async () => {
    const { result } = renderDirty(() => {});
    expect(beforeUnloadPrevented()).toBe(true);

    discard(result);
    // 離れる途中はブラウザ標準の確認を重ねて出さない
    expect(beforeUnloadPrevented()).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(beforeUnloadPrevented()).toBe(true);
  });
});

describe("保存して移る: navigateAfterSave は非同期の戻る操作をしない", () => {
  it("目印の上なら replace で同期に移り、history.back() を呼ばない (遅れた popstate に打ち消されない)", () => {
    const { result, rerender } = renderHook(
      ({ submitted }: { submitted: boolean }) =>
        useUnsavedChangesWarning({ isOpen: true, hasUnsavedChanges: true, isSubmitted: submitted }),
      { initialProps: { submitted: false } },
    );
    rerender({ submitted: true });
    const router = { push: vi.fn(), replace: vi.fn() };

    act(() => {
      result.current.navigateAfterSave(router, "/list");
    });

    expect(router.replace).toHaveBeenCalledWith("/list");
    expect(router.push).not.toHaveBeenCalled();
    expect(backSpy).not.toHaveBeenCalled();
  });

  it("router.replace を持たないルーター (テストのモックなど) では push で移る", () => {
    const { result } = renderHook(() =>
      useUnsavedChangesWarning({ isOpen: true, hasUnsavedChanges: true, isSubmitted: false }),
    );
    const router = { push: vi.fn() };

    act(() => {
      result.current.navigateAfterSave(router, "/list");
    });

    expect(router.push).toHaveBeenCalledWith("/list");
  });
});
