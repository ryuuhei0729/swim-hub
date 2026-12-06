/**
 * components/HandoffLinkDispatcher.tsx — 保留したディープリンクを、開ける状態になってから開く
 *
 * 【共通の受信基盤】timer 連携と scanner 連携 (docs/specs/scanner-handoff.md §1.7、成功条件 13) の両方が使う。
 * このファイルは両ブランチで同じ内容にする (片方だけの内容を足さない)。
 *
 *   NavigationContainer の中に置く。export const HandoffLinkDispatcher: React.FC (props なし)
 *   isAuthenticated && onboardingCompleted && !isGuardian && navigationRef.isReady() になるまで take() しない
 *   (ログアウト中・オンボーディング中・保護者判定の取得中は保留のまま)。
 *   保護者なら案内を出して捨てる (Alert.alert。本文に「保護者」を含む)。
 *   条件が揃ったら HANDOFF_ROUTES[kind](id) の { name, params } で navigationRef.navigate する。
 *   HANDOFF_ROUTES に無い kind は開かずに捨てる (片方の PR だけが入っている間に他方のリンクが届いても落ちない)
 *
 * navigationRef と HANDOFF_ROUTES はモックする (どちらの PR の行が入っているかに左右されないように)。
 * 画面名はモックの中だけの名前 (TimerRouteForTest / ScannerRouteForTest)。
 */

import React from "react";
import { act, render } from "@testing-library/react";
import { Alert } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildAuthContext, type AuthContextOverrides } from "@/__tests__/helpers/authContext";
import type { HandoffLink } from "@/lib/handoff-link";

const nav = vi.hoisted(() => ({
  ready: true,
  routes: {} as Record<string, (id: string) => { name: string; params: { handoffId: string } }>,
  navigationRef: {
    isReady: vi.fn(),
    navigate: vi.fn(),
    dispatch: vi.fn(),
  },
}));

vi.mock("@/contexts/AuthProvider");
vi.mock("@/navigation/navigationRef", () => ({ navigationRef: nav.navigationRef }));
vi.mock("@/navigation/handoffRoutes", () => ({
  get HANDOFF_ROUTES() {
    return nav.routes;
  },
}));

import { useAuth } from "@/contexts/AuthProvider";
import { useHandoffInboxStore } from "@/stores/handoffInboxStore";
import { HandoffLinkDispatcher } from "../HandoffLinkDispatcher";

const TIMER: HandoffLink = { kind: "timer-result", id: "11111111-2222-4333-8444-555555555555" };
const SCANNER: HandoffLink = { kind: "scanner-result", id: "8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab" };
const ROUTE_NAME: Record<HandoffLink["kind"], string> = {
  "timer-result": "TimerRouteForTest",
  "scanner-result": "ScannerRouteForTest",
};
const expected = (link: HandoffLink) => ({ name: ROUTE_NAME[link.kind], params: { handoffId: link.id } });

const LOGGED_OUT: AuthContextOverrides = { user: null, onboardingCompleted: null, isGuardian: null };
const ONBOARDING: AuthContextOverrides = { onboardingCompleted: false, isGuardian: false };
const READY: AuthContextOverrides = { onboardingCompleted: true, isGuardian: false };

function setAuth(overrides: AuthContextOverrides) {
  vi.mocked(useAuth).mockReturnValue(buildAuthContext(overrides));
}

/** navigationRef.navigate の呼び出しを { name, params } にそろえる (navigate(name, params) / navigate({ name, params })) */
function navigations(): Array<{ name: unknown; params: unknown }> {
  return nav.navigationRef.navigate.mock.calls.map((args: unknown[]) =>
    typeof args[0] === "string" ? { name: args[0], params: args[1] } : (args[0] as { name: unknown; params: unknown }),
  );
}

beforeEach(() => {
  useHandoffInboxStore.getState().take();
  nav.ready = true;
  nav.routes = {
    "timer-result": (id) => ({ name: ROUTE_NAME["timer-result"], params: { handoffId: id } }),
    "scanner-result": (id) => ({ name: ROUTE_NAME["scanner-result"], params: { handoffId: id } }),
  };
  nav.navigationRef.isReady.mockImplementation(() => nav.ready);
  setAuth(READY);
});

describe.each([TIMER, SCANNER])("HandoffLinkDispatcher — $kind", (link) => {
  it("MainStack に居るときに届いたら、すぐに HANDOFF_ROUTES の画面を開き、保留を消す", () => {
    render(<HandoffLinkDispatcher />);
    act(() => useHandoffInboxStore.getState().push(link));

    expect(navigations()).toEqual([expected(link)]);
    expect(useHandoffInboxStore.getState().pending).toBeNull();
  });

  it("起動前に届いていた (コールドスタート) リンクは、描画した時点で開く", () => {
    useHandoffInboxStore.getState().push(link);
    render(<HandoffLinkDispatcher />);
    expect(navigations()).toEqual([expected(link)]);
  });

  it("ログアウト中に届いたリンクは保留し、ログインしてオンボーディングが済んでから開く", () => {
    setAuth(LOGGED_OUT);
    const { rerender } = render(<HandoffLinkDispatcher />);
    act(() => useHandoffInboxStore.getState().push(link));
    expect(nav.navigationRef.navigate).not.toHaveBeenCalled();
    expect(useHandoffInboxStore.getState().pending).toEqual(link);

    // ログイン直後 (オンボーディング・保護者の判定を取得中) もまだ開かない
    setAuth({ onboardingCompleted: null, isGuardian: null });
    rerender(<HandoffLinkDispatcher />);
    expect(nav.navigationRef.navigate).not.toHaveBeenCalled();

    // オンボーディング中も開かない
    setAuth(ONBOARDING);
    rerender(<HandoffLinkDispatcher />);
    expect(nav.navigationRef.navigate).not.toHaveBeenCalled();
    expect(useHandoffInboxStore.getState().pending).toEqual(link);

    // MainStack に入ったら開く
    setAuth(READY);
    rerender(<HandoffLinkDispatcher />);
    expect(navigations()).toEqual([expected(link)]);
    expect(useHandoffInboxStore.getState().pending).toBeNull();
  });

  it("ナビゲーションの準備ができていなければ take しない", () => {
    nav.ready = false;
    render(<HandoffLinkDispatcher />);
    act(() => useHandoffInboxStore.getState().push(link));
    expect(nav.navigationRef.navigate).not.toHaveBeenCalled();
    expect(useHandoffInboxStore.getState().pending).toEqual(link);
  });

  it("同じリンクを 2 回開かない (再描画しても navigate は 1 回)", () => {
    const { rerender } = render(<HandoffLinkDispatcher />);
    act(() => useHandoffInboxStore.getState().push(link));
    rerender(<HandoffLinkDispatcher />);
    rerender(<HandoffLinkDispatcher />);
    expect(nav.navigationRef.navigate).toHaveBeenCalledTimes(1);
  });

  it("保護者アカウントでは開かずに案内を出し、保留を捨てる", () => {
    setAuth({ onboardingCompleted: true, isGuardian: true });
    render(<HandoffLinkDispatcher />);
    act(() => useHandoffInboxStore.getState().push(link));

    expect(nav.navigationRef.navigate).not.toHaveBeenCalled();
    expect(useHandoffInboxStore.getState().pending).toBeNull();
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    const texts = vi.mocked(Alert.alert).mock.calls[0]!.slice(0, 2).join("\n");
    expect(texts).toMatch(/保護者/);
  });

  it("HANDOFF_ROUTES にこの kind が無ければ開かずに捨てる (落ちない)", () => {
    const { [link.kind]: _removed, ...rest } = nav.routes;
    nav.routes = rest;
    render(<HandoffLinkDispatcher />);
    act(() => useHandoffInboxStore.getState().push(link));
    expect(nav.navigationRef.navigate).not.toHaveBeenCalled();
    expect(useHandoffInboxStore.getState().pending).toBeNull();
  });
});

describe("HandoffLinkDispatcher — 複数のリンク", () => {
  it.each([
    ["timer → scanner", TIMER, SCANNER],
    ["scanner → timer", SCANNER, TIMER],
  ])("開けない間に続けて届いたら後のものだけを開く (%s)", (_label, first, second) => {
    setAuth(LOGGED_OUT);
    const { rerender } = render(<HandoffLinkDispatcher />);
    act(() => {
      useHandoffInboxStore.getState().push(first);
      useHandoffInboxStore.getState().push(second);
    });
    setAuth(READY);
    rerender(<HandoffLinkDispatcher />);
    expect(navigations()).toEqual([expected(second)]);
  });

  it("開いた後に別の kind が届いたら、それも開く", () => {
    render(<HandoffLinkDispatcher />);
    act(() => useHandoffInboxStore.getState().push(TIMER));
    act(() => useHandoffInboxStore.getState().push(SCANNER));
    expect(navigations()).toEqual([expected(TIMER), expected(SCANNER)]);
  });
});
