// =============================================================================
// HandoffLinkDispatcher × timer-result (Sprint Contract timer-handoff §2 A1 / 成功条件 11)
//
//   - ログアウト中・オンボーディング中・アカウント確認中に届いた timer-result のリンクは保留され、
//     MainStack を出せる状態 (ログイン済み・オンボーディング完了・保護者でない) になってから開く
//   - 保護者アカウントでは開かずに案内を出し、リンクは捨てる
//
// Dispatcher の汎用の挙動 (navigationRef.isReady() 待ちなど) は scanner 連携側のテストが持つ。
// ここでは navigationRef は常に ready とし、認証状態の変化だけを動かす。
// 行き先は HANDOFF_ROUTES["timer-result"] の実物をそのまま使う (handoffRoutes.timerResult.test.ts で固定)。
// =============================================================================

import React from "react";
import { act, render } from "@testing-library/react";
import { Alert } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAuth } from "@/contexts/AuthProvider";
import { buildAuthContext, type AuthContextOverrides } from "@/__tests__/helpers/authContext";

const h = vi.hoisted(() => ({ navigate: vi.fn() }));

vi.mock("@/contexts/AuthProvider");
vi.mock("@/navigation/navigationRef", () => ({
  navigationRef: {
    isReady: () => true,
    navigate: h.navigate,
  },
}));

import { HandoffLinkDispatcher } from "@/components/HandoffLinkDispatcher";
import { useHandoffInboxStore } from "@/stores/handoffInboxStore";

const ID = "3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b";
const LINK = { kind: "timer-result" as const, id: ID };

const LOGGED_OUT: AuthContextOverrides = { user: null, onboardingCompleted: null, isGuardian: null };
const ONBOARDING: AuthContextOverrides = { onboardingCompleted: false, isGuardian: false };
const CHECKING: AuthContextOverrides = { onboardingCompleted: true, isGuardian: null };
const MAIN: AuthContextOverrides = { onboardingCompleted: true, isGuardian: false };
const GUARDIAN: AuthContextOverrides = { onboardingCompleted: true, isGuardian: true };

function setAuth(overrides: AuthContextOverrides) {
  vi.mocked(useAuth).mockReturnValue(buildAuthContext(overrides));
}

function pushLink() {
  act(() => {
    useHandoffInboxStore.getState().push(LINK);
  });
}

beforeEach(() => {
  useHandoffInboxStore.getState().take();
  setAuth(MAIN);
});

describe("HandoffLinkDispatcher — timer-result の保留", () => {
  it.each([
    ["ログアウト中", LOGGED_OUT],
    ["オンボーディング中", ONBOARDING],
    ["保護者かどうか確認中", CHECKING],
    ["認証の読み込み中", { ...MAIN, loading: true }],
  ])("%s に届いたリンクは開かずに保留し、MainStack を出せるようになってから開く", (_label, pending) => {
    setAuth(pending);
    pushLink();
    const utils = render(<HandoffLinkDispatcher />);

    expect(h.navigate).not.toHaveBeenCalled();
    expect(useHandoffInboxStore.getState().pending).toEqual(LINK);

    setAuth(MAIN);
    utils.rerender(<HandoffLinkDispatcher />);

    expect(h.navigate).toHaveBeenCalledTimes(1);
    expect(h.navigate).toHaveBeenCalledWith("TimerResultCompetitionSelect", { handoffId: ID });
    expect(useHandoffInboxStore.getState().pending).toBeNull();
  });

  it("MainStack を表示中に届いたリンクはすぐ開く", () => {
    render(<HandoffLinkDispatcher />);
    expect(h.navigate).not.toHaveBeenCalled();
    pushLink();
    expect(h.navigate).toHaveBeenCalledWith("TimerResultCompetitionSelect", { handoffId: ID });
  });
});

describe("HandoffLinkDispatcher — 保護者アカウント", () => {
  it("保護者は開かずに案内を出し、リンクを捨てる (後で保護者でなくなっても開かない)", () => {
    setAuth(GUARDIAN);
    pushLink();
    const utils = render(<HandoffLinkDispatcher />);

    expect(h.navigate).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect(useHandoffInboxStore.getState().pending).toBeNull();

    setAuth(MAIN);
    utils.rerender(<HandoffLinkDispatcher />);
    expect(h.navigate).not.toHaveBeenCalled();
  });
});
