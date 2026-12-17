// =============================================================================
// teamPracticeLogBulkScreenHarness.tsx
// チーム練習ログの一括入力画面 (TeamPracticeLogBulkFormScreen) を render するテストの共通モック。
// QA (Evaluator) が所有するテスト支援コード。
//
// 既存の TeamPracticeLogBulkFormScreen.{uiParity,discardGuard,tagModalRace}.test.tsx は同じモック一式を
// それぞれ持っている (このハーネスより前に書かれた)。新しく書くテストはこのハーネスを使う。
// 既存 3 本の移行は別作業 (QA の報告に記載)。
//
// このファイルを import するだけで、下記モジュールが vi.mock される。値は `harness` を書き換える。
//
//   react-native                      Dimensions / Keyboard / KeyboardAvoidingView → View。
//                                     TextInput は onChangeText を DOM の onChange に結線する
//   react-native-safe-area-context    insets 0
//   @react-navigation/native          useRoute (harness.routeParams) / useNavigation
//                                     (navigate / goBack / replace / dispatch / addListener) / usePreventRemove
//   @/contexts/AuthProvider           supabase (harness.supabase) / subscription / user / getAccessToken
//   @/providers/ToastProvider         useToast → harness.toast (success / error / show を記録)
//   @apps/shared/hooks/queries/teams  useTeamsQuery → harness.members
//   @apps/shared/hooks/queries/practices        タグの取得・作成・更新・削除
//   @apps/shared/hooks/queries/practiceLogTemplates  テンプレート (空)
//   expo-crypto                       randomUUID は連番の UUID (harness.uuidSeq。新しいログの id が全部同じにならないように)
//   @/components/shared/VideoUploader / ImageUploader  描画しない
//   @/components/teams/MemberSelectModal  描画は visible のときだけの stub。props を harness.memberSelectProps に記録する。
//                                     stub のボタン「stub-member-confirm」で harness.memberIdsToConfirm を onConfirm に渡し、
//                                     「stub-member-cancel」で onCancel を呼ぶ。候補 (members) は data-candidates に user_id を並べる
//   @/components/teams/TimesheetScanModal 描画は visible のときだけの stub。props を harness.scanModalProps に記録する。
//                                     stub のボタン「stub-scan-apply」で harness.scanDraftsToApply を onApply に渡し、
//                                     「stub-scan-close」で onClose を呼ぶ
//
// 🚨 テストファイル側で上記モジュールを vi.mock し直してはいけない (巻き上げで先に登録され、
//    このファイルの import 時に上書きされて黙って無効になる)。挙動を変えたいときは harness に項目を足す。
// harness の値はファイル内で持ち越される。各ファイルの beforeEach で前提にする値を明示的に設定すること。
// =============================================================================

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { expect, vi } from "vitest";
import type { ScanMenuDraft } from "@apps/shared/utils/timesheetScan";

export interface ScanModalProps {
  visible: boolean;
  initialResult?: unknown;
  onApply: (drafts: ScanMenuDraft[]) => void;
  onClose: () => void;
}

const harness = vi.hoisted(() => ({
  routeParams: { practiceId: "practice-1", teamId: "team-1" } as Record<string, unknown>,
  navigate: vi.fn(),
  goBack: vi.fn(),
  replace: vi.fn(),
  dispatch: vi.fn(),
  /** 未設定のまま render すると useAuth().supabase が null になり落ちる */
  supabase: null as unknown,
  subscription: null as unknown,
  userId: "admin-1",
  getAccessToken: vi.fn(async () => null as string | null),
  members: [] as Array<{ user_id: string; role: string; is_swimmer?: boolean; users: { name: string } }>,
  toast: { show: vi.fn(), success: vi.fn(), error: vi.fn() },
  /** TimesheetScanModal の stub に渡った props (描画ごと) */
  scanModalProps: [] as Array<{
    visible: boolean;
    initialResult?: unknown;
    onApply: (drafts: unknown[]) => void;
    onClose: () => void;
  }>,
  /** stub の「stub-scan-apply」で onApply に渡す drafts */
  scanDraftsToApply: [] as unknown[],
  /** MemberSelectModal の stub に渡った props (描画ごと) */
  memberSelectProps: [] as Array<{
    visible: boolean;
    members: Array<{ user_id: string }>;
    selectedUserIds: string[];
    onConfirm: (userIds: string[]) => void;
    onCancel: () => void;
  }>,
  /** stub の「stub-member-confirm」で onConfirm に渡す user_id */
  memberIdsToConfirm: [] as string[],
  /** expo-crypto の randomUUID が返した回数 */
  uuidSeq: 0,
}));

vi.mock("expo-crypto", () => ({
  randomUUID: () => `00000000-0000-4000-8000-${(++harness.uuidSeq).toString(16).padStart(12, "0")}`,
  digestStringAsync: vi.fn(async () => "mock-digest"),
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  getRandomValues: <T,>(array: T): T => array,
}));

vi.mock("react-native", async (importOriginal) => {
  const original = await importOriginal<typeof import("react-native")>();
  return {
    ...original,
    Dimensions: {
      get: vi.fn(() => ({ width: 375, height: 812 })),
      addEventListener: vi.fn(() => ({ remove: vi.fn() })),
    },
    Keyboard: { dismiss: vi.fn() },
    KeyboardAvoidingView: original.View,
    TextInput: ({
      onChangeText,
      value,
      ...props
    }: { onChangeText?: (text: string) => void; value?: string } & Record<string, unknown>) =>
      React.createElement("input", {
        type: "text",
        ...props,
        value,
        onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChangeText?.(e.target.value),
      }),
  };
});

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  initialWindowMetrics: null,
  SafeAreaProvider: ({ children }: { children?: React.ReactNode }) => children,
  SafeAreaView: ({ children, ...props }: { children?: React.ReactNode } & Record<string, unknown>) =>
    React.createElement("div", props, children),
}));

vi.mock("@react-navigation/native", () => ({
  useRoute: () => ({ params: harness.routeParams }),
  useNavigation: () => ({
    navigate: harness.navigate,
    goBack: harness.goBack,
    replace: harness.replace,
    dispatch: harness.dispatch,
    addListener: () => () => {},
    setOptions: vi.fn(),
  }),
  usePreventRemove: () => {},
  useFocusEffect: () => {},
}));

vi.mock("@/contexts/AuthProvider", () => ({
  useAuth: () => ({
    supabase: harness.supabase,
    subscription: harness.subscription,
    user: { id: harness.userId },
    getAccessToken: harness.getAccessToken,
  }),
}));

vi.mock("@/providers/ToastProvider", () => ({
  useToast: () => harness.toast,
  ToastProvider: ({ children }: { children?: React.ReactNode }) => children,
}));

vi.mock("@apps/shared/hooks/queries/teams", () => ({
  useTeamsQuery: () => ({ members: harness.members, isLoading: false }),
}));

vi.mock("@apps/shared/hooks/queries/practices", () => ({
  usePracticeTagsQuery: () => ({ data: [], isLoading: false }),
  useCreatePracticeTagMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdatePracticeTagMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeletePracticeTagMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

vi.mock("@apps/shared/hooks/queries/practiceLogTemplates", () => ({
  usePracticeLogTemplatesQuery: () => ({ data: [], isLoading: false, isError: false, refetch: vi.fn() }),
  useUsePracticeLogTemplateMutation: () => ({ mutate: vi.fn() }),
}));

vi.mock("@/components/shared/VideoUploader", () => ({ VideoUploader: () => null }));
vi.mock("@/components/shared/ImageUploader", () => ({ ImageUploader: () => null }));
vi.mock("@/components/teams/MemberSelectModal", () => ({
  MemberSelectModal: (props: (typeof harness.memberSelectProps)[number]) => {
    harness.memberSelectProps.push(props);
    if (!props.visible) return null;
    return React.createElement(
      "div",
      { "data-testid": "member-select-stub", "data-candidates": props.members.map((m) => m.user_id).join(",") },
      React.createElement(
        "button",
        { type: "button", onClick: () => props.onConfirm([...harness.memberIdsToConfirm]) },
        "stub-member-confirm",
      ),
      React.createElement("button", { type: "button", onClick: () => props.onCancel() }, "stub-member-cancel"),
    );
  },
}));

vi.mock("@/components/teams/TimesheetScanModal", () => ({
  TimesheetScanModal: (props: ScanModalProps) => {
    harness.scanModalProps.push(props as (typeof harness.scanModalProps)[number]);
    if (!props.visible) return null;
    return React.createElement(
      "div",
      { "data-testid": "scan-modal-stub" },
      React.createElement(
        "button",
        { type: "button", onClick: () => props.onApply(harness.scanDraftsToApply as ScanMenuDraft[]) },
        "stub-scan-apply",
      ),
      React.createElement("button", { type: "button", onClick: () => props.onClose() }, "stub-scan-close"),
    );
  },
}));

import { TeamPracticeLogBulkFormScreen } from "../TeamPracticeLogBulkFormScreen";

export { harness };

/** 最後に描画された TimesheetScanModal の props */
export function latestScanModalProps() {
  return harness.scanModalProps[harness.scanModalProps.length - 1];
}

/** 画面を描画し、保存ボタンが出る (権限ゲート通過 + 初期ロード完了) まで待つ */
export async function renderTeamPracticeLogBulkScreen() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <TeamPracticeLogBulkFormScreen />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.getByText("チーム練習ログを保存")).toBeTruthy());
  return result;
}

/** harness を既定値に戻す (各ファイルの beforeEach で呼ぶ) */
export function resetTeamPracticeLogBulkHarness() {
  harness.routeParams = { practiceId: "practice-1", teamId: "team-1" };
  harness.subscription = null;
  harness.userId = "admin-1";
  harness.members = [
    { user_id: "admin-1", role: "admin", users: { name: "管理者太郎" } },
    { user_id: "member-1", role: "member", users: { name: "部員次郎" } },
    { user_id: "member-2", role: "member", users: { name: "部員三郎" } },
  ];
  harness.scanModalProps.length = 0;
  harness.scanDraftsToApply = [];
  harness.memberSelectProps.length = 0;
  harness.memberIdsToConfirm = [];
  harness.uuidSeq = 0;
}

/** 最後に描画された MemberSelectModal の props */
export function latestMemberSelectProps() {
  return harness.memberSelectProps[harness.memberSelectProps.length - 1];
}
