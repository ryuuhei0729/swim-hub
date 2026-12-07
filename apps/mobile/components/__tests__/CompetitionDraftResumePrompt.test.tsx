// =============================================================================
// CompetitionDraftResumePrompt — 再起動時の「入力途中の記録があります。続きから入力しますか？」
// Sprint Contract timer-handoff §2 A8 / 成功条件 21・23 / v1.1 §7
//
//   - MainStack を出せる状態 (ログイン済み・オンボーディング完了・保護者でない) になって最初の 1 回だけ聞く
//   - その時点で処理待ちの timer-result リンクがあるときは聞かない (リンクの処理が復元を兼ねる)
//   - 有効な下書き (24 時間以内・同じユーザー) が無ければ聞かない
//   - 「続きから入力」で下書きから CompetitionTabForm を開く。「破棄する」で下書きを消す
// =============================================================================

import AsyncStorage from "@react-native-async-storage/async-storage";
import React from "react";
import { act, render, waitFor } from "@testing-library/react";
import { Alert, type AlertButton } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ja from "@apps/shared/messages/ja.json";
import { useAuth } from "@/contexts/AuthProvider";
import { buildAuthContext, type AuthContextOverrides } from "@/__tests__/helpers/authContext";
import { COMPETITION_FORM_DRAFT_KEY } from "@/lib/timerHandoff/competitionFormDraft";
import type { CompetitionFormDraftForm } from "@/lib/timerHandoff/competitionFormDraftForm";

vi.mock("@/contexts/AuthProvider");

import { CompetitionDraftResumePrompt } from "@/components/CompetitionDraftResumePrompt";

const REQUEST_ID = "3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b";
const HOUR = 60 * 60 * 1000;
const storage = new Map<string, string>();

const MAIN: AuthContextOverrides = { onboardingCompleted: true, isGuardian: false };

const FORM: CompetitionFormDraftForm = {
  competitionId: "comp-1",
  sourceRouteKey: "CompetitionTabForm-1",
  teamId: null,
  date: "2026-11-30",
  endDate: "",
  title: "冬季記録会",
  place: "",
  poolType: 0,
  competitionNote: "",
  entries: [{ draftId: "e1", styleId: "", entryTime: 0, entryTimeDisplayValue: "", note: "", isRelaying: false }],
  records: [
    {
      draftId: "r1",
      styleId: "2",
      time: 0,
      timeDisplayValue: "",
      isRelaying: false,
      splitTimes: [],
      note: "予選メモ",
      reactionTime: "",
      videoPath: null,
      videoThumbnailPath: null,
    },
  ],
  activeEntryIndex: 0,
  activeRecordIndex: 0,
  targetRecordDraftId: "r1",
};

function storeDraft(over: { userId?: string; savedAt?: string } = {}) {
  storage.set(
    COMPETITION_FORM_DRAFT_KEY,
    JSON.stringify({
      requestId: REQUEST_ID,
      userId: over.userId ?? "user-1",
      savedAt: over.savedAt ?? new Date(Date.now() - HOUR).toISOString(),
      form: FORM,
    }),
  );
}

function setAuth(overrides: AuthContextOverrides) {
  vi.mocked(useAuth).mockReturnValue(buildAuthContext(overrides));
}

const promptCalls = () =>
  vi.mocked(Alert.alert).mock.calls.filter((args) => args.includes(ja.timerHandoff.draft.resumePrompt));

function pressButton(label: string) {
  const buttons = (promptCalls()[0]?.[2] ?? []) as AlertButton[];
  const button = buttons.find((b) => b.text === label);
  if (!button?.onPress) throw new Error(`ボタン「${label}」がありません`);
  button.onPress();
}

/** 非同期の下書き読み込みを流し切る */
const flush = () => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
});

beforeEach(() => {
  storage.clear();
  vi.mocked(AsyncStorage.getItem).mockImplementation(async (key: string) => storage.get(key) ?? null);
  vi.mocked(AsyncStorage.setItem).mockImplementation(async (key: string, value: string) => {
    storage.set(key, value);
  });
  vi.mocked(AsyncStorage.removeItem).mockImplementation(async (key: string) => {
    storage.delete(key);
  });
  setAuth(MAIN);
});

describe("CompetitionDraftResumePrompt", () => {
  it("有効な下書きがあれば聞き、「続きから入力」で下書きの大会・日付と requestId で CompetitionTabForm を開く", async () => {
    storeDraft();
    const onResume = vi.fn();
    render(<CompetitionDraftResumePrompt hasPendingTimerResultLink={false} onResume={onResume} />);
    await waitFor(() => expect(promptCalls()).toHaveLength(1));

    pressButton(ja.timerHandoff.draft.resume);
    expect(onResume).toHaveBeenCalledWith(
      expect.objectContaining({
        competitionId: "comp-1",
        date: "2026-11-30",
        initialTab: "record",
        timerDraftRequestId: REQUEST_ID,
      }),
    );
    expect(onResume.mock.calls[0]![0].timerHandoffId).toBeUndefined();
  });

  it("「破棄する」で下書きを消す", async () => {
    storeDraft();
    render(<CompetitionDraftResumePrompt hasPendingTimerResultLink={false} onResume={vi.fn()} />);
    await waitFor(() => expect(promptCalls()).toHaveLength(1));
    pressButton(ja.timerHandoff.draft.discard);
    await waitFor(() => expect(storage.has(COMPETITION_FORM_DRAFT_KEY)).toBe(false));
  });

  it("処理待ちの timer-result リンクがあるときは聞かない", async () => {
    storeDraft();
    render(<CompetitionDraftResumePrompt hasPendingTimerResultLink onResume={vi.fn()} />);
    await flush();
    expect(promptCalls()).toHaveLength(0);
  });

  it.each([
    ["下書きが無い", () => {}],
    ["24 時間を過ぎた下書き", () => storeDraft({ savedAt: new Date(Date.now() - 25 * HOUR).toISOString() })],
    ["別のユーザーの下書き", () => storeDraft({ userId: "user-2" })],
  ])("%s なら聞かない", async (_label, arrange) => {
    arrange();
    render(<CompetitionDraftResumePrompt hasPendingTimerResultLink={false} onResume={vi.fn()} />);
    await flush();
    expect(promptCalls()).toHaveLength(0);
  });

  it.each([
    ["ログアウト中", { user: null, onboardingCompleted: null, isGuardian: null }],
    ["オンボーディング中", { onboardingCompleted: false, isGuardian: false }],
    ["保護者", { onboardingCompleted: true, isGuardian: true }],
    ["読み込み中", { ...MAIN, loading: true }],
  ] as const)("%s は聞かず、MainStack を出せるようになってから 1 回だけ聞く", async (_label, notReady) => {
    storeDraft();
    setAuth(notReady as AuthContextOverrides);
    const utils = render(<CompetitionDraftResumePrompt hasPendingTimerResultLink={false} onResume={vi.fn()} />);
    await flush();
    expect(promptCalls()).toHaveLength(0);

    setAuth(MAIN);
    utils.rerender(<CompetitionDraftResumePrompt hasPendingTimerResultLink={false} onResume={vi.fn()} />);
    await waitFor(() => expect(promptCalls()).toHaveLength(1));

    utils.rerender(<CompetitionDraftResumePrompt hasPendingTimerResultLink={false} onResume={vi.fn()} />);
    await flush();
    expect(promptCalls()).toHaveLength(1);
  });
});
