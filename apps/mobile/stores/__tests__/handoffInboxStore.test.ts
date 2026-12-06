/**
 * stores/handoffInboxStore.ts — 届いたディープリンクを開けるまで保留するストア
 *
 * 【共通の受信基盤】timer 連携と scanner 連携 (docs/specs/scanner-handoff.md §1.7) の両方が使う。
 * このファイルは両ブランチで同じ内容にする (片方だけの内容を足さない)。
 *
 *   メモリだけの zustand。export const useHandoffInboxStore
 *   pending: HandoffLink | null、push(link) (後から来たものが勝つ)、take() (保留を返して null にする。無ければ null)
 */

import { beforeEach, describe, expect, it } from "vitest";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { HandoffLink } from "@/lib/handoff-link";
import { useHandoffInboxStore } from "../handoffInboxStore";

const TIMER: HandoffLink = { kind: "timer-result", id: "11111111-2222-4333-8444-555555555555" };
const SCANNER: HandoffLink = { kind: "scanner-result", id: "8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab" };

beforeEach(() => {
  // 前のテストの保留を捨てる
  useHandoffInboxStore.getState().take();
});

describe("handoffInboxStore", () => {
  it("初期状態は保留なし", () => {
    expect(useHandoffInboxStore.getState().pending).toBeNull();
    expect(useHandoffInboxStore.getState().take()).toBeNull();
  });

  it.each([TIMER, SCANNER])("push したリンク ($kind) を take で 1 回だけ受け取れる", (link) => {
    useHandoffInboxStore.getState().push(link);
    expect(useHandoffInboxStore.getState().pending).toEqual(link);
    expect(useHandoffInboxStore.getState().take()).toEqual(link);
    expect(useHandoffInboxStore.getState().pending).toBeNull();
    expect(useHandoffInboxStore.getState().take()).toBeNull();
  });

  it.each([
    ["timer → scanner", TIMER, SCANNER],
    ["scanner → timer", SCANNER, TIMER],
  ])("続けて届いたら後のものが勝つ (%s)", (_label, first, second) => {
    useHandoffInboxStore.getState().push(first);
    useHandoffInboxStore.getState().push(second);
    expect(useHandoffInboxStore.getState().take()).toEqual(second);
    expect(useHandoffInboxStore.getState().take()).toBeNull();
  });

  it("購読者に変化が通知される (Dispatcher が届いた時点で反応できる)", () => {
    const seen: Array<HandoffLink | null> = [];
    const unsubscribe = useHandoffInboxStore.subscribe((state: { pending: HandoffLink | null }) => {
      seen.push(state.pending);
    });
    useHandoffInboxStore.getState().push(TIMER);
    useHandoffInboxStore.getState().push(SCANNER);
    unsubscribe();
    expect(seen).toEqual([TIMER, SCANNER]);
  });

  it("端末には保存しない (メモリだけ)", () => {
    useHandoffInboxStore.getState().push(TIMER);
    useHandoffInboxStore.getState().push(SCANNER);
    expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  });
});
