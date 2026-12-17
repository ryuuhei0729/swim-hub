// =============================================================================
// practiceTabFormScreenHarness.tsx
// 練習タブ統合フォーム (PracticeTabFormScreen) を render するテストの共通モック。
// QA (Evaluator) が所有するテスト支援コード。
//
// 既存の PracticeTabFormScreen.*.test.tsx (9 本) は同じモック一式をそれぞれ持っている
// (このハーネスより前に書かれた)。新しく書くテストはこのハーネスを使う。既存分の移行は別作業 (QA の報告に記載)。
//
// このファイルを import するだけで、下記モジュールが vi.mock される。値は `harness` を書き換える。
//
//   react-native                      Dimensions / Keyboard / KeyboardAvoidingView → View。
//                                     TextInput は onChangeText を DOM の onChange に結線し、editable=false を disabled にする
//   @react-navigation/native          useRoute (harness.routeParams) / useNavigation (navigate / goBack / replace /
//                                     setOptions / addListener) / usePreventRemove (引数を preventRemoveArgs に記録)。
//                                     addListener は harness.navigationListeners に登録し、emitNavigationEvent("focus") で呼べる
//                                     (タイム入力画面から戻ったときの usePracticeTimeStore の反映を試すため)
//   @/contexts/AuthProvider           supabase (harness.supabase) / user / subscription / getAccessToken
//   @/providers/ToastProvider         useToast → harness.toast
//   @apps/shared/hooks/queries/teams  useTeamMembersQuery → harness.teamMembers
//   @apps/shared/hooks/queries/practices      練習・ログの作成/更新 (harness.createPractice など) とタグ
//   @apps/shared/hooks/queries/user           プロフィール (harness.profile)
//   @apps/shared/hooks/queries/practiceLogTemplates  一覧・件数は harness.templates、作成は harness.createTemplate
//   @apps/shared/api/practices        PracticeAPI (getTeamScopedPracticeById / replacePracticeTimes など harness の関数)
//   @apps/shared/utils/milestoneJudgment      runMilestoneJudgment は何もしない
//   @/hooks/useIOSCalendarSync        何もしない
//   @/utils/imageUpload               画像の解決・アップロードは harness の関数
//   ImageUploader                     harness.imageUploaderActions のボタンだけを描画する (押すと onImagesChange を呼ぶ)。
//                                     既定は空 (何も描画しない)。画像は Premium のときだけ出る (canUploadImage)
//   VideoUploader / PremiumBadge / DatePickerField  描画しない
//
// 🚨 テストファイル側で上記モジュールを vi.mock し直してはいけない (巻き上げで先に登録され、
//    このファイルの import 時に上書きされて黙って無効になる)。挙動を変えたいときは harness に項目を足す。
// harness の値はファイル内で持ち越される。各ファイルの beforeEach で resetPracticeTabFormHarness() を呼ぶ。
// =============================================================================

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { expect, vi } from "vitest";

const harness = vi.hoisted(() => ({
  routeParams: {} as Record<string, unknown>,
  navigate: vi.fn(),
  goBack: vi.fn(),
  replace: vi.fn(),
  setOptions: vi.fn(),
  preventRemoveArgs: [] as boolean[],
  navigationListeners: new Map<string, Set<() => void>>(),
  supabase: null as unknown,
  userId: "user-1",
  subscription: null as unknown,
  getAccessToken: vi.fn(async () => "test-access-token" as string | null),
  toast: { show: vi.fn(), success: vi.fn(), error: vi.fn() },
  teamMembers: [] as Array<{ user_id: string; role: string }>,
  profile: { id: "user-1", name: "山田太郎" } as unknown,
  createPractice: vi.fn(),
  updatePractice: vi.fn(),
  createLog: vi.fn(),
  updateLog: vi.fn(),
  getTeamScopedPracticeById: vi.fn(),
  replacePracticeTimes: vi.fn(),
  deletePracticeLog: vi.fn(),
  getUniquePlaces: vi.fn(),
  resolveGalleryImages: vi.fn(),
  uploadImagesViaApi: vi.fn(),
  deleteImagesViaApi: vi.fn(),
  templates: [] as unknown[],
  createTemplate: vi.fn(),
  /** ImageUploader の代わりに描画するボタン。押すと onImagesChange(newFiles, deletedIds) を呼ぶ */
  imageUploaderActions: [] as Array<{ label: string; newFiles: unknown[]; deletedIds: string[] }>,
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
      editable,
      ...props
    }: { onChangeText?: (text: string) => void; value?: string; editable?: boolean } & Record<string, unknown>) =>
      React.createElement("input", {
        type: "text",
        ...props,
        value,
        disabled: editable === false,
        onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChangeText?.(e.target.value),
      }),
  };
});

vi.mock("@react-navigation/native", () => ({
  useRoute: () => ({ params: harness.routeParams }),
  useNavigation: () => ({
    navigate: harness.navigate,
    goBack: harness.goBack,
    replace: harness.replace,
    setOptions: harness.setOptions,
    addListener: (event: string, callback: () => void) => {
      const set = harness.navigationListeners.get(event) ?? new Set<() => void>();
      set.add(callback);
      harness.navigationListeners.set(event, set);
      return () => {
        set.delete(callback);
      };
    },
  }),
  usePreventRemove: (prevent: boolean) => {
    harness.preventRemoveArgs.push(prevent);
  },
  useFocusEffect: () => {},
}));

vi.mock("@/contexts/AuthProvider", () => ({
  useAuth: () => ({
    supabase: harness.supabase,
    user: { id: harness.userId },
    subscription: harness.subscription,
    getAccessToken: harness.getAccessToken,
  }),
}));

vi.mock("@/providers/ToastProvider", () => ({
  useToast: () => harness.toast,
  ToastProvider: ({ children }: { children?: React.ReactNode }) => children,
}));

vi.mock("@apps/shared/hooks/queries/teams", () => ({
  useTeamMembersQuery: () => ({ data: harness.teamMembers, isLoading: false, isError: false, refetch: vi.fn() }),
}));

vi.mock("@apps/shared/hooks/queries/practices", () => ({
  usePracticesQuery: () => ({ data: [], isLoading: false }),
  usePracticeTagsQuery: () => ({ data: [], isLoading: false }),
  useCreatePracticeTagMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdatePracticeTagMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeletePracticeTagMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreatePracticeMutation: () => ({ mutateAsync: harness.createPractice, isPending: false }),
  useUpdatePracticeMutation: () => ({ mutateAsync: harness.updatePractice, isPending: false }),
  useCreatePracticeLogMutation: () => ({ mutateAsync: harness.createLog, isPending: false }),
  useUpdatePracticeLogMutation: () => ({ mutateAsync: harness.updateLog, isPending: false }),
}));

vi.mock("@apps/shared/hooks/queries/user", () => ({
  useUserQuery: () => ({
    profile: harness.profile,
    teams: [],
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
}));

vi.mock("@apps/shared/hooks/queries/practiceLogTemplates", () => ({
  usePracticeLogTemplatesQuery: () => ({ data: harness.templates, isLoading: false }),
  usePracticeLogTemplateCountQuery: () => ({ data: harness.templates.length, isLoading: false }),
  useUsePracticeLogTemplateMutation: () => ({ mutateAsync: vi.fn(), mutate: vi.fn(), isPending: false }),
  useCreatePracticeLogTemplateMutation: () => ({ mutateAsync: harness.createTemplate, isPending: false }),
}));

vi.mock("@apps/shared/api/practices", () => ({
  PracticeAPI: class {
    getPracticeById = vi.fn();
    getTeamScopedPracticeById = harness.getTeamScopedPracticeById;
    getUniquePlaces = harness.getUniquePlaces;
    deletePracticeLog = harness.deletePracticeLog;
    replacePracticeTimes = harness.replacePracticeTimes;
  },
}));

vi.mock("@apps/shared/utils/milestoneJudgment", () => ({
  runMilestoneJudgment: vi.fn(async () => undefined),
}));

vi.mock("@/hooks/useIOSCalendarSync", () => ({
  useIOSCalendarSync: () => ({ syncPractice: vi.fn(), syncCompetition: vi.fn() }),
}));

vi.mock("@/utils/imageUpload", async () => {
  const actual = await vi.importActual<typeof import("@/utils/imageUpload")>("@/utils/imageUpload");
  return {
    ...actual,
    resolveGalleryImages: harness.resolveGalleryImages,
    uploadImagesViaApi: harness.uploadImagesViaApi,
    deleteImagesViaApi: harness.deleteImagesViaApi,
  };
});

vi.mock("@/components/shared/ImageUploader", () => ({
  ImageUploader: ({
    onImagesChange,
  }: {
    onImagesChange: (newFiles: unknown[], deletedIds: string[]) => void;
  }) => (
    <>
      {harness.imageUploaderActions.map((action) => (
        <button key={action.label} onClick={() => onImagesChange(action.newFiles, action.deletedIds)}>
          {action.label}
        </button>
      ))}
    </>
  ),
}));
vi.mock("@/components/shared/VideoUploader", () => ({ VideoUploader: () => null }));
vi.mock("@/components/shared/PremiumBadge", () => ({ PremiumBadge: () => null }));
vi.mock("@/components/ui/DatePickerField", () => ({ DatePickerField: () => null }));

import { PracticeTabFormScreen } from "../PracticeTabFormScreen";

export { harness };

/** 保存ボタン (testID="practice-tab-form-save") */
export function saveButton(): HTMLElement {
  const el = document.querySelector('[testid="practice-tab-form-save"], [testID="practice-tab-form-save"]');
  if (!el) throw new Error("保存ボタン (practice-tab-form-save) が見つからない");
  return el as HTMLElement;
}

/** 画面を描画し、保存ボタンが出る (初期化完了) まで待つ */
export async function renderPracticeTabFormScreen() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <PracticeTabFormScreen />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(saveButton()).toBeTruthy());
  return { ...result, screen };
}

/** addListener で登録された navigation のイベント (例: "focus") を呼ぶ */
export function emitNavigationEvent(event: string) {
  for (const callback of harness.navigationListeners.get(event) ?? []) callback();
}

/** harness を既定値に戻す (各ファイルの beforeEach で呼ぶ) */
export function resetPracticeTabFormHarness() {
  harness.routeParams = {};
  harness.preventRemoveArgs.length = 0;
  harness.navigationListeners.clear();
  harness.userId = "user-1";
  harness.subscription = null;
  harness.teamMembers = [];
  harness.profile = { id: "user-1", name: "山田太郎" };
  harness.getAccessToken.mockResolvedValue("test-access-token");
  harness.createPractice.mockImplementation(async (input: { id?: string }) => ({ id: input.id ?? "practice-new" }));
  harness.updatePractice.mockImplementation(async (input: { id: string }) => ({ id: input.id }));
  harness.createLog.mockImplementation(async (input: { id: string }) => ({ id: input.id }));
  harness.updateLog.mockImplementation(async (input: { id: string }) => ({ id: input.id }));
  harness.getTeamScopedPracticeById.mockResolvedValue(null);
  harness.replacePracticeTimes.mockResolvedValue(undefined);
  harness.deletePracticeLog.mockResolvedValue(undefined);
  harness.getUniquePlaces.mockResolvedValue([]);
  harness.resolveGalleryImages.mockResolvedValue([]);
  harness.uploadImagesViaApi.mockResolvedValue([]);
  harness.deleteImagesViaApi.mockResolvedValue(undefined);
  harness.templates = [];
  harness.createTemplate.mockReset().mockResolvedValue({ id: "template-new" });
  harness.imageUploaderActions = [];
}
