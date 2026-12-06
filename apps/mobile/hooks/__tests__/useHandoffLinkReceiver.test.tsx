/**
 * hooks/useHandoffLinkReceiver.ts — ディープリンクの受信
 *
 * 【共通の受信基盤】timer 連携と scanner 連携 (docs/specs/scanner-handoff.md §1.7、成功条件 13) の両方が使う。
 * このファイルは両ブランチで同じ内容にする (片方だけの内容を足さない)。
 *
 *   Linking.getInitialURL と addEventListener("url") を 1 回だけ購読し、parseHandoffLink の結果を
 *   handoffInboxStore に push する。未ログインでも生きる位置 (AppNavigator) で呼ぶので、
 *   ここではログイン状態を見ない。swimhub://auth/callback など対象外の URL は無視する
 *   (AuthProvider の handleDeepLink と衝突しない)。
 *   export 名は useHandoffLinkReceiver (named export)
 */

import React from "react";
import { act, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const linking = vi.hoisted(() => {
  const listeners = new Set<(e: { url: string }) => void>();
  return {
    listeners,
    initialUrl: null as string | null,
    getInitialURL: vi.fn(),
    remove: vi.fn(),
    addEventListener: vi.fn(),
    fire: (url: string) => listeners.forEach((l) => l({ url })),
  };
});

vi.mock("react-native", async (importOriginal) => {
  const original = await importOriginal<typeof import("react-native")>();
  return {
    ...original,
    Linking: {
      getInitialURL: linking.getInitialURL,
      addEventListener: linking.addEventListener,
    },
  };
});

import { useHandoffLinkReceiver } from "../useHandoffLinkReceiver";
import { useHandoffInboxStore } from "@/stores/handoffInboxStore";

const UUID = "8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab";
const UUID2 = "11111111-2222-4333-8444-555555555555";

function Host() {
  useHandoffLinkReceiver();
  return null;
}

const flush = () => act(async () => {
  await Promise.resolve();
  await Promise.resolve();
});

beforeEach(() => {
  useHandoffInboxStore.getState().take();
  linking.listeners.clear();
  linking.initialUrl = null;
  linking.getInitialURL.mockImplementation(async () => linking.initialUrl);
  linking.addEventListener.mockImplementation((type: string, cb: (e: { url: string }) => void) => {
    if (type === "url") linking.listeners.add(cb);
    return {
      remove: () => {
        linking.remove();
        linking.listeners.delete(cb);
      },
    };
  });
});

describe("useHandoffLinkReceiver", () => {
  const KINDS = ["timer-result", "scanner-result"] as const;

  it.each(KINDS)("コールドスタート: 起動した URL (getInitialURL) の %s を保留に入れる", async (kind) => {
    linking.initialUrl = `swimhub://${kind}/${UUID}`;
    render(<Host />);
    await flush();
    expect(useHandoffInboxStore.getState().pending).toEqual({ kind, id: UUID });
  });

  it.each(KINDS)("起動中に届いた URL (url イベント) の %s を保留に入れる", async (kind) => {
    render(<Host />);
    await flush();
    act(() => linking.fire(`swimhub://${kind}/${UUID2}`));
    expect(useHandoffInboxStore.getState().pending).toEqual({ kind, id: UUID2 });
  });

  it.each([
    ["timer → scanner", "timer-result", "scanner-result"],
    ["scanner → timer", "scanner-result", "timer-result"],
  ] as const)("続けて届いたら後のものが保留に残る (%s)", async (_label, first, second) => {
    render(<Host />);
    await flush();
    act(() => {
      linking.fire(`swimhub://${first}/${UUID2}`);
      linking.fire(`swimhub://${second}/${UUID}`);
    });
    expect(useHandoffInboxStore.getState().pending).toEqual({ kind: second, id: UUID });
  });

  it("auth/callback などの対象外の URL は保留に入れない (保留中のリンクも消さない)", async () => {
    linking.initialUrl = "swimhub://auth/callback?code=abc";
    render(<Host />);
    await flush();
    expect(useHandoffInboxStore.getState().pending).toBeNull();

    act(() => linking.fire(`swimhub://timer-result/${UUID}`));
    act(() => linking.fire("swimhub://auth/callback?token_hash=x&type=signup"));
    act(() => linking.fire(`swimhub://unknown-result/${UUID2}`));
    expect(useHandoffInboxStore.getState().pending).toEqual({ kind: "timer-result", id: UUID });
  });

  it("getInitialURL が失敗しても落ちない", async () => {
    linking.getInitialURL.mockRejectedValue(new Error("no initial url"));
    render(<Host />);
    await flush();
    expect(useHandoffInboxStore.getState().pending).toBeNull();
  });

  it("再描画しても購読は 1 回だけ。アンマウントで外す", async () => {
    const { rerender, unmount } = render(<Host />);
    rerender(<Host />);
    rerender(<Host />);
    await flush();
    expect(linking.getInitialURL).toHaveBeenCalledTimes(1);
    expect(linking.addEventListener).toHaveBeenCalledTimes(1);
    unmount();
    expect(linking.remove).toHaveBeenCalledTimes(1);
  });
});
