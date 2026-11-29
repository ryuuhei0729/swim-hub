"use client";

// =============================================================================
// チームのカレンダー型一括登録の入力中の内容 (swimhub-tasks #113)
// =============================================================================
// 入力はチームごとにメモリ上に持つ (localStorage には保存しない)。コンポーネントの state だと、
// 入力方式のタブ (ファイル取込・手動入力) へ切り替えたとき・一括登録の画面を閉じたとき・
// チーム画面の別のタブへ移ったとき・ブラウザの「戻る」でアンマウントされ、確認なしで消えていた。
// 再読み込み・タブを閉じるときは CalendarBulkRegisterForm の beforeunload で確認する。
// 登録に成功した側の入力は CalendarBulkRegisterForm が消す。ログアウトで reset する。

import { useCallback } from "react";
import { create } from "zustand";
import { startOfMonth } from "date-fns";
import {
  EMPTY_PRACTICE_FIELDS,
  type CompetitionDraft,
  type PracticeFields,
} from "@apps/shared/utils/bulkRegisterCalendar";

export interface CalendarBulkRegisterDraft {
  mode: "practice" | "competition";
  month: Date;
  selectedDates: string[];
  common: PracticeFields;
  overrides: Record<string, PracticeFields>;
  drafts: CompetitionDraft[];
}

export function emptyCalendarBulkRegisterDraft(): CalendarBulkRegisterDraft {
  return {
    mode: "practice",
    month: startOfMonth(new Date()),
    selectedDates: [],
    common: EMPTY_PRACTICE_FIELDS,
    overrides: {},
    drafts: [],
  };
}

/** 登録していない入力があるか (選んだ練習日・共通の入力・追加予定の大会) */
export function hasCalendarBulkRegisterInput(draft: CalendarBulkRegisterDraft): boolean {
  return (
    draft.selectedDates.length > 0 ||
    draft.drafts.length > 0 ||
    !!draft.common.title.trim() ||
    !!draft.common.place.trim() ||
    !!draft.common.note.trim()
  );
}

interface BulkRegisterDraftState {
  byTeam: Record<string, CalendarBulkRegisterDraft>;
  update: (
    teamId: string,
    patch: (draft: CalendarBulkRegisterDraft) => Partial<CalendarBulkRegisterDraft>,
  ) => void;
  /** ログアウト時 (別のユーザーへ持ち越さない) */
  reset: () => void;
}

export const useBulkRegisterDraftStore = create<BulkRegisterDraftState>()((set) => ({
  byTeam: {},
  update: (teamId, patch) =>
    set((state) => {
      const current = state.byTeam[teamId] ?? emptyCalendarBulkRegisterDraft();
      return { byTeam: { ...state.byTeam, [teamId]: { ...current, ...patch(current) } } };
    }),
  reset: () => set({ byTeam: {} }),
}));

type SetStateAction<T> = T | ((prev: T) => T);

/**
 * 入力中の内容の 1 項目を useState と同じ形 ([値, setter]) で使う。
 * まだ何も入れていないチームは空の入力 (今月・練習) から始まる
 */
export function useCalendarBulkRegisterDraftField<K extends keyof CalendarBulkRegisterDraft>(
  teamId: string,
  key: K,
): [CalendarBulkRegisterDraft[K], (action: SetStateAction<CalendarBulkRegisterDraft[K]>) => void] {
  const value = useBulkRegisterDraftStore((state) => state.byTeam[teamId]?.[key]);
  const update = useBulkRegisterDraftStore((state) => state.update);
  const setValue = useCallback(
    (action: SetStateAction<CalendarBulkRegisterDraft[K]>) =>
      update(teamId, (draft) => ({
        [key]:
          typeof action === "function"
            ? (action as (prev: CalendarBulkRegisterDraft[K]) => CalendarBulkRegisterDraft[K])(
                draft[key],
              )
            : action,
      })),
    [update, teamId, key],
  );
  // 未作成のチームは空の入力。描画のたびに新しい値を作らないよう、既定値は項目ごとに固定する
  return [value ?? (DEFAULTS[key] as CalendarBulkRegisterDraft[K]), setValue];
}

const DEFAULT_DRAFT = emptyCalendarBulkRegisterDraft();
const DEFAULTS: { [K in keyof CalendarBulkRegisterDraft]: CalendarBulkRegisterDraft[K] } = {
  ...DEFAULT_DRAFT,
  // 今月は描画のたびに求める (日付をまたいで開いたままでも今月から始まるように)
  get month() {
    return startOfMonth(new Date());
  },
};
