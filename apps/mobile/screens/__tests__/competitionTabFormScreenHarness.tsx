// =============================================================================
// competitionTabFormScreenHarness.tsx
// CompetitionTabFormScreen を render するテストの共通モック。QA (Evaluator) が所有するテスト支援コード。
// =============================================================================
//
// 既存の CompetitionTabFormScreen.*.test.tsx (10 本) は同じモック一式をファイルごとにコピーしている。
// SwimHub Timer の受け渡し (timer-handoff) のテストを足すにあたり、11 本目のコピーを作らずにここへ切り出した。
// 既存の 10 本の移行は別作業 (このハーネスを使うのは今のところ timerHandoff のテストだけ)。
//
// このファイルを import するだけで、下記モジュールが vi.mock される。
// 画面ごとに差し替えたい値は `harness` のプロパティを書き換える (setAuth / reset 関数も使う)。
//
//   react-native                        TextInput を DOM の input に結線 (onChangeText / onBlur / placeholder)、
//                                       KeyboardAvoidingView、Linking.openURL (harness.openURL)
//   @react-navigation/native            useRoute (harness.routeKey / harness.routeParams) / useNavigation (harness.navigation。
//                                       addListener の listener は harness.navigationListeners) /
//                                       usePreventRemove (何もしない)
//   @/contexts/AuthProvider             useAuth → harness.auth (setAuth で差し替える。参照は固定)。
//                                       refreshSubscription は harness.refreshSubscription
//   @/providers/ToastProvider           useToast → harness.toast
//   @apps/shared/hooks/queries/records  各 mutation (harness.createRecord など) / useBestTimesQuery
//   @apps/shared/hooks/queries/teams    useTeamMembersQuery (個人の大会 = メンバーなし)
//   @apps/shared/hooks/queries/user     useUserQuery
//   @apps/shared/hooks/queries/goalTargets  __mocks__ の自動モック (目標なし)
//   @apps/shared/api/entries / records / styles   EntryAPI / RecordAPI.getRecords / StyleAPI.getStyles
//   supabase.from("relay_record_legs")  select("record_id").in("record_id", ids) → harness.relayLegRecordIds (既定は空)
//   @/lib/timerHandoff/api              fetchTimerHandoff / fetchTimerHandoffStatus / consumeTimerHandoff
//   @/lib/storeReview                   何もしない
//   @/hooks/useIOSCalendarSync          何もしない
//   StyleChipSelector                   候補ごとのボタン (testID `${testID}-option-${id}`) と現在値 (`${testID}-current`)
//   VideoUploader                       testID "video-uploader"、data-existing-video-path に既存動画のパス、
//                                       data-is-premium に isPremium (非 Premium では実物が PremiumBadge を出す)
//   expo-crypto                         randomUUID は連番の UUID (harness.uuidSeq)
//   ImageUploader / PremiumBadge / DatePickerField / TimeInputHelp / WaPointsInfoTooltip / LoadingSpinner
//   @/components/records                LapTimeDisplay は描画しない。getBestTimeForEntry は実物
//   @/utils/imageUpload / @/utils/videoUpload (uploadVideo は harness.uploadVideo)
//
// AsyncStorage は vitest.setup.ts のモックを、resetCompetitionTabFormHarness() でメモリの Map
// (harness.asyncStorage) に結線する。
//
// 🚨 テストファイル側で上記モジュールを vi.mock し直してはいけない (巻き上げで先に登録され、
//    このファイルの import 時に上書きされて黙って無効になる。screenHarnesses.test.ts が検出する)。
//    挙動を変えたいときは harness にプロパティを足す。
//
// このファイルは `import { CompetitionTabFormScreen } from "@/screens/CompetitionTabFormScreen"` より前に import する。
// 各ファイルの beforeEach で resetCompetitionTabFormHarness() を呼ぶ。

import AsyncStorage from "@react-native-async-storage/async-storage";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { Alert } from "react-native";
import { vi } from "vitest";

export interface HarnessStyle {
  id: number;
  name_jp: string;
  name: string;
  style: string;
  distance: number;
}

const harness = vi.hoisted(() => {
  const auth: Record<string, unknown> = {};
  /** navigation.addListener で登録された listener (イベント名ごと) */
  const navigationListeners = new Map<string, Set<(e: unknown) => void>>();
  return {
    navigationListeners,
    routeParams: {} as Record<string, unknown>,
    /** useRoute().key。#53 で計測に出たフォームを見分けるのに使われる */
    routeKey: "CompetitionTabForm-test-1",
    navigation: {
      navigate: vi.fn(),
      goBack: vi.fn(),
      popTo: vi.fn(),
      popToTop: vi.fn(),
      setOptions: vi.fn(),
      replace: vi.fn(),
      dispatch: vi.fn(),
      // React Navigation と同じく、登録した listener を外す関数を返す
      addListener: vi.fn((event: string, listener: (e: unknown) => void) => {
        const set = navigationListeners.get(event) ?? new Set();
        set.add(listener);
        navigationListeners.set(event, set);
        return () => {
          navigationListeners.get(event)?.delete(listener);
        };
      }),
    },
    /** useAuth() の返り値 (同じ参照を返し続ける。中身は setAuth で入れ替える) */
    auth,
    toast: { show: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn() },
    openURL: vi.fn(),
    /** supabase.from(...).select(...).eq(...).single() が返す大会の行 (編集モードの読み込み・保存時の pool_type) */
    competitionRow: null as Record<string, unknown> | null,
    asyncStorage: new Map<string, string>(),
    styles: [] as HarnessStyle[],
    existingRecords: [] as unknown[],
    createCompetition: vi.fn(),
    updateCompetition: vi.fn(),
    createRecord: vi.fn(),
    updateRecord: vi.fn(),
    deleteRecord: vi.fn(),
    replaceSplitTimes: vi.fn(),
    getEntriesByCompetition: vi.fn(),
    createPersonalEntry: vi.fn(),
    createTeamEntry: vi.fn(),
    updateEntry: vi.fn(),
    deleteEntry: vi.fn(),
    fetchTimerHandoff: vi.fn(),
    refreshSubscription: vi.fn(),
    uploadVideo: vi.fn(),
    fetchTimerHandoffStatus: vi.fn(),
    consumeTimerHandoff: vi.fn(),
    /** usePreventRemove に渡された最新の値 (「保存せずに閉じる」を再現するのに使う) */
    preventRemove: null as null | { prevent: boolean; callback: (e: { data: { action: unknown } }) => void },
    /** expo-crypto の randomUUID が返した回数 (連番の UUID を返す) */
    uuidSeq: 0,
    teamMembersQuery: { data: [] as unknown[], isLoading: false, isError: false, refetch: vi.fn() },
    /** relay_record_legs にある record_id (リレーの脚の記録)。select("record_id").in("record_id", ids) に答える。既定は空 */
    relayLegRecordIds: [] as string[],
    userQuery: { profile: null },
    bestTimesQuery: { data: [] as unknown[] },
  };
});

vi.mock("react-native", async () => {
  const actual = await vi.importActual<typeof import("../../__mocks__/react-native")>("../../__mocks__/react-native");
  return {
    ...actual,
    Linking: { openURL: harness.openURL },
    KeyboardAvoidingView: ({ children, ...props }: { children?: React.ReactNode } & Record<string, unknown>) =>
      React.createElement("div", props, children),
    // multiline は textarea にする。<input type="text"> は HTML の値の正規化で改行を取り除くため
    // (jsdom も同じ)、改行を含むメモ ("ラスト失速\n25m: …") が描画上だけ 1 行に潰れて見える
    TextInput: ({
      onChangeText,
      onBlur,
      value,
      testID,
      placeholder,
      multiline,
      numberOfLines: _numberOfLines,
      keyboardType: _keyboardType,
      editable,
      style: _style,
      onFocus,
    }: {
      onChangeText?: (text: string) => void;
      onBlur?: () => void;
      onFocus?: () => void;
      value?: string;
      testID?: string;
      placeholder?: string;
      multiline?: boolean;
      numberOfLines?: number;
      keyboardType?: string;
      editable?: boolean;
      style?: unknown;
    }) =>
      React.createElement(multiline ? "textarea" : "input", {
        ...(multiline ? {} : { type: "text" }),
        value: value ?? "",
        testID,
        placeholder,
        disabled: editable === false,
        onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChangeText?.(e.target.value),
        onBlur: () => onBlur?.(),
        onFocus: () => onFocus?.(),
      }),
  };
});

// vitest.setup.ts の expo-crypto は randomUUID が常に同じ値を返す。新しい行・大会・計測要求の ID が
// 全部同じになると「記録 ID = requestId」のような突き合わせが偶然でも通るので、連番の UUID にする
vi.mock("expo-crypto", () => ({
  randomUUID: () => `00000000-0000-4000-8000-${(++harness.uuidSeq).toString(16).padStart(12, "0")}`,
  digestStringAsync: vi.fn(async () => "mock-digest"),
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  getRandomValues: <T,>(array: T): T => array,
}));

vi.mock("@react-navigation/native", () => ({
  useRoute: () => ({ key: harness.routeKey, name: "CompetitionTabForm", params: harness.routeParams }),
  useNavigation: () => harness.navigation,
  usePreventRemove: (prevent: boolean, callback: (e: { data: { action: unknown } }) => void) => {
    harness.preventRemove = { prevent, callback };
  },
  useFocusEffect: () => {},
}));

vi.mock("@/contexts/AuthProvider", () => ({
  useAuth: () => harness.auth,
}));

vi.mock("@/providers/ToastProvider", () => ({
  useToast: () => harness.toast,
}));

vi.mock("@apps/shared/hooks/queries/records", () => ({
  useCreateCompetitionMutation: () => ({ mutateAsync: harness.createCompetition }),
  useUpdateCompetitionMutation: () => ({ mutateAsync: harness.updateCompetition }),
  useCreateRecordMutation: () => ({ mutateAsync: harness.createRecord }),
  useUpdateRecordMutation: () => ({ mutateAsync: harness.updateRecord }),
  useDeleteRecordMutation: () => ({ mutateAsync: harness.deleteRecord }),
  useReplaceSplitTimesMutation: () => ({ mutateAsync: harness.replaceSplitTimes }),
  useBestTimesQuery: () => harness.bestTimesQuery,
}));

vi.mock("@apps/shared/hooks/queries/teams", () => ({
  useTeamMembersQuery: () => harness.teamMembersQuery,
}));

vi.mock("@apps/shared/hooks/queries/user", () => ({
  useUserQuery: () => harness.userQuery,
}));

vi.mock("@apps/shared/hooks/queries/goalTargets");

vi.mock("@apps/shared/api/entries", () => ({
  EntryAPI: class {
    getEntriesByCompetition = harness.getEntriesByCompetition;
    createPersonalEntry = harness.createPersonalEntry;
    createTeamEntry = harness.createTeamEntry;
    updateEntry = harness.updateEntry;
    deleteEntry = harness.deleteEntry;
  },
}));

vi.mock("@apps/shared/api/records", () => ({
  RecordAPI: class {
    getRecords = async () => harness.existingRecords;
  },
}));

vi.mock("@apps/shared/api/styles", () => ({
  StyleAPI: class {
    getStyles = async () => harness.styles;
  },
}));

vi.mock("@/lib/timerHandoff/api", () => ({
  fetchTimerHandoff: harness.fetchTimerHandoff,
  fetchTimerHandoffStatus: harness.fetchTimerHandoffStatus,
  consumeTimerHandoff: harness.consumeTimerHandoff,
}));

vi.mock("@/lib/storeReview", () => ({
  requestStoreReviewOnce: vi.fn(),
  hasPendingAchievementPrompt: vi.fn(async () => false),
}));

vi.mock("@/hooks/useIOSCalendarSync", () => ({
  useIOSCalendarSync: () => ({ syncCompetition: vi.fn() }),
}));

vi.mock("@/components/forms/StyleChipSelector", () => ({
  StyleChipSelector: ({
    styles: styleList,
    value,
    onChange,
    testID,
  }: {
    styles: Array<{ id: number; name_jp: string }>;
    value: string;
    onChange: (styleId: string) => void;
    testID?: string;
  }) =>
    React.createElement(
      "div",
      { testID },
      React.createElement("span", { testID: `${testID}-current` }, value),
      ...styleList.map((s) =>
        React.createElement(
          "button",
          { key: s.id, testID: `${testID}-option-${s.id}`, onClick: () => onChange(String(s.id)) },
          s.name_jp,
        ),
      ),
    ),
}));

// 本物の VideoUploader は existingVideoPath を useState の初期値としてしか読まない (後から props が
// 変わっても表示は変わらない。変えるには key を変えて作り直す)。モックも同じ性質にしておかないと、
// 「描画済みの行に後から動画を入れたがプレビューが出ない」不具合が隠れる
// 「端末の動画を選ぶ」ボタン (testID "video-uploader-pick") で onPendingVideoAsset を呼ぶ
// (未保存の行では、本物は選んだ動画を保留し、保存の後にアップロードする)
function VideoUploaderStub({
  existingVideoPath,
  isPremium,
  onPendingVideoAsset,
}: {
  existingVideoPath?: string | null;
  isPremium?: boolean;
  onPendingVideoAsset?: (asset: { uri: string; mimeType: string } | null) => void;
}) {
  const [initialPath] = React.useState(existingVideoPath ?? "");
  return React.createElement(
    "div",
    {
      testID: "video-uploader",
      "data-existing-video-path": initialPath,
      "data-is-premium": String(!!isPremium),
    },
    React.createElement(
      "button",
      {
        testID: "video-uploader-pick",
        onClick: () => onPendingVideoAsset?.({ uri: "file:///local/race.mp4", mimeType: "video/mp4" }),
      },
      "pick",
    ),
  );
}
vi.mock("@/components/shared/VideoUploader", () => ({ VideoUploader: VideoUploaderStub }));
vi.mock("@/components/shared/ImageUploader", () => ({ ImageUploader: () => null }));
vi.mock("@/components/shared/PremiumBadge", () => ({ PremiumBadge: () => null }));
vi.mock("@/components/ui/DatePickerField", () => ({ DatePickerField: () => null }));
vi.mock("@/components/shared/TimeInputHelp", () => ({ TimeInputHelp: () => null }));
vi.mock("@/components/ui/WaPointsInfoTooltip", () => ({ WaPointsInfoTooltip: () => null }));
vi.mock("@/components/layout/LoadingSpinner", () => ({
  LoadingSpinner: () => React.createElement("div", { "data-testid": "loading-spinner" }),
}));
vi.mock("@/components/records", async () => {
  const { getBestTimeForEntry } = await import("@/components/records/bestTimeForEntry");
  return { LapTimeDisplay: () => null, getBestTimeForEntry };
});
vi.mock("@/utils/imageUpload", () => ({
  uploadImagesViaApi: vi.fn(async () => []),
  deleteImages: vi.fn(async () => {}),
  resolveGalleryImages: vi.fn(async () => []),
  mergeImagePaths: vi.fn((saved: string[]) => saved),
}));
vi.mock("@/utils/videoUpload", () => ({
  uploadVideo: harness.uploadVideo,
}));

export { harness };

export const TEST_USER_ID = "user-1";

export const PREMIUM_SUBSCRIPTION = {
  plan: "premium" as const,
  status: "active" as const,
  cancelAtPeriodEnd: false,
  premiumExpiresAt: null,
  trialEnd: null,
};

function makeSupabase() {
  return {
    auth: {
      getUser: vi.fn(async () => ({ data: { user: { id: TEST_USER_ID } }, error: null })),
    },
    from: vi.fn((table: string) =>
      table === "relay_record_legs"
        ? {
            select: vi.fn(() => ({
              in: vi.fn(async (_column: string, ids: string[]) => ({
                data: harness.relayLegRecordIds.filter((id) => ids.includes(id)).map((id) => ({ record_id: id })),
                error: null,
              })),
            })),
          }
        : {
            select: vi.fn(() => ({
              eq: vi.fn(() => ({
                single: vi.fn(async () => ({ data: harness.competitionRow, error: null })),
                maybeSingle: vi.fn(async () => ({ data: harness.competitionRow, error: null })),
              })),
            })),
          },
    ),
  };
}

/** useAuth() の中身を入れ替える (参照は harness.auth のまま) */
export function setAuth(overrides: { subscription?: unknown; userId?: string } = {}) {
  for (const key of Object.keys(harness.auth)) delete harness.auth[key];
  Object.assign(harness.auth, {
    supabase: makeSupabase(),
    user: { id: overrides.userId ?? TEST_USER_ID },
    subscription: overrides.subscription ?? null,
    // 本物は user_subscriptions を取り直して subscription を更新する。既定は「取り直しても変わらない」
    refreshSubscription: harness.refreshSubscription,
    isAuthenticated: true,
    getAccessToken: vi.fn(async () => "test-access-token"),
  });
}

/** useAuth() の subscription だけを変える (supabase などの参照は変えない)。変えた後に rerender する */
export function updateAuth(overrides: { subscription: unknown }) {
  harness.auth.subscription = overrides.subscription ?? null;
}

/**
 * アプリが終了された状態を再現する。画面は無くなるが、終了ではアンマウントの後始末が走らないので、
 * AsyncStorage の中身は終了前のまま残す
 */
export function simulateAppKill(utils: { unmount: () => void }) {
  const persisted = new Map(harness.asyncStorage);
  utils.unmount();
  harness.asyncStorage.clear();
  for (const [k, v] of persisted) harness.asyncStorage.set(k, v);
}

/**
 * 「保存せずに閉じる」を再現する。React Navigation と同じく、まず beforeRemove を listener に流す。
 * 未保存の変更があって閉じるのを止めている (usePreventRemove) なら確認の「破棄」を押す。最後に画面を外す
 */
export function closeWithoutSaving(utils: { unmount: () => void }, discardLabel: string) {
  const event = { data: { action: { type: "GO_BACK" } }, preventDefault: vi.fn() };
  for (const listener of Array.from(harness.navigationListeners.get("beforeRemove") ?? [])) listener(event);
  const guard = harness.preventRemove;
  if (guard?.prevent) {
    guard.callback({ data: { action: { type: "GO_BACK" } } });
    const calls = vi.mocked(Alert.alert).mock.calls;
    const buttons = (calls[calls.length - 1]?.[2] ?? []) as Array<{ text?: string; onPress?: () => void }>;
    buttons.find((b) => b.text === discardLabel)?.onPress?.();
  }
  utils.unmount();
}

/** テストごとに変わる値を初期値に戻す。mutation は「成功する」既定の実装を入れ直す */
export function resetCompetitionTabFormHarness() {
  harness.routeParams = {};
  harness.routeKey = "CompetitionTabForm-test-1";
  harness.uuidSeq = 0;
  harness.preventRemove = null;
  harness.navigationListeners.clear();
  harness.uploadVideo.mockImplementation(async () => {});
  harness.competitionRow = null;
  harness.existingRecords = [];
  harness.relayLegRecordIds = [];
  harness.styles = [];
  harness.asyncStorage.clear();
  setAuth();
  vi.mocked(AsyncStorage.getItem).mockImplementation(async (key: string) => harness.asyncStorage.get(key) ?? null);
  vi.mocked(AsyncStorage.setItem).mockImplementation(async (key: string, value: string) => {
    harness.asyncStorage.set(key, value);
  });
  vi.mocked(AsyncStorage.removeItem).mockImplementation(async (key: string) => {
    harness.asyncStorage.delete(key);
  });
  harness.openURL.mockResolvedValue(true);
  harness.refreshSubscription.mockImplementation(async () => {});
  harness.createCompetition.mockImplementation(async (data: Record<string, unknown>) => ({ ...data }));
  harness.updateCompetition.mockImplementation(async () => ({}));
  harness.createRecord.mockImplementation(async (data: Record<string, unknown>) => ({ ...data }));
  harness.updateRecord.mockImplementation(async ({ id }: { id: string }) => ({ id }));
  harness.deleteRecord.mockImplementation(async () => {});
  harness.replaceSplitTimes.mockImplementation(async () => {});
  harness.getEntriesByCompetition.mockResolvedValue([]);
  harness.createPersonalEntry.mockResolvedValue({ id: "entry-created" });
  harness.createTeamEntry.mockResolvedValue({ id: "entry-created" });
  harness.updateEntry.mockResolvedValue({});
  harness.deleteEntry.mockResolvedValue({});
  harness.fetchTimerHandoff.mockResolvedValue(null);
  harness.fetchTimerHandoffStatus.mockResolvedValue("ok");
  harness.consumeTimerHandoff.mockResolvedValue({
    consumed: true,
    alreadyConsumed: false,
    videoAttached: false,
    videoDropped: null,
  });
}

/** Alert / トースト / 画面のどこかに出た文字列 (どの出し方でも拾う) */
export function shownMessages(): string[] {
  const fromAlert = vi.mocked(Alert.alert).mock.calls.flatMap((args) =>
    args.filter((a): a is string => typeof a === "string"),
  );
  const fromToast = Object.values(harness.toast).flatMap((fn) =>
    fn.mock.calls.flatMap((args: unknown[]) => args.filter((a): a is string => typeof a === "string")),
  );
  return [...fromAlert, ...fromToast, document.body.textContent ?? ""];
}

export function wasShown(text: string): boolean {
  return shownMessages().some((m) => m.includes(text));
}

export const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
};
