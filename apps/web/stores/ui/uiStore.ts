// =============================================================================
// UI状態管理用Zustandストア
// =============================================================================

import { create } from "zustand";

/**
 * ヘッダーのお知らせから頼まれた、ダッシュボードのフォームを開く操作。
 * フォーム (エントリー・大会記録) はダッシュボードの中にあるので、ヘッダーはここに置くだけにして、
 * ダッシュボードが拾って開く (別のページにいるときは、ヘッダーがダッシュボードへ移ってから拾われる)
 */
export type NoticeAction =
  | { type: "entry"; competitionId: string }
  | { type: "record"; competitionId: string };

interface UIState {
  selectedDate: Date | null;
  calendarRefreshKey: number;
  pendingNoticeAction: NoticeAction | null;
}

interface UIActions {
  setSelectedDate: (date: Date | null) => void;
  refreshCalendar: () => void;
  requestNoticeAction: (action: NoticeAction) => void;
  clearNoticeAction: () => void;
  reset: () => void;
}

const initialState: UIState = {
  selectedDate: null,
  calendarRefreshKey: 0,
  pendingNoticeAction: null,
};

export const useUIStore = create<UIState & UIActions>()((set) => ({
  ...initialState,

  setSelectedDate: (date) => set({ selectedDate: date }),
  refreshCalendar: () => set((state) => ({ calendarRefreshKey: state.calendarRefreshKey + 1 })),
  requestNoticeAction: (action) => set({ pendingNoticeAction: action }),
  clearNoticeAction: () => set({ pendingNoticeAction: null }),
  reset: () => set(initialState),
}));
