// =============================================================================
// 練習用統合Zustandストア (Form)
// 一覧の並べ替え・絞り込みの状態は 2026-12-06 に廃止した (一覧は mobile と同じくタグのボタンだけで、
// 選んだタグは PracticeClient が持つ)
// =============================================================================

import { create } from "zustand";
import type { PracticeTag } from "@apps/shared/types";
import type { EditingData, PracticeTabId } from "../types";

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

interface PracticeFormState {
  // タブモーダル状態
  isOpen: boolean;
  activeTab: PracticeTabId;
  /** 編集時の既存練習ID（新規作成完了後も内部的に保持: 子INSERT失敗時の再送信で親重複INSERT防止）*/
  editingPracticeId: string | null;

  // 後方互換: 旧来のオープン状態（TeamPracticeForm 等の旧経路が参照）
  isBasicFormOpen: boolean;

  // データ
  selectedDate: Date | null;
  editingData: EditingData | null;
  availableTags: PracticeTag[];

  // UI状態
  isLoading: boolean;
}

interface PracticeFormActions {
  // タブモーダル操作
  openTabModal: (date?: Date, editData?: EditingData, tab?: PracticeTabId) => void;
  closeTabModal: () => void;
  setActiveTab: (tab: PracticeTabId) => void;
  setEditingPracticeId: (id: string | null) => void;

  // 後方互換: 旧来のモーダル操作（TeamPracticeForm 等の旧経路が参照）
  openBasicForm: (date?: Date, editData?: EditingData) => void;
  closeBasicForm: () => void;
  closeAll: () => void;

  // データ操作
  setSelectedDate: (date: Date | null) => void;
  setEditingData: (data: EditingData | null) => void;
  setAvailableTags: (tags: PracticeTag[] | ((prev: PracticeTag[]) => PracticeTag[])) => void;
  setLoading: (loading: boolean) => void;

  // フォームリセット
  resetForm: () => void;
}

type PracticeState = PracticeFormState;
type PracticeActions = PracticeFormActions & {
    reset: () => void;
  };

// -----------------------------------------------------------------------------
// Initial State
// -----------------------------------------------------------------------------

const initialFormState: PracticeFormState = {
  isOpen: false,
  activeTab: "practice",
  editingPracticeId: null,
  isBasicFormOpen: false,
  selectedDate: null,
  editingData: null,
  availableTags: [],
  isLoading: false,
};

const initialState: PracticeState = {
  ...initialFormState,
};

// -----------------------------------------------------------------------------
// Store
// -----------------------------------------------------------------------------

export const usePracticeStore = create<PracticeState & PracticeActions>()((set) => ({
  ...initialState,

  // ---------------------------------------------------------------------------
  // タブモーダル操作
  // ---------------------------------------------------------------------------
  openTabModal: (date, editData, tab = "practice") => {
    set({
      isOpen: true,
      activeTab: tab,
      editingPracticeId: editData?.id || null,
      selectedDate: date || null,
      editingData: editData || null,
      // 後方互換フィールドも更新
      isBasicFormOpen: false,
    });
  },

  closeTabModal: () => {
    set({
      isOpen: false,
      activeTab: "practice",
      editingPracticeId: null,
      selectedDate: null,
      editingData: null,
    });
  },

  setActiveTab: (tab) => set({ activeTab: tab }),

  setEditingPracticeId: (id) => set({ editingPracticeId: id }),

  // ---------------------------------------------------------------------------
  // 後方互換: 旧来のモーダル操作
  // ---------------------------------------------------------------------------
  openBasicForm: (date, editData) => {
    set({
      isBasicFormOpen: true,
      selectedDate: date || null,
      editingData: editData || null,
    });
  },

  closeBasicForm: () => {
    set({
      isBasicFormOpen: false,
      selectedDate: null,
      editingData: null,
    });
  },

  closeAll: () => {
    set({
      isOpen: false,
      activeTab: "practice",
      editingPracticeId: null,
      isBasicFormOpen: false,
      selectedDate: null,
      editingData: null,
    });
  },

  // ---------------------------------------------------------------------------
  // データ操作
  // ---------------------------------------------------------------------------
  setSelectedDate: (date) => set({ selectedDate: date }),
  setEditingData: (data) => set({ editingData: data }),
  setAvailableTags: (tags) =>
    set((state) => ({
      availableTags: typeof tags === "function" ? tags(state.availableTags) : tags,
    })),
  setLoading: (loading) => set({ isLoading: loading }),

  resetForm: () => set(initialFormState),

  // ---------------------------------------------------------------------------
  // 全体リセット
  // ---------------------------------------------------------------------------
  reset: () => set(initialState),
}));
